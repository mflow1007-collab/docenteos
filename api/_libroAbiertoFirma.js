/**
 * URL firmada de corta duración para leer un libro de Libro Abierto en DocenteOS.
 *
 * El visor de la Biblioteca es un <iframe>: no puede mandar la cabecera
 * Authorization. Así que el cliente pide primero, CON su token de Firebase en la
 * cabecera, una URL firmada (HMAC-SHA256) y la pone en el iframe. La firma va
 * ligada al libro y al uid y caduca a las 3 horas (una clase entera: el visor
 * sigue pidiendo partes del PDF mientras se lee). El token de Firebase nunca
 * va en la URL. El GET del PDF solo acepta una firma válida y vigente.
 *
 * El prefijo "_" hace que Vercel NO publique este archivo como función.
 * Secreto: variable de entorno LIBRO_ABIERTO_URL_SECRET (solo servidor).
 *
 * Verificación: scripts/test-libro-abierto-firma.mjs
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isAdminUser, verifyFirebaseToken } from "./_firebaseAuth.js";

export const RUTA_PDF_LIBRO = "/api/materiales/libro-abierto-pdf";
/** Caducidad de la firma: 3 horas, para leer en clase sin que el visor se corte. */
export const DURACION_FIRMA_MS = 3 * 60 * 60 * 1000;
/** Margen para relojes: una firma no puede caducar más tarde de esto. */
const MARGEN_RELOJ_MS = 60 * 1000;
/** Mínimo razonable para el secreto (32 bytes en hex son 64 caracteres). */
const LARGO_MINIMO_SECRETO = 32;

export const secretoFirmaLibro = () => {
  const secreto = process.env.LIBRO_ABIERTO_URL_SECRET || "";
  return secreto.length >= LARGO_MINIMO_SECRETO ? secreto : "";
};

const calcularFirma = (secreto, bookId, uid, exp) =>
  createHmac("sha256", secreto).update(`libro-abierto-pdf\n${bookId}\n${uid}\n${exp}`).digest("base64url");

/**
 * Crea la URL firmada (relativa) del PDF de un libro.
 * @returns {{ url: string, exp: number }}
 */
export const firmarUrlLibro = ({ bookId, uid, secreto, ahora = Date.now(), duracionMs = DURACION_FIRMA_MS }) => {
  if (!secreto) throw new Error("Falta LIBRO_ABIERTO_URL_SECRET en el servidor.");
  if (!bookId || !uid) throw new Error("Faltan el libro o el usuario para firmar.");
  const exp = ahora + duracionMs;
  const parametros = new URLSearchParams({
    id: bookId,
    stream: "1",
    u: uid,
    exp: String(exp),
    sig: calcularFirma(secreto, bookId, uid, exp),
  });
  return { url: `${RUTA_PDF_LIBRO}?${parametros.toString()}`, exp };
};

/**
 * Comprueba la firma de una petición del PDF.
 * @returns {{ ok: true } | { ok: false, motivo: "sin_secreto"|"sin_firma"|"caducada"|"invalida" }}
 */
export const verificarFirmaLibro = ({ bookId, uid, exp, sig, secreto, ahora = Date.now() }) => {
  if (!secreto) return { ok: false, motivo: "sin_secreto" };
  if (!bookId || !uid || !exp || !sig) return { ok: false, motivo: "sin_firma" };
  const vence = Number(exp);
  if (!Number.isFinite(vence) || !/^\d+$/.test(String(exp))) return { ok: false, motivo: "invalida" };
  if (vence <= ahora) return { ok: false, motivo: "caducada" };
  // Una firma con caducidad más lejana que la permitida no la pudo emitir este servidor.
  if (vence > ahora + DURACION_FIRMA_MS + MARGEN_RELOJ_MS) return { ok: false, motivo: "invalida" };
  const esperada = Buffer.from(calcularFirma(secreto, bookId, uid, vence));
  const recibida = Buffer.from(String(sig));
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
    return { ok: false, motivo: "invalida" };
  }
  return { ok: true };
};

/**
 * Quién puede pedir una URL firmada: token de Firebase válido en la cabecera y
 * correo verificado (como /api/ai/generate; la cuenta admin exacta queda exenta).
 * @returns {Promise<{ ok: true, user: object } | { ok: false, status: number, error: string }>}
 */
export const autorizarLectorLibro = async (authHeader, { verificarToken = verifyFirebaseToken } = {}) => {
  const header = String(authHeader || "");
  const idToken = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!idToken) return { ok: false, status: 401, error: "No autorizado" };
  const user = await verificarToken(idToken);
  if (!user) return { ok: false, status: 401, error: "Token inválido o expirado" };
  if (!user.emailVerified && !isAdminUser(user)) {
    return {
      ok: false,
      status: 403,
      error: "Verifica tu correo electrónico para leer los libros. Revisa tu bandeja de entrada y vuelve a iniciar sesión.",
    };
  }
  return { ok: true, user };
};
