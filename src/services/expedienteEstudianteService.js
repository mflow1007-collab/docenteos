import { doc, getDoc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase.js';
import { conTiempoLimite } from '../utils/vigilarEscritura.js';
import { MINIMO_APROBATORIO, calcularResumenEstudiante, limpiarFlotante, normalizarNotasCompetencias, notaFinalPeriodo, rpInvalida } from '../utils/resumenCalificaciones.js';

// E2d: topes únicos del expediente, compartidos por los dos escritores
// (este servicio y nucleoPedagogicoService). Antes el timeline se recortaba a
// 60 aquí y a 80 allá: cada guardado desde el Registro borraba las 61–80.
export const TOPE_TIMELINE_EXPEDIENTE = 80;
export const TOPE_EVIDENCIAS_EXPEDIENTE = 120;

// ─── ID determinístico por estudiante dentro de un curso ──────────────────────
export function estudianteDocId(cursoId, estId) {
  return `${cursoId}_${estId}`;
}

// ─── Promedio = la C.F. oficial del Registro (punto único de cálculo) ──────────
// Recibe las notas tal como las ve el Registro (bloques). Antes había aquí una
// copia de la regla que redondeaba la C.F. a 1 decimal en vez de a entero.
function calcularPromedioDesdeNotas(notas) {
  if (!notas?.competencias?.length) return null;
  const { cf } = calcularResumenEstudiante(normalizarNotasCompetencias(notas, notas.competencias.length));
  return cf > 0 ? cf : null;
}

// ─── Calcula % de asistencia de un estudiante ─────────────────────────────────
function calcularAsistenciaDesdeRegistro(asistenciaRegistro, estId) {
  if (!Array.isArray(asistenciaRegistro)) return null;
  const reg = asistenciaRegistro.find((a) => a.id === estId);
  if (!reg?.meses) return null;
  const todos = Object.values(reg.meses).flatMap((s) => s.flat());
  const total = todos.filter((x) => x !== '').length;
  if (!total) return null;
  const presentes =
    todos.filter((x) => x === 'P').length +
    Math.floor(todos.filter((x) => x === 'E').length / 2);
  return Math.round((presentes / total) * 100);
}

// ─── Construye lista de evaluaciones legibles desde las notas ─────────────────
export function buildEvaluaciones(notas, area) { // exportada para el test
  if (!notas?.competencias) return [];
  const hoy = new Date().toLocaleDateString('es-DO', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
  const items = [];
  notas.competencias.forEach((comp, ci) => {
    comp.periodos.forEach((per, pi) => {
      const p = Number(per.p);
      const rp = Number(per.rp);
      if (p > 0) {
        // Final del período (punto único: RP < P no cuenta), sin ruido de coma
        // flotante. Mismos campos y tipos que antes: calificacion sigue siendo texto.
        const final = limpiarFlotante(notaFinalPeriodo(per));
        items.push({
          fecha: hoy,
          actividad: `Período ${pi + 1} — Competencia ${ci + 1}`,
          area,
          calificacion: `${final}%`,
          estado: final >= MINIMO_APROBATORIO ? 'Aprobado' : 'En riesgo',
          observacion: rp > 0
            ? `Recuperación: ${limpiarFlotante(rp)}%${rpInvalida(per) ? ' (menor que P: no cuenta hasta corregirla)' : ''}`
            : '',
        });
      }
    });
  });
  return items;
}

// ─── Construye entradas de timeline para el estudiante ────────────────────────
function buildTimeline({ est, notas, asistenciaRegistro, cursoNombre, area }) {
  const entries = [];
  const hoy = new Date().toLocaleDateString('es-DO', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
  const ts = Date.now();

  // Evaluaciones por período
  notas?.competencias?.forEach((comp, ci) => {
    comp.periodos.forEach((per, pi) => {
      // Misma final del período que en las evaluaciones (no la P cruda)
      const valor = Number(per.p) > 0 ? limpiarFlotante(notaFinalPeriodo(per)) : 0;
      if (valor > 0) {
        entries.push({
          id: `eval_c${ci}_p${pi}_${ts}`,
          fecha: hoy,
          tipo: 'evaluacion',
          titulo: `Período ${pi + 1} · Competencia ${ci + 1}`,
          subtitulo: `${area} · ${valor}%`,
          valor,
          icono: '📝',
          area,
          cursoNombre,
        });
      }
    });
  });

  // Asistencia por mes
  const reg = Array.isArray(asistenciaRegistro)
    ? asistenciaRegistro.find((a) => a.id === est.id)
    : null;
  if (reg?.meses) {
    Object.entries(reg.meses).forEach(([mes, semanas]) => {
      const flat = semanas.flat();
      const total = flat.filter((x) => x !== '').length;
      if (!total) return;
      const presentes =
        flat.filter((x) => x === 'P').length +
        Math.floor(flat.filter((x) => x === 'E').length / 2);
      const pct = Math.round((presentes / total) * 100);
      entries.push({
        id: `asis_${mes}_${ts}`,
        fecha: hoy,
        tipo: 'asistencia',
        titulo: `Asistencia ${mes}`,
        subtitulo: `${pct}% — ${presentes} de ${total} días`,
        valor: pct,
        icono: '📅',
        area,
        cursoNombre,
      });
    });
  }

  return entries;
}

// ─── Escribe el expediente de todos los estudiantes (fire-and-forget) ─────────
export async function escribirExpedienteDesdeRegistro({
  estudiantes,
  notasEstudiantes,
  asistencia: asistenciaRegistro,
  observaciones,
  cursoId,
  cursoNombre,
  area,
  grado,
  estudiantesModificados = null,
}) {
  if (!auth?.currentUser || !db) return { fallidos: [] };
  const uid = auth.currentUser.uid;

  // Si se pasa una lista de IDs modificados, solo actualizar esos estudiantes
  const filtro = estudiantesModificados ? new Set(estudiantesModificados) : null;
  const estudiantesAActualizar = filtro
    ? estudiantes.filter((est) => filtro.has(est.id))
    : estudiantes;

  if (estudiantesAActualizar.length === 0) return { fallidos: [] };

  const writes = estudiantesAActualizar.map(async (est) => {
    const docId = estudianteDocId(cursoId, est.id);
    const notas = notasEstudiantes?.[est.id] ?? null;
    const promedio = calcularPromedioDesdeNotas(notas) ?? est.promedio ?? null;
    const asistenciaPct =
      calcularAsistenciaDesdeRegistro(asistenciaRegistro, est.id) ??
      est.asistencia ??
      null;
    const evaluaciones = buildEvaluaciones(notas, area);
    const nuevoTimeline = buildTimeline({
      est, notas, asistenciaRegistro, cursoNombre, area,
    });

    const ref = doc(db, 'usuarios', uid, 'expedientesEstudiantes', docId);

    // E2d: leer → fusionar → escribir en una transacción. Si otro escritor
    // (evidencias, otra pestaña) cambia el documento, Firestore repite la fusión
    // con lo nuevo: nadie borra lo que agregó el otro. Sin conexión rechaza.
    // E2c (auditoría 2026-11-27): si la lectura falla NO se escribe (con merge,
    // el timeline se reemplazaría solo con las entradas nuevas). El error
    // rechaza: allSettled lo cuenta como fallido y E2 lo deja pendiente.
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const timelinePrevio = snap.exists() ? (snap.data().timeline ?? []) : [];

      // Deduplicar por id y truncar
      const idsNuevos = new Set(nuevoTimeline.map((e) => e.id));
      const merged = [
        ...nuevoTimeline,
        ...timelinePrevio.filter((e) => !idsNuevos.has(e.id)),
      ].slice(0, TOPE_TIMELINE_EXPEDIENTE);

      tx.set(
        ref,
        {
          id: docId,
          nombre: est.nombre,
          cursoId,
          cursoNombre,
          area,
          grado,
          promedio,
          asistenciaPct,
          evaluaciones,
          observacion: observaciones?.[est.id] ?? '',
          timeline: merged,
          actualizadoEn: serverTimestamp(),
        },
        { merge: true }
      );
    });
  });

  // E2 (auditoría 2026-11-27): antes allSettled descartaba los fallos.
  const resultados = await Promise.allSettled(writes);
  const fallidos = [];
  resultados.forEach((r, i) => {
    if (r.status === 'rejected') {
      fallidos.push(estudiantesAActualizar[i].id);
      console.error('[expediente] No se actualizó el expediente de', estudiantesAActualizar[i].id, r.reason);
    }
  });
  return { fallidos };
}

/**
 * E2: escribe el expediente con tiempo límite y NUNCA lanza ni se queda esperando.
 * Devuelve { estado: 'ok' | 'parcial' | 'sin_conexion' | 'error', pendientes: [ids] }.
 * Los pendientes son los estudiantes que hay que volver a marcar como modificados.
 */
export async function escribirExpedienteConLimite(params, { esperaMs = 10000 } = {}) {
  const todos = params.estudiantesModificados ?? (params.estudiantes || []).map((e) => e.id);
  // 2026-12-01: sin el cálculo desde los indicadores «listo» el expediente no se
  // escribe (ni vacío ni con el promedio del documento del curso); quedan pendientes.
  if (params.estadoCalculo && params.estadoCalculo !== 'listo') {
    return { estado: 'omitido', pendientes: todos };
  }
  try {
    const r = await conTiempoLimite(escribirExpedienteDesdeRegistro(params), esperaMs);
    if (r.vencido) {
      console.warn('[expediente] Sin confirmar tras', esperaMs, 'ms; quedan pendientes', todos);
      return { estado: 'sin_conexion', pendientes: todos };
    }
    const fallidos = r.valor?.fallidos ?? [];
    return { estado: fallidos.length ? 'parcial' : 'ok', pendientes: fallidos };
  } catch (error) {
    console.error('[expediente] No se actualizó el expediente:', error);
    return { estado: 'error', pendientes: todos };
  }
}

// ─── Lee el expediente de un estudiante ──────────────────────────────────────
export async function obtenerExpedienteEstudiante(cursoId, estId) {
  if (!auth?.currentUser || !db) return null;
  const uid = auth.currentUser.uid;
  const ref = doc(db, 'usuarios', uid, 'expedientesEstudiantes', estudianteDocId(cursoId, estId));
  try {
    const snap = await getDoc(ref);
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}
