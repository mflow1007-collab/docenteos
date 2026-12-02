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

/**
 * Reparto del grupo por tramos (los de siempre: 90 / 70 / 60). Un estudiante sin
 * nota va a `sinNotas`, nunca a «en riesgo» (2026-12-02).
 */
export const contarPorTramo = (estudiantes = []) => estudiantes.reduce(
  (acum, estudiante) => {
    const p = estudiante?.promedio;
    if (!tienePromedio(p)) acum.sinNotas += 1;
    else if (p >= 90) acum.excelente += 1;
    else if (p >= 70) acum.bueno += 1;
    else if (p >= 60) acum.regular += 1;
    else acum.riesgo += 1;
    return acum;
  },
  { excelente: 0, bueno: 0, regular: 0, riesgo: 0, sinNotas: 0 }
);
