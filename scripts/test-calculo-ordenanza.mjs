/**
 * Cálculo de la nota según la Ordenanza 04-2023 (Secundaria): un solo punto de
 * verdad y un solo redondeo, al final.
 *
 * Ejecutar:  node scripts/test-calculo-ordenanza.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MINIMO_APROBATORIO, calcularResumenEstudiante, calificacionCompletiva, calificacionExtraordinaria,
  calificacionFinal, celdasDesdeIndicadores, finalBloque, limpiarFlotante, mostrarCalificacionTexto, mostrarDecimales, mostrarPeriodo, notaFinalPeriodo, redondearOficial, rpInvalida,
} from "../src/utils/resumenCalificaciones.js";
import { unirCeldas } from "../src/utils/bloquesCompetencia.js";
const { buildEvaluaciones } = await import("../src/services/expedienteEstudianteService.js");

let ok = 0;
const paso = (nombre, fn) => { fn(); ok += 1; console.log(`  ✓ ${nombre}`); };
const est = (bloques, extra = {}) => ({
  competencias: bloques.map((ps) => ({ periodos: ps.map((p) => (Array.isArray(p) ? { p: p[0], rp: p[1] } : { p, rp: "" })) })),
  ceCompletiva: "", ceExtraordinaria: "", ...extra,
});

paso("mínimo de Secundaria = 70", () => assert.equal(MINIMO_APROBATORIO, 70));

paso("redondeo oficial: ,5 sube y el ruido de coma flotante no lo baja", () => {
  assert.equal(redondearOficial(69.5), 70);
  assert.equal(redondearOficial(69.49999999999999), 70);
  assert.equal(redondearOficial(69.479), 69);
  assert.equal(redondearOficial(69.4), 69);
});

paso("bloque con sus decimales: 70, 73, 76, 76 → 73,75 (ejemplo del registro MINERD)", () => {
  assert.equal(finalBloque([{ p: 70 }, { p: 73 }, { p: 76 }, { p: 76 }]), 73.75);
  assert.equal(mostrarDecimales(73.75), "73.75");
  assert.equal(mostrarDecimales(80), "80");
});

paso("C.F.: un solo redondeo — 69,479 queda en 69 (antes la app ponía 70)", () => {
  const r = calcularResumenEstudiante(est([
    [63, 63, 63, ""], [71, 71, 79, ""], [72, 68, 72, 66], [78, 70, 75, 64],
  ]));
  assert.ok(Math.abs(r.cfExacto - 69.47916666666667) < 1e-9, `exacta ${r.cfExacto}`);
  assert.equal(r.cf, 69);
  assert.equal(r.situacion, "Pendiente de completiva");
});

paso("C.F. exacta en ,5 sube a 70", () => {
  assert.equal(calificacionFinal([69, 70, 69, 70]).cf, 70);
});

paso("completiva: C.F. 67 + examen 71 = 69 (antes 70: cada mitad se redondeaba aparte)", () => {
  assert.equal(calificacionCompletiva(67, 71).total, 69);
  assert.equal(calificacionCompletiva(67, 71).parteCF, 33.5);
  const r = calcularResumenEstudiante(est(Array(4).fill([67, 67, 67, 67]), { ceCompletiva: 71 }));
  assert.equal(r.ccf, 69);
  assert.equal(r.situacion, "Reprobado");
  assert.equal(r.partes.completivaExamen, 35.5);
});

paso("completiva: C.F. 69 + examen 70 = 69,5 → 70", () => assert.equal(calificacionCompletiva(69, 70).total, 70));

paso("extraordinaria: C.F. 55 + examen 75 = 69 (antes 70)", () => {
  assert.equal(calificacionExtraordinaria(55, 75).total, 69);
  assert.equal(calificacionExtraordinaria(64, 72).total, 70); // 19,2 + 50,4 = 69,6
});

paso("ningún par C.F./examen cambia de aprobado a reprobado por redondear aparte", () => {
  for (let cf = 1; cf < 70; cf += 1) {
    for (let ex = 0; ex <= 100; ex += 1) {
      const c = calificacionCompletiva(cf, ex).total;
      const exacto = Math.round((cf + ex) / 2 + 1e-9);
      assert.equal(c, exacto, `completiva ${cf} + ${ex}`);
      const e = calificacionExtraordinaria(cf, ex).total;
      const exactoE = Math.round((3 * cf + 7 * ex) / 10 + 1e-9);
      assert.equal(e, exactoE, `extraordinaria ${cf} + ${ex}`);
    }
  }
});

paso("unir dos competencias en un bloque no borra decimales (antes redondeaba a entero)", () => {
  const u = unirCeldas([{ indice: 1, celda: { p: 80, rp: "" } }, { indice: 2, celda: { p: 75, rp: "" } }]);
  assert.equal(u.p, 77.5);
});

paso("celda del período desde indicadores: se guarda 81,5 y la casilla muestra 82 (caso real de Bruno, 2do B)", () => {
  // 30 + 29 + 29 + 25,5 + 24,75 + 24,75 = 163 de 200 → 81,5
  const comps = [{ indicadoresLogro: [{ id: "I1" }, { id: "I2" }, { id: "I3" }] }];
  const aspectos = ["A", "B"].flatMap((u) => [["I1", 34], ["I2", 33], ["I3", 33]].map(([ind, max]) => ({ aspectoId: `${u}_${ind}`, indicadorId: ind, puntajeMaximo: max })));
  const valores = { A_I1: 30, A_I2: 29, A_I3: 29, B_I1: 25.5, B_I2: 24.75, B_I3: 24.75 };
  const instrumentos = aspectos.map((a) => ({ id: `ins-${a.aspectoId}`, aspectoRegistroIds: [a.aspectoId], puntajeMaximo: a.puntajeMaximo, criterios: [{ id: "c", puntajeMaximo: a.puntajeMaximo }] }));
  const resultados = aspectos.map((a) => ({ instrumentoId: `ins-${a.aspectoId}`, estudianteId: "e", estado: "evaluado", fechaEvaluacion: "2026-11-30", puntaje: valores[a.aspectoId], puntajeMaximo: a.puntajeMaximo }));
  const notas = aspectos.map((a) => ({ aspectoId: a.aspectoId, estudianteId: "e", valorObtenido: valores[a.aspectoId], ajusteManual: true }));
  const { celdas } = celdasDesdeIndicadores({ competencias: comps, aspectos, instrumentos, resultados, notas, ids: ["e"], nivel: "Secundaria" });
  const [celda] = Object.values(celdas);
  assert.equal(celda, 81.5);
  assert.equal(mostrarPeriodo(celda), 82);
  assert.equal(finalBloque([{ p: celda }, { p: 80 }]), 80.75);
});

paso("RP (Art. 48): la casilla ya trae P + recuperación y es la final del período", () => {
  assert.equal(notaFinalPeriodo({ p: 68, rp: 76 }), 76);
  assert.equal(notaFinalPeriodo({ p: 72, rp: 90 }), 72);
});

paso("RP < P no cuenta mientras el aviso está activo: la final queda en P (Félix: P 61, RP 50 → 61)", () => {
  assert.equal(rpInvalida({ p: 61, rp: 50 }), true);
  assert.equal(notaFinalPeriodo({ p: 61, rp: 50 }), 61);
  const r = calcularResumenEstudiante(est([[[61, 50]]]));
  assert.equal(r.cf, 61);
  assert.equal(finalBloque([{ p: 60.755, rp: 50 }]), 60.755);
});

paso("en cuanto el docente corrige a RP ≥ P, la RP se aplica normalmente", () => {
  assert.equal(rpInvalida({ p: 61, rp: 72 }), false);
  assert.equal(notaFinalPeriodo({ p: 61, rp: 72 }), 72);
  assert.equal(notaFinalPeriodo({ p: 61, rp: 61 }), 61);
  assert.equal(calcularResumenEstudiante(est([[[61, 72]]])).cf, 72);
  assert.equal(rpInvalida({ p: 61, rp: "" }), false);
});

paso("ruido de coma flotante: se limpia sin redondear la nota (121,51/200 → 60,755, no 60.754999999999995)", () => {
  assert.equal(limpiarFlotante(60.754999999999995), 60.755);
  assert.equal(limpiarFlotante(81.5), 81.5);
  assert.equal(limpiarFlotante(92.51), 92.51);
  assert.equal(limpiarFlotante((121.51000000000002 / 200) * 100), 60.755);
  assert.equal(mostrarDecimales(60.754999999999995), "60.76"); // vista: 2 decimales, ,5 sube
  assert.equal(mostrarPeriodo(60.755), 61);
});

paso("vista: el ,5 sube sobre el valor ya limpio, no con toFixed sobre el crudo", () => {
  // Medido en Node 24: toFixed sobre el crudo da 60.75 (con el ruido guardado
  // 60.754999999999995), 81.25 y 1.00. La vista da 60.76, 81.26 y 1.01.
  assert.equal((60.754999999999995).toFixed(2), "60.75");
  assert.equal((81.255).toFixed(2), "81.25");
  assert.equal((1.005).toFixed(2), "1.00");
  assert.equal(mostrarDecimales(60.755), "60.76");
  assert.equal(mostrarDecimales(81.255), "81.26");
  assert.equal(mostrarDecimales(1.005), "1.01");
  assert.equal(mostrarDecimales(60.754999999999995), "60.76");
  assert.equal(mostrarDecimales(81, 2, { fijos: true }), "81.00");
  assert.equal(mostrarDecimales(79.25, 1, { fijos: true }), "79.3");
  // En pantalla no queda ningún toFixed sobre un valor de nota sin pasar por la vista
  const pagina = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.ok(!/(cfExacto|avg|pcProm|\bv)\.toFixed\(/.test(pagina), "toFixed sobre el valor crudo");
});

paso("expediente: Félix (P 60,755 con RP 50) guarda la final del período, la muestra 60,76 y su estado sale de la final", () => {
  const notas = (p, rp) => ({ competencias: [{ periodos: [{ p, rp }, { p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }] }] });
  const [ev] = buildEvaluaciones(notas(60.754999999999995, 50), "Inglés");
  assert.equal(ev.calificacion, "60.755%"); // final = P (la RP 50 no cuenta), sin ruido; sigue siendo texto
  assert.equal(mostrarCalificacionTexto(ev.calificacion), "60.76%");
  assert.equal(ev.estado, "En riesgo");
  assert.match(ev.observacion, /no cuenta/);
  // Corregida la RP (≥ P), la final es la RP y el estado sale de ella
  const [corregida] = buildEvaluaciones(notas(60.755, 72), "Inglés");
  assert.equal(corregida.calificacion, "72%");
  assert.equal(corregida.estado, "Aprobado");
  assert.equal(corregida.observacion, "Recuperación: 72%");
  // Mismas claves que antes: el documento del expediente no cambia de forma
  assert.deepEqual(Object.keys(ev).sort(), ["actividad", "area", "calificacion", "estado", "fecha", "observacion"]);
  assert.equal(mostrarCalificacionTexto("85%"), "85%");
  assert.equal(mostrarCalificacionTexto("sin nota"), "sin nota");
});

paso("no quedan copias de la regla fuera del punto único", () => {
  for (const ruta of ["../src/utils/bloquesCompetencia.js", "../src/pages/RegistroCalificacionesPage.jsx", "../src/services/expedienteEstudianteService.js"]) {
    const texto = readFileSync(new URL(ruta, import.meta.url), "utf8");
    assert.ok(!/p >= 70 \? p|Math\.round\(\w+ \* 0\.[357]\)/.test(texto), `${ruta}: copia de la regla`);
  }
});

paso("la pantalla dice qué va en la RP y avisa RP < P", () => {
  const pagina = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.match(pagina, /P \+ lo obtenido en la recuperación/);
  assert.match(pagina, /rpMenorQueP\(per\)/);
});

console.log(`\nCálculo según la Ordenanza: ${ok} pasos, 0 fallos`);
