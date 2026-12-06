/**
 * Pide al servidor la URL firmada para leer un libro de Libro Abierto en el visor
 * de la Biblioteca (auditoría beta 2.1).
 *
 * El token de Firebase va SOLO en la cabecera Authorization, nunca en la URL. El
 * servidor devuelve una URL firmada que caduca a los 10 minutos; esa es la que va
 * en el <iframe>.
 *
 * Verificación: scripts/test-libro-abierto-firma.mjs
 */

const RUTA_PDF_LIBRO = "/api/materiales/libro-abierto-pdf";

/** Petición para pedir la URL firmada: el id en la URL, el token en la cabecera. */
export const peticionUrlFirmadaLibro = (bookId, idToken) => ({
  url: `${RUTA_PDF_LIBRO}?${new URLSearchParams({ id: String(bookId || ""), firmar: "1" }).toString()}`,
  init: {
    method: "GET",
    headers: { Accept: "application/json", Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  },
});

const mensajeSegunEstado = (status, cuerpo) => {
  if (status === 401) return "Tu sesión caducó. Vuelve a iniciar sesión para leer el libro.";
  if (status === 403) return cuerpo?.error || "Verifica tu correo electrónico para leer los libros.";
  return cuerpo?.error || `No fue posible abrir el libro (${status}).`;
};

/**
 * @param {string} bookId
 * @param {{ obtenerToken: () => Promise<string>, fetchFn?: typeof fetch }} deps
 * @returns {Promise<{ url: string, exp: number }>}
 */
export const pedirUrlFirmadaLibro = async (bookId, { obtenerToken, fetchFn = fetch } = {}) => {
  const idToken = obtenerToken ? await obtenerToken() : "";
  if (!idToken) throw new Error("Inicia sesión para leer el libro.");
  const { url, init } = peticionUrlFirmadaLibro(bookId, idToken);
  const respuesta = await fetchFn(url, init);
  const cuerpo = await respuesta.json().catch(() => null);
  if (!respuesta.ok) throw new Error(mensajeSegunEstado(respuesta.status, cuerpo));
  const firmada = String(cuerpo?.url || "");
  // Solo URLs de este mismo endpoint, y nunca con el token de Firebase dentro.
  if (!firmada.startsWith(`${RUTA_PDF_LIBRO}?`) || firmada.includes(idToken)) {
    throw new Error("El servidor devolvió un enlace de lectura no válido.");
  }
  return { url: firmada, exp: Number(cuerpo?.exp) || 0 };
};
