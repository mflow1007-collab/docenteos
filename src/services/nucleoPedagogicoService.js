import { doc, getDoc, runTransaction, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import {
  auth,
  db,
  crearAspectoIdDesdeInstrumento,
  guardarEvidenciaEstudiante,
  guardarRegistroAspectoDesdeInstrumento,
  guardarRegistroCalificaciones,
  guardarRegistroNota,
  guardarRegistroNotaLocal,
  obtenerRegistroCalificaciones,
} from "../firebase";
import { aplicarAjusteManual, construirPayloadNota } from "../utils/notaRegistro.js";
import { estudianteDocId, TOPE_EVIDENCIAS_EXPEDIENTE, TOPE_TIMELINE_EXPEDIENTE } from "./expedienteEstudianteService";
import { aplicarNotaEnCelda } from "./hiloPedagogico.js";
import { ponerEnLote, repartirEnLotes } from "../utils/lotesFirestore.js";
import { registrarPendiente } from "./pendientesLocales.js";

const VALOR_INSTRUMENTO = {
  "Rúbrica": 100,
  "Lista de cotejo": 100,
  "Escala de estimación": 100,
};

const EVIDENCIAS_KEY_PREFIX = "docenteos_evidencias_";

const normalizarId = (valor, fallback) => String(valor || fallback || "sin-id").trim();

const crearNotasRegistroVacias = (cantidadCompetencias = 4) => ({
  competencias: Array.from({ length: Math.max(1, cantidadCompetencias) }, () => ({
    periodos: Array.from({ length: 4 }, () => ({ p: "", rp: "" })),
  })),
  ceCompletiva: "",
  ceExtraordinaria: "",
});

const indicePeriodoRegistro = (periodo = "") => {
  const numero = String(periodo).match(/\d+/)?.[0];
  const indice = Number(numero || 1) - 1;
  return Math.min(3, Math.max(0, indice));
};

// 2.ª entrega (2026-11-30): el máximo de cada estudiante suma solo los
// instrumentos que tiene evaluados (antes, todos los de la evaluación: con 1
// de 2 aplicados, su porcentaje salía a la mitad). Sin nada evaluado: null.
export const consolidarEvaluacionInstrumentos = (evaluacion) => {
  const instrumentos = Object.values(evaluacion.instrumentos || {});
  const valorTotal = instrumentos.reduce((total, instrumento) => total + (Number(instrumento.valorMaximo) || 0), 0);
  const maximoDe = (instrumentoId, aplicacion) => Number(aplicacion?.valorMaximo)
    || Number(evaluacion.instrumentos?.[instrumentoId]?.valorMaximo) || 0;
  const estudiantes = Object.fromEntries(
    Object.entries(evaluacion.estudiantes || {}).map(([estudianteId, estudiante]) => {
      const evaluadas = Object.entries(estudiante.instrumentos || {}).filter(([, aplicacion]) => {
        const puntos = aplicacion?.puntosObtenidos;
        return (aplicacion?.estado || "evaluado") === "evaluado"
          && puntos !== null && puntos !== undefined && puntos !== ""
          && Number.isFinite(Number(puntos));
      });
      const obtenido = evaluadas.reduce((total, [, aplicacion]) => total + Number(aplicacion.puntosObtenidos), 0);
      const maximo = evaluadas.reduce((total, [id, aplicacion]) => total + maximoDe(id, aplicacion), 0);
      const porcentaje = maximo > 0 ? Math.round((obtenido / maximo) * 100) : null;
      return [
        estudianteId,
        {
          ...estudiante,
          totalObtenido: obtenido,
          totalMaximo: maximo,
          porcentaje,
        },
      ];
    })
  );

  return {
    ...evaluacion,
    valorTotal,
    estudiantes,
  };
};

export const crearEvaluacionIdPedagogica = (instrumento = {}) => (
  instrumento.evaluacionId
  || `eval-${normalizarId(instrumento.planificacionId || instrumento.curriculoId, "plan")}-${normalizarId(instrumento.periodo, "periodo-1")}`
);

export const crearReferenciasPedagogicas = ({ instrumento, aplicacion, cursoIdRegistro }) => {
  const evaluacionId = crearEvaluacionIdPedagogica(instrumento);
  return {
    evaluacionId,
    aspectoId: instrumento.aspectoId || crearAspectoIdDesdeInstrumento(instrumento),
    planificacionId: instrumento.planificacionId || instrumento.curriculoId || "",
    estrategiaId: instrumento.estrategiaId || instrumento.vinculacion?.estrategiaId || "",
    actividadId: instrumento.actividadId || instrumento.vinculacion?.actividadId || "",
    instrumentoId: instrumento.id,
    cursoId: cursoIdRegistro,
    estudianteId: aplicacion.estudianteId,
    periodo: instrumento.periodo || aplicacion.periodo || "",
  };
};

const crearEvidenciaDesdeEvaluacion = ({ instrumento, aplicacion, cursoIdRegistro }) => {
  const referencias = crearReferenciasPedagogicas({ instrumento, aplicacion, cursoIdRegistro });
  const evidenciaId = [
    referencias.evaluacionId,
    referencias.instrumentoId,
    referencias.estudianteId,
  ].filter(Boolean).join("_");

  const valorMaximo = Number(aplicacion.valorMaximo) || Number(instrumento.valorMaximo) || VALOR_INSTRUMENTO[instrumento.tipo] || 100;
  const valorObtenido = Number(aplicacion.puntosObtenidos) || 0;

  return {
    id: evidenciaId,
    evidenciaId,
    estudianteId: aplicacion.estudianteId,
    cursoId: cursoIdRegistro,
    planificacionId: referencias.planificacionId,
    instrumentoId: referencias.instrumentoId,
    aspectoId: referencias.aspectoId,
    titulo: instrumento.nombre || instrumento.tipo || "Evidencia evaluada",
    descripcion: aplicacion.observacion || `Evidencia generada desde ${instrumento.nombre || instrumento.tipo || "instrumento"}.`,
    tipo: "otro",
    fuente: "planificacion",
    origen: "instrumento",
    referencias,
    estudiante: {
      id: aplicacion.estudianteId,
      nombre: aplicacion.estudiante,
    },
    calificacion: {
      obtenida: valorObtenido,
      valorObtenido,
      valorMaximo,
      puntajeMaximo: valorMaximo,
      porcentaje: Number(aplicacion.porcentajeObtenido) || 0,
    },
    puntajeMaximo: valorMaximo,
    indicadores: instrumento.indicadores || instrumento.vinculacion?.indicadoresLogro || [instrumento.indicador].filter(Boolean),
    competencia: instrumento.competencia || instrumento.vinculacion?.competenciaEspecifica || "",
    periodo: instrumento.periodo || aplicacion.periodo || "",
    unidad: instrumento.unidad || "",
    tema: instrumento.actividad || instrumento.nombre || "",
    observacionDocente: aplicacion.observacion || aplicacion.retroalimentacion || "",
    retroalimentacion: aplicacion.observacion || aplicacion.retroalimentacion || "",
    adjuntos: aplicacion.adjuntos || [],
    detalleAplicacion: aplicacion.detalle || {},
    contexto: {
      actividad: instrumento.actividad || instrumento.vinculacion?.actividad || "",
      estrategia: instrumento.estrategia || instrumento.vinculacion?.estrategia || "",
      instrumento: instrumento.nombre || instrumento.tipo || "",
      tipoInstrumento: instrumento.tipo || "",
      competencia: instrumento.competencia || instrumento.vinculacion?.competenciaEspecifica || "",
      indicadores: instrumento.indicadores || instrumento.vinculacion?.indicadoresLogro || [instrumento.indicador].filter(Boolean),
      productoEsperado: instrumento.productoEsperado || instrumento.vinculacion?.productoEsperado || "",
      evidenciasEsperadas: instrumento.evidenciasEsperadas || instrumento.vinculacion?.evidenciasEsperadas || [
        "Rúbrica aplicada",
        "Observaciones",
        "Archivo presentado",
      ],
    },
    fecha: aplicacion.fecha || new Date().toISOString(),
    creadoEn: aplicacion.fecha || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
};

const guardarEvidenciaLocal = (cursoId, evidencia) => {
  try {
    const key = `${EVIDENCIAS_KEY_PREFIX}${cursoId}`;
    const actuales = JSON.parse(localStorage.getItem(key) || "{}");
    localStorage.setItem(key, JSON.stringify({ ...actuales, [evidencia.id]: evidencia }));
  } catch {
    // El almacenamiento local es respaldo; no debe bloquear el flujo de evaluación.
  }
};

export const guardarEvidenciaFirestore = async (evidencia) => {
  if (!auth?.currentUser || !db) return;
  const uid = auth.currentUser.uid;
  const evidenciaRef = doc(db, "usuarios", uid, "evidenciasPedagogicas", evidencia.id);
  await setDoc(
    evidenciaRef,
    {
      ...evidencia,
      docenteId: uid,
      updatedAt: serverTimestamp(),
      actualizadoEn: serverTimestamp(),
    },
    { merge: true }
  );
};

/**
 * E2e (auditoría 2026-11-27): nota que viene de un instrumento. Leer la nota
 * previa y escribir van en UNA transacción: si la lectura falla, NO se escribe
 * (antes se escribía el cálculo y se pisaba el ajuste manual del docente).
 * Regla 12: con ajusteManual, valorObtenido nunca se pisa.
 */
export const guardarNotaDesdeInstrumento = async (nota) => {
  if (!auth?.currentUser || !db) return guardarRegistroNota(nota); // modo local: como antes
  const uid = auth.currentUser.uid;
  const { notaId } = construirPayloadNota(nota);
  const ref = doc(db, "usuarios", uid, "cursos", String(nota.cursoId), "registroNotas", notaId);
  const final = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const payload = construirPayloadNota(aplicarAjusteManual(nota, snap.exists() ? snap.data() : null));
    tx.set(ref, { ...payload, uid, actualizadoPor: uid, actualizadoEn: serverTimestamp() }, { merge: true });
    return payload;
  });
  guardarRegistroNotaLocal(final);
  return { success: true, mode: "firebase", data: final };
};

/**
 * Fusión del expediente con la evidencia nueva. PURO: la usan la transacción
 * (un estudiante, camino legacy) y el lote (curso completo, ruta nueva).
 */
const fusionarExpediente = (previo = {}, { evidencia, instrumento, registroResumen }) => {
  const cursoId = evidencia.referencias.cursoId;
  const estudianteId = evidencia.referencias.estudianteId;
  const evidenciaResumen = {
    id: evidencia.id,
    referencias: evidencia.referencias,
    actividad: evidencia.contexto.actividad,
    estrategia: evidencia.contexto.estrategia,
    instrumento: evidencia.contexto.instrumento,
    indicadores: evidencia.contexto.indicadores,
    calificacion: evidencia.calificacion,
    retroalimentacion: evidencia.retroalimentacion,
    adjuntos: evidencia.adjuntos,
    fecha: evidencia.fecha,
  };
  const timelineEntry = {
    id: evidencia.id,
    fecha: evidencia.fecha,
    tipo: "evidencia",
    titulo: evidencia.contexto.actividad || evidencia.contexto.instrumento || "Evidencia evaluada",
    subtitulo: `${instrumento.tipo || "Instrumento"} · ${evidencia.calificacion.obtenida}/${evidencia.calificacion.valorMaximo}`,
    valor: evidencia.calificacion.porcentaje,
    icono: "evaluacion",
    referencias: evidencia.referencias,
  };
  const evidencias = [
    evidenciaResumen,
    ...(previo.evidencias || []).filter((item) => item.id !== evidencia.id),
  ].slice(0, TOPE_EVIDENCIAS_EXPEDIENTE);
  const timeline = [
    timelineEntry,
    ...(previo.timeline || []).filter((item) => item.id !== evidencia.id),
  ].slice(0, TOPE_TIMELINE_EXPEDIENTE);
  return {
    id: estudianteDocId(cursoId, estudianteId),
    nombre: evidencia.estudiante.nombre,
    cursoId,
    cursoNombre: instrumento.curso || "",
    area: instrumento.area || "",
    grado: instrumento.grado || "",
    promedio: registroResumen?.porcentaje ?? null,
    evidencias,
    timeline,
    actualizadoEn: serverTimestamp(),
  };
};

const refExpediente = (evidencia) => doc(
  db, "usuarios", auth.currentUser.uid, "expedientesEstudiantes",
  estudianteDocId(evidencia.referencias.cursoId, evidencia.referencias.estudianteId)
);

/**
 * E2d-1 (auditoría 2026-11-27), camino de UN estudiante: leer → fusionar →
 * escribir en una transacción. Si la lectura falla, rechaza y NO escribe (antes
 * se «recreaba el expediente mínimo» y el merge borraba evidencias e historial);
 * si otro escritor cambió el documento, Firestore repite.
 */
export const actualizarExpedienteConEvidencia = async (datos) => {
  if (!auth?.currentUser || !db) return;
  const ref = refExpediente(datos.evidencia);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    tx.set(ref, fusionarExpediente(snap.exists() ? snap.data() : {}, datos), { merge: true });
  });
};

/**
 * Ruta nueva (curso completo por lotes): lee el expediente y devuelve su
 * escritura [ref, datos, opciones], sin escribir. E2d: si la lectura falla,
 * RECHAZA (no se recrea un expediente mínimo que borraría el historial); quien
 * llama saca a ese estudiante del lote y lo avisa.
 *
 * Límite conocido: el lote NO es una transacción. Entre esta lectura y el
 * commit del lote, otra escritura del mismo expediente (p. ej. el mismo docente
 * evaluando desde dos dispositivos a la vez) no se detecta y la última gana.
 */
const prepararExpedienteConEvidencia = async (datos) => {
  const ref = refExpediente(datos.evidencia);
  const snap = await getDoc(ref);
  return [ref, fusionarExpediente(snap.exists() ? snap.data() : {}, datos), { merge: true }];
};

/**
 * El registro del curso con la evaluación de UN estudiante dentro. PURO: varios
 * estudiantes se encadenan y el documento se guarda una sola vez.
 */
const ponerEvaluacionEnRegistro = (registroActual, { instrumento, aplicacion, cursoIdRegistro, evidenciaDelResultado }) => {
  const evaluacionesActuales = registroActual.evaluacionesInstrumentos || {};
  const evaluacionId = crearEvaluacionIdPedagogica(instrumento);
  const referencias = crearReferenciasPedagogicas({ instrumento, aplicacion, cursoIdRegistro });
  const evidenciaLegacy = crearEvidenciaDesdeEvaluacion({ instrumento, aplicacion, cursoIdRegistro });
  const evidencia = evidenciaDelResultado
    ? { ...evidenciaLegacy, id: evidenciaDelResultado, evidenciaId: evidenciaDelResultado }
    : evidenciaLegacy;
  const aspectoId = evidencia.aspectoId;

  const evaluacionBase = evaluacionesActuales[evaluacionId] || {
    id: evaluacionId,
    referencias: {
      planificacionId: referencias.planificacionId,
      cursoId: cursoIdRegistro,
      periodo: referencias.periodo,
    },
    planificacionId: referencias.planificacionId,
    cursoId: cursoIdRegistro,
    curso: instrumento.curso,
    seccion: instrumento.seccion || "",
    periodo: instrumento.periodo,
    competencia: instrumento.competencia,
    indicadores: instrumento.indicadores || [instrumento.indicador].filter(Boolean),
    estrategia: instrumento.estrategia || instrumento.vinculacion?.estrategia || "",
    actividad: instrumento.actividad || instrumento.vinculacion?.actividad || "",
    instrumentos: {},
    estudiantes: {},
    evidencias: {},
    updatedAt: new Date().toISOString(),
  };

  const instrumentoResumen = {
    id: instrumento.id,
    referencia: referencias.instrumentoId,
    tipo: instrumento.tipo,
    nombre: instrumento.nombre,
    valorMaximo: Number(instrumento.valorMaximo) || VALOR_INSTRUMENTO[instrumento.tipo] || 100,
    indicadores: instrumento.indicadores || [instrumento.indicador].filter(Boolean),
  };

  const estudiantePrevio = evaluacionBase.estudiantes?.[aplicacion.estudianteId] || {
    id: aplicacion.estudianteId,
    nombre: aplicacion.estudiante,
    instrumentos: {},
  };

  const evaluacionConAplicacion = consolidarEvaluacionInstrumentos({
    ...evaluacionBase,
    referencias: {
      ...(evaluacionBase.referencias || {}),
      planificacionId: referencias.planificacionId,
      cursoId: cursoIdRegistro,
      periodo: referencias.periodo,
    },
    instrumentos: {
      ...(evaluacionBase.instrumentos || {}),
      [instrumento.id]: instrumentoResumen,
    },
    estudiantes: {
      ...(evaluacionBase.estudiantes || {}),
      [aplicacion.estudianteId]: {
        ...estudiantePrevio,
        id: aplicacion.estudianteId,
        nombre: aplicacion.estudiante,
        instrumentos: {
          ...(estudiantePrevio.instrumentos || {}),
        [instrumento.id]: {
          ...aplicacion,
          aspectoId,
          evidenciaId: evidencia.id,
          referencias,
          },
        },
      },
    },
    evidencias: {
      ...(evaluacionBase.evidencias || {}),
      [evidencia.id]: {
        id: evidencia.id,
        estudianteId: aplicacion.estudianteId,
        instrumentoId: instrumento.id,
        fecha: evidencia.fecha,
      },
    },
    updatedAt: new Date().toISOString(),
  });

  const estudianteConsolidado = evaluacionConAplicacion.estudiantes[aplicacion.estudianteId];
  const notasEstudiantes = { ...(registroActual.notasEstudiantes || {}) };
  const periodoIdx     = indicePeriodoRegistro(instrumento.periodo);
  // 2.ª entrega: la columna sale de los indicadores (una sola competencia). Sin
  // índice válido NO se escribe la celda: nunca C1 por defecto.
  const indiceBruto = instrumento.competenciaIndex;
  const competenciaIdx = indiceBruto === null || indiceBruto === undefined || indiceBruto === ""
    || !Number.isInteger(Number(indiceBruto)) || Number(indiceBruto) < 0
    ? null
    : Number(indiceBruto);
  const cantidadCompetencias = Math.max(
    4,
    (competenciaIdx ?? 0) + 1,
    Number(instrumento.totalCompetencias || 0),
    registroActual.competenciasCantidad || 0,
    // No recortar lo guardado (antes dejaba en 4 un registro de 7 columnas)
    notasEstudiantes[aplicacion.estudianteId]?.competencias?.length || 0,
    registroActual.codigosCompetencias?.length || 0
  );
  const notasPrevias = notasEstudiantes[aplicacion.estudianteId] || crearNotasRegistroVacias(cantidadCompetencias);
  const competencias = Array.from({ length: cantidadCompetencias }, (_, ci) => {
    const comp = notasPrevias.competencias?.[ci] || { periodos: [] };
    return {
      ...comp,
      periodos: Array.from({ length: 4 }, (_, pi) => comp.periodos?.[pi] || { p: "", rp: "" }),
    };
  });
  // Regla 12: nunca pisar una celda ajustada/manual — solo actualizar el
  // cálculo y marcarla desactualizada para que el docente decida.
  const celdaOmitida = !evidenciaDelResultado
    && (competenciaIdx === null || estudianteConsolidado.porcentaje === null);
  if (!evidenciaDelResultado && !celdaOmitida) {
    competencias[competenciaIdx].periodos[periodoIdx] = aplicarNotaEnCelda(
      competencias[competenciaIdx].periodos[periodoIdx],
      estudianteConsolidado.porcentaje,
      { evaluacionId, evidenciaId: evidencia.id }
    );
  }

  notasEstudiantes[aplicacion.estudianteId] = {
    ...notasPrevias,
    competencias,
    // Sin `fuenteInstrumentos`: nadie lo leía y copiaba en cada estudiante las
    // evidencias de todo el curso; con 35 estudiantes el registro se llenaba al
    // tercer instrumento. Lo ya guardado se conserva (merge), no se borra aquí.
  };

  const evaluacionesInstrumentos = {
    ...evaluacionesActuales,
    [evaluacionId]: evaluacionConAplicacion,
  };

  return { notasEstudiantes, evaluacionesInstrumentos, evaluacionConAplicacion, estudianteConsolidado, evidencia, aspectoId, celdaOmitida };
};

const guardarRegistroConEvaluaciones = ({ instrumento, cursoIdRegistro, registroActual, notasEstudiantes, evaluacionesInstrumentos }) =>
  guardarRegistroCalificaciones({
    cursoId: cursoIdRegistro,
    area: instrumento.area || registroActual.area || "",
    grado: instrumento.grado || registroActual.grado || "",
    seccion: instrumento.seccion || registroActual.seccion || "",
    anioEscolar: registroActual.anioEscolar || new Date().getFullYear().toString(),
    nivel: registroActual.nivel || "secundaria",
    notasEstudiantes,
    asistencia: registroActual.asistencia || [],
    observaciones: registroActual.observaciones || {},
    evaluacionesInstrumentos,
    resumenEvaluacionesInstrumentos: {
      fuente: "planificacion",
      totalEvaluaciones: Object.keys(evaluacionesInstrumentos).length,
      totalEvidencias: Object.values(evaluacionesInstrumentos).reduce(
        (total, evaluacion) => total + Object.keys(evaluacion.evidencias || {}).length,
        0
      ),
      updatedAt: new Date().toISOString(),
    },
  });

/**
 * `evidenciaDelResultado` (F7): id de la evidencia que ya guardó la ruta nueva
 * (evaluarYRegistrar: resultado → notas por indicador → evidencia). Con él, el
 * puente no crea otra evidencia ni otra columna/nota de aspecto ni escribe la
 * celda de la C.F. (sale de las notas por indicador); solo deja el resumen de
 * la evaluación y el expediente.
 */
export const sincronizarEvaluacionPedagogica = async ({ instrumento, aplicacion, cursoId, evidenciaDelResultado = "" }) => {
  const cursoIdRegistro = cursoId || instrumento.cursoId || "registro-general";
  // E2f (auditoría 2026-11-27): si la lectura del registro falla, NO se escribe.
  // Guardarlo sobre un registro vacío reemplazaría la asistencia y las
  // observaciones del curso. "Curso sin registro todavía" no es un fallo: la
  // lectura devuelve mode "local".
  let leido;
  try {
    leido = await obtenerRegistroCalificaciones(cursoIdRegistro);
  } catch (error) {
    console.error("[nucleo] No se pudo leer el registro; no se escribe nada:", error);
    return { evaluacion: null, evidencia: null, registro: null, fallosNube: ["registro"] };
  }
  const registroActual = leido?.data || {};
  const { notasEstudiantes, evaluacionesInstrumentos, evaluacionConAplicacion, estudianteConsolidado, evidencia, aspectoId, celdaOmitida } =
    ponerEvaluacionEnRegistro(registroActual, { instrumento, aplicacion, cursoIdRegistro, evidenciaDelResultado });
  await guardarRegistroConEvaluaciones({ instrumento, cursoIdRegistro, registroActual, notasEstudiantes, evaluacionesInstrumentos });

  // E2d-2 (auditoría 2026-11-27): los fallos secundarios (evidencia, expediente)
  // se informan en fallosNube en vez de tragarse.
  const fallosNube = [];

  // F7: la ruta nueva ya guardó evidencia y notas por indicador; solo el expediente
  if (evidenciaDelResultado) {
    try {
      await actualizarExpedienteConEvidencia({ evidencia, instrumento, registroResumen: estudianteConsolidado });
    } catch (error) {
      console.error("[nucleo] No se actualizó el expediente:", error);
      fallosNube.push("expediente");
    }
    return {
      evaluacion: evaluacionConAplicacion,
      evidencia,
      registro: notasEstudiantes[aplicacion.estudianteId],
      fallosNube,
    };
  }

  guardarEvidenciaLocal(cursoIdRegistro, evidencia);

  // Regla 12: la aplica guardarNotaDesdeInstrumento dentro de la transacción (E2e):
  // si la nota previa no se puede leer, no se escribe (nunca se pisa el ajuste manual).
  const notaAspecto = {
    cursoId: cursoIdRegistro,
    estudianteId: aplicacion.estudianteId,
    aspectoId,
    instrumentoId: instrumento.id,
    valorObtenido: aplicacion.puntosObtenidos,
    valorCalculado: aplicacion.puntosObtenidos,
    desactualizado: false,
    puntajeMaximo: Number(aplicacion.valorMaximo) || Number(instrumento.valorMaximo) || VALOR_INSTRUMENTO[instrumento.tipo] || 100,
    porcentaje: aplicacion.porcentajeObtenido,
    observacion: aplicacion.observacion || "",
    fechaActualizacion: aplicacion.fecha || new Date().toISOString(),
  };
  const [rAspecto, rNota, rEvidenciaEst] = await Promise.allSettled([
    guardarRegistroAspectoDesdeInstrumento({ ...instrumento, aspectoId }),
    guardarNotaDesdeInstrumento(notaAspecto),
    guardarEvidenciaEstudiante(evidencia),
  ]);
  // E2e: antes este allSettled descartaba los fallos.
  [[rAspecto, "aspecto"], [rNota, "nota"], [rEvidenciaEst, "evidencia"]].forEach(([r, que]) => {
    if (r.status === "rejected") {
      console.error(`[nucleo] No se guardó ${que}:`, r.reason);
      fallosNube.push(que);
    }
  });
  const [rEvidencia, rExpediente] = await Promise.allSettled([
    guardarEvidenciaFirestore(evidencia),
    actualizarExpedienteConEvidencia({
      evidencia,
      instrumento,
      registroResumen: estudianteConsolidado,
    }),
  ]);
  if (rEvidencia.status === "rejected") {
    console.error("[nucleo] No se guardó la evidencia:", rEvidencia.reason);
    fallosNube.push("evidencia");
    // Pieza 1: queda apuntada con su dueño y se reintenta al entrar o al volver la conexión
    registrarPendiente({
      uid: auth?.currentUser?.uid || "", tipo: "evidencia_legacy", id: evidencia.id, datos: evidencia,
      descripcion: `Evidencia de instrumento: ${evidencia.contexto?.instrumento || "instrumento"} (${evidencia.referencias?.estudianteNombre || evidencia.referencias?.estudianteId || "estudiante"})`,
    });
  }
  if (rExpediente.status === "rejected") {
    console.error("[nucleo] No se actualizó el expediente:", rExpediente.reason);
    fallosNube.push("expediente");
  }

  return {
    evaluacion: evaluacionConAplicacion,
    evidencia,
    registro: notasEstudiantes[aplicacion.estudianteId],
    fallosNube,
    // 2.ª entrega: true si no se escribió la celda de la C.F. (sin competencia única)
    celdaOmitida,
  };
};

/**
 * El puente de arriba para un curso completo (ruta nueva, F7): lee el registro una
 * vez, pone a todos los estudiantes y lo guarda una vez; los expedientes van en lotes.
 * Nunca falla en silencio: devuelve `avisos` por estudiante con lo que no se
 * guardó, en la forma de E2d-2 ({ estudianteId, nombre, fallosNube }) para
 * mensajeAvisosExpediente. "resumen" = resumen de la evaluación en el registro
 * del curso; "expediente" = su expediente.
 * Un estudiante repetido en `evaluados` cuenta una vez: gana el último.
 * @param {Array} evaluados  [{ aplicacion, evidenciaDelResultado }]
 * @returns {{ avisos: Array<{ estudianteId, nombre, fallosNube: string[] }> }}
 */
export const sincronizarEvaluacionesPedagogicas = async ({ instrumento, evaluados: todos = [], cursoId }) => {
  // Un estudiante dos veces daría dos escrituras de su expediente en el lote,
  // cada una fusionada sobre la misma lectura: gana el último.
  const evaluados = [...new Map(todos.map((e) => [String(e.aplicacion.estudianteId), e])).values()];
  if (!evaluados.length) return { avisos: [] };
  const porEstudiante = new Map();
  const avisar = (aplicacion, fallo) => {
    const id = String(aplicacion.estudianteId);
    if (!porEstudiante.has(id)) {
      porEstudiante.set(id, { estudianteId: aplicacion.estudianteId, nombre: aplicacion.estudiante || aplicacion.estudianteId, fallosNube: [] });
    }
    const aviso = porEstudiante.get(id);
    if (!aviso.fallosNube.includes(fallo)) aviso.fallosNube.push(fallo);
  };
  const avisos = () => [...porEstudiante.values()];
  const cursoIdRegistro = cursoId || instrumento.cursoId || "registro-general";
  let leido;
  try {
    leido = await obtenerRegistroCalificaciones(cursoIdRegistro);
  } catch (error) {
    // E2f: sin leerlo, guardarlo pisaría la asistencia y las observaciones del
    // curso. No se escribe nada (ni resumen ni expedientes) y se avisa a todos.
    console.error("[nucleo] No se pudo leer el registro del curso; no se escribe nada:", error);
    evaluados.forEach(({ aplicacion }) => { avisar(aplicacion, "resumen"); avisar(aplicacion, "expediente"); });
    return { avisos: avisos() };
  }
  const registroActual = leido?.data || {};
  let acumulado = registroActual;
  const expedientes = [];
  for (const { aplicacion, evidenciaDelResultado } of evaluados) {
    const r = ponerEvaluacionEnRegistro(acumulado, { instrumento, aplicacion, cursoIdRegistro, evidenciaDelResultado });
    acumulado = { ...acumulado, notasEstudiantes: r.notasEstudiantes, evaluacionesInstrumentos: r.evaluacionesInstrumentos };
    expedientes.push({ aplicacion, datos: { evidencia: r.evidencia, instrumento, registroResumen: r.estudianteConsolidado } });
  }
  try {
    await guardarRegistroConEvaluaciones({
      instrumento, cursoIdRegistro, registroActual,
      notasEstudiantes: acumulado.notasEstudiantes, evaluacionesInstrumentos: acumulado.evaluacionesInstrumentos,
    });
  } catch (error) {
    // Como en la ruta de un estudiante: si el resumen no se guarda, los
    // expedientes tampoco (su promedio sale de ese resumen).
    console.error("[nucleo] El resumen del registro del curso no se guardó; no se escriben expedientes:", error);
    evaluados.forEach(({ aplicacion }) => { avisar(aplicacion, "resumen"); avisar(aplicacion, "expediente"); });
    return { avisos: avisos() };
  }
  if (!auth?.currentUser || !db) return { avisos: avisos() };

  // E2d: un expediente que no se puede leer saca a ESE estudiante del lote (no
  // se recrea vacío); el resto se guarda.
  const leidos = await Promise.allSettled(expedientes.map(({ datos }) => prepararExpedienteConEvidencia(datos)));
  const preparados = [];
  leidos.forEach((r, i) => {
    if (r.status === "fulfilled") {
      preparados.push({ aplicacion: expedientes[i].aplicacion, escrituras: [r.value] });
    } else {
      console.error("[nucleo] No se pudo leer el expediente; ese estudiante sale del lote:", r.reason);
      avisar(expedientes[i].aplicacion, "expediente");
    }
  });
  // Ver el límite de prepararExpedienteConEvidencia: el lote no detecta
  // escrituras simultáneas del mismo expediente desde dos dispositivos.
  for (const lote of repartirEnLotes(preparados)) {
    try {
      await ponerEnLote(writeBatch(db), lote.flatMap((g) => g.escrituras)).commit();
    } catch (error) {
      console.error("[nucleo] Un lote de expedientes no se guardó:", error);
      lote.forEach((g) => avisar(g.aplicacion, "expediente"));
    }
  }
  return { avisos: avisos() };
};
