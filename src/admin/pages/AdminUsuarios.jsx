import { useEffect, useState } from 'react'
import {
  collection, onSnapshot, doc, updateDoc,
  query, orderBy,
} from 'firebase/firestore'
import { sendPasswordResetEmail } from 'firebase/auth'
import { db, auth } from '../../firebase.js'
import { ETIQUETAS_CARGO, ETIQUETAS_ESTADO } from '../../utils/permisos.js'
import {
  borrarDatosDocente, confirmacionCorrecta, contarDatosDocente, esCuentaSinLimite, motivoNoBorrable,
} from '../../services/borradoCuentaService.js'

const BADGE_CLASE = {
  activo:    'badge-activo',
  pendiente: 'badge-pendiente',
  inactivo:  'badge-inactivo',
  suspendido:'badge-suspendido',
  rechazado: 'badge-rechazado',
}

const ESTADOS_FILTRO = ['todos', 'pendiente', 'activo', 'inactivo', 'suspendido', 'rechazado']

export default function AdminUsuarios() {
  const [usuarios,     setUsuarios]     = useState([])
  const [cargando,     setCargando]     = useState(true)
  const [filtroEstado, setFiltroEstado] = useState('todos')
  const [busqueda,     setBusqueda]     = useState('')
  const [perfilVisto,  setPerfilVisto]  = useState(null)   // usuario para modal de perfil
  const [rolModal,     setRolModal]     = useState(null)   // usuario para modal de cambio de rol
  const [nuevoRol,     setNuevoRol]     = useState('')
  // Borrado de cuenta: { usuario, fase, grupos, motivo, resultado }
  // fase: 'contando' | 'listo' | 'bloqueado' | 'borrando' | 'hecho'
  const [borrado,      setBorrado]      = useState(null)
  const [correoEscrito, setCorreoEscrito] = useState('')
  const [resetEnviando, setResetEnviando] = useState(null) // uid con reset en curso
  const [mensaje,      setMensaje]      = useState(null)   // { tipo: 'ok'|'error', texto }

  useEffect(() => {
    let q
    try {
      q = query(collection(db, 'usuarios'), orderBy('fechaCreacion', 'desc'))
    } catch {
      q = collection(db, 'usuarios')
    }
    const unsub = onSnapshot(q,
      (snap) => { setUsuarios(snap.docs.map((d) => ({ id: d.id, ...d.data() }))); setCargando(false) },
      ()     => { setCargando(false) }
    )
    return unsub
  }, [])

  const cambiarEstado = async (uid, nuevoEstado) => {
    try { await updateDoc(doc(db, 'usuarios', uid), { estado: nuevoEstado }) }
    catch (err) { console.error('[AdminUsuarios] cambiarEstado:', err) }
  }

  const aplicarRol = async () => {
    if (!rolModal || !nuevoRol) return
    try {
      await updateDoc(doc(db, 'usuarios', rolModal.id), { rol: nuevoRol })
      setRolModal(null)
    } catch (err) { console.error('[AdminUsuarios] cambiarRol:', err) }
  }

  // Borrar una cuenta son tres pasos: aquí, lo que está fuera de usuarios/{uid}; en
  // la consola, usuarios/{uid} (con sus subcolecciones) y el acceso. El perfil no se
  // borra desde aquí: sin él, los cursos y estudiantes quedarían guardados y ocultos.
  const actualizarBorrado = (uid, cambios) =>
    setBorrado((prev) => (prev?.usuario.id === uid ? { ...prev, ...cambios } : prev))

  // Al abrir solo se cuenta; no se borra nada
  const abrirBorrado = async (usuario) => {
    const uidActual = auth.currentUser?.uid || ''
    const motivo = motivoNoBorrable(usuario, { uidActual })
    setCorreoEscrito('')
    setBorrado({ usuario, fase: motivo ? 'bloqueado' : 'contando', grupos: [], motivo, resultado: null })
    if (motivo) return
    try {
      const [sinLimite, grupos] = await Promise.all([
        esCuentaSinLimite(db, usuario.email), contarDatosDocente(db, usuario.id),
      ])
      const bloqueo = motivoNoBorrable(usuario, { uidActual, sinLimite })
      actualizarBorrado(usuario.id, { fase: bloqueo ? 'bloqueado' : 'listo', grupos, motivo: bloqueo })
    } catch (err) {
      console.error('[AdminUsuarios] contar datos:', err)
      actualizarBorrado(usuario.id, { fase: 'bloqueado', motivo: 'No se pudo contar qué se borraría. No se ha borrado nada. Cierra e intenta de nuevo.' })
    }
  }

  const confirmarBorrado = async () => {
    const usuario = borrado?.usuario
    if (borrado?.fase !== 'listo' || !confirmacionCorrecta(correoEscrito, usuario)) return
    actualizarBorrado(usuario.id, { fase: 'borrando' })
    try {
      const resultado = await borrarDatosDocente(db, usuario.id)
      actualizarBorrado(usuario.id, { fase: 'hecho', resultado })
    } catch (err) {
      console.error('[AdminUsuarios] borrar datos:', err)
      actualizarBorrado(usuario.id, { fase: 'hecho', resultado: { borrados: 0, fallos: [{ etiqueta: 'Borrado', motivo: err?.message || 'error' }] } })
    }
  }

  const cerrarBorrado = () => {
    if (borrado?.fase !== 'borrando') setBorrado(null)
  }

  // Restablecer contraseña: Firebase NO permite que un admin FIJE la contraseña
  // de otro usuario desde el navegador (requeriría el Admin SDK en servidor). La
  // vía segura es enviar al usuario el correo oficial de Firebase para que ÉL
  // mismo defina su nueva contraseña. Así el admin "ayuda" sin manejar la clave.
  const enviarResetPassword = async (usuario) => {
    const email = String(usuario?.email || '').trim()
    if (!email) {
      setMensaje({ tipo: 'error', texto: `El usuario ${usuario?.nombre || ''} no tiene correo registrado; no se puede enviar el restablecimiento.` })
      return
    }
    setResetEnviando(usuario.id)
    setMensaje(null)
    try {
      await sendPasswordResetEmail(auth, email)
      setMensaje({ tipo: 'ok', texto: `Correo de restablecimiento enviado a ${email}. El usuario definirá su nueva contraseña desde ese enlace.` })
    } catch (err) {
      console.error('[AdminUsuarios] resetPassword:', err)
      const texto = err?.code === 'auth/user-not-found'
        ? `No existe una cuenta de acceso para ${email} (el usuario quizá nunca completó el registro).`
        : err?.code === 'auth/invalid-email'
          ? `El correo ${email} no es válido.`
          : `No se pudo enviar el correo a ${email}. Intente de nuevo.`
      setMensaje({ tipo: 'error', texto })
    } finally {
      setResetEnviando(null)
    }
  }

  const lista = usuarios.filter((u) => {
    const q = busqueda.toLowerCase()
    const ok = !q ||
      u.nombre?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.perfilInstitucional?.centro?.toLowerCase().includes(q)
    const est = filtroEstado === 'todos' || u.estado === filtroEstado
    return ok && est
  })

  const fmtFecha = (ts) => {
    if (!ts?.toDate) return '—'
    return ts.toDate().toLocaleDateString('es-DO', { day: '2-digit', month: 'short', year: 'numeric' })
  }

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="admin-page-header-text">
          <h2>Usuarios registrados</h2>
          <p>{usuarios.length} usuarios en la plataforma · mostrando {lista.length}</p>
        </div>
      </div>

      {mensaje && (
        <div
          role="status"
          style={{
            margin: '0 0 12px', padding: '10px 14px', borderRadius: 8, fontSize: 14,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
            background: mensaje.tipo === 'ok' ? '#ecfdf5' : '#fef2f2',
            color: mensaje.tipo === 'ok' ? '#065f46' : '#991b1b',
            border: `1px solid ${mensaje.tipo === 'ok' ? '#a7f3d0' : '#fecaca'}`,
          }}
        >
          <span>{mensaje.tipo === 'ok' ? '✅ ' : '⚠️ '}{mensaje.texto}</span>
          <button
            onClick={() => setMensaje(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', fontSize: 16, lineHeight: 1 }}
            aria-label="Cerrar mensaje"
          >×</button>
        </div>
      )}

      <div className="admin-toolbar">
        <input
          className="admin-search"
          placeholder="Buscar por nombre, correo o centro…"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <div className="admin-filter-btns">
          {ESTADOS_FILTRO.map((e) => (
            <button
              key={e}
              className={`admin-filter-btn${filtroEstado === e ? ' active' : ''}`}
              onClick={() => setFiltroEstado(e)}
            >
              {e === 'todos' ? 'Todos' : (ETIQUETAS_ESTADO[e] || e)}
            </button>
          ))}
        </div>
      </div>

      {cargando ? (
        <div className="admin-loading"><div className="admin-spinner" />Cargando usuarios…</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Correo</th>
                <th>Cargo</th>
                <th>Centro</th>
                <th>Estado</th>
                <th>Registro</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {lista.length === 0 ? (
                <tr><td colSpan={7} className="admin-table-empty">No hay usuarios que coincidan.</td></tr>
              ) : lista.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.nombre || '—'}</strong></td>
                  <td><small>{u.email}</small></td>
                  <td><small>{ETIQUETAS_CARGO[u.rol] || u.rol || '—'}</small></td>
                  <td><small>{u.perfilInstitucional?.centro || u.centro || '—'}</small></td>
                  <td>
                    <span className={`admin-badge ${BADGE_CLASE[u.estado] || ''}`}>
                      {ETIQUETAS_ESTADO[u.estado] || u.estado || '—'}
                    </span>
                  </td>
                  <td><small>{fmtFecha(u.fechaCreacion)}</small></td>
                  <td>
                    <div className="admin-row-actions">
                      <button
                        className="admin-btn-sm blue"
                        onClick={() => setPerfilVisto(u)}
                      >Ver</button>
                      <button
                        className="admin-btn-sm ghost"
                        onClick={() => { setRolModal(u); setNuevoRol(u.rol || 'docente') }}
                      >Rol</button>
                      <button
                        className="admin-btn-sm ghost"
                        disabled={resetEnviando === u.id}
                        title="Enviar al usuario un correo para restablecer su contraseña"
                        onClick={() => enviarResetPassword(u)}
                      >{resetEnviando === u.id ? 'Enviando…' : '🔑 Reset'}</button>
                      {u.estado !== 'activo'     && <button className="admin-btn-sm green"  onClick={() => cambiarEstado(u.id, 'activo')}>Activar</button>}
                      {u.estado !== 'pendiente'  && <button className="admin-btn-sm yellow" onClick={() => cambiarEstado(u.id, 'pendiente')}>Pendiente</button>}
                      {u.estado !== 'suspendido' && <button className="admin-btn-sm red"    onClick={() => cambiarEstado(u.id, 'suspendido')}>Suspender</button>}
                      {u.estado !== 'rechazado'  && <button className="admin-btn-sm red"    onClick={() => cambiarEstado(u.id, 'rechazado')}>Rechazar</button>}
                      <button className="admin-btn-sm red" title="Borrar la cuenta y sus datos" onClick={() => abrirBorrado(u)}>
                        🗑
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal: perfil completo */}
      {perfilVisto && (
        <div className="admin-modal-overlay" onClick={() => setPerfilVisto(null)}>
          <div className="admin-modal admin-modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h3>Perfil de {perfilVisto.nombre || perfilVisto.email}</h3>
              <button className="admin-modal-close" onClick={() => setPerfilVisto(null)}>✕</button>
            </div>
            <div className="admin-modal-body">
              <div className="admin-profile-grid">
                <div className="admin-profile-field">
                  <label>Correo electrónico</label>
                  <span>{perfilVisto.email || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Estado</label>
                  <span>
                    <span className={`admin-badge ${BADGE_CLASE[perfilVisto.estado] || ''}`}>
                      {perfilVisto.estado || '—'}
                    </span>
                  </span>
                </div>
                <div className="admin-profile-field">
                  <label>Nombre completo</label>
                  <span>{perfilVisto.perfilInstitucional?.nombreDocente || perfilVisto.nombre || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Cédula</label>
                  <span>{perfilVisto.perfilInstitucional?.cedula || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Centro educativo</label>
                  <span>{perfilVisto.perfilInstitucional?.centro || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Código del centro</label>
                  <span>{perfilVisto.perfilInstitucional?.codigoCentro || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Cargo</label>
                  <span>{ETIQUETAS_CARGO[perfilVisto.rol] || perfilVisto.rol || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Regional</label>
                  <span>{perfilVisto.perfilInstitucional?.regional || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Distrito</label>
                  <span>{perfilVisto.perfilInstitucional?.distrito || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Nivel educativo</label>
                  <span>{perfilVisto.perfilInstitucional?.nivel || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Periodo escolar</label>
                  <span>{perfilVisto.perfilInstitucional?.periodo || '—'}</span>
                </div>
                <div className="admin-profile-field">
                  <label>Fecha de registro</label>
                  <span>{fmtFecha(perfilVisto.fechaCreacion)}</span>
                </div>
              </div>
            </div>
            <div className="admin-modal-footer">
              <button className="admin-btn admin-btn-secondary" onClick={() => setPerfilVisto(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: cambiar rol */}
      {rolModal && (
        <div className="admin-modal-overlay" onClick={() => setRolModal(null)}>
          <div className="admin-modal admin-modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h3>Cambiar rol de {rolModal.nombre || rolModal.email}</h3>
              <button className="admin-modal-close" onClick={() => setRolModal(null)}>✕</button>
            </div>
            <div className="admin-modal-body">
              <div className="admin-form-group">
                <label className="admin-form-label">Rol / Cargo</label>
                <select
                  className="admin-form-select"
                  value={nuevoRol}
                  onChange={(e) => setNuevoRol(e.target.value)}
                >
                  {Object.entries(ETIQUETAS_CARGO).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="admin-modal-footer">
              <button className="admin-btn admin-btn-secondary" onClick={() => setRolModal(null)}>Cancelar</button>
              <button className="admin-btn admin-btn-primary" onClick={aplicarRol}>Guardar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: borrar cuenta */}
      {borrado && (
        <div className="admin-modal-overlay" onClick={cerrarBorrado}>
          <div className="admin-modal" role="dialog" aria-modal="true" aria-label="Borrar cuenta" onClick={(e) => e.stopPropagation()}>
            <div className="admin-modal-header">
              <h3>Borrar la cuenta de {borrado.usuario.nombre || borrado.usuario.email}</h3>
              <button className="admin-modal-close" onClick={cerrarBorrado} disabled={borrado.fase === 'borrando'} aria-label="Cerrar">✕</button>
            </div>
            <div className="admin-modal-body">
              {borrado.fase === 'contando' && <p className="admin-confirm-text">Contando sus datos… Todavía no se borra nada.</p>}
              {borrado.fase === 'borrando' && <p className="admin-confirm-text">Borrando… No cierres esta ventana.</p>}
              {borrado.fase === 'bloqueado' && <div className="admin-alert warning">{borrado.motivo}</div>}

              {borrado.fase === 'listo' && (
                <>
                  <div className="admin-alert error">
                    No tiene vuelta atrás. Antes de seguir, comprueba que tienes una copia de seguridad reciente.
                  </div>
                  <p className="admin-form-label">Paso 1 de 3 · Se borra ahora</p>
                  <ul>
                    {borrado.grupos.map((g) => <li key={g.clave}>{g.etiqueta}: <strong>{g.cantidad}</strong></li>)}
                  </ul>
                  <p className="admin-form-hint">
                    Sus cursos y estudiantes se borran en el paso 2, desde la consola de Firebase. Los pagos y el registro de auditoría se conservan.
                  </p>
                  <div className="admin-form-group" style={{ marginTop: 12 }}>
                    <label className="admin-form-label" htmlFor="borrado-correo">
                      Escribe {borrado.usuario.email} para confirmar
                    </label>
                    <input
                      id="borrado-correo"
                      className="admin-form-input"
                      value={correoEscrito}
                      onChange={(e) => setCorreoEscrito(e.target.value)}
                      autoComplete="off"
                    />
                  </div>
                </>
              )}

              {borrado.fase === 'hecho' && (
                <>
                  {borrado.resultado.fallos.length > 0 ? (
                    <div className="admin-alert error">
                      <span>
                        Se borraron {borrado.resultado.borrados} documentos, pero falló:{' '}
                        {borrado.resultado.fallos.map((f) => `${f.etiqueta} (${f.motivo})`).join(', ')}.
                        {' '}Cierra y repite este paso antes de seguir con los otros dos.
                      </span>
                    </div>
                  ) : (
                    <>
                      <div className="admin-alert success">Paso 1 listo: {borrado.resultado.borrados} documentos borrados.</div>
                      <p className="admin-form-label">Te faltan dos pasos en la consola de Firebase</p>
                      <ol start={2}>
                        <li>
                          <strong>Firestore › usuarios:</strong> borra el documento <code>{borrado.usuario.id}</code>.
                          {' '}Con él se van sus cursos, estudiantes, notas y asistencia.
                        </li>
                        <li><strong>Authentication › Users:</strong> borra <code>{borrado.usuario.email}</code> para quitarle el acceso.</li>
                      </ol>
                      <p className="admin-form-hint">
                        Seguirá en esta lista hasta que hagas el paso 2. Si subió imágenes, borra también en Storage la carpeta <code>planificaciones/{borrado.usuario.id}</code>.
                      </p>
                    </>
                  )}
                </>
              )}
            </div>
            <div className="admin-modal-footer">
              <button className="admin-btn admin-btn-secondary" onClick={cerrarBorrado} disabled={borrado.fase === 'borrando'}>
                {borrado.fase === 'listo' ? 'Cancelar' : 'Cerrar'}
              </button>
              {borrado.fase === 'listo' && (
                <button
                  className="admin-btn admin-btn-danger"
                  disabled={!confirmacionCorrecta(correoEscrito, borrado.usuario)}
                  onClick={confirmarBorrado}
                >Borrar definitivamente</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
