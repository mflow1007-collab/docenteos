import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { doc, onSnapshot } from 'firebase/firestore'
import { auth, db, marcarCierreSesion } from '../firebase.js'
import { normalizarPerfilParaFormulario } from '../services/perfilInstitucionalService.js'
import { checkAndSyncExpiration } from '../services/subscriptionService.js'
import { MOTIVO_SIN_CONEXION, MOTIVO_SIN_CONFIRMAR, TIEMPO_CONFIRMAR_PERFIL_MS, estadoPerfilDesdeDocumento, estadoPerfilDesdeError } from '../utils/estadoPerfil.js'

// ── Context ───────────────────────────────────────────────────────────────────
const AuthContext = createContext(null)

/**
 * Proveedor global de autenticación y perfil docente.
 *
 * Expone:
 *   user              → FirebaseUser | null
 *   perfil            → objeto raw de Firestore (perfilInstitucional)
 *   formulario        → objeto normalizado listo para formularios
 *   perfilCompleto     → boolean
 *   perfilEstado      → "cargando" | "sin_perfil" | "listo" | "error" (D2: un fallo de
 *                       lectura ya no se confunde con «sin perfil»)
 *   motivoPerfil      → texto del error de lectura, si lo hubo
 *   reintentarPerfil  → vuelve a leer el perfil (pantalla de error)
 *   cargando          → boolean
 *   suscripcion       → { status, plan, endAt, graceEndsAt, nextPaymentDueAt, lastPaymentAt, trialEndsAt }
 */
export function AuthProvider({ children }) {
  const [user,           setUser]           = useState(undefined)
  const [perfil,         setPerfil]         = useState(null)
  const [rol,            setRol]            = useState('docente')
  const [usuarioMeta,    setUsuarioMeta]    = useState({
    suscripcion: 'Pendiente de completar',
    temaActivo:  'Pendiente de completar',
    usoMensual:  'Pendiente de completar',
  })
  const [suscripcion,    setSuscripcion]    = useState(null)
  const [perfilCompleto, setPerfilCompleto] = useState(undefined)
  const [perfilEstado,   setPerfilEstado]   = useState('cargando')
  const [motivoPerfil,   setMotivoPerfil]   = useState('')
  // Cada «Reintentar» sube el contador y vuelve a suscribirse a usuarios/{uid}
  const [intentoPerfil,  setIntentoPerfil]  = useState(0)
  // uid cuyo perfil se está leyendo: el estado solo vuelve a «cargando» si cambia
  const uidLeidoRef = useRef('')
  const reintentarPerfil = useCallback(() => {
    setPerfilEstado('cargando')
    setMotivoPerfil('')
    setIntentoPerfil((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!auth) {
      setUser(null)
      setPerfilCompleto(false)
      setPerfilEstado('sin_perfil')
      return
    }

    const unsubAuth = onAuthStateChanged(auth, (firebaseUser) => {
      // Pieza 2: el cierre de sesión impide escribir en local hasta que entra alguien
      if (firebaseUser) marcarCierreSesion(false)
      setUser(firebaseUser)

      if (!firebaseUser) {
        uidLeidoRef.current = ''
        setPerfil(null)
        setRol('docente')
        setSuscripcion(null)
        setUsuarioMeta({
          suscripcion: 'Pendiente de completar',
          temaActivo:  'Pendiente de completar',
          usoMensual:  'Pendiente de completar',
        })
        setPerfilCompleto(false)
        setPerfilEstado('sin_perfil')
        setMotivoPerfil('')
        return
      }
      // Usuario nuevo o distinto: el perfil se vuelve a leer (efecto de abajo).
      // El mismo usuario otra vez no reinicia nada (el efecto no se repetiría).
      if (firebaseUser.uid !== uidLeidoRef.current) {
        uidLeidoRef.current = firebaseUser.uid
        setPerfilCompleto(undefined)
        setPerfilEstado('cargando')
        setMotivoPerfil('')
      }
    })

    return () => unsubAuth()
  }, [])

  const uid = user?.uid || ''
  useEffect(() => {
    if (!uid) return undefined
    if (!db) {
      setPerfilCompleto(true)
      setPerfilEstado('listo')
      return undefined
    }

    // Sin conexión: si el servidor no confirma el perfil a tiempo, es un error de
    // conexión (pantalla de error con «Reintentar»), nunca la bienvenida
    let esperaServidor = null
    const dejarDeEsperar = () => { if (esperaServidor) { clearTimeout(esperaServidor); esperaServidor = null } }
    const unsubFirestore = onSnapshot(
      doc(db, 'usuarios', uid),
      (snap) => {
        const estado = estadoPerfilDesdeDocumento(snap)
        if (estado.motivo === MOTIVO_SIN_CONFIRMAR) {
          // «No existe» según la caché: no se toca el perfil ni la suscripción; se espera al servidor
          if (!esperaServidor) {
            esperaServidor = setTimeout(() => {
              esperaServidor = null
              setPerfilCompleto(false)
              setPerfilEstado('error')
              setMotivoPerfil(MOTIVO_SIN_CONEXION)
            }, TIEMPO_CONFIRMAR_PERFIL_MS)
          }
          return
        }
        dejarDeEsperar()
        const datos = snap.data() || {}

        setPerfil(datos?.perfilInstitucional ?? null)
        setRol(datos?.rol ?? 'docente')
        setUsuarioMeta({
          suscripcion: datos?.suscripcion ?? 'Pendiente de completar',
          temaActivo:  datos?.temaActivo  ?? 'Pendiente de completar',
          usoMensual:  datos?.usoMensual  ?? 'Pendiente de completar',
        })
        setPerfilCompleto(estado.completo)
        setPerfilEstado(estado.estado)
        setMotivoPerfil('')

        // Leer campos de suscripción
        const sub = {
          status:           datos?.subscriptionStatus ?? null,
          plan:             datos?.plan               ?? null,
          endAt:            datos?.subscriptionEndAt  ?? null,
          startAt:          datos?.subscriptionStartAt?? null,
          graceEndsAt:      datos?.graceEndsAt        ?? null,
          nextPaymentDueAt: datos?.nextPaymentDueAt   ?? null,
          lastPaymentAt:    datos?.lastPaymentAt      ?? null,
          trialEndsAt:      datos?.trialEndsAt        ?? null,
          paymentMethod:    datos?.paymentMethod      ?? null,
          notes:            datos?.notes              ?? '',
        }
        setSuscripcion(sub)

        // Verificar vencimiento sin bloquear el render
        checkAndSyncExpiration(uid, datos).catch(() => {})
      },
      (err) => {
        dejarDeEsperar()
        // D2: un fallo de lectura NO es «sin perfil»: no manda a la bienvenida
        console.error('[AuthContext] Error en snapshot de Firestore:', err)
        const estado = estadoPerfilDesdeError(err)
        setPerfilCompleto(false)
        setPerfilEstado(estado.estado)
        setMotivoPerfil(estado.motivo)
      },
      )

    return () => { dejarDeEsperar(); unsubFirestore() }
  }, [uid, intentoPerfil])

  const cargando =
    user === undefined ||
    (user !== null && perfilEstado === 'cargando')

  const valor = {
    user,
    perfil,
    rol,
    usuarioMeta,
    suscripcion,
    formulario:    normalizarPerfilParaFormulario(perfil),
    perfilCompleto: perfilCompleto ?? false,
    perfilEstado,
    motivoPerfil,
    reintentarPerfil,
    cargando,
  }

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}

// ── Hook público ──────────────────────────────────────────────────────────────
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de <AuthProvider>')
  return ctx
}
