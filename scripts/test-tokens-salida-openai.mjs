/**
 * test-tokens-salida-openai.mjs — A OpenAI se le manda max_completion_tokens.
 *
 * Los modelos nuevos de OpenAI (gpt-6-luna, gpt-6.1-terra…) rechazan max_tokens con
 * HTTP 400 «Unsupported parameter: 'max_tokens'» (comprobado en el arnés, 2026-12-09).
 * gpt-4o acepta los dos. Se fija, con el cuerpo REAL que sale hacia cada proveedor:
 *  - /api/ai/generate (llamada compatible con OpenAI): OpenAI → max_completion_tokens
 *    para TODOS sus modelos; Gemini y los demás compatibles → max_tokens;
 *  - /api/ai/generate (Anthropic): sigue con max_tokens (lo que exige su API);
 *  - /api/ai/test («Probar»): lo mismo para OpenAI y para Anthropic;
 *  - /api/ai/status no manda ninguno de los dos parámetros.
 * Sin red: token firmado con una clave de prueba y fetch sustituido por un doble.
 *
 * Ejecutar: node scripts/test-tokens-salida-openai.mjs
 */
import { readFileSync } from "node:fs";

process.env.FIREBASE_PROJECT_ID = "docenteos-test";
process.env.OPENAI_API_KEY = "sk-openai-prueba";
process.env.ANTHROPIC_API_KEY = "sk-ant-prueba";
process.env.GEMINI_API_KEY = "gemini-prueba";
delete process.env.GOOGLE_API_KEY;
delete process.env.ABACUS_API_KEY;
delete process.env.NVIDIA_API_KEY;

const { default: generar, invalidarConfigGateway } = await import("../api/ai/generate.js");
const { default: probar } = await import("../api/ai/test.js");
const { parametroTokensSalida } = await import("../api/_tokensSalida.js");

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };

// ── Token firmado con una clave de prueba (como test-gateway-config) ──────────
const KID = "kid-prueba";
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true, ["sign", "verify"],
);
const jwkPublica = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: KID, alg: "RS256", use: "sig" };
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
async function token(email = "docente@ejemplo.com") {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
  const payload = b64url(JSON.stringify({
    iss: `https://securetoken.google.com/${process.env.FIREBASE_PROJECT_ID}`,
    aud: process.env.FIREBASE_PROJECT_ID, sub: "uid-prueba", iat: now, exp: now + 3600, email, email_verified: true,
  }));
  const firma = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(firma))}`;
}

// ── Doble de fetch: guarda el cuerpo que sale hacia cada proveedor ───────────
let configModelos = {};
let enviados = [];
const sse = (lineas) => new Response(lineas.map((l) => `data: ${l}\n\n`).join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });
const campo = (s) => ({ stringValue: s });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("securetoken@system.gserviceaccount.com")) return new Response(JSON.stringify({ keys: [jwkPublica] }), { status: 200 });
  if (u.startsWith("https://firestore.googleapis.com/")) {
    return new Response(JSON.stringify({ fields: {
      models: { mapValue: { fields: Object.fromEntries(Object.entries(configModelos).map(([k, v]) => [k, campo(v)])) } },
    } }), { status: 200 });
  }
  const body = init.body ? JSON.parse(init.body) : {};
  enviados.push({ url: u, body });
  if (u === "https://api.anthropic.com/v1/messages") {
    if (body.stream) return sse([JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "OK" } }), JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" } })]);
    return new Response(JSON.stringify({ content: [{ type: "text", text: "OK" }] }), { status: 200 });
  }
  if (body.stream) return sse([JSON.stringify({ choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] }), "[DONE]"]);
  return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }), { status: 200 });
};

const llamarGenerate = async ({ modelos, orden }) => {
  configModelos = modelos;
  invalidarConfigGateway();
  enviados = [];
  const res = await generar(new Request("https://docenteos.test/api/ai/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` },
    body: JSON.stringify({ module: "general", prompt: "Hola", maxTokens: 700, providerOrder: orden, strictProvider: true }),
  }));
  if (res.ok) await res.text();
  return { res, cuerpo: enviados.find((e) => !e.url.includes("googleapis.com/service_accounts"))?.body || null, url: enviados[0]?.url };
};
const llamarProbar = async (provider) => {
  enviados = [];
  const res = await probar(new Request("https://docenteos.test/api/ai/test", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token("admin@docenteos.com")}` },
    body: JSON.stringify({ provider }),
  }));
  await res.text();
  return enviados.filter((e) => !e.url.includes("googleapis.com")).map((e) => e.body);
};

console.log("\nTope de tokens de salida: max_completion_tokens para OpenAI\n");

await check("parametroTokensSalida: OpenAI → max_completion_tokens; el resto → max_tokens", () => {
  assert(JSON.stringify(parametroTokensSalida("https://api.openai.com/v1", 50)) === '{"max_completion_tokens":50}', "openai");
  assert(JSON.stringify(parametroTokensSalida("https://api.openai.com/v1/", 50)) === '{"max_completion_tokens":50}', "openai con barra final");
  for (const otro of ["https://routellm.abacus.ai/v1", "https://integrate.api.nvidia.com/v1", "https://generativelanguage.googleapis.com/v1beta/openai"]) {
    assert(JSON.stringify(parametroTokensSalida(otro, 50)) === '{"max_tokens":50}', otro);
  }
});

for (const modelo of ["gpt-4o", "gpt-6-luna", "gpt-6.1-terra", "un-modelo-futuro"]) {
  await check(`generate → OpenAI (${modelo}): max_completion_tokens y nunca max_tokens`, async () => {
    const { res, cuerpo, url } = await llamarGenerate({ modelos: { openai: modelo }, orden: ["openai"] });
    assert(res.status === 200, `status ${res.status}`);
    assert(url === "https://api.openai.com/v1/chat/completions", url);
    assert(cuerpo.model === modelo, `modelo ${cuerpo.model}`);
    assert(cuerpo.max_completion_tokens === 700, `max_completion_tokens ${cuerpo.max_completion_tokens}`);
    assert(!("max_tokens" in cuerpo), "lleva max_tokens");
  });
}

await check("generate → Gemini (compatible con OpenAI): sigue con max_tokens", async () => {
  const { res, cuerpo, url } = await llamarGenerate({ modelos: {}, orden: ["gemini"] });
  assert(res.status === 200, `status ${res.status}`);
  assert(url.startsWith("https://generativelanguage.googleapis.com/"), url);
  assert(cuerpo.max_tokens === 700 && !("max_completion_tokens" in cuerpo), JSON.stringify(cuerpo).slice(0, 120));
});

await check("generate → Anthropic: sigue con max_tokens (lo exige su API)", async () => {
  const { res, cuerpo, url } = await llamarGenerate({ modelos: {}, orden: ["anthropic"] });
  assert(res.status === 200, `status ${res.status}`);
  assert(url === "https://api.anthropic.com/v1/messages", url);
  assert(cuerpo.max_tokens === 700 && !("max_completion_tokens" in cuerpo), JSON.stringify(cuerpo).slice(0, 120));
});

await check("«Probar» (api/ai/test) → OpenAI: max_completion_tokens; → Anthropic: max_tokens", async () => {
  const openai = await llamarProbar("openai");
  assert(openai.length > 0, "no llamó a OpenAI");
  assert(openai.every((b) => b.max_completion_tokens === 5 && !("max_tokens" in b)), JSON.stringify(openai[0]));
  const anthropic = await llamarProbar("anthropic");
  assert(anthropic.length > 0 && anthropic.every((b) => b.max_tokens === 5), JSON.stringify(anthropic[0]));
});

await check("api/ai/status no manda ningún tope de tokens", () => {
  const t = readFileSync(new URL("../api/ai/status.js", import.meta.url), "utf8");
  assert(!/max_tokens|max_completion_tokens/.test(t), "status.js manda un tope");
});

console.log(`\n${pasos} ✓ · ${fallos} ✗`);
process.exit(fallos ? 1 : 0);
