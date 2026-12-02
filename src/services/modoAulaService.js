/**
 * modoAulaService.js — Fases 6 y 7 del hilo pedagógico
 *
 * Modo Aula NO crea planificación ni duplica datos: consume la planificación
 * ya generada (capaCurricular) y muestra la clase del día. Si el plan es
 * anterior al hilo, se le hace backfill LAZY de la capa al abrirlo.
 *
 * "Evaluar y registrar" dispara la cadena completa:
 *   instrumentoResultados (F4) → Mi Registro con regla 12 (F5) →
 *   Banco de Evidencias (F8) → expediente/registro legacy (puentes existentes)
 */

import { obtenerPlanificacionesDetalladas } from "../firebase.js";
import { backfillCapaCurricular, obtenerPlanificacionActiva, vincularPlanificacionACurso } from "./planificacionDataService.js";
import { corregirFechasCapa, fechaLocalISO, instrumentosConElAplicado, obtenerClaseDeHoy } from "./hiloPedagogico.js";
import { claseParaMostrar } from "../utils/horaExtra.js";
import {
  prepararResultadoInstrumento,
  obtenerInstrumentosPorPlanificacion,
  obtenerInstrumentosPorClase,
  obtenerResultadosPorPlanificacion,
} from "./instrumentosService.js";
import { obtenerAspectosPorPlanificacion, prepararNotasDeResultado } from "./registroService.js";
import { prepararEvidenciaDeResultado, retirarEvidenciaDeResultado } from "./evidenciasService.js";
import { sincronizarEvaluacionesPedagogicas } from "./nucleoPedagogicoService.js";
import { ponerEnLote, repartirEnLotes } from "../utils/lotesFirestore.js";
import { invalidarCacheAvance } from "./avanceCurricularService.js";
import { writeBatch } from "firebase/firestore";
import { db, guardarEvidenciasLocales } from "../firebase.js";

/**
 * Garantiza que un plan guardado tenga capa curricular (backfill lazy,
 * decisión de producto: solo al abrirlo, nunca masivo). Best-effort: si el
 * backfill falla, devuelve el plan tal cual y Modo Aula sigue funcionando
 * con su normalización legacy.
 */
export const asegurarCapaCurricular = async (registroPlan, { cursoId = "" } = {}) => {
  if (!registroPlan) return null;
  if (registroPlan.capaCurricular) {
    // Capas viejas de unidades: fechaSugerida = nombre del día → se corrige en memoria
    const capa = corregirFechasCapa(registroPlan.capaCurricular, registroPlan.contenido?.metadatos?.fechaInicio);
    return capa === registroPlan.capaCurricular ? registroPlan : { ...registroPlan, capaCurricular: capa };
  }
  try {
    const capa = await backfillCapaCurricular(registroPlan, { cursoId });
    return { ...registroPlan, capaCurricular: capa, cursoId: capa.cursoId || registroPlan.cursoId || "" };
  } catch (error) {
    console.warn("[modoAulaService] Backfill de capa curricular no disponible:", error.message);
    return registroPlan;
  }
};

/**
 * FASE 6 — Contexto completo de Modo Aula para un curso y una fecha:
 * planificación activa, clase de hoy (o PRÓXIMA pendiente, nunca vacío),
 * indicador principal, instrumentos del día y evidencias esperadas.
 */
export const obtenerContextoModoAula = async (cursoId, fecha = fechaLocalISO(), { planes = null, curso = null } = {}) => {
  const lista = Array.isArray(planes)
    ? planes
    : (await obtenerPlanificacionesDetalladas()).data || [];
  if (!lista.length) return { plan: null, clase: null, esHoy: false, motivo: "sin-planes", instrumentos: [] };

  // Fase 10: selección delegada a obtenerPlanificacionActiva (curso → capa → reciente)
  let plan = await obtenerPlanificacionActiva(cursoId, { planes: lista });
  // F1: el curso no tiene plan propio → aviso visible, nunca el de otro grado
  if (!plan) return { plan: null, clase: null, esHoy: false, motivo: "sin-plan-del-curso", instrumentos: [] };

  // F1: plan guardado sin curso que encaja con este → atarlo (aspectos + instrumentos)
  let advertenciasVinculo = [];
  if (plan.vincularA) {
    const { vincularA, ...sinMarca } = plan;
    try {
      const vinculado = await vincularPlanificacionACurso(sinMarca, vincularA);
      plan = vinculado.plan;
      advertenciasVinculo = vinculado.advertencias;
    } catch (error) {
      plan = sinMarca;
      advertenciasVinculo = [`No se pudo vincular el plan a este curso: ${error.message}`];
    }
  }

  plan = await asegurarCapaCurricular(plan, { cursoId });

  const capa = plan.capaCurricular || null;
  const seleccion = capa
    ? (curso ? claseParaMostrar(capa, curso, plan.id) : obtenerClaseDeHoy(capa, fecha))
    : { clase: null, esHoy: false, motivo: "sin-capa" };
  const { clase, esHoy, motivo } = seleccion;

  const instrumentos = capa && clase
    ? await obtenerInstrumentosPorClase(plan.id, clase.claseId).catch(() => [])
    : [];

  const indicadorPrincipal = capa && clase
    ? capa.indicadoresSeleccionados.find((ind) => ind.id === clase.indicadorPrincipalId) || null
    : null;

  return {
    plan,
    capa,
    clase,
    esHoy,
    seleccion, // lo mismo con `saltada` (clase adelantada) y `hora` (hora extra)
    motivo, // "hoy" | "adelantada" | "extra" | "proxima" | "ultima" | "sin-fechas" | "sin-capa" | "sin-planes"
    indicadorPrincipal,
    instrumentos,
    evidenciasEsperadas: clase?.evidenciasEsperadas || [],
    recursos: clase?.recursos || [],
    advertenciasVinculo,
  };
};

/** Instrumentos del día para un plan/clase (atajo Fase 6.6). */
export const obtenerInstrumentosDelDia = (planificacionId, claseId) =>
  obtenerInstrumentosPorClase(planificacionId, claseId);

/**
 * FASE 7 — "Evaluar y registrar": califica uno o varios estudiantes con un
 * instrumento y dispara todo el hilo. Por estudiante:
 *
 *   1. prepararResultadoInstrumento     (F4 — fuente de verdad)
 *   2. prepararNotasDeResultado         (F5 — regla 12, nunca pisa ajustes)
 *   3. prepararEvidenciaDeResultado     (F8 — banco de evidencias)
 *   4. sincronizarEvaluacionesPedagogicas (puente legacy: resumen de la
 *      evaluación + expediente; F7: ya no crea otra evidencia ni escribe la
 *      celda de la C.F., que sale de las notas por indicador)
 *
 * Nunca falla silenciosamente: devuelve { exitosos, errores, avisos }: errores por
 * estudiante y avisos de lo que no se guardó fuera de las notas (resumen, expediente).
 *
 * Etapa B: lee una sola vez y escribe el curso por lotes (antes, unas 10
 * operaciones seguidas por estudiante). Lo de un estudiante se guarda entero o no
 * se guarda; un dato inválido solo detiene al suyo.
 *
 * @param {object} params
 *   - instrumento: doc de usuarios/{uid}/instrumentos (con capa: indicadorIds…)
 *   - aplicaciones: [{ estudianteId, estudianteNombre, puntajeObtenido,
 *                      estado?, observacionDocente?, detalleCriterios? }]
 *   - claseTitulo: para contextualizar la evidencia
 *   - sincronizarLegacy: mantener el puente al registro por competencias (default true)
 */
export const evaluarYRegistrar = async ({ instrumento, aplicaciones = [], claseTitulo = "", sincronizarLegacy = true }) => {
  if (!instrumento) throw new Error("Selecciona el instrumento del día antes de evaluar");
  if (!aplicaciones.length) throw new Error("Coloca al menos una calificación para registrar");

  const exitosos = [];
  const errores = [];

  // Cargar una sola vez el contexto del plan para las consolidaciones
  const planificacionId = instrumento.planificacionId || "";
  let instrumentosPlan = [];
  let resultadosPlan = [];
  let aspectosPlan = [];
  if (planificacionId) {
    try {
      [instrumentosPlan, resultadosPlan, aspectosPlan] = await Promise.all([
        obtenerInstrumentosPorPlanificacion(planificacionId),
        obtenerResultadosPorPlanificacion(planificacionId),
        instrumento.cursoId ? obtenerAspectosPorPlanificacion(instrumento.cursoId, planificacionId) : [],
      ]);
    } catch (error) {
      // Sin las notas anteriores, la nueva las reemplazaría en el Registro
      return {
        exitosos: [],
        errores: aplicaciones.map((aplicacion) => ({
          estudianteId: aplicacion.estudianteId,
          mensaje: `No se pudieron leer las notas anteriores del plan (${error.message}). La nota no se guardó; intenta otra vez.`,
        })),
      };
    }
  }
  instrumentosPlan = instrumentosConElAplicado(instrumentosPlan, instrumento);

  const fallo = (aplicacion, error) => errores.push({
    estudianteId: aplicacion.estudianteId,
    mensaje: `No se pudo registrar la evaluación de ${aplicacion.estudianteNombre || aplicacion.estudianteId}: ${error.message}`,
  });

  // Preparar a todos a la vez (leer y calcular), sin escribir todavía
  const preparados = (await Promise.all(aplicaciones.map(async (aplicacion) => {
    try {
      // 1. Resultado (fuente de verdad)
      const { resultado, escrituras, delInstrumento } = prepararResultadoInstrumento({
        instrumento,
        estudianteId: aplicacion.estudianteId,
        estudianteNombre: aplicacion.estudianteNombre || "",
        puntajeObtenido: aplicacion.puntajeObtenido,
        estado: aplicacion.estado || "evaluado",
        observacionDocente: aplicacion.observacionDocente || "",
        detalleCriterios: aplicacion.detalleCriterios || [],
      });

      // 2. Mi Registro (regla 12) — con los resultados del estudiante al día
      const registro = await prepararNotasDeResultado(resultado, {
        instrumentos: instrumentosPlan,
        resultadosEstudiante: [
          ...resultadosPlan.filter((r) =>
            String(r.estudianteId) === String(aplicacion.estudianteId) &&
            r.resultadoId !== resultado.resultadoId
          ),
          resultado,
        ],
        aspectosPlan,
      });

      // 3. Evidencia vinculada (estudiante + curso + plan + clase + indicador + instrumento)
      const evidencia = prepararEvidenciaDeResultado(resultado, { instrumento, claseTitulo });

      const grupo = {
        aplicacion, resultado, delInstrumento, evidencia: evidencia?.payload || null,
        registro: { notas: registro.notas, desactualizadas: registro.desactualizadas },
        escrituras: [...escrituras, ...registro.escrituras, ...(evidencia?.escrituras || [])],
      };
      // Si algo de este estudiante no es válido, falla solo él y no su lote
      ponerEnLote(writeBatch(db), grupo.escrituras);
      return grupo;
    } catch (error) {
      fallo(aplicacion, error);
      return null;
    }
  }))).filter(Boolean);

  // Escribir por lotes: lo de un estudiante va entero en el mismo lote
  const guardados = [];
  for (const lote of repartirEnLotes(preparados, { reservadas: 1 })) {
    try {
      await ponerEnLote(writeBatch(db), [...lote.flatMap((g) => g.escrituras), lote[lote.length - 1].delInstrumento]).commit();
      guardados.push(...lote);
    } catch (error) {
      lote.forEach((g) => fallo(g.aplicacion, error));
    }
  }
  // Resultados nuevos: la caché de resultados (avanceCurricularService) queda
  // vieja. Se vacía siempre que se intentó escribir, aunque un lote fallara: la
  // siguiente lectura va a Firestore (2026-12-02). Es la única ruta que escribe
  // instrumentoResultados (Instrumentos, Modo Aula y Actividades pasan por aquí).
  if (preparados.length) invalidarCacheAvance();
  guardarEvidenciasLocales(guardados.map((g) => g.evidencia).filter(Boolean));

  // Nota quitada (pendiente): su evidencia se retira, no se borra
  await Promise.all(guardados.map(async (g) => {
    try {
      if (!g.evidencia) await retirarEvidenciaDeResultado(g.resultado);
      exitosos.push({ estudianteId: g.aplicacion.estudianteId, resultado: g.resultado, registro: g.registro, evidencia: g.evidencia });
    } catch (error) {
      fallo(g.aplicacion, error);
    }
  }));

  // 4. Puente legacy (resumen de la evaluación + expediente), una vez por curso.
  // Las notas ya están guardadas; si esto falla se dice, no solo por consola.
  const avisos = [];
  const evaluados = guardados.filter((g) => g.resultado.estado === "evaluado");
  if (sincronizarLegacy && evaluados.length) {
    const legado = await sincronizarEvaluacionesPedagogicas({
      instrumento,
      cursoId: evaluados[0].resultado.cursoId,
      evaluados: evaluados.map(({ aplicacion, resultado, evidencia }) => ({
        // F7: sin segunda evidencia ni celda de la C.F. (sale de las notas por indicador)
        evidenciaDelResultado: evidencia?.evidenciaId || evidencia?.id || "",
        aplicacion: {
          estudianteId: resultado.estudianteId,
          estudiante: resultado.estudianteNombre || aplicacion.estudianteNombre || aplicacion.estudianteId,
          fecha: resultado.fechaEvaluacion,
          periodo: resultado.periodo,
          puntosObtenidos: resultado.puntajeObtenido,
          calificacionObtenida: resultado.puntajeObtenido,
          valorMaximo: resultado.puntajeMaximo,
          porcentajeObtenido: resultado.porcentaje,
          observacion: resultado.observacionDocente,
          indicadoresEvaluados: instrumento.indicadores || [],
          detalle: { fuente: "evaluar-y-registrar", claseId: resultado.claseId },
        },
      })),
    }).catch((error) => {
      // E2d-2: un fallo inesperado del puente también se avisa por estudiante.
      // No se sabe qué llegó a guardarse: se nombran el resumen y el expediente.
      console.error("[evaluarYRegistrar] Puente legacy falló:", error);
      return {
        avisos: evaluados.map(({ aplicacion, resultado }) => ({
          estudianteId: resultado.estudianteId,
          nombre: resultado.estudianteNombre || aplicacion.estudianteNombre || aplicacion.estudianteId,
          fallosNube: ["resumen", "expediente"],
        })),
      };
    });
    // E2d-2: avisos por estudiante { estudianteId, nombre, fallosNube } → mensajeAvisosExpediente
    avisos.push(...(legado?.avisos || []));
  }

  return { exitosos, errores, avisos };
};
