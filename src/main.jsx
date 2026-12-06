import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import './index.css'
import { AuthProvider, useAuth } from './context/AuthContext.jsx'
import AppErrorBoundary from './components/AppErrorBoundary.jsx'
import { destinoDelUsuario } from './utils/estadoPerfil.js'
import { cerrarSesion } from './auth.js'

const App = lazy(() => import('./App.jsx'))
const LoginPage = lazy(() => import('./pages/LoginPage.jsx'))
const RegistroPage = lazy(() => import('./pages/RegistroPage.jsx'))
const BienvenidaPage = lazy(() => import('./pages/BienvenidaPage.jsx'))
const Admin = lazy(() => import('./admin/Admin.jsx'))

// ── Router ────────────────────────────────────────────────────────────────────
function DocenteOSRouter() {
  const { user, perfilCompleto, perfilEstado, motivoPerfil, reintentarPerfil, cargando } = useAuth()

  if (cargando) return <PantallaCarga />

  // D2: si no se pudo leer el perfil, pantalla de error con «Reintentar».
  // Nunca la bienvenida (que crea cursos) por un fallo de lectura.
  const salida = destinoDelUsuario({ user, perfilEstado, perfilCompleto })
  if (salida === 'error') {
    return <PantallaErrorPerfil motivo={motivoPerfil} onReintentar={reintentarPerfil} />
  }
  const destino = salida === 'cargando' ? '/login' : salida

  return (
    <AppErrorBoundary resetKey={user?.uid || 'anon'} autoReloadOnChunkError>
    <Suspense fallback={<PantallaCarga />}>
      <Routes>
        <Route
          path="/login"
          element={user ? <Navigate to={destino} replace /> : <LoginPage />}
        />
        <Route
          path="/registro"
          element={user ? <Navigate to={destino} replace /> : <RegistroPage />}
        />
        <Route
          path="/bienvenida"
          element={
            !user          ? <Navigate to="/login" replace /> :
            perfilCompleto ? <Navigate to="/"      replace /> :
            <BienvenidaPage onPerfilGuardado={() => {}} />
          }
        />
        <Route
          path="/admin/*"
          element={
            !user          ? <Navigate to="/login"     replace /> :
            !perfilCompleto ? <Navigate to="/bienvenida" replace /> :
            <Admin />
          }
        />
        <Route
          path="/*"
          element={
            !user          ? <Navigate to="/login"      replace /> :
            !perfilCompleto ? <Navigate to="/bienvenida" replace /> :
            <App />
          }
        />
      </Routes>
    </Suspense>
    </AppErrorBoundary>
  )
}

// ── Loading screen ────────────────────────────────────────────────────────────
function PantallaCarga() {
  return (
    <div style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'linear-gradient(135deg, #1E40AF 0%, #2563EB 100%)',
    }}>
      <div style={{ textAlign: 'center', color: '#fff' }}>
        <div style={{
          width: 48, height: 48,
          border: '3px solid rgba(255,255,255,0.25)',
          borderTopColor: '#fff',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
          margin: '0 auto 16px',
        }} />
        <p style={{ fontSize: 14, opacity: 0.8, margin: 0 }}>Cargando DocenteOS…</p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  )
}

// ── Perfil sin leer (D2) ──────────────────────────────────────────────────────
// Pieza 2: si queda algo sin subir, no se sale sin que el docente lo confirme (D4)
async function salirDesdeErrorPerfil() {
  try {
    await cerrarSesion()
  } catch (error) {
    if (error?.name !== 'ErrorCierreConPendientes') return
    const lista = error.fallos.flatMap((f) => f.descripciones).map((d) => `• ${d}`).join('\n')
    if (window.confirm(`No se pudo subir a la nube:\n${lista}\n\n¿Salir sin guardar? Se borra de este equipo y no se puede deshacer.`)) {
      await cerrarSesion({ sinGuardar: true })
    }
  }
}

function PantallaErrorPerfil({ motivo = '', onReintentar }) {
  return (
    <div role="alert" style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      background: 'linear-gradient(135deg, #1E40AF 0%, #2563EB 100%)',
    }}>
      <div style={{ background: '#fff', borderRadius: 14, padding: '24px 28px', maxWidth: 440, textAlign: 'center' }}>
        <h1 style={{ fontSize: 20, margin: '0 0 8px', color: '#0f172a' }}>No se pudo leer tu perfil</h1>
        <p style={{ fontSize: 14, color: '#475569', margin: '0 0 6px' }}>
          Tus datos siguen guardados. Revisa la conexión y vuelve a intentarlo.
        </p>
        {motivo && <p style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 16px' }}>Detalle: {motivo}</p>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button type="button" onClick={onReintentar}
            style={{ padding: '8px 16px', borderRadius: 8, border: 0, background: '#2563EB', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>
            Reintentar
          </button>
          <button type="button" onClick={() => salirDesdeErrorPerfil()}
            style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, cursor: 'pointer' }}>
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Entry point ───────────────────────────────────────────────────────────────
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <DocenteOSRouter />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
