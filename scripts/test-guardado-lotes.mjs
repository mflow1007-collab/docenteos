/**
 * Etapa B — guardar las notas de un curso: se lee una vez y se escribe por lotes.
 *
 * Ejecutar:  node scripts/test-guardado-lotes.mjs
 *
 * Usa los servicios reales (con el src/firebase.js real) sobre un Firestore en memoria
 * que cuenta operaciones y rondas. Lo que NO cubre: Firestore real ni sus reglas.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";

const g = globalThis.__b = { docs: new Map(), lecturas: 0, escrituras: 0, lotes: 0, rondas: 0, fallaLectura: "", fallaLote: "", fallaDoc: "", fallaEscritura: "", intentos: [] };
const local = new Map(); let localEscrituras = 0;
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => { localEscrituras += 1; local.set(k, v); }, removeItem: (k) => local.delete(k) };

const listarFuentes = function* (dir = new URL("../src/", import.meta.url)) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* listarFuentes(new URL(`${e.name}/`, dir));
    else if (e.name.endsWith(".js")) yield new URL(e.name, dir);
  }
};

const FIRESTORE = `
  const g = globalThis.__b;
  // Ronda: lo que sale a la vez cuenta como una sola espera de red
  let abierta = null; const red = () => abierta ||= (g.rondas += 1, new Promise((r) => setTimeout(() => { abierta = null; r(); }, 1)));
  const ruta = (...p) => p.filter((x) => typeof x === "string").join("/");
  export const getFirestore = () => ({}); export const doc = (...p) => ({ path: ruta(...p), id: String(p.at(-1)) });
  export const collection = (...p) => ({ path: ruta(...p) }); export const where = (c, o, v) => ({ c, v });
  export const query = (col, ...w) => ({ path: col.path, w: w.filter((x) => x?.c) }); export const limit = () => null, orderBy = () => null, startAfter = () => null;
  export const serverTimestamp = () => ({ _methodName: "serverTimestamp" }); export const arrayUnion = (...v) => ({ _methodName: "arrayUnion", v }), arrayRemove = () => null;
  export const Timestamp = class {}, FieldPath = class {}, increment = (n) => n, deleteField = () => null, getDocsFromServer = 0, getCountFromServer = 0, onSnapshot = 0, runTransaction = async () => {};
  const revisar = (v) => { if (v === undefined) throw new Error("Unsupported field value: undefined"); if (v && typeof v === "object" && !v._methodName) Object.values(v).forEach(revisar); };
  const plano = (v) => v && typeof v === "object" && !Array.isArray(v) && !v._methodName;
  const unir = (a, b) => { const r = { ...a }; for (const [k, v] of Object.entries(b)) r[k] = v?._methodName === "arrayUnion" ? [...new Set([...(Array.isArray(a?.[k]) ? a[k] : []), ...v.v])] : v?._methodName ? "servidor" : plano(v) ? unir(plano(a?.[k]) ? a[k] : {}, v) : structuredClone(v); return r; };
  const poner = (ref, d, o) => g.docs.set(ref.path, unir(o?.merge ? g.docs.get(ref.path) || {} : {}, d));
  const foto = (p) => ({ id: p.split("/").at(-1), exists: () => g.docs.has(p), data: () => structuredClone(g.docs.get(p)) });
  export const getDoc = async (r) => { g.lecturas += 1; await red(); if (g.fallaDoc && r.path.includes(g.fallaDoc)) throw new Error("sin conexión"); return foto(r.path); };
  export const getDocs = async (q) => { g.lecturas += 1; await red(); if (g.fallaLectura && q.path.includes(g.fallaLectura)) throw new Error("sin conexión");
    const docs = [...g.docs.keys()].filter((r) => r.startsWith(q.path + "/") && !r.slice(q.path.length + 1).includes("/") && (q.w || []).every((f) => g.docs.get(r)[f.c] === f.v)).map(foto); return { docs, forEach: (f) => docs.forEach(f) }; };
  export const setDoc = async (r, d, o) => { revisar(d); g.intentos.push(r.path); g.escrituras += 1; await red(); if (g.fallaEscritura && r.path.includes(g.fallaEscritura)) throw new Error("no cabe en Firestore"); poner(r, d, o); };
  export const updateDoc = async (r, d) => { g.escrituras += 1; await red(); if (!g.docs.has(r.path)) throw Object.assign(new Error("no existe"), { code: "not-found" }); poner(r, d, { merge: true }); };
  export const addDoc = async () => ({}), deleteDoc = async () => {};
  export const writeBatch = () => { const l = []; return { set: (r, d, o) => { revisar(d); g.intentos.push(r.path); l.push([r, d, o]); }, commit: async () => {
    if (l.length > 500) throw new Error("más de 500 escrituras"); g.lotes += 1; g.escrituras += l.length; await red();
    if (g.fallaLote && l.some(([r]) => r.path.includes(g.fallaLote))) throw new Error("permiso denegado"); l.forEach((x) => poner(...x)); } }; };`;
// Lo demás que importen los servicios no se usa aquí: se completa para que cargue
const NOMBRES = [...new Set([...listarFuentes()].flatMap((f) => [...readFileSync(f, "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*["']firebase\/firestore["']/g)]
  .flatMap(([, lista]) => lista.split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => /^\w+$/.test(x)))))]
  .filter((n) => !new RegExp(`(const|,|class)\\s+${n}\\b`).test(FIRESTORE));
const STUBS = {
  "firebase/firestore": `${FIRESTORE}\n${NOMBRES.map((n) => `export const ${n} = () => { throw new Error("${n} no está en la prueba"); };`).join("\n")}`,
  "firebase/app": "export const initializeApp = () => ({}), getApps = () => [], getApp = () => ({});",
  "firebase/auth": "export const getAuth = () => ({ currentUser: { uid: 'u1', email: 'd@x.com' } }); export const onAuthStateChanged = () => () => {}, signOut = 0, GoogleAuthProvider = class {};",
  "firebase/storage": "export const getStorage = () => ({}), ref = 0, uploadBytes = 0, getDownloadURL = 0;",
};
registerHooks({
  resolve(esp, ctx, sig) {
    if (STUBS[esp]) return { url: `data:text/javascript,${encodeURIComponent(STUBS[esp])}`, shortCircuit: true };
    try { return sig(esp, ctx); } catch (e) { if (esp.startsWith(".")) return sig(`${esp}.js`, ctx); throw e; } // imports sin extensión (Vite)
  },
  load(url, ctx, sig) {
    if (url.endsWith(".json")) return { format: "json", source: readFileSync(fileURLToPath(url)), shortCircuit: true };
    const r = sig(url, ctx);
    return url.includes("/src/") && r.source ? { ...r, source: String(r.source).replaceAll("import.meta.env", "globalThis.__env") } : r;
  },
});
globalThis.__env = Object.fromEntries([...readFileSync(new URL("../src/firebase.js", import.meta.url), "utf8").matchAll(/VITE_FIREBASE_\w+/g)].map(([k]) => [k, "demo"]));

// Los fallos provocados a propósito los registra la app en consola; aquí se comprueban por su aviso
console.error = () => {};
const { evaluarYRegistrar } = await import("../src/services/modoAulaService.js");
const { repartirEnLotes } = await import("../src/utils/lotesFirestore.js");
const { obtenerResultadosCurso, invalidarCacheAvance } = await import("../src/services/avanceCurricularService.js");

let pasos = 0, fallos = 0;
const check = async (n, fn) => { try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const IND = ["I1", "I2", "I3"];
const curso = "usuarios/u1/cursos/c1";
const empezar = () => {
  g.docs.clear(); local.clear(); Object.assign(g, { fallaLectura: "", fallaLote: "", fallaDoc: "", fallaEscritura: "", intentos: [] });
  IND.forEach((id, i) => g.docs.set(`${curso}/registroAspectos/p_${id}`, { planificacionId: "p", indicadorId: id, puntajeMaximo: [34, 33, 33][i], estado: "activo", orden: i }));
};
const instrumento = (id = "ins-d6", extra = {}) => ({ id, nombre: "Lista (Anexo B)", tipo: "Lista de cotejo", valorMaximo: 100, cursoId: "c1", planificacionId: "p", claseId: "clase-s2-d6", periodo: "Periodo 1", indicadorIds: IND, aspectoRegistroIds: IND.map((i) => `p_${i}`), indicadores: [], ...extra });
const alumnos = (n, puntos = (i) => 50 + i) => Array.from({ length: n }, (_, i) => ({ estudianteId: `e${i}`, estudianteNombre: `Est ${i}`, puntajeObtenido: puntos(i) }));
// Escrituras intentadas (setDoc o puestas en un lote, aunque el lote falle) en una ruta
const intentosEn = (t) => g.intentos.filter((p) => p.includes(t)).length;
const nota = (e, i = "I1") => g.docs.get(`${curso}/registroNotas/${e}_p_${i}`);
const contar = async (fn) => { Object.assign(g, { lecturas: 0, escrituras: 0, lotes: 0, rondas: 0 }); localEscrituras = 0; const r = await fn(); return { r, rondas: g.rondas, lotes: g.lotes, lecturas: g.lecturas, escrituras: g.escrituras, local: localEscrituras }; };

console.log("\nEtapa B — guardado por lotes\n");

await check("35 estudiantes: todos con resultado, notas, evidencia y expediente", async () => {
  empezar();
  const { exitosos, errores } = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(35) });
  assert.deepEqual([exitosos.length, errores], [35, []]);
  const hay = (t) => [...g.docs.keys()].filter((k) => k.includes(t)).length;
  assert.deepEqual([hay("/instrumentoResultados/"), hay("/registroNotas/"), hay("/evidenciasPedagogicas/"), hay("/evidencias/evi-"), hay("/expedientesEstudiantes/")], [35, 105, 35, 35, 35]);
  // 2.ª entrega (2026-11-30): puntos del aspecto con 2 decimales (antes Math.round)
  assert.equal(nota("e20").valorObtenido, 23.8);
  assert.deepEqual(g.docs.get("usuarios/u1/instrumentoResultados/ins-d6__e0").evidenciasIds, ["evi-ins-d6__e0"], "vínculo resultado ↔ evidencia");
  const registro = g.docs.get("registrosCalificaciones/u1_c1");
  assert.equal(Object.keys(Object.values(registro.evaluacionesInstrumentos)[0].estudiantes).length, 35, "resumen con los 35");
});
await check("las esperas de red no crecen con el número de estudiantes", async () => {
  empezar(); const uno = await contar(() => evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(1) }));
  empezar(); const todos = await contar(() => evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(35) }));
  console.log(`      1 estudiante: ${uno.rondas} rondas · 35 estudiantes: ${todos.rondas} rondas, ${todos.lotes} lotes`);
  assert.ok(todos.rondas <= 12, `${todos.rondas} rondas`);
  assert.ok(todos.local <= 2, `copia local: ${todos.local} escrituras`);
});
await check("la segunda clase se suma y una corrección reemplaza solo la suya", async () => {
  empezar();
  const poner = (id, p) => evaluarYRegistrar({ instrumento: instrumento(id), aplicaciones: alumnos(3, () => p) });
  await poner("ins-d6", 60); await poner("ins-d7", 100); assert.equal(nota("e0").valorObtenido, 27.2);
  await poner("ins-d6", 80); assert.equal(nota("e2").valorObtenido, 30.6);
});
await check("el ajuste manual del docente no se pisa (regla 12)", async () => {
  empezar(); await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) });
  Object.assign(nota("e1"), { valorObtenido: 30, ajusteManual: true });
  await evaluarYRegistrar({ instrumento: instrumento("ins-d7"), aplicaciones: alumnos(2, () => 100) });
  assert.deepEqual([nota("e1").valorObtenido, nota("e1").desactualizado, nota("e0").ajusteManual], [30, true, false]);
});
await check("un dato inválido detiene solo a su estudiante", async () => {
  empezar();
  const lista = alumnos(5); lista[2].puntajeObtenido = "abc"; lista[3].observacionDocente = { raro: undefined };
  const { exitosos, errores } = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: lista });
  assert.deepEqual([exitosos.map((x) => x.estudianteId), errores.map((x) => x.estudianteId).sort()], [["e0", "e1", "e4"], ["e2", "e3"]]);
  assert.ok(![...g.docs.keys()].some((k) => /__e[23]$|\/e[23]_p_/.test(k)), "nada a medias de e2 ni e3");
});
await check("si el lote falla, no queda nada a medias y se dice de quién", async () => {
  empezar(); g.fallaLote = "/instrumentoResultados/";
  const { exitosos, errores } = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(4) });
  assert.deepEqual([exitosos, errores.length], [[], 4]);
  assert.match(errores[0].mensaje, /Est 0: permiso denegado/);
  assert.deepEqual([[...g.docs.keys()].every((k) => k.includes("registroAspectos")), local.size], [true, 0], "ni nube ni copia local");
});
for (const [que, parte] of [["las notas anteriores", "/instrumentoResultados"], ["los instrumentos", "/instrumentos"], ["los indicadores del Registro", "/registroAspectos"]]) {
  await check(`si no se pueden leer ${que}, no se guarda`, async () => {
    empezar(); g.fallaLectura = parte;
    const r = await contar(() => evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(3) }));
    assert.deepEqual([r.r.exitosos, r.r.errores.length, r.escrituras], [[], 3, 0]);
  });
}
await check("quitar una nota retira su evidencia sin borrarla", async () => {
  empezar(); await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(1) });
  await evaluarYRegistrar({ instrumento: instrumento(), sincronizarLegacy: false, aplicaciones: [{ estudianteId: "e0", estudianteNombre: "Est 0", estado: "pendiente" }] });
  assert.equal(g.docs.get("usuarios/u1/evidenciasPedagogicas/evi-ins-d6__e0").retirada, true);
  assert.equal(nota("e0").valorObtenido, "", "la nota se vacía, no es 0");
});
await check("la evaluación de otros estudiantes ya guardada se conserva", async () => {
  empezar(); await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) });
  await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: [{ estudianteId: "z", estudianteNombre: "Z", puntajeObtenido: 90 }] });
  assert.deepEqual(Object.keys(Object.values(g.docs.get("registrosCalificaciones/u1_c1").evaluacionesInstrumentos)[0].estudiantes).sort(), ["e0", "e1", "z"]);
});
await check("un curso muy grande se parte en lotes sin partir a un estudiante", async () => {
  empezar();
  const r = await contar(() => evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(120) }));
  assert.equal(r.r.exitosos.length, 120);
  const lotes = repartirEnLotes(Array.from({ length: 10 }, (_, id) => ({ id, escrituras: [1, 2, 3] })), { maximo: 10, reservadas: 1 });
  assert.deepEqual(lotes.map((l) => l.length), [3, 3, 3, 1]);
  assert.deepEqual([repartirEnLotes([]), repartirEnLotes([{ escrituras: Array(900).fill(1) }]).length], [[], 1]);
});

await check("el registro ya no guarda en cada estudiante la copia de las evidencias del curso", async () => {
  empezar();
  await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(35) });
  const registro = g.docs.get("registrosCalificaciones/u1_c1");
  assert.equal(Object.values(registro.notasEstudiantes).filter((n) => "fuenteInstrumentos" in n).length, 0);
  assert.ok(JSON.stringify(registro).length < 120 * 1024, `${Math.round(JSON.stringify(registro).length / 1024)} KB`);
});
await check("si el resumen del registro no se guarda, las notas sí, los expedientes no, y se avisa", async () => {
  empezar(); g.fallaEscritura = "registrosCalificaciones";
  const r = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) });
  assert.deepEqual([r.exitosos.length, r.errores], [2, []]);
  // Avisos por estudiante para mensajeAvisosExpediente: qué falló de verdad
  assert.deepEqual(r.avisos.map((a) => [a.estudianteId, a.fallosNube]), [["e0", ["resumen", "expediente"]], ["e1", ["resumen", "expediente"]]]);
  assert.ok(nota("e0") && nota("e1"), "las notas por indicador quedaron");
  // Como la ruta de un estudiante: sin resumen guardado no se escriben expedientes
  assert.equal(intentosEn("/expedientesEstudiantes/"), 0, "ninguna escritura de expedientes");
});
await check("si no se puede leer el registro, no se escribe encima (la asistencia se conserva)", async () => {
  empezar();
  g.docs.set("registrosCalificaciones/u1_c1", { asistencia: [{ id: "e0", meses: { Agosto: "P" } }], observaciones: { e0: "nota" } });
  g.fallaDoc = "registrosCalificaciones";
  const r = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) });
  assert.equal(r.exitosos.length, 2);
  // Integración E2d-2/E2f: no se escribe nada (ni resumen ni expedientes) y se avisa a cada uno
  assert.deepEqual(r.avisos.map((a) => [a.estudianteId, a.fallosNube]), [["e0", ["resumen", "expediente"]], ["e1", ["resumen", "expediente"]]]);
  assert.deepEqual(g.docs.get("registrosCalificaciones/u1_c1"), { asistencia: [{ id: "e0", meses: { Agosto: "P" } }], observaciones: { e0: "nota" } });
  assert.equal(intentosEn("registrosCalificaciones/"), 0, "ninguna escritura del registro");
  assert.equal(intentosEn("/expedientesEstudiantes/"), 0, "ninguna escritura de expedientes");
});
// Integración E2d (2026-11-30): un expediente que no se puede leer no se
// recrea vacío (borraría su historial): ese estudiante sale del lote y se avisa.
// Límite documentado: el lote no detecta escrituras simultáneas desde dos dispositivos.
await check("si el expediente de uno no se puede leer, sale del lote con aviso y el resto se guarda", async () => {
  empezar();
  g.docs.set("usuarios/u1/expedientesEstudiantes/c1_e0", { evidencias: [{ id: "vieja" }], timeline: [{ id: "vieja" }] });
  g.fallaDoc = "expedientesEstudiantes/c1_e0";
  const r = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) });
  assert.deepEqual([r.exitosos.length, r.errores], [2, []]);
  assert.deepEqual(r.avisos.map((a) => [a.estudianteId, a.fallosNube]), [["e0", ["expediente"]]]);
  assert.deepEqual(g.docs.get("usuarios/u1/expedientesEstudiantes/c1_e0"), { evidencias: [{ id: "vieja" }], timeline: [{ id: "vieja" }] }, "no se recreó ni se borró su historial");
  assert.ok(g.docs.get("usuarios/u1/expedientesEstudiantes/c1_e1")?.evidencias?.length, "el otro sí se guardó");
});
await check("si falla el lote de expedientes, cada estudiante recibe su aviso «expediente»", async () => {
  empezar(); g.fallaLote = "/expedientesEstudiantes/";
  const r = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(3) });
  assert.deepEqual([r.exitosos.length, r.errores], [3, []]);
  assert.deepEqual(r.avisos.map((a) => [a.estudianteId, a.fallosNube]), [["e0", ["expediente"]], ["e1", ["expediente"]], ["e2", ["expediente"]]]);
  assert.equal([...g.docs.keys()].filter((k) => k.includes("/expedientesEstudiantes/")).length, 0, "el lote no dejó nada a medias");
  assert.ok(g.docs.get("registrosCalificaciones/u1_c1"), "el resumen sí se guardó");
});
await check("un estudiante repetido escribe su expediente una sola vez (gana el último)", async () => {
  empezar();
  const r = await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: [...alumnos(2, () => 40), { estudianteId: "e0", estudianteNombre: "Est 0", puntajeObtenido: 90 }] });
  assert.deepEqual(r.avisos, []);
  assert.equal(intentosEn("/expedientesEstudiantes/c1_e0"), 1, "una sola escritura de su expediente");
  assert.equal(intentosEn("/expedientesEstudiantes/c1_e1"), 1);
  const exp = g.docs.get("usuarios/u1/expedientesEstudiantes/c1_e0");
  assert.equal(exp.evidencias.length, 1);
  assert.equal(exp.evidencias[0].calificacion.obtenida, 90, "gana el último");
});
await check("sin fallos no hay avisos", async () => {
  empezar();
  assert.deepEqual((await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(2) })).avisos, []);
});

await check("después de guardar un resultado, la siguiente lectura de resultados del curso no sale de la caché (2026-12-02)", async () => {
  empezar(); invalidarCacheAvance();
  await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(1, () => 41) });
  // Otra pantalla lee y llena la caché (un minuto)
  assert.equal((await obtenerResultadosCurso("c1"))[0].puntajeObtenido, 41);
  const antes = g.lecturas;
  assert.equal((await obtenerResultadosCurso("c1"))[0].puntajeObtenido, 41);
  assert.equal(g.lecturas, antes, "sin evaluar, la segunda lectura sale de la caché");
  // Se re-evalúa: la siguiente lectura va a Firestore y trae la nota nueva
  await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(1, () => 75) });
  const leidas = g.lecturas;
  assert.equal((await obtenerResultadosCurso("c1"))[0].puntajeObtenido, 75);
  assert.equal(g.lecturas, leidas + 1, "la lectura tras guardar fue a Firestore");
});
await check("la caché se vacía aunque el lote falle (no se sabe qué llegó a escribirse)", async () => {
  empezar(); invalidarCacheAvance();
  await obtenerResultadosCurso("c1");
  g.fallaLote = "instrumentoResultados";
  await evaluarYRegistrar({ instrumento: instrumento(), aplicaciones: alumnos(1) });
  g.fallaLote = "";
  const leidas = g.lecturas;
  await obtenerResultadosCurso("c1");
  assert.equal(g.lecturas, leidas + 1);
});
await check("evaluarYRegistrar es la única ruta que escribe instrumentoResultados, y vacía la caché", async () => {
  const fuentes = [...listarFuentes()].map((f) => [f.pathname.split("/src/")[1], readFileSync(f, "utf8")]);
  const usanPreparar = fuentes.filter(([, t]) => /prepararResultadoInstrumento\(/.test(t) && !/export const prepararResultadoInstrumento/.test(t)).map(([n]) => n);
  assert.deepEqual(usanPreparar, ["services/modoAulaService.js"]);
  const ma = fuentes.find(([n]) => n === "services/modoAulaService.js")[1];
  assert.match(ma, /if \(preparados\.length\) invalidarCacheAvance\(\);/);
});

console.log(`\n${pasos} ok, ${fallos} fallos\n`);
if (fallos) process.exit(1);
