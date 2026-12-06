import { autorizarLectorLibro, firmarUrlLibro, secretoFirmaLibro, verificarFirmaLibro } from "../_libroAbiertoFirma.js";

const BASE_URL = "https://libroabierto-be.azurewebsites.net";
const PDF_URL_TTL_MS = 60 * 60 * 1000;
const PDF_RANGE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PDF_RANGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const PDF_RANGE_CACHE_MAX_CHUNK_BYTES = 2 * 1024 * 1024;
const pdfUrlCache = new Map();
const pdfRangeCache = new Map();
let pdfRangeCacheBytes = 0;

function getCredential(name) {
  if (!name || !/^[A-Z0-9_]+$/i.test(name)) return null;
  return process.env[name] || null;
}

async function readJson(response, label) {
  const text = await response.text();
  if (!text.trim()) {
    throw new Error(`${label} respondió vacío (${response.status})`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} no devolvió JSON válido: ${text.slice(0, 160)}`, { cause: error });
  }
}

function extractToken(loginData) {
  return (
    loginData?.data?.token ||
    loginData?.token ||
    loginData?.accessToken ||
    loginData?.data?.accessToken ||
    null
  );
}

function isValidBookId(value) {
  return /^[a-z0-9-]{12,}$/i.test(String(value || ""));
}

function normalizeBookId(value) {
  return String(value || "").trim().replace(/^libro-abierto-/i, "");
}

async function loginLibroAbierto() {
  const username = getCredential("LIBRO_ABIERTO_USER");
  const password = getCredential("LIBRO_ABIERTO_PASSWORD");

  if (!username || !password) {
    throw new Error("Configura LIBRO_ABIERTO_USER y LIBRO_ABIERTO_PASSWORD en el servidor.");
  }

  const loginResponse = await fetch(`${BASE_URL}/api/Auth/Login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Origin": "https://libroabierto.minerd.gob.do",
    },
    body: JSON.stringify({ email: username, password }),
  });
  const loginData = await readJson(loginResponse, "Login Libro Abierto");
  if (!loginResponse.ok) {
    throw new Error(loginData?.message || loginData?.data || "Credenciales rechazadas por Libro Abierto.");
  }

  const token = extractToken(loginData);
  if (!token) {
    throw new Error("Libro Abierto no devolvió token.");
  }
  return token;
}

async function getBookDetail(bookId, token) {
  const response = await fetch(`${BASE_URL}/api/Book/${bookId}`, {
    headers: {
      "Accept": "application/json",
      "Authorization": `Bearer ${token}`,
      "Origin": "https://libroabierto.minerd.gob.do",
    },
  });
  const data = await readJson(response, "Detalle Libro Abierto");
  if (!response.ok) {
    throw new Error(data?.message || data?.data || `Libro Abierto respondió ${response.status}`);
  }
  return data?.data || data;
}

function getPdfUrl(detail) {
  return detail?.pdfCode || detail?.pdfUrl || detail?.fileUrl || detail?.bookUrl || detail?.documentUrl || "";
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function getCachedPdfUrl(bookId) {
  const cached = pdfUrlCache.get(bookId);
  if (!cached) return "";
  if (cached.expiresAt <= Date.now()) {
    pdfUrlCache.delete(bookId);
    return "";
  }
  return cached.url;
}

function setCachedPdfUrl(bookId, url) {
  pdfUrlCache.set(bookId, {
    url,
    expiresAt: Date.now() + PDF_URL_TTL_MS,
  });
}

function getRangeCacheKey(pdfUrl, range) {
  return `${pdfUrl}::${range || "full"}`;
}

function getCachedRange(pdfUrl, range) {
  const key = getRangeCacheKey(pdfUrl, range);
  const cached = pdfRangeCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    pdfRangeCache.delete(key);
    pdfRangeCacheBytes -= cached.size;
    return null;
  }
  pdfRangeCache.delete(key);
  pdfRangeCache.set(key, cached);
  return cached;
}

function trimRangeCache() {
  while (pdfRangeCacheBytes > PDF_RANGE_CACHE_MAX_BYTES && pdfRangeCache.size) {
    const [oldestKey, oldest] = pdfRangeCache.entries().next().value;
    pdfRangeCache.delete(oldestKey);
    pdfRangeCacheBytes -= oldest.size;
  }
}

function setCachedRange(pdfUrl, range, payload) {
  if (!range || !payload?.body || payload.body.length > PDF_RANGE_CACHE_MAX_CHUNK_BYTES) return;
  const key = getRangeCacheKey(pdfUrl, range);
  const previous = pdfRangeCache.get(key);
  if (previous) {
    pdfRangeCacheBytes -= previous.size;
    pdfRangeCache.delete(key);
  }
  const cached = {
    ...payload,
    size: payload.body.length,
    expiresAt: Date.now() + PDF_RANGE_CACHE_TTL_MS,
  };
  pdfRangeCache.set(key, cached);
  pdfRangeCacheBytes += cached.size;
  trimRangeCache();
}

async function resolvePdfUrl(bookId) {
  const cachedUrl = getCachedPdfUrl(bookId);
  if (cachedUrl) return cachedUrl;

  const token = await loginLibroAbierto();
  const detail = await getBookDetail(bookId, token);
  const pdfUrl = getPdfUrl(detail);

  if (!pdfUrl) {
    const error = new Error("Libro Abierto no devolvió una URL de PDF para este libro.");
    error.statusCode = 404;
    throw error;
  }

  if (!isHttpUrl(pdfUrl)) {
    const error = new Error("Libro Abierto devolvió una URL de PDF inválida.");
    error.statusCode = 502;
    throw error;
  }

  setCachedPdfUrl(bookId, pdfUrl);
  return pdfUrl;
}

function redirectToPdf(pdfUrl, res) {
  res.statusCode = 302;
  res.setHeader("Location", pdfUrl);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-DocenteOS-Source", "Libro Abierto MINERD");
  return res.end();
}

async function streamPdf(pdfUrl, req, res, options = {}) {
  const range = req.headers?.range || (options.forceRange ? "bytes=0-65535" : "");
  const cached = getCachedRange(pdfUrl, range);

  if (cached) {
    res.statusCode = cached.statusCode;
    Object.entries(cached.headers).forEach(([name, value]) => {
      if (value) res.setHeader(name, value);
    });
    res.setHeader("X-DocenteOS-Cache", "HIT");
    if (req.method === "HEAD") return res.end();
    return res.end(cached.body);
  }

  const response = await fetch(pdfUrl, {
    headers: {
      "Accept": "application/pdf,*/*",
      "User-Agent": "DocenteOS-Lector/1.0",
      ...(range ? { Range: range } : {}),
    },
  });

  if (!response.ok && response.status !== 206) {
    throw new Error(`No fue posible descargar el PDF (${response.status}).`);
  }

  res.statusCode = response.status === 206 ? 206 : 200;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "private, max-age=21600");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("X-DocenteOS-Source", "Libro Abierto MINERD");
  res.setHeader("X-DocenteOS-Cache", "MISS");

  if (response.headers.get("content-length")) {
    res.setHeader("Content-Length", response.headers.get("content-length"));
  }
  if (response.headers.get("content-range")) {
    res.setHeader("Content-Range", response.headers.get("content-range"));
  }
  if (response.headers.get("etag")) {
    res.setHeader("ETag", response.headers.get("etag"));
  }
  if (response.headers.get("last-modified")) {
    res.setHeader("Last-Modified", response.headers.get("last-modified"));
  }

  if (req.method === "HEAD") {
    return res.end();
  }

  const cacheHeaders = {
    "Content-Type": "application/pdf",
    "Content-Disposition": "inline",
    "Cache-Control": "private, max-age=21600",
    "Accept-Ranges": "bytes",
    "X-DocenteOS-Source": "Libro Abierto MINERD",
    "Content-Length": response.headers.get("content-length") || "",
    "Content-Range": response.headers.get("content-range") || "",
    "ETag": response.headers.get("etag") || "",
    "Last-Modified": response.headers.get("last-modified") || "",
  };

  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer());
    setCachedRange(pdfUrl, range, {
      statusCode: res.statusCode,
      headers: cacheHeaders,
      body: buffer,
    });
    return res.end(buffer);
  }

  if (range) {
    const buffer = Buffer.from(await response.arrayBuffer());
    setCachedRange(pdfUrl, range, {
      statusCode: res.statusCode,
      headers: cacheHeaders,
      body: buffer,
    });
    return res.end(buffer);
  }

  const { Readable } = await import("node:stream");
  return Readable.fromWeb(response.body).pipe(res);
}

/**
 * Lectura de un libro de Libro Abierto dentro de DocenteOS (auditoría beta 2.1).
 *
 * Dos pasos, porque el visor es un <iframe> y no puede mandar cabeceras:
 *  1. ?id=<libro>&firmar=1 con «Authorization: Bearer <token de Firebase>» y el
 *     correo verificado → { url, exp }: URL firmada, 10 minutos, ligada al libro y al uid.
 *  2. GET de esa URL (?id=…&stream=1&u=…&exp=…&sig=…) → el PDF, con descarga por
 *     partes (Range). Sin firma, caducada o de otro libro → 401.
 * La firma y el token se comprueban ANTES de llamar a Libro Abierto.
 */
export function crearHandlerLibroAbiertoPdf({ verificarToken } = {}) {
  return async function handler(req, res) {
    if (!["GET", "HEAD"].includes(req.method)) {
      res.setHeader("Allow", "GET, HEAD");
      return res.status(405).json({ error: "Método no permitido" });
    }

    try {
      const reqUrl = new URL(req.url || "", "http://localhost");
      const parametro = (nombre) => req.query?.[nombre] ?? reqUrl.searchParams.get(nombre);
      const bookId = normalizeBookId(parametro("id"));

      if (!isValidBookId(bookId)) {
        return res.status(400).json({ error: "ID de libro inválido" });
      }

      const secreto = secretoFirmaLibro();

      if (parametro("firmar") === "1") {
        res.setHeader("Cache-Control", "no-store");
        const acceso = await autorizarLectorLibro(req.headers?.authorization, verificarToken ? { verificarToken } : {});
        if (!acceso.ok) return res.status(acceso.status).json({ error: acceso.error });
        if (!secreto) {
          return res.status(500).json({ error: "El lector de libros no está configurado en el servidor (LIBRO_ABIERTO_URL_SECRET)." });
        }
        return res.status(200).json(firmarUrlLibro({ bookId, uid: acceso.user.uid, secreto }));
      }

      const firma = verificarFirmaLibro({
        bookId,
        uid: parametro("u"),
        exp: parametro("exp"),
        sig: parametro("sig"),
        secreto,
      });
      if (!firma.ok) {
        if (firma.motivo === "sin_secreto") {
          return res.status(500).json({ error: "El lector de libros no está configurado en el servidor (LIBRO_ABIERTO_URL_SECRET)." });
        }
        return res.status(401).json({
          error: firma.motivo === "caducada" ? "El enlace del libro caducó. Vuelve a abrirlo desde la Biblioteca." : "No autorizado",
        });
      }

      const stream = parametro("stream") === "1";
      const rangeMode = parametro("range") === "1";
      const pdfUrl = await resolvePdfUrl(bookId);

      if (stream) {
        return streamPdf(pdfUrl, req, res, { forceRange: rangeMode });
      }
      return redirectToPdf(pdfUrl, res);
    } catch (error) {
      const statusCode = error?.statusCode || 500;
      return res.status(statusCode).json({
        error: "No fue posible abrir el libro en DocenteOS",
        detail: error?.message || String(error),
      });
    }
  };
}

export default crearHandlerLibroAbiertoPdf();
