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

/**
 * Día AAAA-MM-DD, en hora de República Dominicana, de una fecha GUARDADA.
 * Se usa al LEER (período de una nota o una evidencia), así que también quedan
 * bien los datos ya guardados, sin tocarlos:
 * - «2026-10-30» (solo día) → igual;
 * - ISO con hora y zona («2026-10-31T01:00:00.000Z», «…-04:00») → el día en RD
 *   (una nota del 30 de octubre a las 9 p. m. es del 30, no del 31 en UTC);
 * - ISO con hora sin zona → sus 10 primeros caracteres (ya es hora local);
 * - Timestamp de Firestore o Date → el día en RD.
 * "" si no hay fecha o no se entiende.
 */
export const diaRDDe = (valor) => {
  if (!valor) return "";
  if (typeof valor === "string") {
    const s = valor.trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return "";
    if (/T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const d = new Date(s);
      return Number.isNaN(d.getTime()) ? s.slice(0, 10) : fechaRD(d);
    }
    return s.slice(0, 10);
  }
  const d = typeof valor.toDate === "function" ? valor.toDate() : valor instanceof Date ? valor : null;
  return d && !Number.isNaN(d.getTime()) ? fechaRD(d) : "";
};
