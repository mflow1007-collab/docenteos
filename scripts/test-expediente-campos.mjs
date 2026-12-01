/**
 * El Registro en el expediente escribe SOLO sus campos (2026-12-01).
 *
 * Ejecutar:  node scripts/test-expediente-campos.mjs
 *
 * Antes: las entradas del timeline del Registro llevaban Date.now() en el id y
 * se duplicaban en cada «Guardar» (con el tope de 80 acababan expulsando las del
 * puente), `observacion` se escribía "" encima y la identificación podía ir
 * vacía. Cubre, con un Firestore en memoria: dos «Guardar» no duplican; un
 * expediente con duplicados antiguos queda limpio; las entradas del puente
 * sobreviven; una observación existente no se borra; la identificación vacía no
 * pisa; sin C.F. el promedio es null (no el del documento del curso).
 * NO cubre: Firestore real.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

let pasos = 0, fallos = 0;
const check = async (n, fn) => { try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };

// ── Firestore en memoria con versiones (transacción optimista, 5 intentos) ───
globalThis.__store = new Map();
globalThis.__version = new Map();
globalThis.__lecturaFalla = new Set();
globalThis.__antesDeConfirmar = null; // simula otro escritor entre leer y confirmar
const FIRESTORE = `
  const store = globalThis.__store, version = globalThis.__version;
  export const doc = (_db, ...p) => ({ r: p.join("/"), id: p[p.length - 1] });
  export const serverTimestamp = () => "ahora";
  // Integración con main (2026-11-30): el puente por lotes usa writeBatch
  export const writeBatch = () => { const ops = []; const b = { set: (d, v, o) => { ops.push([d, v, o]); return b; }, update: (d, v) => { ops.push([d, v, { merge: true }]); return b; }, delete: () => b, commit: async () => { for (const [d, v, o] of ops) await setDoc(d, v, o); } }; return b; };
  export const getDoc = async (d) => {
    if (globalThis.__lecturaFalla.has(d.id)) throw Object.assign(new Error("client is offline"), { code: "unavailable" });
    const v = store.get(d.r);
    return { exists: () => Boolean(v), data: () => v };
  };
  export const setDoc = async (d, v, o) => {
    store.set(d.r, o?.merge ? { ...(store.get(d.r) || {}), ...v } : v);
    version.set(d.r, (version.get(d.r) || 0) + 1);
  };
  export const runTransaction = async (_db, fn) => {
    for (let intento = 0; intento < 5; intento++) {
      const leidos = new Map(), sets = [];
      const tx = {
        get: async (d) => { const s = await getDoc(d); leidos.set(d.r, version.get(d.r) || 0); return s; },
        set: (d, v, o) => { sets.push([d, v, o]); return tx; },
      };
      const r = await fn(tx);
      const otro = globalThis.__antesDeConfirmar; globalThis.__antesDeConfirmar = null;
      if (otro) await otro();
      if ([...leidos].some(([ruta, ver]) => (version.get(ruta) || 0) !== ver)) continue; // conflicto: repetir
      for (const [d, v, o] of sets) await setDoc(d, v, o);
      return r;
    }
    throw Object.assign(new Error("transacción abortada"), { code: "aborted" });
  };
`;
const FIREBASE = `
  export const auth = { currentUser: { uid: "u" } };
  export const db = {};
  const nada = async () => ({});
  export const crearAspectoIdDesdeInstrumento = () => "a1";
  export const guardarEvidenciaEstudiante = nada, guardarRegistroAspectoDesdeInstrumento = nada,
    guardarRegistroCalificaciones = nada, guardarRegistroNota = nada, obtenerRegistroCalificaciones = nada;
  export const guardarRegistroNotaLocal = () => {};
`;
const FALSOS = { "firebase/firestore": FIRESTORE, "../firebase": FIREBASE, "../firebase.js": FIREBASE };
registerHooks({
  resolve: (esp, ctx, sig) => {
    if (FALSOS[esp] && /\/src\/services\//.test(ctx.parentURL || "")) return { url: `falso:${esp}`, shortCircuit: true };
    // Vite resuelve "./x" sin extensión; Node no. Solo para los módulos de src/.
    if (/^\.\.?\/[^.]*$/.test(esp) && /\/src\//.test(ctx.parentURL || "")) return sig(`${esp}.js`, ctx);
    return sig(esp, ctx);
  },
  load: (url, ctx, sig) => (url.startsWith("falso:")
    ? { format: "module", source: FALSOS[url.slice(6)], shortCircuit: true } : sig(url, ctx)),
});

const { escribirExpedienteDesdeRegistro, esEntradaDelRegistro } = await import("../src/services/expedienteEstudianteService.js");

const ruta = (id) => `usuarios/u/expedientesEstudiantes/c_${id}`;
const notasFelix = { competencias: [{ periodos: [{ p: "", rp: "" }, { p: 60.755, rp: "50", origenCelda: "indicadores", fuente: "instrumentos" }, { p: "", rp: "" }, { p: "", rp: "" }] }] };
const asistencia = [{ id: "felix", meses: { Septiembre: [["P", "P", "A", "", ""]] } }];
const base = { estudiantes: [{ id: "felix", nombre: "Félix", promedio: 50 }], notasEstudiantes: { felix: notasFelix }, asistencia, observaciones: {}, cursoId: "c", cursoNombre: "2do B", area: "Inglés", grado: "2do" };
const delPuente = { id: "ev-123", tipo: "evidencia", titulo: "Rúbrica — Booklet", valor: 75 };
const titulos = (tl) => tl.map((e) => `${e.tipo}:${e.titulo}`);

await check("criterio: reconoce las entradas del Registro (nuevas y antiguas) y nunca las del puente", () => {
  assert.equal(esEntradaDelRegistro({ origen: "registro", id: "eval_c0_p1", tipo: "evaluacion" }), true);
  assert.equal(esEntradaDelRegistro({ id: "eval_c0_p1_1796144000000", tipo: "evaluacion", titulo: "Período 2 · Competencia 1" }), true);
  assert.equal(esEntradaDelRegistro({ id: "asis_Septiembre_1796144000000", tipo: "asistencia", titulo: "Asistencia Septiembre" }), true);
  assert.equal(esEntradaDelRegistro(delPuente), false);
  // Si falla una de las tres condiciones, no es del Registro
  assert.equal(esEntradaDelRegistro({ id: "eval_c0_p1_1796144000000", tipo: "evidencia", titulo: "Período 2 · Competencia 1" }), false);
  assert.equal(esEntradaDelRegistro({ id: "otra", tipo: "evaluacion", titulo: "Período 2 · Competencia 1" }), false);
  assert.equal(esEntradaDelRegistro({ origen: "evidencia", id: "eval_c0_p1_1", tipo: "evaluacion", titulo: "Período 1 · Competencia 1" }), false);
});

await check("dos «Guardar» seguidos no duplican el timeline (una de evaluación y una de asistencia)", async () => {
  globalThis.__store.clear();
  await escribirExpedienteDesdeRegistro(base);
  await escribirExpedienteDesdeRegistro(base);
  const tl = globalThis.__store.get(ruta("felix")).timeline;
  assert.deepEqual(titulos(tl), ["evaluacion:Período 2 · Competencia 1", "asistencia:Asistencia Septiembre"]);
  assert.ok(tl.every((e) => e.origen === "registro"));
});

await check("un expediente con duplicados antiguos queda limpio, y las entradas del puente sobreviven", async () => {
  globalThis.__store.clear();
  const viejas = [1, 2, 3].flatMap((n) => [
    { id: `eval_c0_p1_179614400000${n}`, tipo: "evaluacion", titulo: "Período 2 · Competencia 1", valor: 61 },
    { id: `asis_Septiembre_179614400000${n}`, tipo: "asistencia", titulo: "Asistencia Septiembre", valor: 67 },
  ]);
  globalThis.__store.set(ruta("felix"), { timeline: [...viejas, delPuente], evidencias: [{ id: "ev-123" }] });
  await escribirExpedienteDesdeRegistro(base);
  const e = globalThis.__store.get(ruta("felix"));
  assert.deepEqual(titulos(e.timeline), ["evaluacion:Período 2 · Competencia 1", "asistencia:Asistencia Septiembre", "evidencia:Rúbrica — Booklet"]);
  assert.deepEqual(e.evidencias, [{ id: "ev-123" }]);
});

await check("una observación existente no se borra; si el Registro trae una, se escribe", async () => {
  globalThis.__store.clear();
  globalThis.__store.set(ruta("felix"), { observacion: "Nota de la IA sobre Félix" });
  await escribirExpedienteDesdeRegistro(base); // el Registro no trae observación
  assert.equal(globalThis.__store.get(ruta("felix")).observacion, "Nota de la IA sobre Félix");
  await escribirExpedienteDesdeRegistro({ ...base, observaciones: { felix: "   " } }); // vacía: tampoco pisa
  assert.equal(globalThis.__store.get(ruta("felix")).observacion, "Nota de la IA sobre Félix");
  await escribirExpedienteDesdeRegistro({ ...base, observaciones: { felix: "Mejorar la lectura" } });
  assert.equal(globalThis.__store.get(ruta("felix")).observacion, "Mejorar la lectura");
});

await check("la identificación vacía no pisa la que había", async () => {
  globalThis.__store.clear();
  globalThis.__store.set(ruta("felix"), { cursoNombre: "2do Secundaria B", area: "Inglés", grado: "2do" });
  await escribirExpedienteDesdeRegistro({ ...base, cursoNombre: "", area: "", grado: undefined });
  const e = globalThis.__store.get(ruta("felix"));
  assert.equal(e.cursoNombre, "2do Secundaria B");
  assert.equal(e.area, "Inglés");
  assert.equal(e.grado, "2do");
  assert.equal(e.nombre, "Félix");
});

await check("promedio: la C.F. del Registro (61); sin notas, null (no el 50 del documento del curso)", async () => {
  globalThis.__store.clear();
  await escribirExpedienteDesdeRegistro(base);
  assert.equal(globalThis.__store.get(ruta("felix")).promedio, 61);
  await escribirExpedienteDesdeRegistro({ ...base, notasEstudiantes: {} });
  assert.equal(globalThis.__store.get(ruta("felix")).promedio, null);
});

console.log(`\nExpediente, campos del Registro: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
