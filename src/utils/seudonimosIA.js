/**
 * Datos de estudiantes fuera de las peticiones a la IA (aviso de privacidad de la beta:
 * «los datos de estudiantes quedan excluidos de las solicitudes a servicios de IA»).
 *
 * Cada estudiante se manda como «Estudiante N». La respuesta de la IA llega con esos
 * seudónimos y el cliente vuelve a poner los nombres (solo en pantalla). Los nombres
 * que el docente escriba a mano en su solicitud también se cambian antes de enviar.
 * Teléfonos, cédulas (con y sin guiones) y correos se cambian por «[dato omitido]».
 * PURO. Verificación: scripts/test-ia-sin-estudiantes.mjs
 */

const sinTildes = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Asigna un seudónimo a cada estudiante (por id; si no tiene, por nombre), en el orden
 * en que aparecen. El mismo estudiante en dos listas recibe el mismo seudónimo.
 * @param {{ id?: string, nombre?: string }[]} estudiantes
 */
export const crearSeudonimos = (estudiantes = []) => {
  const porClave = new Map();
  const nombres = new Map(); // seudónimo → nombre real
  let n = 0;
  for (const est of estudiantes) {
    const nombre = String(est?.nombre || "").trim();
    const clave = String(est?.id || "") || `n:${sinTildes(nombre).toLowerCase()}`;
    if (!nombre && !est?.id) continue;
    if (!porClave.has(clave)) {
      n += 1;
      const seudonimo = `Estudiante ${n}`;
      porClave.set(clave, seudonimo);
      nombres.set(seudonimo, nombre || seudonimo);
    }
  }
  const seudonimoDe = (est) => porClave.get(String(est?.id || "") || `n:${sinTildes(String(est?.nombre || "").trim()).toLowerCase()}`) || "Estudiante";
  return { seudonimoDe, nombres };
};

/**
 * Cambia en un texto libre (lo que escribe el docente) cada nombre de estudiante conocido
 * por su seudónimo: el nombre completo y, si no es ambiguo, cada palabra del nombre de 3
 * letras o más. Sin distinguir mayúsculas ni tildes.
 */
export const ocultarNombresEnTexto = (texto, { nombres } = {}) => {
  let salida = String(texto || "");
  if (!nombres?.size) return salida;
  // Nombres completos primero (los más largos antes, para no partirlos)
  const completos = [...nombres].filter(([, real]) => real).sort((a, b) => b[1].length - a[1].length);
  // Palabras sueltas que solo pertenecen a un estudiante
  const duenos = new Map();
  for (const [seud, real] of completos) {
    for (const palabra of sinTildes(real).toLowerCase().split(/\s+/).filter((p) => p.length >= 3)) {
      duenos.set(palabra, duenos.has(palabra) && duenos.get(palabra) !== seud ? null : seud);
    }
  }
  const reemplazar = (patron, seud) => {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${patron})(?=$|[^\\p{L}\\p{N}])`, "giu");
    salida = salida.replace(re, (_m, antes) => `${antes}${seud}`);
  };
  const patronSinTildes = (s) => [...sinTildes(s)].map((c) => {
    const base = escaparRegex(c);
    const conTilde = { a: "aá", e: "eé", i: "ií", o: "oó", u: "uúü", n: "nñ" }[c.toLowerCase()];
    return conTilde ? `[${conTilde}${conTilde.toUpperCase()}]` : base;
  }).join("").replace(/\s+/g, "\\s+");
  for (const [seud, real] of completos) reemplazar(patronSinTildes(real), seud);
  for (const [palabra, seud] of duenos) if (seud) reemplazar(patronSinTildes(palabra), seud);
  return salida;
};

/**
 * Pone los nombres reales donde la IA escribió «Estudiante N» (o «estudiante N»).
 * Solo los seudónimos de esta petición; los demás números se dejan tal cual.
 * Aplicarlo SIEMPRE al texto acumulado (no a cada trozo del streaming).
 */
export const reponerNombres = (texto, { nombres } = {}) =>
  String(texto || "").replace(/\b([Ee]studiante)\s+#?(\d+)\b/g, (m, _p, num) => nombres?.get(`Estudiante ${num}`) || m);

/** ¿Aparece en el texto algún nombre real? (para los tests y como comprobación final) */
export const contieneNombre = (texto, nombresReales = []) => {
  const t = sinTildes(texto).toLowerCase();
  return nombresReales.filter(Boolean).some((n) => t.includes(sinTildes(n).toLowerCase()));
};

// ── Datos de contacto e identidad ─────────────────────────────────────────────
export const DATO_OMITIDO = "[dato omitido]";

/**
 * Cambia por «[dato omitido]» los correos, las cédulas dominicanas (000-0000000-0, con
 * o sin guiones) y los teléfonos (809/829/849 con o sin +1, paréntesis, espacios,
 * puntos o guiones; cualquier número de 10 cifras agrupado 3-3-4; y el local 000-0000).
 * No toca notas, porcentajes ni fechas (AAAA-MM-DD).
 */
export const ocultarDatosContacto = (texto) => String(texto || "")
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, DATO_OMITIDO)
  .replace(/(?<![\d-])\d{3}[-\s]?\d{7}[-\s]?\d(?![\d-])/g, DATO_OMITIDO)
  .replace(/(?:\+?1[\s.-]?)?\(?\b8[024]9\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, DATO_OMITIDO)
  .replace(/(?<![\d-])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d-])/g, DATO_OMITIDO)
  .replace(/(?<![\d-])\d{3}-\d{4}(?![\d-])/g, DATO_OMITIDO);

/** Lo que se aplica a todo texto que va a la IA: primero contactos, luego nombres. */
export const limpiarTextoParaIA = (texto, seudonimos) =>
  ocultarNombresEnTexto(ocultarDatosContacto(texto), seudonimos);
