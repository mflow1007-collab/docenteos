/**
 * PR b: antes de reintentar una nota por indicador pendiente, mirar la nube.
 *  - «ya_esta»: la nube ya tiene ese mismo valor (p. ej., la escritura original llegó
 *    tarde, después del tiempo límite). No se escribe y el pendiente se quita.
 *  - «subir»: el actualizadoEn de la nube es IGUAL a la base (el que se leyó al editar):
 *    nadie la tocó desde entonces. O la nota no existía y sigue sin existir.
 *  - «conflicto»: distinto de la base y con otro valor. No se sobrescribe: elige el docente.
 * No usa la hora del equipo: un reloj adelantado o atrasado no cambia el resultado.
 * PURO.
 * Verificación: scripts/test-pendientes-sesion.mjs
 */

/** Milisegundos de un Timestamp de Firestore, una fecha ISO, un Date o un número. 0 si no hay. */
export const msDeFecha = (t) => {
  if (!t) return 0;
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.seconds === "number") return t.seconds * 1000 + Math.floor((t.nanoseconds || 0) / 1e6);
  if (t instanceof Date) return t.getTime();
  const n = typeof t === "number" ? t : Date.parse(t);
  return Number.isFinite(n) ? n : 0;
};

const mismoValor = (a = {}, b = {}) =>
  String(a.valorObtenido ?? "") === String(b.valorObtenido ?? "") &&
  String(a.observacion ?? "") === String(b.observacion ?? "");

/**
 * Sin relojes del equipo: compara con la BASE, el actualizadoEn de la nube que se leyó
 * cuando el docente editó (null si la nota no existía; undefined si no se sabe).
 * @param {object} local  la nota pendiente
 * @param {object|null} nube  el documento de la nube, o null si no existe
 * @param {number|null|undefined} base  ms del actualizadoEn leído al editar
 * @returns {"subir"|"ya_esta"|"conflicto"}
 */
export const decidirReintentoNota = (local, nube, base) => {
  if (mismoValor(local, nube || {}) && nube) return "ya_esta"; // p. ej., llegó tarde la escritura original
  if (!nube) return base ? "conflicto" : "subir"; // existía al editar y ya no: que decida el docente
  const msNube = msDeFecha(nube.actualizadoEn);
  if (base && msNube === base) return "subir"; // nadie la tocó desde que se leyó
  return "conflicto"; // la cambió otro (u otro equipo), o no se sabe: no se pisa
};

/** Lo que se guarda en el pendiente para que el docente elija. */
export const detalleConflictoNota = (local, nube) => ({
  nube: { valorObtenido: nube?.valorObtenido ?? "", actualizadoEn: msDeFecha(nube?.actualizadoEn) },
  local: { valorObtenido: local?.valorObtenido ?? "" },
});
