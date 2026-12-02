/**
 * Mi Registro lee los resultados de instrumentos SIN caché (2026-12-02).
 * avanceCurricularService guarda los resultados un minuto en memoria; Mi Registro
 * calcula la C.F. con ellos y, al volver de evaluar sin recargar, mostraba la C.F.
 * de antes (medido en el emulador: 38,64 en vez de 62,64 durante un minuto).
 *
 * Ejecutar:  node scripts/test-cache-resultados.mjs
 *
 * Usa el servicio real sobre un Firestore en memoria que cuenta lecturas.
 * Cubre: la caché sigue para las demás pantallas; `sinCache` lee siempre y
 * renueva la caché; Mi Registro pasa `sinCache: true` en todas sus lecturas de
 * resultados. NO cubre: Firestore real.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";

const g = globalThis.__c = { docs: new Map(), lecturas: 0 };
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

const listarFuentes = function* (dir = new URL("../src/", import.meta.url)) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* listarFuentes(new URL(`${e.name}/`, dir));
    else if (/\.jsx?$/.test(e.name)) yield new URL(e.name, dir);
  }
};
const FIRESTORE = `
  const g = globalThis.__c;
  const ruta = (...p) => p.filter((x) => typeof x === "string").join("/");
  export const getFirestore = () => ({});
  export const collection = (...p) => ({ path: ruta(...p) });
  export const getDocs = async (q) => { g.lecturas += 1;
    const docs = [...g.docs.entries()].filter(([k]) => k.startsWith(q.path + "/")).map(([k, v]) => ({ id: k.split("/").at(-1), data: () => structuredClone(v) }));
    return { docs }; };`;
const NOMBRES = [...new Set([...listarFuentes()].flatMap((f) => [...readFileSync(f, "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*["']firebase\/firestore["']/g)]
  .flatMap(([, lista]) => lista.split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => /^\w+$/.test(x)))))]
  .filter((n) => !new RegExp(`const\\s+${n}\\b`).test(FIRESTORE));
const STUBS = {
  "firebase/firestore": `${FIRESTORE}\n${NOMBRES.map((n) => `export const ${n} = () => { throw new Error("${n} no está en la prueba"); };`).join("\n")}`,
  "firebase/app": "export const initializeApp = () => ({}), getApps = () => [], getApp = () => ({});",
  "firebase/auth": "export const getAuth = () => ({ currentUser: { uid: 'u1' } }); export const onAuthStateChanged = () => () => {}, signOut = 0, GoogleAuthProvider = class {}, connectAuthEmulator = () => {};",
  "firebase/storage": "export const getStorage = () => ({}), ref = 0, uploadBytes = 0, getDownloadURL = 0;",
};
registerHooks({
  resolve(esp, ctx, sig) {
    if (STUBS[esp]) return { url: `data:text/javascript,${encodeURIComponent(STUBS[esp])}`, shortCircuit: true };
    try { return sig(esp, ctx); } catch (e) { if (esp.startsWith(".")) return sig(`${esp}.js`, ctx); throw e; }
  },
  load(url, ctx, sig) {
    if (url.endsWith(".json")) return { format: "json", source: readFileSync(fileURLToPath(url)), shortCircuit: true };
    const r = sig(url, ctx);
    return url.includes("/src/") && r.source ? { ...r, source: String(r.source).replaceAll("import.meta.env", "globalThis.__env") } : r;
  },
});
globalThis.__env = Object.fromEntries([...readFileSync(new URL("../src/firebase.js", import.meta.url), "utf8").matchAll(/VITE_FIREBASE_\w+/g)].map(([k]) => [k, "demo"]));

const { obtenerResultadosCurso, obtenerAvanceCurricular, invalidarCacheAvance } = await import("../src/services/avanceCurricularService.js");

let pasos = 0;
const paso = async (n, fn) => { await fn(); pasos += 1; console.log(`  ✓ ${n}`); };
const RES = "usuarios/u1/instrumentoResultados";
const poner = (id, porcentaje) => g.docs.set(`${RES}/${id}`, { cursoId: "c1", estudianteId: "e1", porcentaje, estado: "evaluado" });
const empezar = () => { g.docs.clear(); g.lecturas = 0; invalidarCacheAvance(); poner("ins__e1", 41); };

await paso("las demás pantallas siguen con caché: dos lecturas seguidas, una sola a Firestore (y la segunda sale vieja)", async () => {
  empezar();
  assert.equal((await obtenerResultadosCurso("c1"))[0].porcentaje, 41);
  poner("ins__e1", 75);
  assert.equal((await obtenerResultadosCurso("c1"))[0].porcentaje, 41, "la caché devuelve lo de antes");
  assert.equal(g.lecturas, 1);
});

await paso("con sinCache se lee siempre de Firestore y sale el dato nuevo", async () => {
  empezar();
  await obtenerResultadosCurso("c1");
  poner("ins__e1", 75);
  assert.equal((await obtenerResultadosCurso("c1", { sinCache: true }))[0].porcentaje, 75);
  assert.equal((await obtenerResultadosCurso("c1", { sinCache: true }))[0].porcentaje, 75);
  assert.equal(g.lecturas, 3);
  await obtenerAvanceCurricular({ cursoId: "c1", sinCache: true });
  assert.equal(g.lecturas, 4, "el avance de Mi Registro también lee sin caché");
});

await paso("la lectura sin caché renueva la caché de las demás pantallas", async () => {
  empezar();
  await obtenerResultadosCurso("c1");
  poner("ins__e1", 75);
  await obtenerResultadosCurso("c1", { sinCache: true });
  assert.equal((await obtenerResultadosCurso("c1"))[0].porcentaje, 75);
  assert.equal(g.lecturas, 2);
});

await paso("Mi Registro nunca usa la caché: todas sus lecturas de resultados llevan sinCache: true", () => {
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  const curso = [...p.matchAll(/obtenerResultadosCurso\(([^)]*)\)/g)].map((m) => m[1]);
  const avance = [...p.matchAll(/obtenerAvanceCurricular\(([^)]*\})\s*\)/g)].map((m) => m[1]);
  assert.ok(curso.length >= 2 && avance.length >= 1, `lecturas encontradas: ${curso.length} + ${avance.length}`);
  for (const args of [...curso, ...avance]) assert.match(args, /sinCache: true/, `sin sinCache: ${args}`);
  for (const otra of ["obtenerResultadosCursos", "obtenerResultadosEstudiante", "obtenerAvanceEstudiante", "obtenerIndicadoresDebiles"]) {
    assert.ok(!new RegExp(`\\b${otra}\\(`).test(p), `Mi Registro no debe leer resultados con ${otra} (va por la caché)`);
  }
});

console.log(`\nResultados sin caché en Mi Registro: ${pasos} pasos, 0 fallos`);
