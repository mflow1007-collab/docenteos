/**
 * Test de igualdad de consolidarNotaEstudiante y consolidarNotaAspecto (Etapa 1).
 *
 * Antes de añadir los «aportes» (el peso de cada instrumento dentro de la nota del
 * indicador), se guarda como REFERENCIA la salida actual (commit c7b5f39, cálculo
 * igual a db2ba01). Después, la salida de siempre tiene que ser idéntica; los campos
 * nuevos se comprueban aparte.
 *
 * Ejecutar:   node scripts/test-consolidar-referencia.mjs
 * Regenerar:  node scripts/test-consolidar-referencia.mjs --generar
 *             (solo si el usuario decide un cambio de regla)
 *
 * Casos: un instrumento; varios con y sin ponderación (y ponderación que no suma 100);
 * rúbrica por filas de indicador (detalleCriterios, vía consolidarNotaAspecto);
 * pendiente y «no entregó»; actividad excluida; sin resultados; resultado de un
 * instrumento que no es del indicador; los seis indicadores de Bruno (2do B).
 * Datos inventados o de 2do B (curso de pruebas). NO cubre Firestore ni la página.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { consolidarNotaAspecto, consolidarNotaEstudiante } from "../src/services/hiloPedagogico.js";

const REFERENCIA = new URL("./fixtures/consolidar-referencia.json", import.meta.url);
const CAMPOS = ["valorCalculado", "esParcial", "pendientes", "evaluados", "ponderacionEvaluada", "advertenciaPonderacion", "origenResultados"];
const CAMPOS_ASPECTO = [...CAMPOS, "puntajeMaximo", "valorCalculadoPuntos"];

const ins = (id, valorMaximo, extra = {}) => ({ id, valorMaximo, ...extra });
const res = (instrumentoId, puntajeObtenido, puntajeMaximo, extra = {}) => ({
  resultadoId: `${instrumentoId}__e1`, instrumentoId, estudianteId: "e1", estado: "evaluado", puntajeObtenido, puntajeMaximo, ...extra });

const CASOS_ESTUDIANTE = {
  "un instrumento": { instrumentos: [ins("a", 25)], resultados: [res("a", 19, 25)] },
  "varios sin ponderación (pesa su valor máximo)": { instrumentos: [ins("a", 50), ins("b", 25), ins("c", 25)], resultados: [res("a", 40, 50), res("b", 20, 25), res("c", 11, 25)] },
  "varios con ponderación 70/30": { instrumentos: [ins("a", 20, { ponderacion: 70 }), ins("b", 10, { ponderacion: 30 })], resultados: [res("a", 13, 20), res("b", 9, 10)] },
  "ponderación que no suma 100 (40/40)": { instrumentos: [ins("a", 10, { ponderacion: 40 }), ins("b", 10, { ponderacion: 40 })], resultados: [res("a", 7, 10), res("b", 4, 10)] },
  "mezcla con y sin ponderación": { instrumentos: [ins("a", 20, { ponderacion: 60 }), ins("b", 50)], resultados: [res("a", 15, 20), res("b", 31, 50)] },
  "pendiente y «no entregó» no cuentan": {
    instrumentos: [ins("a", 25), ins("b", 25), ins("c", 50)],
    resultados: [res("a", 20, 25), res("b", null, 25, { estado: "pendiente" }), res("c", null, 50, { estado: "no_entrego" })],
  },
  "un cero evaluado sí cuenta": { instrumentos: [ins("a", 25), ins("b", 25)], resultados: [res("a", 0, 25), res("b", 25, 25)] },
  "actividad excluida": { instrumentos: [ins("a", 50), ins("b", 50, { excluidoDeNota: true })], resultados: [res("a", 30, 50), res("b", 50, 50)] },
  "sin resultados": { instrumentos: [ins("a", 25), ins("b", 25)], resultados: [] },
  "el máximo del resultado manda sobre el del instrumento": { instrumentos: [ins("a", 100)], resultados: [res("a", 30, 34)] },
  "resultado de un instrumento que no está en la lista": { instrumentos: [ins("a", 25)], resultados: [res("a", 10, 25), res("z", 25, 25)] },
};

const CASOS_ASPECTO = {
  "rúbrica por filas: la parte de I1": {
    aspecto: { aspectoId: "A1", indicadorId: "I1", puntajeMaximo: 50 },
    instrumentos: [ins("rub", 50, { aspectoRegistroIds: ["A1", "A2"] })],
    resultados: [res("rub", 38, 50, { detalleCriterios: [
      { criterioId: "c1", indicadorId: "I1", puntos: 15, puntajeMaximo: 17 },
      { criterioId: "c2", indicadorId: "I1", puntos: 10, puntajeMaximo: 15 },
      { criterioId: "c3", indicadorId: "I2", puntos: 13, puntajeMaximo: 18 },
    ] })],
  },
  "rúbrica por filas: la parte de I2": {
    aspecto: { aspectoId: "A2", indicadorId: "I2", puntajeMaximo: 50 },
    instrumentos: [ins("rub", 50, { aspectoRegistroIds: ["A1", "A2"] })],
    resultados: [res("rub", 38, 50, { detalleCriterios: [
      { criterioId: "c1", indicadorId: "I1", puntos: 15, puntajeMaximo: 17 },
      { criterioId: "c3", indicadorId: "I2", puntos: 13, puntajeMaximo: 18 },
    ] })],
  },
  "rúbrica sin filas del indicador: vale el resultado completo": {
    aspecto: { aspectoId: "A3", indicadorId: "I3", puntajeMaximo: 33 },
    instrumentos: [ins("rub", 50, { aspectoRegistroIds: ["A3"] })],
    resultados: [res("rub", 38, 50, { detalleCriterios: [{ criterioId: "c1", indicadorId: "I1", puntos: 15, puntajeMaximo: 17 }] })],
  },
  "dos instrumentos 70/30 en un indicador de 34": {
    aspecto: { aspectoId: "A1", indicadorId: "I1", puntajeMaximo: 34 },
    instrumentos: [ins("a", 20, { ponderacion: 70, aspectoRegistroIds: ["A1"] }), ins("b", 10, { ponderacion: 30, aspectoRegistroIds: ["A1"] }), ins("otro", 10, { aspectoRegistroIds: ["A9"] })],
    resultados: [res("a", 13, 20), res("b", 9, 10), res("otro", 10, 10)],
  },
  "aspecto sin máximo (100 por defecto)": {
    aspecto: { aspectoId: "A1", indicadorId: "I1" },
    instrumentos: [ins("a", 25, { aspectoRegistroIds: ["A1"] })],
    resultados: [res("a", 17, 25)],
  },
};
// Los seis indicadores de Bruno (2do B, P2): 29,92 / 29,04 / 29,04 / 25,5 / 24,75 / 24,75
const BRUNO = [29.92, 29.04, 29.04, 25.5, 24.75, 24.75];
["U1", "U2"].forEach((u, j) => ["I1", "I2", "I3"].forEach((ind, k) => {
  const max = ind === "I1" ? 34 : 33;
  const aspectoId = `${u}_${ind}`;
  CASOS_ASPECTO[`2do B, Bruno — ${aspectoId}`] = {
    aspecto: { aspectoId, indicadorId: ind, puntajeMaximo: max },
    instrumentos: [ins(`ins_${aspectoId}`, max, { aspectoRegistroIds: [aspectoId] })],
    resultados: [res(`ins_${aspectoId}`, BRUNO[j * 3 + k], max)],
  };
}));

const solo = (obj, campos) => Object.fromEntries(campos.map((c) => [c, obj[c]]));
const salida = {
  estudiante: Object.fromEntries(Object.entries(CASOS_ESTUDIANTE).map(([n, e]) => [n, solo(consolidarNotaEstudiante(e), CAMPOS)])),
  aspecto: Object.fromEntries(Object.entries(CASOS_ASPECTO).map(([n, e]) => [n, solo(consolidarNotaAspecto(e), CAMPOS_ASPECTO)])),
};

if (process.argv.includes("--generar")) {
  writeFileSync(REFERENCIA, `${JSON.stringify({ generadoCon: "consolidarNotaEstudiante / consolidarNotaAspecto @ c7b5f39 (= db2ba01)", ...salida }, null, 1)}\n`);
  console.log(`Referencia escrita: ${Object.keys(salida.estudiante).length} + ${Object.keys(salida.aspecto).length} casos`);
  process.exit(0);
}

const esperado = JSON.parse(readFileSync(REFERENCIA, "utf8"));
let pasos = 0, fallos = 0;
console.log("\nconsolidarNotaEstudiante / consolidarNotaAspecto = referencia\n");
for (const grupo of ["estudiante", "aspecto"]) {
  const nombres = new Set([...Object.keys(esperado[grupo]), ...Object.keys(salida[grupo])]);
  for (const nombre of nombres) {
    const a = JSON.stringify(salida[grupo][nombre]);
    const b = JSON.stringify(esperado[grupo][nombre]);
    if (a === b) { pasos += 1; console.log(`  ✓ ${grupo}: ${nombre}`); }
    else { fallos += 1; console.log(`  ✗ ${grupo}: ${nombre}\n      referencia: ${b}\n      ahora:      ${a}`); }
  }
}
console.log(`\nIgualdad con la referencia: ${pasos} pasos, ${fallos} fallos`);

// ─── Aportes: lo que pone cada instrumento reproduce la nota ──────────────────
const { dosDecimales } = await import("../src/services/hiloPedagogico.js");
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igualJ = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); };
// La nota desde los aportes, con la misma fórmula: Σ(proporción × peso) / Σ peso × 100
const notaDesdeAportes = (aportes) => {
  const peso = aportes.reduce((s, a) => s + a.peso, 0);
  return peso > 0 ? dosDecimales((aportes.reduce((s, a) => s + a.proporcion * a.peso, 0) / peso) * 100) : null;
};

console.log("\nAportes de cada instrumento\n");
check("en todos los casos: la suma de los aportes da la nota del indicador (valorCalculado)", () => {
  for (const [n, e] of Object.entries(CASOS_ESTUDIANTE)) igualJ(notaDesdeAportes(consolidarNotaEstudiante(e).aportes), consolidarNotaEstudiante(e).valorCalculado, n);
  for (const [n, e] of Object.entries(CASOS_ASPECTO)) {
    const c = consolidarNotaAspecto(e);
    igualJ(notaDesdeAportes(c.aportes), c.valorCalculado, n);
    igualJ(c.valorCalculado === null ? null : dosDecimales((c.valorCalculado / 100) * c.puntajeMaximo), c.valorCalculadoPuntos, `${n}: puntos`);
  }
});
check("un aporte por instrumento evaluado, en el orden de evaluados; pendientes y excluidos no aportan", () => {
  for (const [n, e] of Object.entries(CASOS_ESTUDIANTE)) {
    const c = consolidarNotaEstudiante(e);
    igualJ(c.aportes.map((a) => a.resultadoId || a.instrumentoId), c.evaluados, n);
    for (const id of c.pendientes) igualJ(c.aportes.some((a) => a.instrumentoId === id), false, `${n}: ${id} pendiente`);
  }
  igualJ(consolidarNotaEstudiante(CASOS_ESTUDIANTE["actividad excluida"]).aportes.map((a) => a.instrumentoId), ["a"], "excluida");
});
check("70/30: aportes con su peso, puntos y máximo", () => {
  const c = consolidarNotaEstudiante(CASOS_ESTUDIANTE["varios con ponderación 70/30"]);
  igualJ(c.aportes.map((a) => [a.instrumentoId, a.puntos, a.maximo, a.peso]), [["a", 13, 20, 70], ["b", 9, 10, 30]], "aportes");
});
check("ponderación 40/40 (no suma 100): el peso va normalizado (50/50)", () => {
  igualJ(consolidarNotaEstudiante(CASOS_ESTUDIANTE["ponderación que no suma 100 (40/40)"]).aportes.map((a) => a.peso), [50, 50], "pesos");
});
check("rúbrica por filas: el aporte es la parte de las filas de su indicador (25/32)", () => {
  const c = consolidarNotaAspecto(CASOS_ASPECTO["rúbrica por filas: la parte de I1"]);
  igualJ(c.aportes.map((a) => [a.puntos, a.maximo]), [[25, 32]], "I1");
});

console.log(`\nTotal: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
