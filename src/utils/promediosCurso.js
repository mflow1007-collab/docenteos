/**
 * Promedios de curso: un curso sin notas es «sin datos», nunca 0 (2026-12-02).
 * PURO.
 */

/** ¿El curso (o estudiante) tiene promedio? null / undefined / NaN = sin datos. */
export const tienePromedio = (valor) => typeof valor === "number" && Number.isFinite(valor);

/**
 * Promedio global de varios cursos: solo los que tienen notas. Devuelve el valor
 * (null si ninguno tiene) y sobre cuántos se calcula.
 */
export const promedioGlobal = (cursos = []) => {
  const conNotas = cursos.filter((c) => tienePromedio(c?.promedio));
  return {
    valor: conNotas.length ? Math.round(conNotas.reduce((a, c) => a + c.promedio, 0) / conNotas.length) : null,
    conNotas: conNotas.length,
    total: cursos.length,
  };
};

/** «sobre 2 de 3 cursos» / «ningún curso tiene notas todavía». */
export const textoSobreCursos = ({ conNotas = 0, total = 0 } = {}) => {
  if (!total) return "";
  if (!conNotas) return "ningún curso tiene notas todavía";
  return `sobre ${conNotas} de ${total} curso${total === 1 ? "" : "s"}`;
};

/** Cómo se muestra un promedio: el número, o «—» sin datos. */
export const mostrarPromedio = (valor, sufijo = "") => (tienePromedio(valor) ? `${valor}${sufijo}` : "—");
