/**
 * Libro Abierto en la Biblioteca (auditoría beta 2.1): el PDF ya no se sirve a
 * cualquiera. El cliente pide, con su token de Firebase en la cabecera y el correo
 * verificado, una URL firmada de 3 horas ligada al libro y al uid; el GET del
 * PDF solo acepta esa firma.
 *
 * Ejecutar:  node scripts/test-libro-abierto-firma.mjs
 *
 * Sin red: fetch se sustituye por uno que cuenta las llamadas, y el token de
 * Firebase se verifica con un verificador falso (el real necesita las claves de Google).
 * NO cubre: abrir un PDF real de Libro Abierto (necesita las credenciales del
 * servidor); eso se comprueba después de desplegar.
 */
import { readFileSync } from "node:fs";

process.env.FIREBASE_PROJECT_ID = "docenteos-test";
process.env.LIBRO_ABIERTO_USER = "usuario-prueba";
process.env.LIBRO_ABIERTO_PASSWORD = "clave-prueba";
process.env.LIBRO_ABIERTO_URL_SECRET = "s".repeat(64);

const { default: handlerReal, crearHandlerLibroAbiertoPdf } = await import("../api/materiales/libro-abierto-pdf.js");
const { firmarUrlLibro, verificarFirmaLibro, DURACION_FIRMA_MS } = await import("../api/_libroAbiertoFirma.js");
const { pedirUrlFirmadaLibro, peticionUrlFirmadaLibro } = await import("../src/services/libroAbiertoLector.js");

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };

// fetch falso: cuenta cuántas veces se intentaría llamar a Libro Abierto.
let llamadasFuera = 0;
globalThis.fetch = async () => { llamadasFuera += 1; throw new Error("No debería salir a la red"); };

const LIBRO = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const OTRO_LIBRO = "ffffffff-e5f6-7890-abcd-ef1234567890";
const TOKEN = "tok.en-de.firebase";

const resFalsa = () => {
  const r = { statusCode: 200, body: null, headers: {} };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.end = () => r;
  return r;
};
const reqFalsa = (url, headers = {}) => {
  const u = new URL(url, "http://localhost");
  return { method: "GET", url, headers, query: Object.fromEntries(u.searchParams.entries()) };
};
const verificadorFalso = async (token) => {
  if (token === "verificado") return { uid: "uid-docente", email: "docente@ejemplo.com", emailVerified: true };
  if (token === "sin-verificar") return { uid: "uid-nuevo", email: "nuevo@ejemplo.com", emailVerified: false };
  return null;
};
const handler = crearHandlerLibroAbiertoPdf({ verificarToken: verificadorFalso });
const pedirFirma = (headers) => reqFalsa(`/api/materiales/libro-abierto-pdf?id=${LIBRO}&firmar=1`, headers);

console.log("\nPedir la URL firmada\n");

await check("sin token → 401 y no se llama a Libro Abierto", async () => {
  llamadasFuera = 0;
  const res = resFalsa();
  await handlerReal(pedirFirma({}), res);
  assert(res.statusCode === 401, `status ${res.statusCode}`);
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
await check("token inválido → 401 (verificador real, token basura)", async () => {
  llamadasFuera = 0;
  const res = resFalsa();
  await handlerReal(pedirFirma({ authorization: "Bearer basura" }), res);
  assert(res.statusCode === 401, `status ${res.statusCode}`);
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
await check("correo sin verificar → 403", async () => {
  const res = resFalsa();
  await handler(pedirFirma({ authorization: "Bearer sin-verificar" }), res);
  assert(res.statusCode === 403, `status ${res.statusCode}`);
  assert(!res.body?.url, "no debe dar URL");
});
await check("token válido y correo verificado → URL firmada de 3 horas, sin el token dentro", async () => {
  const antes = Date.now();
  const res = resFalsa();
  await handler(pedirFirma({ authorization: "Bearer verificado" }), res);
  assert(res.statusCode === 200, `status ${res.statusCode}`);
  const { url, exp } = res.body;
  assert(url.startsWith("/api/materiales/libro-abierto-pdf?"), url);
  assert(!url.includes("verificado"), "el token está en la URL");
  const p = new URL(url, "http://x").searchParams;
  assert(p.get("id") === LIBRO && p.get("u") === "uid-docente" && p.get("sig") && p.get("stream") === "1", url);
  assert(exp - antes >= DURACION_FIRMA_MS - 1000 && exp - antes <= DURACION_FIRMA_MS + 1000, `exp ${exp - antes} ms`);
  assert(res.headers["Cache-Control"] === "no-store", "la respuesta firmada no debe cachearse");
});
await check("sin LIBRO_ABIERTO_URL_SECRET (o muy corto) no firma: 500 con el nombre de la variable", async () => {
  const guardado = process.env.LIBRO_ABIERTO_URL_SECRET;
  process.env.LIBRO_ABIERTO_URL_SECRET = "corto";
  try {
    const res = resFalsa();
    await handler(pedirFirma({ authorization: "Bearer verificado" }), res);
    assert(res.statusCode === 500 && /LIBRO_ABIERTO_URL_SECRET/.test(res.body?.error), JSON.stringify(res.body));
  } finally { process.env.LIBRO_ABIERTO_URL_SECRET = guardado; }
});

console.log("\nGET del PDF\n");

const secreto = process.env.LIBRO_ABIERTO_URL_SECRET;
const getPdf = async (url) => { const res = resFalsa(); await handlerReal(reqFalsa(url), res); return res; };

await check("sin firma → 401 y no se llama a Libro Abierto", async () => {
  llamadasFuera = 0;
  const res = await getPdf(`/api/materiales/libro-abierto-pdf?id=${LIBRO}&stream=1`);
  assert(res.statusCode === 401, `status ${res.statusCode}`);
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
check("la caducidad es de 3 horas, como constante con nombre", () => {
  assert(DURACION_FIRMA_MS === 3 * 60 * 60 * 1000, `DURACION_FIRMA_MS = ${DURACION_FIRMA_MS}`);
});
const H = 60 * 60 * 1000, MIN = 60 * 1000;
await check("firma emitida hace 3 h + 1 s → 401 con mensaje de volver a abrir", async () => {
  llamadasFuera = 0;
  const { url } = firmarUrlLibro({ bookId: LIBRO, uid: "uid-docente", secreto, ahora: Date.now() - 3 * H - 1000 });
  const res = await getPdf(url);
  assert(res.statusCode === 401 && /caducó/.test(res.body?.error), JSON.stringify(res.body));
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
await check("firma de otro libro → 401", async () => {
  llamadasFuera = 0;
  const { url } = firmarUrlLibro({ bookId: OTRO_LIBRO, uid: "uid-docente", secreto });
  const res = await getPdf(url.replace(OTRO_LIBRO, LIBRO));
  assert(res.statusCode === 401, `status ${res.statusCode}`);
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
await check("firma de otro uid, firma alterada o caducidad estirada → 401", async () => {
  const { url } = firmarUrlLibro({ bookId: LIBRO, uid: "uid-docente", secreto });
  const otroUid = url.replace("u=uid-docente", "u=uid-otro");
  const alterada = url.replace(/sig=([^&]{4})/, "sig=AAAA");
  const p = new URL(url, "http://x").searchParams;
  const estirada = url.replace(`exp=${p.get("exp")}`, `exp=${Number(p.get("exp")) + 2 * 3600_000}`);
  for (const u of [otroUid, alterada, estirada]) {
    const res = await getPdf(u);
    assert(res.statusCode === 401, `${u} → ${res.statusCode}`);
  }
  assert(llamadasFuera === 0, `${llamadasFuera} llamadas fuera`);
});
await check("firma emitida hace 2 h 59 min → sigue válida (llega a Libro Abierto)", async () => {
  llamadasFuera = 0;
  const { url } = firmarUrlLibro({ bookId: LIBRO, uid: "uid-docente", secreto, ahora: Date.now() - (2 * H + 59 * MIN) });
  const res = await getPdf(url);
  // El fetch falso falla a propósito: que haya UNA llamada fuera prueba que la firma se aceptó.
  assert(llamadasFuera === 1, `${llamadasFuera} llamadas fuera`);
  assert(res.statusCode === 500, `status ${res.statusCode}`);
});
await check("verificarFirmaLibro: sin secreto en el servidor nunca acepta", async () => {
  const { url } = firmarUrlLibro({ bookId: LIBRO, uid: "u1", secreto });
  const p = new URL(url, "http://x").searchParams;
  const r = verificarFirmaLibro({ bookId: LIBRO, uid: "u1", exp: p.get("exp"), sig: p.get("sig"), secreto: "" });
  assert(!r.ok && r.motivo === "sin_secreto", JSON.stringify(r));
});
await check("viewer=1 ya no existe: con firma válida no devuelve HTML de visor", async () => {
  const fuente = readFileSync(new URL("../api/materiales/libro-abierto-pdf.js", import.meta.url), "utf8");
  assert(!/viewer|renderViewer|getPdfLength/.test(fuente), "queda código del visor");
});

console.log("\nCliente\n");

await check("cliente: pide con el token en la cabecera y NUNCA en la URL", async () => {
  const { url, init } = peticionUrlFirmadaLibro(LIBRO, TOKEN);
  assert(!url.includes(TOKEN) && !url.includes("en-de"), url);
  assert(init.headers.Authorization === `Bearer ${TOKEN}`, JSON.stringify(init.headers));
  let pedida = null;
  const fetchFn = async (u, i) => {
    pedida = { u, i };
    return { ok: true, status: 200, json: async () => ({ url: `/api/materiales/libro-abierto-pdf?id=${LIBRO}&stream=1&u=x&exp=1&sig=y`, exp: 1 }) };
  };
  const r = await pedirUrlFirmadaLibro(LIBRO, { obtenerToken: async () => TOKEN, fetchFn });
  assert(pedida && !pedida.u.includes(TOKEN) && pedida.i.headers.Authorization === `Bearer ${TOKEN}`, JSON.stringify(pedida));
  assert(r.url && !r.url.includes(TOKEN), r.url);
});
await check("cliente: rechaza una URL devuelta que lleve el token o apunte a otro sitio", async () => {
  for (const malo of [`/api/materiales/libro-abierto-pdf?id=${LIBRO}&t=${TOKEN}`, "https://otro.sitio/libro.pdf"]) {
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ url: malo }) });
    let fallo = false;
    try { await pedirUrlFirmadaLibro(LIBRO, { obtenerToken: async () => TOKEN, fetchFn }); } catch { fallo = true; }
    assert(fallo, `aceptó ${malo}`);
  }
});
await check("cliente: 403 se explica (correo sin verificar) y sin sesión no pide nada", async () => {
  const fetch403 = async () => ({ ok: false, status: 403, json: async () => ({ error: "Verifica tu correo electrónico para leer los libros." }) });
  let msg = "";
  try { await pedirUrlFirmadaLibro(LIBRO, { obtenerToken: async () => TOKEN, fetchFn: fetch403 }); } catch (e) { msg = e.message; }
  assert(/Verifica tu correo/.test(msg), msg);
  let llamado = false;
  try { await pedirUrlFirmadaLibro(LIBRO, { obtenerToken: async () => "", fetchFn: async () => { llamado = true; } }); } catch { /* esperado */ }
  assert(!llamado, "pidió sin token");
});
await check("Biblioteca: el visor de Libro Abierto usa la URL firmada; ningún sitio arma la URL del PDF a mano", async () => {
  const t = readFileSync(new URL("../src/pages/BibliotecaPage.jsx", import.meta.url), "utf8");
  assert(!/libro-abierto-pdf\?/.test(t), "BibliotecaPage aún arma la URL directa del PDF");
  assert(/pedirUrlFirmadaLibro\(/.test(t) && /getIdToken\(\)/.test(t), "no pide la URL firmada con el token");
  assert(/src=\{materialLeyendo\.libroAbiertoId \? lectorFirmado\.url/.test(t), "el iframe no usa la URL firmada");
});

console.log(`\nLibro Abierto firmado: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
