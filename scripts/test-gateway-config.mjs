/**
 * test-gateway-config.mjs — Etapa S+ de la hoja de ruta (paso S+.3).
 *
 * Fija que /api/ai/generate decide modelos y proveedores en el SERVIDOR desde
 * config/ia-gateway, sin red ni credenciales reales: el token se firma con una
 * clave RSA de prueba y fetch se sustituye por un doble que responde por Google
 * (JWK), Firestore REST y los proveedores de IA.
 *
 *  - El modelo que llega al proveedor es el de la config; `modelOverrides` del
 *    cliente se ignora.
 *  - Un proveedor apagado por el admin no se usa aunque el cliente lo pida;
 *    las pistas del cliente solo acotan o reordenan.
 *  - Módulo de composición (planificacion): variante débil → allowlist.
 *  - Sin correo verificado → 403 (salvo la cuenta admin exacta).
 *  - Si no se puede leer la config → 503 visible; si no existe → defaults.
 *
 * Ejecutar: node scripts/test-gateway-config.mjs
 */
process.env.FIREBASE_PROJECT_ID = "docenteos-test";
process.env.OPENAI_API_KEY = "sk-openai-prueba";
process.env.ANTHROPIC_API_KEY = "sk-ant-prueba";
process.env.GEMINI_API_KEY = "gemini-prueba";
delete process.env.GOOGLE_API_KEY;
delete process.env.ABACUS_API_KEY;
delete process.env.NVIDIA_API_KEY;

const { default: handler, invalidarConfigGateway, getProviderQueue, resolverModelo, modeloConfiguradoRetirado, MODELOS_RETIRADOS } =
  await import("../api/ai/generate.js");
import { readFileSync } from "node:fs";

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};
const igual = (a, b, msg = "") => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} esperado ${JSON.stringify(b)}, llegó ${JSON.stringify(a)}`);
};

// ── Token de Firebase firmado con una clave de prueba ────────────────────────
const KID = "kid-prueba";
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"],
);
const jwkPublica = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: KID, alg: "RS256", use: "sig" };
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
async function token({ email = "docente@ejemplo.com", verificado = true } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: `https://securetoken.google.com/${process.env.FIREBASE_PROJECT_ID}`,
    aud: process.env.FIREBASE_PROJECT_ID, sub: "uid-prueba", iat: now, exp: now + 3600,
    email, email_verified: verificado,
  }));
  const firma = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(firma))}`;
}

// ── Doble de fetch ───────────────────────────────────────────────────────────
// configDoc: objeto de campos tipados de Firestore, null = 404, número = HTTP de error
let configDoc = null;
let anthropicHttp = 200; // ≠ 200: Anthropic responde ese error
let openaiHttp = 200;    // ≠ 200: OpenAI responde ese error
let llamadas = [];
let contenidos = [];     // contenido del mensaje del usuario en cada llamada
const firestoreString = (s) => ({ stringValue: s });
const firestoreArray = (xs) => ({ arrayValue: { values: xs.map(firestoreString) } });
const firestoreMap = (o) => ({ mapValue: { fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, firestoreString(v)])) } });

const sse = (lineas) => new Response(lineas.map((l) => `data: ${l}\n\n`).join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("securetoken@system.gserviceaccount.com")) {
    return new Response(JSON.stringify({ keys: [jwkPublica] }), { status: 200 });
  }
  if (u.startsWith("https://firestore.googleapis.com/")) {
    llamadas.push({ tipo: "firestore", url: u, auth: init.headers?.Authorization });
    if (configDoc === null) return new Response("{}", { status: 404 });
    if (typeof configDoc === "number") return new Response("{}", { status: configDoc });
    return new Response(JSON.stringify({ fields: configDoc }), { status: 200 });
  }
  const body = init.body ? JSON.parse(init.body) : {};
  contenidos.push(body.messages?.at(-1)?.content);
  if (u === "https://api.anthropic.com/v1/messages") {
    llamadas.push({ tipo: "proveedor", provider: "anthropic", model: body.model });
    if (anthropicHttp !== 200) return new Response(JSON.stringify({ error: "error simulado" }), { status: anthropicHttp });
    return sse([
      JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "hola" } }),
      JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } }),
    ]);
  }
  const provider = u.startsWith("https://api.openai.com") ? "openai"
    : u.startsWith("https://generativelanguage.googleapis.com") ? "gemini" : "otro";
  llamadas.push({ tipo: "proveedor", provider, model: body.model });
  if (provider === "openai" && openaiHttp !== 200) return new Response(JSON.stringify({ error: "error simulado" }), { status: openaiHttp });
  return sse([JSON.stringify({ choices: [{ delta: { content: "hola" }, finish_reason: "stop" }] }), "[DONE]"]);
};

async function generar(body, { tok } = {}) {
  invalidarConfigGateway();
  llamadas = [];
  contenidos = [];
  const req = new Request("https://docenteos.test/api/ai/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok ?? await token()}` },
    body: JSON.stringify({ module: "general", prompt: "Hola", ...body }),
  });
  const res = await handler(req);
  if (res.ok) await res.text(); // consume el stream para que se registre todo
  const proveedores = llamadas.filter((l) => l.tipo === "proveedor");
  return { res, proveedores, primera: proveedores[0] };
}

const CONFIG_ADMIN = {
  priority: firestoreArray(["anthropic", "openai", "gemini"]),
  models: firestoreMap({ anthropic: "claude-sonnet-5", openai: "gpt-4o-mini", gemini: "gemini-2.5-flash" }),
  disabled: firestoreArray(["gemini"]),
};

console.log("\nModelos: los decide el servidor");
await check("modelOverrides del cliente se ignora (llega el modelo de la config)", async () => {
  configDoc = CONFIG_ADMIN;
  const { res, primera } = await generar({ modelOverrides: { anthropic: "claude-opus-carisimo" } });
  igual(res.status, 200, "status");
  igual(primera, { tipo: "proveedor", provider: "anthropic", model: "claude-sonnet-5" });
});
await check("la config se lee con el token del usuario", async () => {
  configDoc = CONFIG_ADMIN;
  const tok = await token();
  await generar({}, { tok });
  const lectura = llamadas.find((l) => l.tipo === "firestore");
  if (!lectura) throw new Error("no se leyó Firestore");
  igual(lectura.auth, `Bearer ${tok}`, "Authorization");
  if (!lectura.url.endsWith("/documents/config/ia-gateway")) throw new Error(`URL inesperada: ${lectura.url}`);
});
await check("modelo antiguo de la config se normaliza (claude-sonnet-4-6 → claude-sonnet-5)", async () => {
  configDoc = { models: firestoreMap({ anthropic: "claude-sonnet-4-6" }), priority: firestoreArray(["anthropic"]) };
  const { primera } = await generar({});
  igual(primera.model, "claude-sonnet-5");
});
await check("planificacion: variante débil del admin → modelo fuerte de la allowlist", async () => {
  configDoc = CONFIG_ADMIN;
  const { primera } = await generar({ module: "planificacion", providerOrder: ["openai"], strictProvider: true });
  igual(primera, { tipo: "proveedor", provider: "openai", model: "gpt-4o" });
});
await check("resolverModelo: sin modelo apto de composición → null", () => {
  igual(resolverModelo("nvidia", "planificacion", {}), null);
});

console.log("\nProveedores: el cliente solo acota o reordena");
await check("apagado por el admin no se usa aunque el cliente lo pida en estricto", async () => {
  configDoc = CONFIG_ADMIN;
  const { res, proveedores } = await generar({ providerOrder: ["gemini"], strictProvider: true });
  igual(res.status, 503, "status");
  igual(proveedores.length, 0, "llamadas a proveedores");
});
await check("providersDisabled del cliente no enciende uno apagado (lista vacía)", async () => {
  configDoc = CONFIG_ADMIN;
  const { proveedores } = await generar({ providersDisabled: [], providerOrder: ["gemini", "openai"] });
  igual(proveedores[0].provider, "openai");
});
await check("el cliente puede reordenar entre habilitados", async () => {
  configDoc = CONFIG_ADMIN;
  const { primera } = await generar({ providerOrder: ["openai"] });
  igual(primera.provider, "openai");
});
await check("cola: prioridad del admin, sin apagados ni proveedores sin clave", () => {
  igual(getProviderQueue({ priority: ["gemini", "anthropic"], disabled: ["gemini"] }, "general"),
    ["anthropic", "openai"]);
});
await check("cola: el cliente puede apagar más (p. ej. sin crédito)", () => {
  igual(getProviderQueue({ priority: ["anthropic", "openai"] }, "general", { providersDisabled: ["anthropic"] }),
    ["openai", "gemini"]);
});
await check("cola: preferredProvider no se salta la prioridad del admin", () => {
  igual(getProviderQueue({ priority: ["anthropic", "openai"] }, "general", { preferredProvider: "gemini" })[0],
    "anthropic");
});
await check("cola: preferredProvider manda solo si el admin no fijó prioridad", () => {
  igual(getProviderQueue({}, "general", { preferredProvider: "gemini" })[0], "gemini");
});
await check("cola: proveedores desconocidos del cliente se descartan", () => {
  igual(getProviderQueue({}, "general", { providerOrder: ["proveedor-falso"], strictProvider: true }), []);
});

console.log("\nImágenes: solo Anthropic y OpenAI, y siempre con la foto");
const FOTO = { module: "vision-estudiantes", imageBase64: "Zm90bw==", imageMediaType: "image/jpeg" };
await check("con imagen se usa Anthropic primero aunque el cliente y el admin prefieran otro", async () => {
  configDoc = { priority: firestoreArray(["gemini", "openai", "anthropic"]) };
  const { res, primera } = await generar({ ...FOTO, providerOrder: ["gemini"] });
  igual(res.status, 200, "status");
  igual(primera.provider, "anthropic");
  igual(contenidos[0][0].source?.data, FOTO.imageBase64, "foto");
});
await check("Anthropic falla con imagen → OpenAI recibe la misma foto (image_url con data URL)", async () => {
  configDoc = null;
  anthropicHttp = 400;
  const { res, proveedores } = await generar(FOTO);
  anthropicHttp = 200;
  igual(res.status, 200, "status");
  igual(proveedores.map((p) => p.provider), ["anthropic", "openai"]);
  igual(contenidos[1], [
    { type: "text", text: "Hola" },
    { type: "image_url", image_url: { url: "data:image/jpeg;base64,Zm90bw==", detail: "high" } },
  ]);
});
await check("Anthropic apagado con imagen → OpenAI", async () => {
  configDoc = { disabled: firestoreArray(["anthropic"]) };
  const { res, proveedores } = await generar(FOTO);
  igual(res.status, 200, "status");
  igual(proveedores.map((p) => p.provider), ["openai"]);
});
await check("Anthropic y OpenAI fallan con imagen → 503 con el error real; Gemini no se usa", async () => {
  configDoc = null;
  anthropicHttp = 400; openaiHttp = 429;
  const { res, proveedores } = await generar(FOTO);
  anthropicHttp = 200; openaiHttp = 200;
  igual(res.status, 503, "status");
  igual(proveedores.map((p) => p.provider), ["anthropic", "openai"]);
  const { error } = JSON.parse(await res.text());
  if (!/openai HTTP 429/.test(error || "")) throw new Error(`mensaje inesperado: ${error}`);
});
await check("Anthropic y OpenAI apagados con imagen → 503 visible y ningún proveedor", async () => {
  configDoc = { disabled: firestoreArray(["anthropic", "openai"]) };
  const { res, proveedores } = await generar(FOTO);
  igual(res.status, 503, "status");
  igual(proveedores.length, 0, "llamadas a proveedores");
  const { error } = JSON.parse(await res.text());
  if (!/Anthropic u OpenAI/.test(error || "")) throw new Error(`mensaje inesperado: ${error}`);
});
await check("sin imagen, OpenAI sigue recibiendo el prompt como texto", async () => {
  configDoc = null;
  await generar({});
  igual(contenidos[0], "Hola");
});
await check("sin imagen, si Anthropic falla se sigue rotando", async () => {
  configDoc = null;
  anthropicHttp = 400;
  const { res, proveedores } = await generar({ providerOrder: ["anthropic"] });
  anthropicHttp = 200;
  igual(res.status, 200, "status");
  igual(proveedores.map((p) => p.provider), ["anthropic", "openai"]);
});

console.log("\nCorreo verificado");
await check("sin correo verificado → 403 y no se llama a ningún proveedor", async () => {
  configDoc = CONFIG_ADMIN;
  const { res, proveedores } = await generar({}, { tok: await token({ verificado: false }) });
  igual(res.status, 403, "status");
  igual(proveedores.length, 0, "llamadas a proveedores");
});
await check("cuenta admin exacta sin verificar → atendida", async () => {
  configDoc = CONFIG_ADMIN;
  const { res } = await generar({}, { tok: await token({ email: "admin@docenteos.com", verificado: false }) });
  igual(res.status, 200, "status");
});

console.log("\nLectura de la config (fail-closed)");
await check("Firestore responde 403 → 503 visible y sin proveedores", async () => {
  configDoc = 403;
  const { res, proveedores } = await generar({});
  igual(res.status, 503, "status");
  igual(proveedores.length, 0, "llamadas a proveedores");
  const { error } = JSON.parse(await res.text());
  if (!/configuración/i.test(error || "")) throw new Error(`mensaje inesperado: ${error}`);
});
await check("documento inexistente → defaults del servidor", async () => {
  configDoc = null;
  const { res, primera } = await generar({});
  igual(res.status, 200, "status");
  igual(primera, { tipo: "proveedor", provider: "openai", model: "gpt-4o" });
});

console.log("\nModelos de OpenAI retirados (developers.openai.com/api/docs/deprecations)");
await check("config con gpt-5 (apagado el 2026-12-11) → se usa gpt-4o y la respuesta lo avisa", async () => {
  configDoc = { models: firestoreMap({ openai: "gpt-5" }), priority: firestoreArray(["openai"]) };
  const RealDate = Date;
  const congelar = (iso) => {
    const fijo = new RealDate(iso).getTime();
    globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(fijo); } static now() { return fijo; } };
  };
  try {
    congelar("2026-12-12T15:00:00Z");
    const { res, primera } = await generar({});
    igual(primera.model, "gpt-4o", "modelo pedido al proveedor");
    igual(res.headers.get("X-AI-Model-Retirado"), "gpt-5", "cabecera para aiLogs");
    congelar("2026-12-10T15:00:00Z");
    const antes = await generar({});
    igual(antes.primera.model, "gpt-5", "antes del apagado");
    igual(antes.res.headers.get("X-AI-Model-Retirado"), null, "sin cabecera antes del apagado");
  } finally { globalThis.Date = RealDate; }
});
await check("resolverModelo: retirado desde su fecha, no antes; el de por defecto del módulo", async () => {
  const antes = new Date("2026-12-10T23:00:00Z"), despues = new Date("2026-12-11T00:00:00Z");
  igual(resolverModelo("openai", "general", { openai: "gpt-5" }, antes), "gpt-5", "antes");
  igual(resolverModelo("openai", "general", { openai: "gpt-5" }, despues), "gpt-4o", "después");
  igual(resolverModelo("openai", "planificacion", { openai: "gpt-5" }, despues), "gpt-4o", "composición");
  igual(resolverModelo("openai", "general", { openai: "gpt-4o-mini" }, new Date("2027-01-14T00:00:00Z")), "gpt-4o", "gpt-4o-mini");
  igual(modeloConfiguradoRetirado("openai", { openai: "gpt-5" }, despues), "gpt-5");
  igual(modeloConfiguradoRetirado("openai", { openai: "gpt-4o" }, despues), null, "gpt-4o (por defecto) no se marca");
  igual(modeloConfiguradoRetirado("openai", {}, despues), null, "sin config");
  igual(resolverModelo("anthropic", "general", { anthropic: "claude-sonnet-5" }, despues), "claude-sonnet-5", "otros proveedores igual");
});
await check("modelo retirado → aiLogs: el cliente lee la cabecera y la guarda", async () => {
  const usage = readFileSync(new URL("../src/services/ai/usage.js", import.meta.url), "utf8");
  const ai = readFileSync(new URL("../src/services/ai/AIService.js", import.meta.url), "utf8");
  const fa = readFileSync(new URL("../src/services/phaseAService.js", import.meta.url), "utf8");
  if (!/modeloRetirado \? \{ modeloRetirado: String\(modeloRetirado\) \}/.test(usage)) throw new Error("usage.js no guarda modeloRetirado");
  for (const [n, t] of [["AIService", ai], ["phaseAService", fa]]) {
    if (!/headers\.get\(["']X-AI-Model-Retirado["']\)/.test(t)) throw new Error(`${n} no lee la cabecera`);
    if (!/modeloRetirado,\n\s+\}\);/.test(t)) throw new Error(`${n} no la pasa a logUsage`);
  }
});
await check("Admin › Motor de IA no ofrece modelos de OpenAI retirados o por retirar", async () => {
  const admin = readFileSync(new URL("../src/admin/pages/AdminIA.jsx", import.meta.url), "utf8");
  const bloque = admin.match(/const MODEL_OPTIONS = \{\s*openai: \[([\s\S]*?)\],/)?.[1] || "";
  const ofrecidos = [...bloque.matchAll(/value: '([^']+)'/g)].map((m) => m[1]);
  igual(ofrecidos, ["gpt-4o"], "opciones de OpenAI");
  for (const m of ofrecidos) if (MODELOS_RETIRADOS.openai[m]) throw new Error(`${m} está retirado`);
});

console.log(`\n${pasos} ✓ · ${fallos} ✗`);
process.exit(fallos ? 1 : 0);
