/**
 * E2d-2 / E2e (auditoría 2026-11-27): texto para el docente cuando la evaluación
 * se guardó pero algo secundario no llegó a la nube. El texto dice qué falló:
 * si fue la nota, NO puede decir "Mi Registro actualizado". Volver a guardar es
 * seguro: ids deterministas, fusión por id y la regla 12 en transacción.
 *
 * Qué puede fallar (fallosNube):
 * - "nota", "aspecto", "registro": la nota en Mi Registro.
 * - "resumen": el resumen de la evaluación en el registro del curso (el puente
 *   por lotes). Mi Registro (notas por indicador) sí quedó.
 * - "expediente", "evidencia": el expediente del estudiante.
 * - "puente": valor antiguo, sin saber cuál de los dos; se trata como ambos.
 */
const DEL_REGISTRO = new Set(["nota", "aspecto", "registro"]);
const DEL_RESUMEN = new Set(["resumen", "puente"]);
const DEL_EXPEDIENTE = new Set(["expediente", "evidencia", "puente"]);

const enumerar = (partes) => (partes.length > 1
  ? `${partes.slice(0, -1).join(", ")} ni ${partes[partes.length - 1]}`
  : partes[0]);

export const mensajeAvisosExpediente = (avisos = []) => {
  if (!avisos.length) return "";
  const nombres = avisos.map((a) => a.nombre).join(", ");
  const cuales = avisos.length === 1 ? "ese estudiante" : "esos estudiantes";
  const fallos = avisos.flatMap((a) => a.fallosNube || []);
  const hay = (grupo) => fallos.some((f) => grupo.has(f));
  const registro = hay(DEL_REGISTRO);
  const resumen = hay(DEL_RESUMEN);
  // Sin fallos reconocidos (avisos antiguos sin fallosNube): el expediente, como antes
  const expediente = hay(DEL_EXPEDIENTE) || (!registro && !resumen);
  const partes = [
    registro && "la nota en Mi Registro",
    resumen && "el resumen de la evaluación en el registro del curso",
    expediente && "el expediente",
  ].filter(Boolean);
  const accion = `Revisa la conexión y vuelve a guardar la evaluación de ${cuales}.`;
  if (registro) {
    return `⚠️ La evaluación se guardó, pero no se actualizó ${enumerar(partes)} de ${nombres}. ${accion}`;
  }
  return `⚠️ Evaluación guardada y Mi Registro actualizado, pero no se actualizó ${enumerar(partes)} de ${nombres}. ${accion}`;
};
