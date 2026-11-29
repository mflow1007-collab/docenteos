/**
 * Bloques de competencias del Registro de Grado (MINERD, Secundaria):
 * 1 | 2+3 | 4+7 | 5+6, y conversión de las notas guardadas por competencia.
 *
 * Ejecutar:  node scripts/test-bloques-competencia.mjs
 *
 * Lo que NO cubre: Firestore ni la página.
 */
import { readFileSync, readdirSync } from "node:fs";
import { columnasDelRegistro, notasDelRegistro, notasEnBloques } from "../src/utils/bloquesCompetencia.js";
import { COMP_CODIGOS } from "../src/constants/registroCodigos.js";
import { aplicarCeldasIndicadores, calcularResumenEstudiante, celdasDesdeIndicadores, normalizarNotasCompetencias } from "../src/utils/resumenCalificaciones.js";
import { cfDelRegistro } from "../src/services/informesSeguimiento.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igual = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`); };

const DIR = new URL("../src/data/curriculo/mallas/", import.meta.url);
const leer = (f) => { const j = JSON.parse(readFileSync(new URL(f, DIR))); return (j.payload || j).competencias; };
const malla2do = leer("malla_ingles_2do_secundaria_2023.json");
const SEC = { nivel: "Secundaria", area: "Inglés" };
const registro = columnasDelRegistro(malla2do, SEC);
const vacio = () => ({ p: "", rp: "" });
const notas7 = (celdas) => ({
  competencias: Array.from({ length: 7 }, (_, ci) => ({ periodos: Array.from({ length: 4 }, (_, pi) => celdas[`${ci + 1}|${pi + 1}`] || vacio()) })),
  ceCompletiva: "60", ceExtraordinaria: "",
});

console.log("\nBloques de competencias del Registro\n");

check("Inglés 2do: las columnas impresas en el registro oficial", () => {
  igual(registro.columnas.map((c) => c.id), ["CE-LEI1", "CE-LEI2 / CE-LEI3", "CE-LEI4 / CE-LEI7", "CE-LEI5 / CE-LEI6"], "columnas");
  igual(registro.agrupadas, true, "agrupadas");
});
check("todas las mallas de Secundaria del proyecto salen en 4 bloques, sin perder indicadores", () => {
  for (const f of readdirSync(DIR).filter((x) => /secundaria/.test(x))) {
    const comps = leer(f);
    const r = columnasDelRegistro(comps, { nivel: "Secundaria", area: /frances/.test(f) ? "Francés" : "Inglés" });
    igual([f, r.agrupadas, r.columnas.length, r.columnas[0].codigos.length], [f, true, 4, 1], "bloques");
    igual(r.columnas.flatMap((c) => c.indices).sort(), comps.map((_, i) => i), `${f}: cada competencia una vez`);
    igual(r.columnas.flatMap((c) => c.indicadoresLogro).length, comps.flatMap((c) => c.indicadoresLogro || []).length, `${f}: indicadores`);
  }
});
check("manda la competencia fundamental, no la posición en la malla", () => {
  const alReves = columnasDelRegistro([...malla2do].reverse(), SEC);
  igual(alReves.columnas.map((c) => c.id), registro.columnas.map((c) => c.id), "mismas columnas");
});
check("otra asignatura (Matemática): mismos bloques con su prefijo oficial", () => {
  igual(columnasDelRegistro(malla2do, { nivel: "Secundaria", area: "Matemática" }).columnas[2].id, "CE-MAT4 / CE-MAT7", "CE-MAT");
});
check("si una competencia no se reconoce, no se agrupa y se dice", () => {
  const r = columnasDelRegistro([...malla2do.slice(0, 6), { id: "X-7", competenciaFundamental: "Otra cosa" }], SEC);
  igual([r.agrupadas, r.columnas.length], [false, 7], "separadas");
  if (!r.motivo.includes("X-7")) throw new Error(`motivo: ${r.motivo}`);
});
check("Primaria no cambia", () => igual(columnasDelRegistro(malla2do, { nivel: "Primaria", area: "Inglés" }).columnas.length, 7, "sin agrupar"));
check("tabla de respaldo de Inglés (sin malla): los mismos 4 bloques", () => {
  const r = columnasDelRegistro(COMP_CODIGOS["Inglés"].map((id) => ({ id })), SEC);
  igual(r.columnas.map((c) => c.id), registro.columnas.map((c) => c.id), "respaldo");
});

check("los indicadores de 2 y 3 van a una sola nota del bloque", () => {
  const i2 = malla2do[1].indicadoresLogro[0].id, i3 = malla2do[2].indicadoresLogro[0].id;
  const aspectos = [i2, i3].map((id) => ({ aspectoId: `p_${id}`, indicadorId: id, puntajeMaximo: 50, estado: "activo" }));
  const instrumentos = aspectos.map((a, i) => ({ id: `ins${i}`, aspectoRegistroIds: [a.aspectoId], valorMaximo: 100 }));
  const resultados = instrumentos.map((ins, i) => ({ instrumentoId: ins.id, estudianteId: "e", estado: "evaluado", puntajeObtenido: [90, 70][i], puntajeMaximo: 100, fechaEvaluacion: "2026-10-20T15:00:00.000Z" }));
  const notas = aspectos.map((a, i) => ({ aspectoId: a.aspectoId, estudianteId: "e", valorObtenido: [45, 35][i] }));
  const datos = { competencias: registro.columnas, aspectos, instrumentos, resultados, notas, ids: ["e"], nivel: "Secundaria" };
  igual(celdasDesdeIndicadores(datos).celdas, { "1|0": 80 }, "celda del bloque 2");
  const cf = cfDelRegistro({ registroCalificaciones: null, ids: ["e"], indicadores: { ...datos, competencias: malla2do, area: "Inglés" } });
  igual([cf.porCompetencia, cf.desdeIndicadores], [[0, 80, 0, 0], ["CE-LEI2 / CE-LEI3 P1"]], "el informe a la familia da lo mismo");
});

check("notas guardadas en 7 columnas: pasan a 4, con promedio y el original conservado", () => {
  const n = notasEnBloques(notas7({ "1|1": { p: 90, rp: "" }, "2|1": { p: 80, rp: "" }, "3|1": { p: 90, rp: "" }, "7|1": { p: 75, rp: "", ajusteManual: true } }), registro);
  igual(n.competencias.map((c) => c.periodos[0].p), [90, 85, 75, ""], "P1 por bloque");
  igual(n.competencias[1].periodos[0].separadas.map((s) => [s.competencia, s.p]), [[2, 80], [3, 90]], "originales");
  igual([n.competencias[1].periodos[0].ajusteManual, n.ceCompletiva], [true, "60"], "puesta a mano; completiva intacta");
});
check("la conversión se hace una sola vez", () => {
  const una = notasEnBloques(notas7({ "2|1": { p: 80, rp: "" }, "3|1": { p: 90, rp: "" } }), registro);
  igual(notasEnBloques(una, registro), una, "idempotente");
  const guardada = JSON.parse(JSON.stringify(aplicarCeldasIndicadores(una, { "0|0": 70 }, 4).notas));
  igual(notasEnBloques(guardada, registro), guardada, "después de guardar y calcular");
});
check("la recuperación ya ganada no se pierde", () => {
  const final = (celdas) => calcularResumenEstudiante(normalizarNotasCompetencias(notasEnBloques(notas7(celdas), registro), 4)).compAvgs[1];
  igual(final({ "2|1": { p: 60, rp: 80 }, "3|1": { p: 64, rp: 72 } }), 76, "las dos con RP");
  igual(final({ "2|1": { p: 90, rp: "" }, "3|1": { p: 60, rp: 80 } }), 85, "una con RP y P del bloque ≥ 70");
});
check("una nota calculada se vuelve a calcular; una puesta a mano no se pisa", () => {
  const auto = { p: 80, rp: "", fuente: "instrumentos", origenCelda: "indicadores" };
  const n = notasEnBloques(notas7({ "2|1": auto, "3|1": { ...auto, p: 60 }, "4|1": { p: 88, rp: "", ajusteManual: true } }), registro);
  const r = aplicarCeldasIndicadores(n, { "1|0": 73, "2|0": 50 }, 4).notas.competencias;
  igual([r[1].periodos[0].p, r[2].periodos[0].p, r[2].periodos[0].desactualizado], [73, 88, true], "regla 12");
});
check("registro de 7 recortado a 4 por el puente viejo: cada nota a su bloque", () => {
  const n = notas7({ "3|1": { p: 70, rp: "", fuente: "instrumentos", origenCelda: "indicadores" }, "4|1": { p: 95, rp: "", ajusteManual: true } });
  const r = notasEnBloques({ ...n, competencias: n.competencias.slice(0, 4) }, registro);
  igual(r.competencias.map((c) => c.periodos[0].p), ["", 70, 95, ""], "C3 → bloque 2, C4 → bloque 3");
});
check("notas de 4 columnas (ya por bloque) no se mueven; estudiante nuevo queda marcado", () => {
  const n = { ...notas7({ "2|1": { p: 81, rp: "" }, "4|1": { p: 70, rp: "" } }) };
  n.competencias = n.competencias.slice(0, 4);
  igual(notasEnBloques(n, registro).competencias, n.competencias, "igual");
  igual(notasDelRegistro(null, registro).enBloques, true, "marca");
  igual(notasEnBloques(null, registro), null, "sin notas no se inventan");
});

check("4 columnas, C.F. entre 4 (antes entre 7: 69 en vez de 71)", () => {
  const celdas = {};
  [90, 60, 60, 60, 60, 60, 90].forEach((p, c) => [1, 2, 3, 4].forEach((pi) => { celdas[`${c + 1}|${pi}`] = { p, rp: "" }; }));
  igual(calcularResumenEstudiante(normalizarNotasCompetencias(notas7(celdas), 7)).cf, 69, "separadas");
  igual(calcularResumenEstudiante(normalizarNotasCompetencias(notasEnBloques(notas7(celdas), registro), 4)).cf, 71, "bloques");
});

console.log(`\n${pasos} ok, ${fallos} fallos\n`);
if (fallos) process.exit(1);
