/**
 * Guardar Mi Registro sin el cálculo desde los indicadores (2026-12-01).
 *
 * Ejecutar:  node scripts/test-guardar-sin-calculo.mjs
 *
 * Antes: guardar mientras el cálculo cargaba (o si fallaba la lectura de
 * resultados) vaciaba en Firestore las celdas automáticas y escribía el
 * expediente sin evaluaciones. Cubre, sin navegador: el estado del cálculo
 * («cargando», «error», «listo»); lo que se guardaría en cada estado (las
 * celdas automáticas guardadas no cambian salvo con «listo»; las manuales sí se
 * guardan) y que el expediente solo se escribe con «listo».
 * NO cubre: la pantalla (botón desactivado y avisos) ni Firestore real.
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

const { estadoCalculoCF, notasCalculadas, editarCelda } = await import("../src/utils/registroVista.js");
const { escribirExpedienteConLimite } = await import("../src/services/expedienteEstudianteService.js");

// Registro de una competencia, sin bloques. Celda P2 automática (desde indicadores).
const registro = { agrupadas: false, columnas: [{ indices: [0] }] };
const auto = (p, rp = "") => ({ p, rp, origenCelda: "indicadores", fuente: "instrumentos", ajusteManual: false, valorCalculado: p, desactualizado: false });
const guardadas = {
  felix: { competencias: [{ periodos: [{ p: "", rp: "" }, auto(60.755, "50"), { p: "", rp: "" }, { p: "", rp: "" }] }] },
  bruno: { competencias: [{ periodos: [{ p: "", rp: "" }, auto(81.5), { p: "", rp: "" }, { p: "", rp: "" }] }] },
};
const p2 = (n) => n.competencias[0].periodos[1];

await check("estado del cálculo: cargando, error (malla, sin malla, resultados) y listo", () => {
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "cargando" }).estado, "cargando");
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", resultados: { cursoId: "", lista: [], error: "" } }).estado, "cargando");
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "error" }).estado, "error");
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "sin_malla" }).estado, "listo"); // 2026-12-01: sin malla = listo sin celdas
  const r = estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", resultados: { cursoId: "c", lista: [], error: "offline" } });
  assert.equal(r.estado, "error"); assert.match(r.motivo, /resultados/);
  // Un error de OTRO curso no cuenta
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", resultados: { cursoId: "otro", error: "x" } }).estado, "cargando");
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", calculoListo: true }).estado, "listo");
});

await check("lectura del hilo fallida → «error» con su motivo, aunque el cálculo dijera listo; y las celdas automáticas intactas", () => {
  const hilo = { cursoId: "c", motivo: "no se pudieron leer: notas por indicador" };
  const r = estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", resultados: { cursoId: "c", error: "" }, hilo, calculoListo: true });
  assert.equal(r.estado, "error"); assert.match(r.motivo, /notas por indicador/);
  // El fallo de OTRO curso no cuenta
  assert.equal(estadoCalculoCF({ cursoId: "c", mallaEstado: "ok", hilo: { cursoId: "x", motivo: "y" }, calculoListo: true }).estado, "listo");
  for (const [id, notas] of Object.entries(guardadas)) {
    const g = notasCalculadas(notas, { registro, celdas: {}, estadoCalculo: r.estado });
    assert.deepEqual(p2(g), p2(notas), id);
  }
});

await check("curso sin malla: «listo» sin celdas automáticas; guarda las notas a mano y conserva las automáticas", () => {
  const r = estadoCalculoCF({ cursoId: "c", mallaEstado: "sin_malla" });
  assert.deepEqual(r, { estado: "listo", motivo: "", sinMalla: true });
  const conAuto = { competencias: [{ periodos: [{ p: "", rp: "" }, auto(81.5), { p: "", rp: "" }, { p: "", rp: "" }] }] };
  const editada = editarCelda(notasCalculadas(conAuto, { registro, estadoCalculo: r.estado, sinMalla: true }), { registro, columna: 0, periodo: 0, campo: "p", valor: "75" });
  const g = notasCalculadas(editada, { registro, celdas: {}, estadoCalculo: r.estado, sinMalla: true });
  assert.equal(g.competencias[0].periodos[0].p, "75");
  assert.equal(g.competencias[0].periodos[1].p, 81.5);
});

await check("cargando / error: lo que se guarda conserva las celdas automáticas (nunca \"\" ni null encima)", () => {
  for (const estadoCalculo of ["cargando", "error"]) {
    for (const [id, notas] of Object.entries(guardadas)) {
      const g = notasCalculadas(notas, { registro, celdas: {}, estadoCalculo });
      assert.deepEqual(p2(g), p2(notas), `${id} en ${estadoCalculo}`);
    }
  }
});

await check("cargando: una nota manual del docente sí se guarda, y la automática de al lado no se toca", () => {
  const conAuto3 = { competencias: [{ periodos: [{ p: "", rp: "" }, auto(81.5), auto(77), { p: "", rp: "" }] }] };
  const editada = editarCelda(notasCalculadas(conAuto3, { registro, estadoCalculo: "cargando" }), { registro, columna: 0, periodo: 0, campo: "p", valor: "72" });
  const g = notasCalculadas(editada, { registro, celdas: {}, estadoCalculo: "cargando" });
  assert.equal(g.competencias[0].periodos[0].p, "72");
  assert.equal(g.competencias[0].periodos[0].ajusteManual, true);
  assert.equal(g.competencias[0].periodos[1].p, 81.5);
  assert.equal(g.competencias[0].periodos[2].p, 77);
});

await check("listo: se aplican los valores calculados (y sin cálculo para la celda, se vacía: ya no hay evaluaciones)", () => {
  const g = notasCalculadas(guardadas.bruno, { registro, celdas: { "0|1": 82.25 }, estadoCalculo: "listo" });
  assert.equal(p2(g).p, 82.25);
  const sin = notasCalculadas(guardadas.bruno, { registro, celdas: {}, estadoCalculo: "listo" });
  assert.equal(p2(sin).p, "");
});

const estudiantes = [{ id: "felix", nombre: "Félix", promedio: 50 }, { id: "bruno", nombre: "Bruno", promedio: 82 }];
const base = { estudiantes, notasEstudiantes: guardadas, asistencia: [], observaciones: {}, cursoId: "c", cursoNombre: "2do B", area: "Inglés", grado: "2do" };
const rutaExp = (id) => `usuarios/u/expedientesEstudiantes/c_${id}`;

await check("cargando / error: el expediente no se escribe (ni vacío ni con el promedio del curso) y quedan pendientes", async () => {
  globalThis.__store.clear();
  globalThis.__store.set(rutaExp("felix"), { promedio: 61, evaluaciones: [{ calificacion: "60.755%" }] });
  const antes = JSON.stringify([...globalThis.__store]);
  for (const estadoCalculo of ["cargando", "error"]) {
    const r = await escribirExpedienteConLimite({ ...base, estadoCalculo });
    assert.equal(r.estado, "omitido");
    assert.deepEqual(r.pendientes, ["felix", "bruno"]);
  }
  assert.equal(JSON.stringify([...globalThis.__store]), antes);
});

await check("curso sin malla: el expediente se escribe con las notas a mano", async () => {
  globalThis.__store.clear();
  const manual = { competencias: [{ periodos: [{ p: "", rp: "" }, { p: "75", rp: "", ajusteManual: true }, { p: "", rp: "" }, { p: "", rp: "" }] }] };
  const r = await escribirExpedienteConLimite({ ...base, estudiantes: [{ id: "m", nombre: "Manual" }], notasEstudiantes: { m: manual }, estadoCalculo: estadoCalculoCF({ cursoId: "c", mallaEstado: "sin_malla" }).estado });
  assert.equal(r.estado, "ok");
  const e = globalThis.__store.get(rutaExp("m"));
  assert.equal(e.promedio, 75);
  assert.equal(e.evaluaciones[0].calificacion, "75%");
});

await check("listo: el expediente se escribe con la final del período (Félix 60,755 con RP 50 → En riesgo, C.F. 61)", async () => {
  globalThis.__store.clear();
  const r = await escribirExpedienteConLimite({ ...base, estadoCalculo: "listo" });
  assert.equal(r.estado, "ok");
  const felix = globalThis.__store.get(rutaExp("felix"));
  assert.equal(felix.promedio, 61);
  assert.equal(felix.evaluaciones[0].calificacion, "60.755%");
  assert.equal(felix.evaluaciones[0].estado, "En riesgo");
  assert.equal(globalThis.__store.get(rutaExp("bruno")).promedio, 82);
});

console.log(`\nGuardar sin cálculo: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
