import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import {
  guardarCurso as guardarCursoFS,
  obtenerCursos,
  guardarHorariosSemanales,
  cambiarListaCurso,
  eliminarCurso as eliminarCursoFS,
  guardarPreferenciaUsuario,
  obtenerPreferenciaUsuario,
  obtenerRegistroCalificaciones,
} from "./firebase";
import { cerrarSesion, ErrorCierreConPendientes } from "./auth";
import { decisionesAntesDeSalir } from "./services/pendientesSesion.js";
import { resumenPendientes, suscribirPendientes } from "./services/pendientesLocales.js";
import { prepararPendientesAlEntrar, reintentarAlVolverConexion } from "./services/entradaPendientes.js";
import { resolverConflictoNota } from "./services/subidaPendientes.js";
import DialogoCierreSesion from "./components/DialogoCierreSesion.jsx";
import { useAuth } from "./context/AuthContext.jsx";
import AdminBar from "./components/AdminBar.jsx";
import SubscriptionBanner from "./components/SubscriptionBanner.jsx";
import { esUsuarioDocenteOS, cargoTieneModulo } from "./utils/permisos.js";
import { useLocation, useNavigate } from "react-router-dom";
import { enriquecerCursoInicial, aplicarRegistroACurso } from "./utils/cursoUtils.js";
import { cargarIndicadoresCursos } from "./services/cfCursoService.js";
import { conIdsEstudiantes } from "./utils/idEstudiante.js";
import { aplicarHorariosACursos } from "./utils/horarioSemanal.js";
import { aplicarListaACurso } from "./utils/horaExtra.js";
import { sincronizarCursoConGrupoAcademico, sincronizarCursosConGruposAcademicos } from "./services/gruposAcademicosService.js";
import { vigilarEscritura } from "./utils/vigilarEscritura.js";
import { SidebarGrupo, SidebarItem } from "./components/AppSidebar.jsx";
import Inicio from "./components/Inicio.jsx";
import Cursos from "./components/Cursos.jsx";
import DetalleCurso from "./components/DetalleCurso.jsx";
import HoraExtra from "./components/HoraExtra.jsx";
import AvisoClaseAhora from "./components/AvisoClaseAhora.jsx";
import CoachIA from "./components/CoachIA.jsx";
import AppErrorBoundary from "./components/AppErrorBoundary.jsx";
import PlanningGenerationStatus from "./components/PlanningGenerationStatus.jsx";

const PlanificacionPage       = lazy(() => import("./pages/PlanificacionPage"));
const InstrumentosPage        = lazy(() => import("./pages/InstrumentosPage"));
const RegistroPage            = lazy(() => import("./pages/RegistroCalificacionesPage"));
const BibliotecaPage          = lazy(() => import("./pages/BibliotecaPage"));
const LibroAbiertoPage        = lazy(() => import("./pages/LibroAbiertoPage"));
const CurricularPage          = lazy(() => import("./pages/CurricularPage"));
const RegistrosEducandoPage   = lazy(() => import("./pages/RegistrosEducandoPage"));
const CurriculumImportPage    = lazy(() => import("./pages/CurriculumImportPage"));
const CentroIAPage            = lazy(() => import("./pages/CentroIAPage"));
const SubscriptionPage        = lazy(() => import("./pages/SubscriptionPage"));
const AsistentePersonalPage   = lazy(() => import("./pages/AsistentePersonalPage"));
const ReportesPage            = lazy(() => import("./pages/ReportesPage"));
const ConfiguracionPage       = lazy(() => import("./pages/ConfiguracionPage"));
const EstudiantesPage         = lazy(() => import("./pages/EstudiantesPage"));
const ModoAulaPage            = lazy(() => import("./pages/ModoAulaPage"));
const BancoEvidenciasPage     = lazy(() => import("./pages/BancoEvidenciasPage"));
const EstudianteDetallePage   = lazy(() => import("./pages/EstudianteDetallePage"));
const DiagnosticoPage         = lazy(() => import("./pages/DiagnosticoPage"));

const CURSO_ACTIVO_KEY = "docenteos_curso_activo_id";
const PAGINAS_APP = new Set([
  "inicio",
  "modo-aula",
  "banco-evidencias",
  "cursos",
  "detalle-curso",
  "estudiantes",
  "detalle-estudiante",
  "planificacion",
  "instrumentos",
  "diagnostico",
  "mi-registro",
  "registro",
  "curricular",
  "libro-abierto",
  "biblioteca",
  "formatos-minerd",
  "registros-minerd",
  "reportes",
  "ia",
  "curriculo",
  "suscripcion",
  "asistente-personal",
  "configuracion",
]);

function leerCursoActivoId() {
  try { return localStorage.getItem(CURSO_ACTIVO_KEY) || null; }
  catch { return null; }
}

function guardarCursoActivoId(id) {
  try {
    if (id) localStorage.setItem(CURSO_ACTIVO_KEY, String(id));
    else localStorage.removeItem(CURSO_ACTIVO_KEY);
  } catch {
    // storage no disponible
  }
}

function normalizarCursoTexto(valor = "") {
  return String(valor || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function cursoTieneMatriculaReal(curso = {}) {
  return curso.matriculaOficial === true
    || curso.estudiantesFuente === "oficial"
    || curso.estudiantesFuente === "grupo_academico"
    || Boolean(curso.grupoAcademicoId);
}

function puntuarCursoFallback(curso = {}, indice = 0) {
  const texto = normalizarCursoTexto([curso.nivel, curso.grado, curso.nombre, curso.area].filter(Boolean).join(" "));
  let puntaje = 0;
  if (cursoTieneMatriculaReal(curso)) puntaje += 1000;
  if (!curso.esAutoGenerado && curso.estudiantesFuente !== "demo") puntaje += 120;
  if ((curso.estudiantesDetalle || []).length > 0) puntaje += 80;
  if (texto.includes("secundaria") || texto.includes("secundario")) puntaje += 20;
  if (texto.includes("1ro") || texto.includes("primero")) puntaje += 10;
  const ultimo = Date.parse(curso.ultimoAcceso || curso.fechaUltimoAcceso || curso.fechaActualizacion || "");
  if (Number.isFinite(ultimo)) puntaje += Math.min(50, Math.floor(ultimo / 100000000000));
  return puntaje - indice;
}

function resolverCursoActivoGlobal(cursos = [], cursoActivoId = null) {
  if (!Array.isArray(cursos) || cursos.length === 0) return null;
  const seleccionado = cursoActivoId
    ? cursos.find((curso) => String(curso.id) === String(cursoActivoId))
    : null;
  if (seleccionado) return seleccionado;
  return [...cursos]
    .map((curso, indice) => ({ curso, puntaje: puntuarCursoFallback(curso, indice) }))
    .sort((a, b) => b.puntaje - a.puntaje)[0]?.curso || cursos[0] || null;
}

export default function App() {
  return <AppInner />
}

function AppInner() {
  const { formulario, user, rol } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Derive current page from URL — no state needed
  const pagina = pathname.replace(/^\//, '') || 'inicio'
  const navegar = useCallback((id, options = {}) => {
    navigate('/' + (id === 'inicio' ? '' : id), options);
  }, [navigate]);

  const esDocenteOS = esUsuarioDocenteOS(user?.email)
  const esAdmin = esDocenteOS

  const [cerrando,    setCerrando]    = useState(false)
  const [errorCierre, setErrorCierre] = useState('')

  // Pieza 2: «Cerrar sesión» sube lo pendiente antes de salir. Si algo no sube, no se
  // borra nada, la sesión sigue y se enseña la lista (Reintentar / Salir sin guardar, D4).
  const [dialogoCierre, setDialogoCierre] = useState(null)
  const handleCerrarSesion = async ({ decidido = false, omitir = [], sinGuardar = false } = {}) => {
    setErrorCierre('')
    if (!decidido) {
      const decisiones = decisionesAntesDeSalir()
      if (decisiones.length) { setDialogoCierre({ tipo: 'decision', decisiones }); return }
    }
    setDialogoCierre({ tipo: 'subiendo', omitir })
    setCerrando(true)
    try {
      await cerrarSesion({ omitir, sinGuardar })
    } catch (error) {
      setCerrando(false)
      if (error instanceof ErrorCierreConPendientes) {
        setDialogoCierre({ tipo: 'fallos', fallos: error.fallos, omitir })
        return
      }
      setDialogoCierre(null)
      setErrorCierre('No fue posible cerrar sesión. Intente nuevamente.')
    }
  }

  // Pieza 1: aviso persistente de lo que no está en la nube, y reintento al volver la conexión
  const [pendientesNube, setPendientesNube] = useState(() => resumenPendientes(user?.uid))
  useEffect(() => {
    const actualizar = () => setPendientesNube(resumenPendientes(user?.uid))
    actualizar()
    return suscribirPendientes(actualizar)
  }, [user?.uid])
  useEffect(() => {
    if (!user?.uid) return undefined
    const alVolver = () => { reintentarAlVolverConexion(user.uid)?.catch((e) => console.error('[Pendientes] reintento:', e)) }
    window.addEventListener('online', alVolver)
    return () => window.removeEventListener('online', alVolver)
  }, [user?.uid])

  useEffect(() => {
    if (!PAGINAS_APP.has(pagina)) {
      navegar("inicio", { replace: true });
    }
  }, [pagina, navegar]);

  // Derivados del perfil para sidebar y topbar
  const nombreDocente   = formulario.nombreDocente || ''
  const primerNombre    = nombreDocente.split(' ')[0] || 'Docente'
  const inicialesAvatar = nombreDocente.trim()
    ? nombreDocente.trim().split(/\s+/).slice(0, 2).map(p => p[0].toUpperCase()).join('')
    : 'DO'

  const [planificacionPreCargada, setPlanificacionPreCargada] = useState(null);
  const [accionIAActiva, setAccionIAActiva] = useState(null);
  const [cursosLoaded, setCursosLoaded] = useState(false);
  const [cursos, setCursos] = useState(() => {
    try {
      const guardados = localStorage.getItem("docenteos_cursos_v2");
      if (!guardados) return [];
      const parseados = JSON.parse(guardados);
      return Array.isArray(parseados)
        ? parseados.map((curso, indice) => enriquecerCursoInicial(curso, indice))
        : [];
    } catch {
      return [];
    }
  });
  const [cursoSeleccionadoId, setCursoSeleccionadoId] = useState(() => leerCursoActivoId());
  const [aperturaAula, setAperturaAula] = useState(0);
  const [cursoAEditar, setCursoAEditar] = useState(null);
  const [tabDetalleInicial, setTabDetalleInicial] = useState("Resumen");
  const [detalleEstudianteTab, setDetalleEstudianteTab] = useState("Resumen");
  const [estudianteDetalle, setEstudianteDetalle] = useState(null);
  const [navegacionLista, setNavegacionLista] = useState(false);
  const inicializoNavegacion = useRef(false);

  const seleccionarCursoActivo = useCallback((cursoOrId) => {
    const curso = typeof cursoOrId === "object" && cursoOrId
      ? cursoOrId
      : cursos.find((item) => String(item.id) === String(cursoOrId));
    if (!curso?.id) return null;
    setCursoSeleccionadoId(curso.id);
    guardarCursoActivoId(curso.id);
    return curso;
  }, [cursos]);

  const abrirDetalleCurso = (cursoOrId) => {
    const curso = seleccionarCursoActivo(cursoOrId);
    if (!curso) return;
    const fechaAcceso = new Date().toISOString();
    setCursos((prev) => prev.map((item) => (item.id === curso.id ? { ...item, ultimoAcceso: fechaAcceso } : item)));
    setTabDetalleInicial("Resumen");
    navegar("detalle-curso");
  };

  const solicitarEdicionCurso = (curso) => {
    setCursoAEditar(curso);
    navegar("cursos");
  };

  // E1b: si el curso no llega a la nube, el docente lo ve (antes solo console.error).
  // No hay reintento automático: al recargar, la lista de Firestore reemplaza la
  // local (E1c). Sin conexión setDoc queda pendiente y no llega aquí (ver E1c).
  const avisarCursoNoGuardado = (curso, error) => {
    console.error("[App] No se guardó el curso en la nube:", curso?.id, error);
    setErrorCarga(`No se guardó en la nube el curso ${curso?.nombre || ""}. Ve a Cursos, pulsa «Editar curso» y luego «Guardar curso» antes de recargar la página, o se perderá.`);
  };

  // E1b2: sin conexión, el guardado queda pendiente sin fallar. Aviso a los ~10 s,
  // que se quita solo al confirmarse, y pregunta del navegador al cerrar/recargar.
  const vigilarGuardadoCurso = (curso, promesa) => {
    const aviso = `Sin conexión: el curso ${curso?.nombre || ""} todavía no está en la nube. No cierres ni recargues la página hasta que vuelva la conexión.`;
    return vigilarEscritura(promesa, {
      alEmpezar: () => setEscriturasCursoPendientes((n) => n + 1),
      alTardar: () => setErrorCarga(aviso),
      alTerminar: ({ tardo }) => {
        setEscriturasCursoPendientes((n) => Math.max(0, n - 1));
        if (tardo) setErrorCarga((actual) => (actual === aviso ? null : actual));
      },
    });
  };

  const crearCurso = (cursoNuevo) => {
    // ID permanente para cada estudiante que aún no lo tenga (regla única)
    const nuevoCurso = conIdsEstudiantes(cursoNuevo);
    setCursos((prev) => [nuevoCurso, ...prev]);
    if (!cursoSeleccionadoId) {
      setCursoSeleccionadoId(nuevoCurso.id);
      guardarCursoActivoId(nuevoCurso.id);
    }
    vigilarGuardadoCurso(nuevoCurso, sincronizarCursoConGrupoAcademico(nuevoCurso, { onErrorNube: setErrorCarga })
      .then((cursoSync) => {
        setCursos((prev) => prev.map((curso) => curso.id === cursoSync.id ? enriquecerCursoInicial(cursoSync) : curso));
        return guardarCursoFS(cursoSync);
      })
      .catch((err) => {
        console.error("[App] Error al sincronizar/guardar curso:", err);
        return guardarCursoFS(nuevoCurso).catch((error) => avisarCursoNoGuardado(nuevoCurso, error));
      }));
  };

  const abrirHorarioCurso = (cursoId) => {
    seleccionarCursoActivo(cursoId);
    setTabDetalleInicial("Horario");
    navegar("detalle-curso");
  };

  // Horario por selección: primero Firestore; si falla, la cuadrícula muestra el error
  const guardarHorarios = async (lista) => {
    await guardarHorariosSemanales(lista);
    setCursos((prev) => aplicarHorariosACursos(prev, lista));
  };

  // Hora extra y clases dadas (Modo Aula): una sola lista del curso, nada más
  const guardarListaCurso = async (cursoId, campo, cambio) => {
    await cambiarListaCurso(cursoId, campo, cambio);
    setCursos((prev) => aplicarListaACurso(prev, cursoId, campo, cambio));
  };

  // El Modo Aula elige su plan y su clase al abrir: con otro curso se vuelve a abrir
  const abrirAulaDeCurso = (cursoId) => {
    if (seleccionarCursoActivo(cursoId)) setAperturaAula((n) => n + 1);
  };

  const actualizarCurso = (cursoRecibido) => {
    // ID permanente para cada estudiante que aún no lo tenga (regla única)
    const cursoActualizado = conIdsEstudiantes(cursoRecibido);
    setCursos((prev) => prev.map((curso) => (curso.id === cursoActualizado.id ? cursoActualizado : curso)));
    if (cursoSeleccionadoId === cursoActualizado.id) {
      setCursoSeleccionadoId(cursoActualizado.id);
    }
    vigilarGuardadoCurso(cursoActualizado, sincronizarCursoConGrupoAcademico(cursoActualizado, { onErrorNube: setErrorCarga })
      .then((cursoSync) => {
        setCursos((prev) => prev.map((curso) => curso.id === cursoSync.id ? enriquecerCursoInicial(cursoSync) : curso));
        return guardarCursoFS(cursoSync);
      })
      .catch((err) => {
        console.error("[App] Error al sincronizar/actualizar curso:", err);
        return guardarCursoFS(cursoActualizado).catch((error) => avisarCursoNoGuardado(cursoActualizado, error));
      }));
  };

  const eliminarCurso = (idCurso) => {
    setCursos((prev) => prev.filter((curso) => curso.id !== idCurso));
    if (cursoSeleccionadoId === idCurso) {
      navegar("cursos");
      setCursoSeleccionadoId(null);
      guardarCursoActivoId(null);
    }
    eliminarCursoFS(idCurso).catch((err) => console.error("[App] Error al eliminar curso:", err));
  };

  const abrirDetalleEstudiante = (estudiante) => {
    if (!estudiante) return;
    if (estudiante.cursoId) seleccionarCursoActivo(estudiante.cursoId);
    setEstudianteDetalle(estudiante);
    navegar("detalle-estudiante");
  };

  // Cédula opcional: se guarda en el estudiante de su curso (estudiantesDetalle, merge)
  const guardarCedulaEstudiante = (estudiante, cedula) => {
    const curso = cursos.find((c) => String(c.id) === String(estudiante?.cursoId));
    if (!curso?.estudiantesDetalle?.length) {
      throw new Error("Este curso aún usa estudiantes de ejemplo: agrega la lista real del curso para guardar la cédula.");
    }
    const lista = conIdsEstudiantes(curso).estudiantesDetalle;
    const indice = lista.findIndex((e) => String(e?.id) === String(estudiante.id));
    if (indice < 0) throw new Error("No encontré a este estudiante en la lista de su curso.");
    actualizarCurso({ ...curso, estudiantesDetalle: lista.map((e, i) => (i === indice ? { ...e, cedula } : e)) });
    setEstudianteDetalle((prev) => (prev ? { ...prev, cedula } : prev));
  };

  const volverAEstudiantes = () => {
    navegar("estudiantes");
  };

  const cursoSeleccionado =
    cursos.find((curso) => curso.id === cursoSeleccionadoId) || null;
  const cursoRegistro = resolverCursoActivoGlobal(cursos, cursoSeleccionadoId);

  // Promedio de las tarjetas = C.F. con el mismo cálculo que Mi Registro (cfDelRegistro)
  const sincronizarCursosConRegistros = useCallback(async (listaCursos) => {
    const datosCF = await cargarIndicadoresCursos(listaCursos);
    return Promise.all(
      listaCursos.map(async (curso) => {
        try {
          const resultado = await obtenerRegistroCalificaciones(curso.id);
          return aplicarRegistroACurso(curso, resultado.data, datosCF[String(curso.id)]);
        } catch (err) {
          console.error("[App] Error al sincronizar curso con registro:", err);
          return aplicarRegistroACurso(curso, null, { error: err?.message || "no se pudo leer el registro" });
        }
      })
    );
  }, []);

  useEffect(() => {
    let activo = true;
    const cargarNavegacion = async () => {
      try {
        const preferencia = await obtenerPreferenciaUsuario("navegacion");
        if (!activo) return;

        const parsearNavegacion = (data) => {
          if (!data || typeof data !== "object") return null;
          return {
            pagina: typeof data.pagina === "string" ? data.pagina : "inicio",
            detalleEstudianteTab: typeof data.detalleEstudianteTab === "string" ? data.detalleEstudianteTab : "Resumen",
            estudianteDetalle: data.estudianteDetalle && typeof data.estudianteDetalle === "object"
              ? data.estudianteDetalle
              : null,
          };
        };

        const restaurarPagina = (datos) => {
          if (!datos?.pagina || datos.pagina === 'inicio') return;
          // Only redirect if on root — deep links take priority
          const rutaActual = window.location.pathname || "/";
          if (rutaActual === '/' || rutaActual === '') {
            navegar(datos.pagina);
          }
        };
        const remoto = parsearNavegacion(preferencia?.data);
        if (remoto) {
          restaurarPagina(remoto);
          setDetalleEstudianteTab(remoto.detalleEstudianteTab);
          setEstudianteDetalle(remoto.estudianteDetalle);
        } else {
          try {
            const guardada = localStorage.getItem("docenteos_navegacion");
            const local = guardada ? parsearNavegacion(JSON.parse(guardada)) : null;
            if (local) {
              restaurarPagina(local);
              setDetalleEstudianteTab(local.detalleEstudianteTab);
              setEstudianteDetalle(local.estudianteDetalle);
            }
          } catch {
            // Sin datos previos locales.
          }
        }
      } catch {
        // Mantener estado por defecto.
      } finally {
        if (activo) {
          inicializoNavegacion.current = true;
          setNavegacionLista(true);
        }
      }
    };

    cargarNavegacion();
    return () => {
      activo = false;
    };
  }, [user?.uid, navegar]);

  const [errorCarga, setErrorCarga] = useState(null);
  const [escriturasCursoPendientes, setEscriturasCursoPendientes] = useState(0);
  const hayEscriturasCursoPendientes = escriturasCursoPendientes > 0;

  // E1b2: mientras haya guardados de curso sin confirmar, el navegador pregunta
  // antes de cerrar o recargar. Se quita al llegar a 0.
  useEffect(() => {
    if (!hayEscriturasCursoPendientes) return undefined;
    const preguntar = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", preguntar);
    return () => window.removeEventListener("beforeunload", preguntar);
  }, [hayEscriturasCursoPendientes]);

  // Cargar cursos desde Firestore al montar
  useEffect(() => {
    let activo = true;
    const cargar = async () => {
      try {
        const resultado = await obtenerCursos();
        if (!activo) return;
        // Pieza 1: con los cursos leídos, clasificar lo viejo (D3) y reintentar lo pendiente
        prepararPendientesAlEntrar({ uid: user?.uid, lecturaCursos: resultado })
          .catch((e) => console.error("[Pendientes] al entrar:", e));
        if (resultado.success && resultado.data.length > 0) {
          const base = resultado.data.map((c, i) => enriquecerCursoInicial(c, i));
          const conGrupo = await sincronizarCursosConGruposAcademicos(base, { onErrorNube: setErrorCarga });
          const enriquecidos = await sincronizarCursosConRegistros(conGrupo.map((c, i) => enriquecerCursoInicial(c, i)));
          if (!activo) return;
          setCursos(enriquecidos);
          localStorage.setItem("docenteos_cursos_v2", JSON.stringify(enriquecidos));
        }
      } catch (err) {
        console.error("[App] Error al cargar cursos:", err);
        if (activo) setErrorCarga("No fue posible sincronizar con el servidor. Estás viendo la última versión guardada en tu dispositivo.");
      } finally {
        if (activo) setCursosLoaded(true);
      }
    };
    cargar();
    return () => { activo = false; };
  }, [sincronizarCursosConRegistros, user?.uid]);

  // Cache local de cursos (solo después de cargar de Firestore para no sobrescribir)
  useEffect(() => {
    if (cursosLoaded) {
      localStorage.setItem("docenteos_cursos_v2", JSON.stringify(cursos));
    }
  }, [cursos, cursosLoaded]);

  useEffect(() => {
    if (!cursosLoaded || !cursos.length) return;
    const activoActual = cursoSeleccionadoId
      ? cursos.find((curso) => String(curso.id) === String(cursoSeleccionadoId))
      : null;
    if (activoActual) {
      guardarCursoActivoId(activoActual.id);
      return;
    }
    const fallback = resolverCursoActivoGlobal(cursos, null);
    if (fallback?.id) {
      setCursoSeleccionadoId(fallback.id);
      guardarCursoActivoId(fallback.id);
    }
  }, [cursos, cursosLoaded, cursoSeleccionadoId]);

  useEffect(() => {
    if (pagina === "detalle-estudiante" && !estudianteDetalle) {
      navegar("estudiantes");
    }
  }, [pagina, estudianteDetalle, navegar]);

  useEffect(() => {
    if (!inicializoNavegacion.current || !navegacionLista) return;
    const payload = {
      pagina,
      estudianteDetalle: pagina === "detalle-estudiante" ? estudianteDetalle : null,
      detalleEstudianteTab: pagina === "detalle-estudiante" ? detalleEstudianteTab : "Resumen",
    };

    localStorage.setItem("docenteos_navegacion", JSON.stringify(payload));
    guardarPreferenciaUsuario({ clave: "navegacion", valor: payload }).catch((err) => {
      console.error("[App] Error al guardar navegación:", err);
    });
  }, [pagina, estudianteDetalle, detalleEstudianteTab, navegacionLista]);

  const [seccionIA,        setSeccionIA]        = useState("bienvenida");
  const [grupoExpandido,   setGrupoExpandido]   = useState(() => {
    if (["modo-aula","banco-evidencias","cursos","detalle-curso","planificacion","diagnostico","instrumentos","mi-registro","registro","libro-abierto","biblioteca","curricular","formatos-minerd","registros-minerd","reportes"].includes(pagina)) return "docencia";
    if (["estudiantes","detalle-estudiante"].includes(pagina)) return "estudiantes";
    if (pagina === "ia" || pagina === "curriculo") return "inteligencia";
    if (["suscripcion","configuracion","asistente-personal"].includes(pagina)) return "configuracion";
    return "inicio";
  });
  const [menuAbierto,      setMenuAbierto]       = useState(false);

  const cerrarMenu = () => setMenuAbierto(false);

  // Determina qué grupo sidebar debe estar abierto según la página activa
  const grupoDePageID = useCallback((id) => {
    if (id === "inicio")                                        return "inicio";
    if (["modo-aula","banco-evidencias","cursos","detalle-curso","planificacion","diagnostico","instrumentos","mi-registro","registro","libro-abierto","biblioteca","curricular","formatos-minerd","registros-minerd","reportes"].includes(id)) return "docencia";
    if (["estudiantes","detalle-estudiante"].includes(id))      return "estudiantes";
    if (id === "ia" || id === "curriculo")                      return "inteligencia";
    if (id === "suscripcion" || id === "configuracion")         return "configuracion";
    return grupoExpandido;
  }, [grupoExpandido]);

  // Secciones del módulo Inteligencia que mapean a CentroIAPage
  const IA_SECCIONES = [
    { id: "laboratorio",  icon: "🤖", label: "Asistente IA"            },
    { id: "planificar",   icon: "📋", label: "Planificación Inteligente"},
    { id: "prompts",      icon: "📚", label: "Biblioteca Inteligente"   },
    { id: "materiales",   icon: "🛠️", label: "Generador de Recursos"    },
    { id: "mi-ia",        icon: "✨", label: "Mi IA"                   },
    { id: "academia",     icon: "🎓", label: "Academia"                 },
    { id: "personal",     icon: "🧠", label: "Entrenar mi IA"          },
  ];

  const refrescarCursosDesdeRegistros = useCallback(() => {
    if (!cursosLoaded || !cursos.length) return;

    sincronizarCursosConGruposAcademicos(cursos, { onErrorNube: setErrorCarga })
      .then((conGrupo) => sincronizarCursosConRegistros(conGrupo))
      .then((sincronizados) => setCursos(sincronizados.map((curso, indice) => enriquecerCursoInicial(curso, indice))))
      .catch((err) => console.error("[App] Error al refrescar cursos desde registros:", err));
  }, [cursos, cursosLoaded, sincronizarCursosConRegistros]);

  const irA = (id, options = {}) => {
    if (options?.accionIA) {
      setAccionIAActiva(options.accionIA);
    }
    if (["inicio", "cursos", "estudiantes", "banco-evidencias"].includes(id)) {
      refrescarCursosDesdeRegistros();
    }
    navegar(id, options);
    setGrupoExpandido(grupoDePageID(id));
    cerrarMenu();
  };

  useEffect(() => {
    const manejarNavegacionGlobal = (event) => {
      const destino = event?.detail;
      if (typeof destino === "string" && PAGINAS_APP.has(destino)) {
        navegar(destino);
        setGrupoExpandido(grupoDePageID(destino));
        cerrarMenu();
      }
    };
    window.addEventListener("irA", manejarNavegacionGlobal);
    return () => window.removeEventListener("irA", manejarNavegacionGlobal);
  }, [grupoDePageID, navegar]);

  const irASeccionIA = (seccionId) => {
    setSeccionIA(seccionId);
    navegar("ia");
    setGrupoExpandido("inteligencia");
    cerrarMenu();
  };

  const irAdmin = (seccion) => {
    navigate(`/admin${seccion ? `/${seccion}` : ''}`)
  }

  const abrirPlanificacionDesdeHistorial = (item) => {
    setPlanificacionPreCargada({ contenido: item.contenido, accion: "abrir" });
    navegar("planificacion");
    cerrarMenu();
  };

  const duplicarPlanificacionDesdeHistorial = (item) => {
    setPlanificacionPreCargada({ contenido: item.contenido, accion: "duplicar" });
    navegar("planificacion");
    cerrarMenu();
  };

  return (
    <div className={`app${esAdmin ? ' has-adminbar' : ''}`}>
      {/* Barra de administración (solo @docenteos.com) */}
      <AdminBar onIrAdmin={irAdmin} esAdmin={esAdmin} />

      {/* Overlay mobile */}
      {menuAbierto && (
        <div className="sidebar-overlay" onClick={cerrarMenu} />
      )}

      <aside className={`sidebar${menuAbierto ? " open" : ""}`}>
        {/* Brand */}
        <div className="sidebar-header">
          <div className="brand">
            🎓 <span>Docente<span>OS</span></span>
          </div>
        </div>

        {/* Nav */}
        <nav>

          {/* ── 1. INICIO ─────────────────────────────────────────── */}
          <SidebarGrupo
            label="Inicio"
            abierto={grupoExpandido === "inicio"}
            onToggle={() => { irA("inicio"); }}
            activo={grupoExpandido === "inicio"}
          >
            <SidebarItem id="inicio" label="🏠 Inicio" pagina={pagina} onClick={() => irA("inicio")} />
          </SidebarGrupo>

          {/* ── 2. DOCENCIA ───────────────────────────────────────── */}
          <SidebarGrupo
            label="Docencia"
            abierto={grupoExpandido === "docencia"}
            onToggle={() => setGrupoExpandido(g => g === "docencia" ? "inicio" : "docencia")}
            activo={grupoDePageID(pagina) === "docencia"}
          >
            <SidebarItem id="modo-aula"              label="🏫 Modo Aula"          pagina={pagina} onClick={() => irA("modo-aula")} />
            {cargoTieneModulo(rol, "cursos")       && <SidebarItem id="cursos"        label="📘 Cursos"            pagina={pagina} onClick={() => irA("cursos")} />}
            <SidebarItem id="planificacion"          label="📝 Planificación"     pagina={pagina} onClick={() => irA("planificacion")} />
            <SidebarItem id="diagnostico"            label="🧭 Evaluación diagnóstica" pagina={pagina} onClick={() => irA("diagnostico")} />
            {cargoTieneModulo(rol, "instrumentos") && <SidebarItem id="instrumentos"  label="📋 Instrumentos"      pagina={pagina} onClick={() => irA("instrumentos")} />}
            <SidebarItem id="mi-registro"            label="📓 Mi Registro"       pagina={pagina} onClick={() => irA("mi-registro")} />
            <SidebarItem id="banco-evidencias"       label="📸 Banco de Evidencias" pagina={pagina} onClick={() => irA("banco-evidencias")} />
            <SidebarItem id="libro-abierto"          label="📚 Libro Abierto"     pagina={pagina} onClick={() => irA("libro-abierto")} />
            <SidebarItem id="curricular"             label="📖 Diseño Curricular" pagina={pagina} onClick={() => irA("curricular")} />
            <SidebarItem id="formatos-minerd"        label="📒 Registro del MINERD" pagina={pagina} onClick={() => irA("formatos-minerd")} />
            <SidebarItem id="biblioteca"             label="🗂️ Biblioteca General" pagina={pagina} onClick={() => irA("biblioteca")} />
            <SidebarItem id="reportes"               label="📊 Reportes"          pagina={pagina} onClick={() => irA("reportes")} />
          </SidebarGrupo>

          {/* ── 3. ESTUDIANTES ────────────────────────────────────── */}
          <SidebarGrupo
            label="Estudiantes"
            abierto={grupoExpandido === "estudiantes"}
            onToggle={() => setGrupoExpandido(g => g === "estudiantes" ? "inicio" : "estudiantes")}
            activo={grupoDePageID(pagina) === "estudiantes"}
          >
            <SidebarItem id="estudiantes" label="👥 Estudiantes" pagina={pagina} onClick={() => irA("estudiantes")} />
          </SidebarGrupo>

          {/* ── 4. INTELIGENCIA (solo @docenteos.com) ─────────────── */}
          {esDocenteOS && (
            <SidebarGrupo
              label="Inteligencia"
              abierto={grupoExpandido === "inteligencia"}
              onToggle={() => setGrupoExpandido(g => g === "inteligencia" ? "inicio" : "inteligencia")}
              activo={grupoDePageID(pagina) === "inteligencia"}
            >
              {IA_SECCIONES.map((s) => (
                <button
                  key={s.id}
                  className={`ia-sub-btn${pagina === "ia" && seccionIA === s.id ? " active" : ""}`}
                  onClick={() => irASeccionIA(s.id)}
                >
                  <span className="ia-sub-icon">{s.icon}</span>
                  <span>{s.label}</span>
                </button>
              ))}
              {esDocenteOS && (
                <SidebarItem id="curriculo" label="📖 Currículo" pagina={pagina} onClick={() => irA("curriculo")} />
              )}
            </SidebarGrupo>
          )}

          {/* ── 5. ADMINISTRACIÓN (solo @docenteos.com via AdminBar) ─ */}
          {esDocenteOS && (
            <SidebarGrupo
              label="Administración"
              abierto={grupoExpandido === "admin"}
              onToggle={() => setGrupoExpandido(g => g === "admin" ? "inicio" : "admin")}
              activo={false}
            >
              {[
                ["usuarios",        "👤 Usuarios"],
                ["centros",         "🏫 Centros"],
                ["curriculo",       "📖 Currículo"],
                ["monitor-fuentes", "🌐 Monitor MINERD"],
                ["prompts",         "💬 Prompts IA"],
                ["agentes",         "🤖 Agentes"],
                ["topics",          "📌 Topics"],
                ["insights",        "💡 Insights"],
                ["firebase",        "🔥 Firebase"],
                ["configuracion",   "⚙️ Config Admin"],
              ].map(([sec, label]) => (
                <button key={sec} className="ia-sub-btn" onClick={() => irAdmin(sec)}>
                  <span>{label}</span>
                </button>
              ))}
            </SidebarGrupo>
          )}

          {/* ── 6. CONFIGURACIÓN ─────────────────────────────────── */}
          <SidebarGrupo
            label="Configuración"
            abierto={grupoExpandido === "configuracion"}
            onToggle={() => setGrupoExpandido(g => g === "configuracion" ? "inicio" : "configuracion")}
            activo={grupoDePageID(pagina) === "configuracion"}
          >
            <SidebarItem id="asistente-personal" label="🤖 Asistente Personal" pagina={pagina} onClick={() => irA("asistente-personal")} />
            <SidebarItem id="suscripcion"  label="💳 Mi Suscripción"  pagina={pagina} onClick={() => irA("suscripcion")} />
            <SidebarItem id="configuracion" label="⚙️ Preferencias"   pagina={pagina} onClick={() => irA("configuracion")} />
          </SidebarGrupo>

        </nav>

        {/* Footer */}
        <div className="sidebar-bottom">
          <div className="profile">
            <div className="avatar">{inicialesAvatar}</div>
            <div>
              <strong>{primerNombre}</strong>
              <p>{formulario.nivel ? `Docente · ${formulario.nivel}` : 'Docente'}</p>
            </div>
          </div>
          <button
            className="sidebar-logout-btn"
            onClick={handleCerrarSesion}
            disabled={cerrando}
            aria-label="Cerrar sesión"
          >
            <span aria-hidden="true">🚪</span>
            {cerrando ? 'Cerrando sesión…' : 'Cerrar sesión'}
          </button>
          {errorCierre && (
            <p className="sidebar-logout-error" role="alert">{errorCierre}</p>
          )}
          <DialogoCierreSesion
            dialogo={dialogoCierre}
            onCerrar={() => setDialogoCierre(null)}
            onSalir={handleCerrarSesion}
            onConfirmarSinGuardar={(fallos) => setDialogoCierre({ tipo: 'confirmar', fallos })}
          />
        </div>
      </aside>

      <main className="main">
        <header className={`topbar${pagina === "modo-aula" ? " topbar-modo-aula" : ""}`}>
          {pagina === "modo-aula" ? (
            <>
              <div className="modo-aula-top-title">
                <button
                  className="hamburger"
                  onClick={() => setMenuAbierto((v) => !v)}
                  aria-label="Abrir menú"
                >
                  ☰
                </button>
                <div className="modo-aula-top-icon">🏫</div>
                <div>
                  <h1>Modo Aula</h1>
                  <p>Todo lo que necesitas para tu clase, en un solo lugar</p>
                </div>
              </div>
              <div className="modo-aula-top-actions">
                <button type="button" className="modo-aula-course-chip">
                  🎓 {cursoRegistro?.grado || formulario?.nivel || "Curso activo"}
                </button>
                <button type="button" className="modo-aula-bell" aria-label="Notificaciones">
                  🔔 <span>3</span>
                </button>
                <button type="button" className="modo-aula-exit" onClick={() => irA("inicio")}>
                  Salir del aula
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                className="hamburger"
                onClick={() => setMenuAbierto((v) => !v)}
                aria-label="Abrir menú"
              >
                ☰
              </button>
              <div className="user">
                <div className="avatar small">{inicialesAvatar}</div>
                <strong>{primerNombre}</strong>
              </div>
            </>
          )}
        </header>

        <SubscriptionBanner />
        {pendientesNube.total > 0 && (
          <div className="app-error-banner" role="status">
            <span>
              ⚠️ {[
                pendientesNube.evidencias ? `${pendientesNube.evidencias} evidencia${pendientesNube.evidencias === 1 ? "" : "s"}` : "",
                pendientesNube.notas ? `${pendientesNube.notas} nota${pendientesNube.notas === 1 ? "" : "s"}` : "",
                pendientesNube.total - pendientesNube.evidencias - pendientesNube.notas > 0 ? `${pendientesNube.total - pendientesNube.evidencias - pendientesNube.notas} dato(s) más` : "",
              ].filter(Boolean).join(" y ")} no {pendientesNube.total === 1 ? "está" : "están"} en la nube; se reintentará al volver la conexión. No cierres sesión sin conexión.
              <details>
                <summary>Ver cuáles</summary>
                <ul>{pendientesNube.lista.map((d, i) => <li key={i}>{d}</li>)}</ul>
              </details>
              {/* PR b: la nube tiene una nota más nueva que la de este equipo: elige el docente */}
              {pendientesNube.conflictos.map((p) => (
                <div key={p.clave} className="app-conflicto-nota" data-conflicto={p.id} style={{ marginTop: 8 }}>
                  <strong>{p.descripcion}</strong>
                  <div>La nube tiene <b>{String(p.conflicto?.nube?.valorObtenido ?? "") || "vacía"}</b>, cambiada después de tu edición; este equipo tiene <b>{String(p.conflicto?.local?.valorObtenido ?? "") || "vacía"}</b>. ¿Cuál se queda?</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                    <button type="button" onClick={() => resolverConflictoNota(p, "nube").catch((e) => setErrorCarga(`No se pudo resolver: ${e.message}`))}>
                      Quedarme con la de la nube ({String(p.conflicto?.nube?.valorObtenido ?? "") || "vacía"})
                    </button>
                    <button type="button" onClick={() => resolverConflictoNota(p, "local").catch((e) => setErrorCarga(`No se pudo guardar la tuya: ${e.message}`))}>
                      Usar la de este equipo ({String(p.conflicto?.local?.valorObtenido ?? "") || "vacía"})
                    </button>
                  </div>
                </div>
              ))}
            </span>
          </div>
        )}
        {errorCarga && (
          <div className="app-error-banner" role="alert">
            <span>⚠️ {errorCarga}</span>
            <button type="button" onClick={() => setErrorCarga(null)}>×</button>
          </div>
        )}
        <section className={`content${pagina === "modo-aula" ? " content-modo-aula" : ""}`}>
          <AppErrorBoundary
            resetKey={pathname}
            autoReloadOnChunkError
            onGoHome={() => navegar("inicio", { replace: true })}
          >
          <Suspense fallback={<div className="card">Cargando módulo...</div>}>
          {pagina === "inicio" && navegacionLista && (
            <Inicio
              cursos={cursos}
              onNuevaPlanificacion={() => { setPlanificacionPreCargada(null); navegar("planificacion"); }}
              onIrA={(destino) => navegar(destino)}
              onIrASeccionIA={irASeccionIA}
              onAbrirCurso={(cursoId) => {
                const curso = cursos.find((item) => item.id === cursoId);
                if (curso) abrirDetalleCurso(curso);
              }}
              onAbrirHistorial={abrirPlanificacionDesdeHistorial}
              onDuplicarHistorial={duplicarPlanificacionDesdeHistorial}
            />
          )}
          {pagina === "inicio" && !navegacionLista && (
            <div className="card">Preparando tu navegación...</div>
          )}
          {pagina === "modo-aula" && (
            <AvisoClaseAhora
              cursos={cursos}
              cursoActivo={cursoRegistro}
              onCambiar={abrirAulaDeCurso}
            />
          )}
          {pagina === "modo-aula" && (
            <HoraExtra
              cursos={cursos}
              cursoActivo={cursoRegistro}
              onGuardarLista={guardarListaCurso}
              onAbrirCurso={abrirAulaDeCurso}
            />
          )}
          {pagina === "modo-aula" && (
            <ModoAulaPage
              key={`aula-${aperturaAula}`}
              onClaseDada={(cursoId, cambio) => guardarListaCurso(cursoId, "clasesDadas", cambio)}
              onReabrir={abrirAulaDeCurso}
              cursos={cursos}
              cursoActivo={cursoRegistro}
              perfil={formulario}
              onIrA={(destino) => navegar(destino)}
              onVerPlanCompleto={(plan) => {
                abrirPlanificacionDesdeHistorial(plan);
                navegar("planificacion");
              }}
            />
          )}
          {pagina === "banco-evidencias" && (
            <BancoEvidenciasPage
              cursos={cursos}
              cursoActivo={cursoRegistro}
              onIrA={(destino) => navegar(destino)}
              onAbrirPerfil={abrirDetalleEstudiante}
            />
          )}
          {pagina === "planificacion" && (
            <PlanificacionPage
              planificacionPreCargada={planificacionPreCargada}
              onConsumirPreCargada={() => setPlanificacionPreCargada(null)}
              accionIAActiva={accionIAActiva}
              onConsumirAccionIA={() => setAccionIAActiva(null)}
              onIrA={navegar}
            />
          )}
          {pagina === "diagnostico" && (
            <DiagnosticoPage
              cursos={cursos}
              cursoActivo={cursoRegistro}
              perfil={formulario}
              onIrA={(destino) => navegar(destino)}
              onCrearPlanificacion={({ curso, anoEscolar, observaciones, prioritarias }) => {
                const prioridades = prioritarias.map((item) => item.aprendizaje);
                setPlanificacionPreCargada({
                  accion: "duplicar",
                  contenido: {
                    metadatos: {
                      grado: curso?.grado || "",
                      seccion: curso?.seccion || "",
                      area: curso?.area || "",
                      tema: prioridades.length ? `Nivelación inicial: ${prioridades[0]}` : "Nivelación de aprendizajes de entrada",
                      tipoPlanificacion: "Plan de clase",
                      periodo: `Inicio ${anoEscolar}`,
                      competenciaSeleccionada: prioridades.join(" · "),
                      situacionAprendizaje: `Planificación basada en evaluación diagnóstica. Prioridades: ${prioridades.join("; ")}.${observaciones ? ` Observaciones: ${observaciones}` : ""}`,
                    },
                  },
                });
                navegar("planificacion");
              }}
            />
          )}
          {pagina === "cursos" && (
            <Cursos
              cursos={cursos}
              onVerCurso={abrirDetalleCurso}
              onGuardarHorarios={guardarHorarios}
              onCrearCurso={crearCurso}
              onActualizarCurso={actualizarCurso}
              onEliminarCurso={eliminarCurso}
              cursoParaEditar={cursoAEditar}
              onConsumirEdicionCurso={() => setCursoAEditar(null)}
              onConfigurarHorario={abrirHorarioCurso}
            />
          )}
          {/* Sin curso elegido no se abre el detalle (mostraba un curso de ejemplo) */}
          {pagina === "detalle-curso" && !cursoSeleccionado && (
            <div className="card">{cursosLoaded ? "Elige un curso desde Mis cursos para ver su detalle." : "Cargando el curso..."}</div>
          )}
          {pagina === "detalle-curso" && cursoSeleccionado && (
            <DetalleCurso
              key={`${cursoSeleccionado?.id || "curso"}-${tabDetalleInicial}`}
              curso={cursoSeleccionado}
              onVolver={() => navegar("cursos")}
              cursos={cursos}
              onGuardarHorarios={guardarHorarios}
              onEditarCurso={solicitarEdicionCurso}
              onActualizarCurso={actualizarCurso}
              onEliminarCurso={eliminarCurso}
              initialTab={tabDetalleInicial}
              onIrA={(destino) => navegar(destino)}
            />
          )}
          {pagina === "estudiantes" && (
            <EstudiantesPage
              cursos={cursos}
              accionIAActiva={accionIAActiva}
              onConsumirAccionIA={() => setAccionIAActiva(null)}
              onAbrirCurso={abrirDetalleCurso}
              onAbrirPerfil={abrirDetalleEstudiante}
              onActualizarCurso={actualizarCurso}
              onCrearCurso={crearCurso}
            />
          )}
          {pagina === "detalle-estudiante" && estudianteDetalle && (
            <EstudianteDetallePage
              estudiante={estudianteDetalle}
              companeros={(cursos.find((c) => String(c.id) === String(estudianteDetalle.cursoId))?.estudiantesDetalle || [])
                .filter((e) => String(e.id) !== String(estudianteDetalle.id))
                .map((e) => ({ id: e.id, nombre: e.nombre }))}
              onVolver={volverAEstudiantes}
              initialTab={detalleEstudianteTab}
              onTabChange={setDetalleEstudianteTab}
              onGuardarCedula={guardarCedulaEstudiante}
            />
          )}
          {pagina === "instrumentos" && (
            <InstrumentosPage
              cursos={cursos}
              cursoActivo={cursoRegistro}
              accionIAActiva={accionIAActiva}
              onConsumirAccionIA={() => setAccionIAActiva(null)}
              onIrA={(destino) => navegar(destino)}
            />
          )}
          {pagina === "curricular" && <CurricularPage onIrA={(destino) => navegar(destino)} />}
          {pagina === "libro-abierto" && <LibroAbiertoPage onIrA={(destino) => navegar(destino)} />}
          {pagina === "biblioteca" && <BibliotecaPage onIrA={(destino) => navegar(destino)} />}
          {(pagina === "mi-registro" || pagina === "registro") && (
            <RegistroPage
              // Un curso, un montaje: al cambiar de curso el estado se reinicia solo
              // (no quedan observaciones, notas ni asistencia del anterior)
              key={cursoRegistro?.id || "registro-general"}
              onVolver={() => navegar("inicio")}
              curso={cursoRegistro}
              estudiante={estudianteDetalle}
              estudiantesCurso={cursoRegistro?.estudiantesDetalle || []}
              cursoAutomatico={!cursoSeleccionado && cursos.length > 1}
              onAbrirPerfil={abrirDetalleEstudiante}
              onActualizarCurso={actualizarCurso}
            />
          )}
          {(pagina === "formatos-minerd" || pagina === "registros-minerd") && (
            <RegistrosEducandoPage onIrA={(destino) => navegar(destino)} />
          )}
          {pagina === "reportes" && (
            <ReportesPage
              cursos={cursos}
              accionIAActiva={accionIAActiva}
              onConsumirAccionIA={() => setAccionIAActiva(null)}
            />
          )}
          {pagina === "ia"       && esDocenteOS && <CentroIAPage seccion={seccionIA} onIrA={irA} />}
          {pagina === "curriculo" && esDocenteOS && <CurriculumImportPage />}
          {(pagina === "ia" || pagina === "curriculo") && !esDocenteOS && (
            <div className="app-recovery-card" role="alert">
              <div className="app-recovery-icon">i</div>
              <div>
                <h2>Módulo no disponible</h2>
                <p>Esta sección pertenece al equipo de administración de DocenteOS.</p>
                <div className="app-recovery-actions">
                  <button type="button" onClick={() => navegar("inicio", { replace: true })}>
                    Volver al inicio
                  </button>
                </div>
              </div>
            </div>
          )}
          {pagina === "suscripcion" && <SubscriptionPage />}
          {pagina === "asistente-personal" && (
            <AsistentePersonalPage
              userId={user?.uid}
              planPersonal={formulario?.plan_personal === true}
            />
          )}
          {pagina === "configuracion" && <ConfiguracionPage />}
          </Suspense>
          </AppErrorBoundary>
        </section>
      </main>
      <PlanningGenerationStatus />
      <CoachIA pagina={pagina} formulario={formulario} />
    </div>
  );
}
