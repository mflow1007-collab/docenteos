/**
 * Borrado de los datos de un docente que viven FUERA de usuarios/{uid} (panel admin).
 *
 * usuarios/{uid} y todo lo que cuelga de él (cursos, estudiantes, notas, asistencia…)
 * NO se borra aquí: se borra desde la consola de Firebase, que elimina también las
 * subcolecciones. El navegador no puede encontrarlas todas: al borrar un curso quedan
 * sueltas su asistencia y sus notas. El acceso (Authentication) también va en la consola.
 *
 * Se conservan a propósito: payments, paymentReports y auditoria.
 *
 * Recibe `db` para poder probarse en el emulador. Solo funciona con sesión de admin:
 * lo exigen las reglas de Firestore.
 * Verificación: npm run test:rules (scripts/test-borrado-cuenta.mjs)
 */
import {
  collection, doc, documentId, getCountFromServer, getDocFromServer, getDocsFromServer,
  limit, query, where, writeBatch,
} from 'firebase/firestore'

// Una planificación puede pesar casi 1 MiB: páginas pequeñas para no bajar cientos de MB
const DOCUMENTOS_POR_PAGINA = 25

const porCampo = (coleccion, campo) => (db, uid) =>
  query(collection(db, coleccion), where(campo, '==', uid))

// IDs que empiezan por el uid: `{uid}_{cursoId}` o `{uid}:{módulo}:…`
const porPrefijo = (coleccion, separador) => (db, uid) =>
  query(collection(db, coleccion),
    where(documentId(), '>=', `${uid}${separador}`),
    where(documentId(), '<', `${uid}${separador}\uf8ff`))

/** Qué se borra, agrupado como se le enseña al admin. */
export const GRUPOS_BORRADO = [
  { clave: 'planificaciones', etiqueta: 'Planificaciones', consultas: [porCampo('planificaciones', 'usuario')] },
  { clave: 'registros', etiqueta: 'Registros de calificaciones', consultas: [porPrefijo('registrosCalificaciones', '_')] },
  { clave: 'horarios', etiqueta: 'Horarios', consultas: [porPrefijo('horariosCursos', '_')] },
  { clave: 'sesiones', etiqueta: 'Sesiones de aula', consultas: [porCampo('sesiones-aula', 'usuario')] },
  {
    clave: 'ia',
    etiqueta: 'Registros de uso de la IA',
    consultas: [
      porCampo('aiLogs', 'uid'),
      porCampo('historialIA', 'usuarioUid'),
      porCampo('le_eventos', 'userId'),
      porPrefijo('aiCache', ':'),
    ],
  },
  {
    clave: 'bancos',
    etiqueta: 'Aportes a los bancos compartidos',
    consultas: [
      porCampo('bic_planes', 'creadoPor'),
      porCampo('bic_versiones', 'creadoPor'),
      porCampo('bic_actividades', 'creadoPor'),
      porCampo('bic_instrumentos', 'creadoPor'),
      porCampo('bic_auditorias', 'auditadoPor'),
      porCampo('bancoAprendizaje', 'procedencia.docenteUid'),
      porCampo('ke_estilos', 'uid'),
      porCampo('bp_temas', 'creadoPor'),
      porCampo('bp_actividades', 'creadoPor'),
      porCampo('bp_instrumentos', 'creadoPor'),
      porCampo('bp_recursos', 'creadoPor'),
      porCampo('bp_neae', 'creadoPor'),
    ],
  },
  {
    clave: 'asistente',
    etiqueta: 'Asistente personal',
    // Los mensajes van antes que sus conversaciones: sin ellas no se encuentran
    subcolecciones: { de: ['chat_personal', 'conversaciones'], nombre: 'mensajes' },
    consultas: [
      (db, uid) => collection(db, 'chat_personal', uid, 'conversaciones'),
      (db, uid) => collection(db, 'chat_personal', uid, 'uso'),
      (db, uid) => collection(db, 'chat_memoria', uid, 'hechos'),
    ],
  },
]

const normalizar = (correo) => String(correo || '').trim().toLowerCase()

/** Un uid vacío o con «/» haría coincidir datos de otros: se rechaza siempre. */
const exigirUid = (uid) => {
  if (typeof uid !== 'string' || !/^[A-Za-z0-9-]{6,128}$/.test(uid)) throw new Error('uid de docente no válido')
}

/**
 * Motivo por el que una cuenta no se puede borrar desde el panel, o ''.
 * @param {{ id: string, email?: string }} usuario
 * @param {{ uidActual?: string, sinLimite?: boolean }} contexto
 */
export function motivoNoBorrable(usuario, { uidActual = '', sinLimite = false } = {}) {
  const correo = normalizar(usuario?.email)
  if (!usuario?.id) return 'Falta el identificador de la cuenta.'
  if (usuario.id === uidActual) return 'Es la cuenta con la que has entrado.'
  if (correo.endsWith('@docenteos.com')) return 'Las cuentas @docenteos.com no se borran desde el panel.'
  if (!correo) return 'La cuenta no tiene correo registrado y no se puede confirmar de quién es. Bórrala desde la consola.'
  if (sinLimite) return 'Este correo está en la lista de cuentas sin límite de planes. Si de verdad quieres borrarla, quítalo antes de esa lista en Configuración.'
  return ''
}

/** El admin tiene que escribir el correo completo del docente. */
export const confirmacionCorrecta = (escrito, usuario) =>
  Boolean(normalizar(usuario?.email)) && normalizar(escrito) === normalizar(usuario.email)

/** ¿Está en limitesIlimitados? (protege la cuenta propia de quien administra) */
export async function esCuentaSinLimite(db, correo) {
  const c = normalizar(correo)
  if (!c) return false
  return (await getDocFromServer(doc(db, 'limitesIlimitados', c))).exists()
}

const conversacionesDe = (db, uid, { de: [raiz, nombre] }) =>
  getDocsFromServer(collection(db, raiz, uid, nombre))

/**
 * Cuenta lo que se borraría. No escribe nada. Si una lectura falla, lanza.
 * @returns {Promise<{ clave: string, etiqueta: string, cantidad: number }[]>}
 */
export async function contarDatosDocente(db, uid) {
  exigirUid(uid)
  return Promise.all(GRUPOS_BORRADO.map(async ({ clave, etiqueta, consultas, subcolecciones }) => {
    const fuentes = consultas.map((consulta) => consulta(db, uid))
    if (subcolecciones) {
      const padres = await conversacionesDe(db, uid, subcolecciones)
      padres.docs.forEach((padre) => fuentes.push(collection(padre.ref, subcolecciones.nombre)))
    }
    const cuentas = await Promise.all(fuentes.map((fuente) => getCountFromServer(fuente)))
    return { clave, etiqueta, cantidad: cuentas.reduce((suma, c) => suma + c.data().count, 0) }
  }))
}

/** Borra por páginas todo lo que devuelve la consulta. Devuelve cuántos documentos. */
async function vaciar(db, consulta) {
  let borrados = 0
  for (;;) {
    const pagina = await getDocsFromServer(query(consulta, limit(DOCUMENTOS_POR_PAGINA)))
    if (pagina.empty) return borrados
    const lote = writeBatch(db)
    pagina.docs.forEach((d) => lote.delete(d.ref))
    await lote.commit()
    borrados += pagina.size
  }
}

/**
 * Borra DEFINITIVAMENTE los datos del docente fuera de usuarios/{uid}.
 * Un grupo que falla no detiene a los demás; se puede repetir sin riesgo.
 * @returns {Promise<{ borrados: number, fallos: { etiqueta: string, motivo: string }[] }>}
 */
export async function borrarDatosDocente(db, uid) {
  exigirUid(uid)
  let borrados = 0
  const fallos = []
  for (const { etiqueta, consultas, subcolecciones } of GRUPOS_BORRADO) {
    try {
      if (subcolecciones) {
        const padres = await conversacionesDe(db, uid, subcolecciones)
        for (const padre of padres.docs) borrados += await vaciar(db, collection(padre.ref, subcolecciones.nombre))
      }
      for (const consulta of consultas) borrados += await vaciar(db, consulta(db, uid))
    } catch (err) {
      fallos.push({ etiqueta, motivo: err?.code || err?.message || 'error' })
    }
  }
  return { borrados, fallos }
}
