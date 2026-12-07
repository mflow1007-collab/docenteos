/**
 * Petición de Reportes a la IA SIN datos de estudiantes (aviso de privacidad de la beta).
 * Los estudiantes en riesgo y destacados van como «Estudiante N» (con su promedio, que
 * no identifica); la solicitud del docente se limpia de nombres conocidos y de teléfonos,
 * cédulas y correos («[dato omitido]»). Devuelve los
 * seudónimos para que la página reponga los nombres al recibir la respuesta.
 * PURO. Verificación: scripts/test-ia-sin-estudiantes.mjs
 */
import { crearSeudonimos, limpiarTextoParaIA, ocultarDatosContacto } from "./seudonimosIA.js";

export const construirPeticionReportes = ({ cursos = [], accion = null, solicitud = "" } = {}) => {
  const todos = cursos.flatMap((curso) => curso?.estudiantesDetalle ?? []);
  const seudonimos = crearSeudonimos(todos);
  const linea = (est) => `${seudonimos.seudonimoDe(est)} (${est.promedio ?? "s/n"})`;

  const resumenCursos = cursos.map((curso) => {
    const estudiantes = curso?.estudiantesDetalle ?? [];
    const enRiesgo = estudiantes.filter((est) => (est.promedio ?? 100) < 70);
    const destacados = estudiantes.filter((est) => (est.promedio ?? 0) >= 90);
    return [
      `Curso: ${curso.nombre}`,
      `Área: ${curso.area || "General"}`,
      `Promedio: ${curso.promedio ?? "sin datos"}`,
      `Estudiantes: ${curso.estudiantes ?? estudiantes.length ?? 0}`,
      `En riesgo: ${enRiesgo.map(linea).join(", ") || "ninguno"}`,
      `Destacados: ${destacados.map(linea).join(", ") || "ninguno"}`,
    ].join("\n");
  }).join("\n\n");

  const prompt = [
    `Acción solicitada: ${accion?.titulo || "Reporte pedagógico"}`,
    `Solicitud del docente: ${limpiarTextoParaIA(solicitud, seudonimos)}`,
    "",
    "Datos reales disponibles (cada estudiante va con un seudónimo, «Estudiante N»: úsalo tal cual en el reporte):",
    resumenCursos || "No hay datos de cursos filtrados.",
    "",
    "Entrega un borrador editable con: título, contexto, hallazgos, acciones recomendadas y próximos pasos.",
  ].join("\n");

  // Ninguna línea sale con un teléfono, una cédula o un correo
  return { prompt: ocultarDatosContacto(prompt), seudonimos };
};
