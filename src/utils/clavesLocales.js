/**
 * Pieza 0 del bloqueante de la beta: inventario CERRADO de las claves que la app
 * guarda en el navegador (localStorage y sessionStorage) y de quién las escribe.
 *
 * Las piezas 1-3 leen esta lista; nadie vuelve a buscar claves a mano.
 * scripts/test-claves-locales.mjs recorre src/ y FALLA si aparece una escritura
 * (setItem o un helper que escribe) que no está apuntada aquí, o si una de aquí ya
 * no existe. Si añades una clave o mueves una escritura, apúntala en `escritores`.
 *
 * Campos:
 *  - patron: expresión regular de la clave completa.
 *  - almacen: "local" | "session".
 *  - datosEstudiantes: si puede llevar datos de estudiantes (D8: las que no, se
 *    migran sin clasificar en la pieza 3).
 *  - soloLocal: si puede guardar datos que no están en Firestore.
 *  - dueno: "cursoId" | "planId" | null — de qué id del docente depende (D3).
 *  - clasificar: true si al entrar se clasifica (D3/D7/D13): del usuario si su id
 *    es de un curso o plan suyo; si no, cuarentena. Solo las que pueden guardar
 *    datos que no llegaron a la nube. Las cachés completas (cursos, grupos,
 *    registros, evidencias del curso) son de la pieza 3.
 *  - escritores: «archivo|línea de código sin espacios al borde» de cada sitio que
 *    la escribe (setItem o la llamada al helper que la escribe).
 *
 * PURO.
 */

export const PREFIJO_CUARENTENA = "docenteos_cuarentena__";
export const CLAVE_PENDIENTES = "docenteos_pendientes_v1";

export const CLAVES_LOCALES = [
  // ── Pendientes y cuarentena (piezas 1 y 2) ──────────────────────────────────
  {
    id: "pendientes", patron: "^docenteos_pendientes_v1$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/services/pendientesLocales.js|almacen.setItem(CLAVE_PENDIENTES, JSON.stringify(lista));"],
  },
  {
    id: "cuarentena", patron: "^docenteos_cuarentena__[0-9a-z]+$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: [
      "src/services/pendientesLocales.js|almacen.setItem(clave, JSON.stringify(registro));",
      // Devolver una clave de la cuarentena a su dueño: reescribe su nombre original (una de las que se clasifican)
      "src/services/pendientesLocales.js|almacen.setItem(reg.claveOriginal, JSON.stringify(reg.valor));",
    ],
  },

  // ── Claves que se clasifican al entrar (D3) ─────────────────────────────────
  {
    id: "registro_notas", patron: "^docenteos_registro_notas_v1:(.+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "cursoId", clasificar: true,
    escritores: ["src/firebase.js|guardarMapaLocal(localKey, { ...leerMapaLocal(localKey), [payload.notaId]: payload });"],
  },
  {
    id: "registro_borrador", patron: "^docenteos_registro_borrador_v1:(.+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "cursoId", clasificar: true,
    escritores: ["src/pages/RegistroCalificacionesPage.jsx|localStorage.setItem(draftKey, JSON.stringify(crearPayloadRegistro()));"],
  },
  {
    // Modo Aula: evidencias de la clase (pueden llevar pendienteSync). Va antes que la ruta legacy.
    id: "evidencias_clase", patron: "^docenteos_evidencias_(?!curso_v1:)(.+)_(\\d+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "planId", clasificar: true,
    escritores: [
      "src/pages/ModoAulaPage.jsx|try { localStorage.setItem(`docenteos_evidencias_${planId}_${diaNum}`, JSON.stringify(arr)) }",
      // Quitar la marca «pendiente» después de subir la evidencia (pieza 1)
      "src/services/subidaPendientes.js|localStorage.setItem(clave, JSON.stringify(arr.map((e) => (e?.id === ev.id ? { ...e, pendienteSync: false } : e))));",
    ],
  },
  {
    id: "modo_aula", patron: "^docenteos_modo_aula_(.+)_(\\d+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "planId", clasificar: true,
    escritores: ["src/pages/ModoAulaPage.jsx|try { localStorage.setItem(`docenteos_modo_aula_${planId}_${diaNum}`, JSON.stringify({ ...data, ts: Date.now() })) }"],
  },
  {
    // Ruta legacy de Instrumentos (nucleoPedagogicoService)
    id: "evidencias_legacy", patron: "^docenteos_evidencias_(?!curso_v1:)([^_]+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "cursoId", clasificar: true,
    escritores: ["src/services/nucleoPedagogicoService.js|localStorage.setItem(key, JSON.stringify({ ...actuales, [evidencia.id]: evidencia }));"],
  },

  // ── Cachés y copias con datos de estudiantes (pieza 3) ──────────────────────
  {
    id: "cursos", patron: "^docenteos_cursos_v2$", almacen: "local",
    datosEstudiantes: true, soloLocal: false, dueno: null, clasificar: false,
    escritores: [
      "src/App.jsx|localStorage.setItem(\"docenteos_cursos_v2\", JSON.stringify(enriquecidos));",
      "src/App.jsx|localStorage.setItem(\"docenteos_cursos_v2\", JSON.stringify(cursos));",
      "src/firebase.js|try { localStorage.setItem(CURSOS_KEY, JSON.stringify(cursos)); }",
    ],
  },
  {
    id: "grupos_academicos", patron: "^docenteos_grupos_academicos_v1$", almacen: "local",
    datosEstudiantes: true, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/services/gruposAcademicosService.js|try { localStorage.setItem(GRUPOS_KEY, JSON.stringify(grupos)); }"],
  },
  {
    id: "registros_calificaciones", patron: "^docenteos_registros_calificaciones$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/firebase.js|localStorage.setItem(REGISTRO_KEY, JSON.stringify(registros));"],
  },
  {
    id: "registro_aspectos", patron: "^docenteos_registro_aspectos_v1:(.+)$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: "cursoId", clasificar: false,
    escritores: ["src/firebase.js|guardarMapaLocal(localKey, { ...locales, [aspectoId]: payload });"],
  },
  {
    id: "evidencias_curso", patron: "^docenteos_evidencias_curso_v1:(.+)$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: "cursoId", clasificar: false,
    escritores: ["src/firebase.js|guardarMapaLocal(localKey, { ...leerMapaLocal(localKey), ...Object.fromEntries(nuevas) });"],
  },
  {
    id: "instrumentos", patron: "^docenteos_instrumentos_v2$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: [
      "src/firebase.js|localStorage.setItem(INSTRUMENTOS_KEY, JSON.stringify(locales));",
      // Helper de la página: solo lo llama guardarLocal("docenteos_instrumentos_v2", …)
      "src/pages/InstrumentosPage.jsx|const guardarLocal = (clave, valor) => localStorage.setItem(clave, JSON.stringify(valor));",
    ],
  },
  {
    id: "detalle_estudiante", patron: "^docenteos\\.detalle-estudiante\\..+$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: [
      "src/firebase.js|localStorage.setItem(claveLocal, JSON.stringify(payload));",
      "src/pages/EstudianteDetallePage.jsx|window.localStorage.setItem(storageKey, JSON.stringify(payload));",
    ],
  },
  {
    id: "sesiones_aula", patron: "^docenteos_sesiones_aula$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/firebase.js|localStorage.setItem(KEY, JSON.stringify([nueva, ...existentes].slice(0, 100)));"],
  },
  {
    id: "diagnosticos", patron: "^docenteos_diagnosticos_v1$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/services/diagnosticoService.js|try { localStorage.setItem(STORAGE_KEY, JSON.stringify(todos)); } catch { /* cuota llena: Firestore sigue siendo la copia durable */ }"],
  },
  {
    id: "reportes_ia", patron: "^docenteos_reportes_ia_v1$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/pages/ReportesPage.jsx|localStorage.setItem(\"docenteos_reportes_ia_v1\", JSON.stringify(historialReportes));"],
  },
  {
    id: "navegacion", patron: "^docenteos_navegacion$", almacen: "local",
    datosEstudiantes: true, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/App.jsx|localStorage.setItem(\"docenteos_navegacion\", JSON.stringify(payload));"],
  },
  {
    id: "ultimo_error", patron: "^docenteos_ultimo_error_modulo$", almacen: "local",
    datosEstudiantes: true, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/components/AppErrorBoundary.jsx|localStorage.setItem(\"docenteos_ultimo_error_modulo\", JSON.stringify({"],
  },

  // ── Sin datos de estudiantes (D8) ───────────────────────────────────────────
  {
    id: "curso_activo", patron: "^docenteos_curso_activo_id$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/App.jsx|if (id) localStorage.setItem(CURSO_ACTIVO_KEY, String(id));"],
  },
  {
    id: "horarios", patron: "^docenteos_horarios_cursos$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/firebase.js|localStorage.setItem(HORARIOS_KEY, JSON.stringify(horarios));"],
  },
  {
    id: "planificaciones", patron: "^docenteos_planificaciones_guardadas$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/firebase.js|localStorage.setItem(PLANIFICACIONES_KEY, JSON.stringify(planificaciones));"],
  },
  {
    id: "preferencias", patron: "^docenteos_preferencias_v1$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/firebase.js|localStorage.setItem(PREFERENCIAS_KEY, JSON.stringify(data));"],
  },
  {
    id: "checkpoint_fase_a", patron: "^docenteos_phase_a_checkpoint_v4:.+$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/services/phaseAService.js|window.localStorage.setItem(key, JSON.stringify({"],
  },
  {
    id: "registro_cerrado", patron: "^docenteos_registro_cerrado$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/pages/EstudiantesPage.jsx|try { localStorage.setItem(\"docenteos_registro_cerrado\", String(nuevoEstado)); } catch { /* */ }"],
  },
  {
    id: "biblioteca_favoritos", patron: "^docenteos_biblioteca_favoritos$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/pages/BibliotecaPage.jsx|localStorage.setItem(\"docenteos_biblioteca_favoritos\", JSON.stringify(siguiente));"],
  },
  {
    id: "uso_tipos_planificacion", patron: "^docenteos_planificacion_uso_tipos_v1$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/pages/PlanificacionPage.jsx|localStorage.setItem(STORAGE_USO_TIPOS, JSON.stringify(next));"],
  },
  {
    id: "material_activo", patron: "^docenteos_material_(planificacion|ia)_activo$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: [
      "src/pages/BibliotecaPage.jsx|localStorage.setItem(key, JSON.stringify({",
      "src/pages/CurricularPage.jsx|localStorage.setItem(key, JSON.stringify({",
      "src/pages/RegistrosEducandoPage.jsx|localStorage.setItem(key, JSON.stringify({",
    ],
  },
  {
    id: "dia_horario", patron: "^docenteos_detalle_dia_horario_.+$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/components/DetalleCurso.jsx|localStorage.setItem(claveDiaHorario, diaVistaHorario);"],
  },
  {
    id: "monitor_fuentes", patron: "^docenteos_(monitor_fuentes|monitor_cambios|materiales)$", almacen: "local",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/services/fuenteMonitorService.js|localStorage.setItem(key, JSON.stringify(value));"],
  },
  {
    id: "auditoria_banco", patron: "^docenteos_ultima_auditoria_banco$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/admin/pages/AdminBancoPedagogico.jsx|localStorage.setItem(CLAVE, String(Date.now()));"],
  },
  {
    id: "entrenar_visto", patron: "^doe_entrenar_visto$", almacen: "local",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/pages/PlanificacionPage.jsx|localStorage.setItem(\"doe_entrenar_visto\", \"1\");"],
  },

  // ── sessionStorage (D10: pasarán por el helper con uid en la pieza 3) ───────
  {
    id: "trabajos_planificacion", patron: "^docenteos_planificacion_background_jobs_v1$", almacen: "session",
    datosEstudiantes: false, soloLocal: true, dueno: null, clasificar: false,
    escritores: ["src/services/planificacionBackgroundJobs.js|window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));"],
  },
  {
    id: "recarga_chunk", patron: "^docenteos_chunk_reload_once$", almacen: "session",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/components/AppErrorBoundary.jsx|sessionStorage.setItem(key, \"1\");"],
  },
  {
    id: "potente_ia_fuente", patron: "^docenteos_potente_ia_source_(id|label)$", almacen: "session",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: [
      "src/admin/pages/AdminBancoConocimiento.jsx|sessionStorage.setItem('docenteos_potente_ia_source_id', fuente.id);",
      "src/admin/pages/AdminBancoConocimiento.jsx|sessionStorage.setItem('docenteos_potente_ia_source_label', `${fuente.title || 'Fuente'} · ${fuente.grade || ''} · ${fuente.subject || fuente.area || ''}`.trim());",
    ],
  },
  {
    id: "telemetria_sesion", patron: "^le_sessionId$", almacen: "session",
    datosEstudiantes: false, soloLocal: false, dueno: null, clasificar: false,
    escritores: ["src/services/ai/learning/EventTracker.js|sessionStorage.setItem(SESSION_KEY, sid);"],
  },
];

const compiladas = CLAVES_LOCALES.map((entrada) => ({ ...entrada, re: new RegExp(entrada.patron) }));

/** La entrada de la lista para una clave, o null si no está. */
export const entradaDeClave = (clave, almacen = "local") =>
  compiladas.find((e) => e.almacen === almacen && e.re.test(String(clave))) || null;

/** El id del dueño (cursoId o planId) que lleva el nombre de la clave, o "". */
export const idDuenoDeClave = (clave) => {
  const entrada = entradaDeClave(clave);
  if (!entrada?.dueno) return "";
  const m = String(clave).match(entrada.re);
  return m?.[1] || "";
};

/** Si la clave es de la app (la borra «Cerrar sesión»): prefijo docenteos o doe_, salvo la cuarentena (D7). */
export const esClaveDeSesion = (clave) => {
  const k = String(clave);
  if (k.startsWith(PREFIJO_CUARENTENA)) return false;
  return k.startsWith("docenteos") || k.startsWith("doe_");
};
