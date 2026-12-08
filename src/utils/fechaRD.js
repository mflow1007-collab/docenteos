/**
 * «Hoy» en República Dominicana (America/Santo_Domingo, UTC−4, sin horario de verano).
 *
 * `new Date().toISOString().slice(0, 10)` da el día en UTC: desde las 8:00 p. m. de RD
 * ya es «mañana». Para cualquier «hoy» que decida algo (clase del día, aviso de entrega
 * de Reportes, fecha de inicio por defecto) se usa esto.
 * PURO salvo el reloj por defecto. Verificación: scripts/test-fecha-rd.mjs
 */
export const ZONA_RD = "America/Santo_Domingo";

const formatoRD = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_RD, year: "numeric", month: "2-digit", day: "2-digit" });

/** AAAA-MM-DD en República Dominicana para ese instante (por defecto, ahora). */
export const fechaRD = (instante = new Date()) => formatoRD.format(instante);

/** Día de la semana en República Dominicana (0 = domingo … 6 = sábado). */
export const diaSemanaRD = (instante = new Date()) => new Date(`${fechaRD(instante)}T12:00:00Z`).getUTCDay();
