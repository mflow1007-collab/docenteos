/**
 * 2.ª entrega (2026-11-30): redondeo, máximo por estudiante, completiva
 * pendiente y competencia del Registro según los indicadores.
 *
 * Ejecutar:  node scripts/test-nota-registro-entrega2.mjs
 *
 * Cubre (puro, Firestore en memoria): 4-3-4-3 → 93 en la celda (una sola ronda
 * a entero); regla 12 compara al entero; el máximo del resumen de evaluación
 * suma solo lo evaluado; «Pendiente de completiva»; la celda legacy no se
 * escribe sin competencia única. NO cubre: la UI ni Firestore real.
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

let pasos = 0, fallos = 0;
const check = async (n, fn) => { try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };

const almacen = new Map();
globalThis.localStorage = { getItem: (k) => almacen.get(k) ?? null, setItem: (k, v) => almacen.set(k, String(v)), removeItem: (k) => almacen.delete(k) };
globalThis.__registros = [];
const FIRESTORE = `
  export const doc = (_db, ...p) => ({ r: p.join("/"), id: p[p.length - 1] });
  export const serverTimestamp = () => "ahora";
  export const writeBatch = () => { const b = { set: () => b, update: () => b, delete: () => b, commit: async () => {} }; return b; };
  export const getDoc = async () => ({ exists: () => false, data: () => undefined });
  export const setDoc = async () => {};
  export const runTransaction = async (_db, fn) => fn({ get: async () => ({ exists: () => false, data: () => undefined }), set: () => {} });
`;
const FIREBASE = `
  export const auth = { currentUser: { uid: "u" } };
  export const db = {};
  const nada = async () => ({});
  export const crearAspectoIdDesdeInstrumento = () => "a1";
  export const guardarEvidenciaEstudiante = nada, guardarRegistroAspectoDesdeInstrumento = nada, guardarRegistroNota = nada;
  export const guardarRegistroCalificaciones = async (p) => { globalThis.__registros.push(p); return {}; };
  export const guardarRegistroNotaLocal = () => {};
  export const obtenerRegistroCalificaciones = async () => ({ data: {} });
`;
const FALSOS = { "firebase/firestore": FIRESTORE, "../firebase": FIREBASE, "../firebase.js": FIREBASE };
registerHooks({
  resolve: (esp, ctx, sig) => {
    if (FALSOS[esp] && /\/src\/services\//.test(ctx.parentURL || "")) return { url: `falso:${esp}`, shortCircuit: true };
    if (/^\.\.?\/[^.]*$/.test(esp) && /\/src\//.test(ctx.parentURL || "")) return sig(`${esp}.js`, ctx);
    return sig(esp, ctx);
  },
  load: (url, ctx, sig) => (url.startsWith("falso:")
    ? { format: "module", source: FALSOS[url.slice(6)], shortCircuit: true } : sig(url, ctx)),
});

const hilo = await import("../src/services/hiloPedagogico.js");
const { aplicarAjusteManual } = await import("../src/utils/notaRegistro.js");
const { calcularResumenEstudiante, celdasDesdeIndicadores, completivaAplica, extraordinariaAplica, mostrarPeriodo } = await import("../src/utils/resumenCalificaciones.js");
const { consolidarEvaluacionInstrumentos, sincronizarEvaluacionPedagogica } = await import("../src/services/nucleoPedagogicoService.js");
const {
  competenciasDeIndicadores, indiceCompetenciaUnica, motivoSinCeldaLegacy,
  columnasDeIndicadores, tieneNotasEvaluadas, conflictoMaximo, textoConflictoMaximo, maximoSegunDecision, puntosSobreMaximo,
} = await import("../src/utils/calculoAplicacion.js");

console.log("\n1. Redondeo");
const instrumento = { id: "ins", valorMaximo: 100, aspectoRegistroIds: ["A1", "A2", "A3"], ponderacion: 100 };
const resultado = hilo.construirResultadoInstrumento({ instrumento, estudianteId: "e", puntajeObtenido: 92.5, fechaEvaluacion: "2026-11-30T12:00:00Z" });
const aspectos = [["A1", "I1", 34], ["A2", "I2", 33], ["A3", "I3", 33]].map(([aspectoId, indicadorId, puntajeMaximo]) => ({ aspectoId, indicadorId, puntajeMaximo, estado: "activo" }));

await check("el resultado guarda 92.5 % (no 93)", () => assert.equal(resultado.porcentaje, 92.5));
await check("consolidarNotaEstudiante da 92.5", () => {
  assert.equal(hilo.consolidarNotaEstudiante({ instrumentos: [instrumento], resultados: [resultado] }).valorCalculado, 92.5);
});
await check("consolidarNotaAspecto: 31.45 / 30.53 / 30.53 (no 32/31/31)", () => {
  const puntos = aspectos.map((aspecto) => hilo.consolidarNotaAspecto({ aspecto, instrumentos: [instrumento], resultados: [resultado] }).valorCalculadoPuntos);
  assert.deepEqual(puntos, [31.45, 30.53, 30.53]);
});
await check("la celda de la C.F. guarda 92,51 para 4-3-4-3 y la casilla muestra 93 (antes 94; decisión de César 2026-12-01: el decimal sube al bloque)", () => {
  const notas = aspectos.map((a) => ({
    aspectoId: a.aspectoId, estudianteId: "e",
    valorObtenido: hilo.consolidarNotaAspecto({ aspecto: a, instrumentos: [instrumento], resultados: [resultado] }).valorCalculadoPuntos,
  }));
  const { celdas } = celdasDesdeIndicadores({
    competencias: [{ indicadoresLogro: [{ id: "I1" }, { id: "I2" }, { id: "I3" }] }],
    aspectos, instrumentos: [instrumento], resultados: [resultado], notas, ids: ["e"], nivel: "Secundaria",
  });
  const [celda] = Object.values(celdas);
  assert.ok(Math.abs(celda - 92.51) < 1e-9, `celda ${celda}`);
  assert.equal(mostrarPeriodo(celda), 93);
});
await check("regla 12 compara al entero: 31 a mano vs 30.53 no es «Nuevo cálculo»", () => {
  assert.equal(hilo.distintosAlEntero(31, 30.53), false);
  assert.equal(hilo.distintosAlEntero(31, 30.4), true);
  assert.equal(hilo.aplicarRecalculoRegistro({ ajusteManual: true, valorFinal: 31 }, { valorCalculado: 30.53 }).desactualizado, false);
  assert.equal(hilo.aplicarRecalculoRegistro({ ajusteManual: true, valorFinal: 31 }, { valorCalculado: 29.4 }).desactualizado, true);
  assert.equal(hilo.aplicarNotaEnCelda({ p: 31, fuente: "manual" }, 30.6).desactualizado, false);
  assert.equal(hilo.aplicarNotaEnCelda({ p: 31, fuente: "manual" }, 33).desactualizado, true);
  assert.equal(aplicarAjusteManual({ valorCalculado: 30.53 }, { ajusteManual: true, valorObtenido: 31 }).desactualizado, false);
});
await check("dosDecimales sin ruido de coma flotante", () => {
  assert.equal(hilo.dosDecimales(31.45 + 30.53 + 30.53), 92.51);
  assert.equal(hilo.dosDecimales(1.005), 1.01);
});

console.log("\n2. Máximo por estudiante (Héctor)");
const evaluacion = {
  instrumentos: { a: { valorMaximo: 50 }, b: { valorMaximo: 50 } },
  estudiantes: {
    hector: { instrumentos: { a: { puntosObtenidos: 45, valorMaximo: 50 } } },
    ana: { instrumentos: { a: { puntosObtenidos: 45, valorMaximo: 50 }, b: { puntosObtenidos: 40, valorMaximo: 50 } } },
    noEntrego: { instrumentos: { a: { estado: "no_entrego", puntosObtenidos: null, valorMaximo: 50 } } },
  },
};
await check("con 1 de 2 instrumentos: 45/50 = 90 % (antes 45/100 = 45 %)", () => {
  const h = consolidarEvaluacionInstrumentos(evaluacion).estudiantes.hector;
  assert.deepEqual([h.totalObtenido, h.totalMaximo, h.porcentaje], [45, 50, 90]);
});
await check("con los 2: 85/100", () => {
  const a = consolidarEvaluacionInstrumentos(evaluacion).estudiantes.ana;
  assert.deepEqual([a.totalObtenido, a.totalMaximo, a.porcentaje], [85, 100, 85]);
});
await check("solo «No entregó»: sin porcentaje (null), no 0", () => {
  assert.equal(consolidarEvaluacionInstrumentos(evaluacion).estudiantes.noEntrego.porcentaje, null);
});

console.log("\n3. Completiva pendiente (Daniel)");
const notasCF = (cf, extra = {}) => ({
  competencias: [0, 1, 2, 3].map(() => ({ periodos: [{ p: cf, rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }] })),
  ceCompletiva: "", ceExtraordinaria: "", ...extra,
});
await check("C.F. 67 sin completiva: «Pendiente de completiva», C.C.F. sin calcular, no reprobado", () => {
  const r = calcularResumenEstudiante(notasCF(67));
  assert.equal(r.situacion, "Pendiente de completiva");
  assert.equal(r.ccf, null);
  assert.equal(r.cexf, null);
  assert.equal(r.reprobado, false);
  assert.equal(r.aprobado, false);
  assert.equal(r.necesitaComp, true);
  assert.equal(r.necesitaExtra, false);
});
await check("completiva con 0 escrito: sí es nota (no pendiente)", () => {
  const r = calcularResumenEstudiante(notasCF(67, { ceCompletiva: "0" }));
  assert.notEqual(r.situacion, "Pendiente de completiva");
  assert.equal(r.ccf, 34);
  assert.equal(r.necesitaExtra, true);
});
await check("completiva 80: «Completiva» aprobada", () => {
  const r = calcularResumenEstudiante(notasCF(67, { ceCompletiva: "80" }));
  assert.equal(r.situacion, "Completiva");
  assert.equal(r.aprobado, true);
});
await check("C.F. ≥ 70 sigue «Aprobado»; sin notas sigue «—»", () => {
  assert.equal(calcularResumenEstudiante(notasCF(80)).situacion, "Aprobado");
  assert.equal(calcularResumenEstudiante(notasCF("")).situacion, "—");
});

await check("extraordinaria: «—» si aprobó (C.F. o completiva) o si la completiva está pendiente", () => {
  const r = (cf, extra) => calcularResumenEstudiante(notasCF(cf, extra));
  assert.equal(extraordinariaAplica(r(80)), false, "aprobó directo");
  assert.equal(extraordinariaAplica(r(67)), false, "completiva pendiente");
  assert.equal(extraordinariaAplica(r(67, { ceCompletiva: "80" })), false, "aprobó en completiva");
  assert.equal(extraordinariaAplica(r(67, { ceCompletiva: "40" })), true, "completiva reprobada: va a extraordinaria");
  assert.equal(extraordinariaAplica(r(67, { ceCompletiva: "40", ceExtraordinaria: "90" })), true);
});
await check("completiva: «—» si aprobó directo (C.F. ≥ 70) o sin C.F.; aplica con C.F. < 70", () => {
  const r = (cf, extra) => calcularResumenEstudiante(notasCF(cf, extra));
  assert.equal(completivaAplica(r(80)), false, "aprobó directo");
  assert.equal(completivaAplica(r(70)), false, "70 justo también aprueba");
  assert.equal(completivaAplica(r("")), false, "sin C.F.");
  assert.equal(completivaAplica(r(67)), true, "pendiente: su casilla sigue");
  assert.equal(completivaAplica(r(67, { ceCompletiva: "80" })), true, "aprobó en completiva: se ve su C.C.F.");
});
await check("la tabla usa completivaAplica en las columnas de la completiva", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.ok(src.includes("const compAplica = completivaAplica({ cf });"));
  assert.ok(src.includes("const p50cf    = compAplica && cf > 0"));
  assert.ok(src.includes("const p50cec   = compAplica && ceComp > 0"));
  assert.ok(src.includes('{compAplica && ccf > 0 ? ccf : "—"}'));
});
await check("la tabla usa extraordinariaAplica para las columnas de la extraordinaria", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.ok(src.includes("const extraAplica = extraordinariaAplica({ cf, ccf, cexf });"));
  assert.ok(src.includes("const p30cf    = extraAplica && cf > 0"));
  assert.ok(src.includes("const p70ceex  = extraAplica && ceExtra > 0"));
  assert.ok(src.includes('{extraAplica && cexf > 0 ? cexf : "—"}'), "la C.Ex.F. también va en «—»");
});

console.log("\n4. Competencia del Registro según los indicadores");
const malla = [
  { id: "C01", descripcion: "Comprende", indicadoresLogro: [{ id: "I01" }, { id: "I02" }] },
  { id: "C02", descripcion: "Interactúa", indicadoresLogro: [{ id: "I04" }] },
];
await check("todos de una competencia: índice único", () => {
  const d = competenciasDeIndicadores(malla, ["I01", "I02"]);
  assert.deepEqual(d.competencias.map((c) => [c.indice, c.indicadores]), [[0, ["I01", "I02"]]]);
  assert.equal(indiceCompetenciaUnica(d), 0);
});
await check("de varias competencias: sin índice (nunca C1) y aviso", () => {
  const d = competenciasDeIndicadores(malla, ["I01", "I04"]);
  assert.equal(d.competencias.length, 2);
  assert.equal(indiceCompetenciaUnica(d), null);
  assert.equal(motivoSinCeldaLegacy(d), "No se registró en el Registro: el instrumento evalúa varias competencias.");
});
await check("sin indicadores o fuera de la malla: sin índice", () => {
  assert.equal(indiceCompetenciaUnica(competenciasDeIndicadores(malla, [])), null);
  assert.match(motivoSinCeldaLegacy(competenciasDeIndicadores(malla, [])), /no tiene indicadores/);
  assert.equal(indiceCompetenciaUnica(competenciasDeIndicadores(malla, ["I01", "I99"])), null);
});
await check("la etiqueta usa las columnas del Registro: 4 bloques en Secundaria (2+3 juntas)", async () => {
  const { columnasDelRegistro } = await import("../src/utils/bloquesCompetencia.js");
  const fundamentales = ["Comunicativa", "Pensamiento lógico, creativo y crítico", "Resolución de problemas",
    "Ética y ciudadana", "Científica y tecnológica", "Ambiental y de la salud", "Desarrollo personal y espiritual"];
  const malla7 = fundamentales.map((f, i) => ({ id: `ING-2-C0${i + 1}`, nombre: `Comp ${i + 1}`, competenciaFundamental: f, indicadoresLogro: [{ id: `I${i + 1}` }] }));
  const registro = columnasDelRegistro(malla7, { nivel: "Secundaria", area: "Inglés" });
  assert.equal(registro.agrupadas, true);
  // C2 y C3 van en el mismo bloque: una sola columna, con los dos indicadores
  const cols = columnasDeIndicadores(registro.columnas, competenciasDeIndicadores(malla7, ["I2", "I3"]));
  assert.deepEqual(cols.map((c) => [c.id, c.indicadores]), [["CE-LEI2 / CE-LEI3", ["I2", "I3"]]]);
  // C1 sola: su bloque
  assert.deepEqual(columnasDeIndicadores(registro.columnas, competenciasDeIndicadores(malla7, ["I1"])).map((c) => c.id), ["CE-LEI1"]);
  // C4 y C2: dos columnas, en el orden del Registro
  assert.deepEqual(columnasDeIndicadores(registro.columnas, competenciasDeIndicadores(malla7, ["I4", "I2"])).map((c) => c.id), ["CE-LEI2 / CE-LEI3", "CE-LEI4 / CE-LEI7"]);
  // lo guardado sigue por competencia: C2+C3 no son una competencia única
  assert.equal(indiceCompetenciaUnica(competenciasDeIndicadores(malla7, ["I2", "I3"])), null);
});
await check("sin agrupar (no Secundaria): una columna por competencia", async () => {
  const { columnasDelRegistro } = await import("../src/utils/bloquesCompetencia.js");
  const registro = columnasDelRegistro(malla, { nivel: "Primaria", area: "Inglés" });
  assert.deepEqual(columnasDeIndicadores(registro.columnas, competenciasDeIndicadores(malla, ["I01", "I04"])).map((c) => c.id), ["C01", "C02"]);
});
await check("el puente legacy no escribe la celda sin competencia única; con índice, sí", async () => {
  const ins = { id: "ins1", tipo: "Rúbrica", nombre: "R", cursoId: "c1", area: "Inglés", periodo: "P1", valorMaximo: 10 };
  const ap = { estudianteId: "e1", estudiante: "Ana", fecha: "2026-11-30", periodo: "P1", puntosObtenidos: 8, calificacionObtenida: 8, valorMaximo: 10, porcentajeObtenido: 80, observacion: "", indicadoresEvaluados: [] };
  globalThis.__registros = [];
  const sin = await sincronizarEvaluacionPedagogica({ instrumento: { ...ins, competenciaIndex: null }, aplicacion: ap, cursoId: "c1" });
  assert.equal(sin.celdaOmitida, true);
  const celdasSin = globalThis.__registros[0].notasEstudiantes.e1.competencias.flatMap((c) => c.periodos.map((p) => p.p)).filter((p) => p !== "");
  assert.deepEqual(celdasSin, []);
  globalThis.__registros = [];
  const con = await sincronizarEvaluacionPedagogica({ instrumento: { ...ins, competenciaIndex: 1 }, aplicacion: ap, cursoId: "c1" });
  assert.equal(con.celdaOmitida, false);
  assert.equal(globalThis.__registros[0].notasEstudiantes.e1.competencias[1].periodos[0].p, 80);
});

console.log("\n5. Máximo guardado ≠ suma de criterios (no reponderar en silencio)");
await check("sin notas: se usa la suma de criterios sin preguntar", () => {
  const c = conflictoMaximo({ maximoGuardado: 50, maximoCriterios: 100, hayNotas: false });
  assert.equal(c, null);
  assert.equal(maximoSegunDecision({ maximoCriterios: 100, conflicto: c }), 100);
});
await check("con notas y máximo distinto: hay que preguntar (null) con el texto pedido", () => {
  const c = conflictoMaximo({ maximoGuardado: 50, maximoCriterios: 100, hayNotas: true });
  assert.deepEqual(c, { guardado: 50, criterios: 100 });
  assert.equal(maximoSegunDecision({ maximoCriterios: 100, conflicto: c }), null);
  assert.equal(textoConflictoMaximo(c), "Esta rúbrica está guardada sobre 50, pero sus criterios suman 100. Corregirlo cambia cuánto pesa en la nota de todo el curso.");
});
await check("«Corregir máximo» → 100; «Dejar en 50» → 50", () => {
  const c = { guardado: 50, criterios: 100 };
  assert.equal(maximoSegunDecision({ maximoCriterios: 100, conflicto: c, decision: "corregir" }), 100);
  assert.equal(maximoSegunDecision({ maximoCriterios: 100, conflicto: c, decision: "dejar" }), 50);
});
await check("con notas pero el máximo ya coincide: sin conflicto", () => {
  assert.equal(conflictoMaximo({ maximoGuardado: 100, maximoCriterios: 100, hayNotas: true }), null);
});
await check("«tiene notas»: aplicaciones evaluadas o resultados evaluados (Modo Aula); «No entregó» no cuenta", () => {
  assert.equal(tieneNotasEvaluadas({ aplicaciones: [{ estudianteId: "e", estado: "evaluado", calificacionObtenida: 30, valorMaximo: 50 }] }), true);
  assert.equal(tieneNotasEvaluadas({ resultados: [{ estado: "evaluado", puntajeObtenido: 30, puntajeMaximo: 50 }] }), true);
  assert.equal(tieneNotasEvaluadas({ aplicaciones: [{ estudianteId: "e", estado: "no_entrego", calificacionObtenida: null }], resultados: [{ estado: "no_entrego", puntajeObtenido: null }] }), false);
  assert.equal(tieneNotasEvaluadas({}), false);
});
await check("«Dejar en 50»: 4-3-4-3 (92.5/100) se guarda como 46.25/50 — mismo 92.5 %", () => {
  const p = { obtenido: 92.5, maximo: 100, porcentaje: 92.5 };
  assert.equal(puntosSobreMaximo(p, 50), 46.25);
  assert.equal(puntosSobreMaximo(p, 100), 92.5);
});
await check("la decisión no cambia el % de cada estudiante (resultado guarda su máximo); solo la ponderación", () => {
  // Daniel: 28/50 (56 %) y 39/50 (78 %) guardados sobre 50
  const res = [
    { instrumentoId: "free", estado: "evaluado", puntajeObtenido: 28, puntajeMaximo: 50, resultadoId: "r1" },
    { instrumentoId: "verif", estado: "evaluado", puntajeObtenido: 39, puntajeMaximo: 50, resultadoId: "r2" },
  ];
  const dejar = hilo.consolidarNotaEstudiante({ instrumentos: [{ id: "free", valorMaximo: 50 }, { id: "verif", valorMaximo: 50 }], resultados: res });
  const corregir = hilo.consolidarNotaEstudiante({ instrumentos: [{ id: "free", valorMaximo: 50 }, { id: "verif", valorMaximo: 100 }], resultados: res });
  // el % de cada resultado no se toca (28/50 y 39/50 siguen siendo 56 % y 78 %)
  assert.deepEqual(res.map((r) => r.puntajeObtenido / r.puntajeMaximo), [0.56, 0.78]);
  assert.equal(dejar.valorCalculado, 67);        // pesos 50/50
  assert.equal(corregir.valorCalculado, 70.67);  // pesos 1/3 – 2/3: solo cambió la ponderación
});

console.log(`\nEntrega 2: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
