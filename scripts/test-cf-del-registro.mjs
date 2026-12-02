/**
 * cfDelRegistro (tarjetas, Estudiantes, informe a la familia) = Mi Registro
 * (2026-12-02): misma C.F. y mismo estado.
 *
 * Ejecutar:  node scripts/test-cf-del-registro.mjs
 *
 * Datos: los ocho de 2do B (curso de pruebas) con los puntos por indicador
 * medidos el 2026-12-01 (dos unidades, 34/33/33 cada una = 200) y la RP 50 de
 * Félix guardada en la celda. Cubre: el cálculo de Mi Registro (celdas desde
 * los indicadores → notasCalculadas → vista → resumen) y cfDelRegistro dan la
 * misma C.F. para los ocho; con una lectura fallida, cfDelRegistro no da número
 * (antes caía a las celdas guardadas); un curso sin notas es «sin datos».
 * NO cubre: Firestore real ni la pantalla.
 */
import assert from "node:assert/strict";
import { calcularResumenEstudiante, celdasDesdeIndicadores, normalizarNotasCompetencias } from "../src/utils/resumenCalificaciones.js";
import { columnasDelRegistro } from "../src/utils/bloquesCompetencia.js";
import { notasCalculadas, vistaEnColumnas } from "../src/utils/registroVista.js";
const { cfDelRegistro, construirInformeFamilia, estadoCfInforme, textoInformeFamilia } = await import("../src/services/informesSeguimiento.js");

let pasos = 0;
const paso = (n, fn) => { fn(); pasos += 1; console.log(`  ✓ ${n}`); };

const competencias = [{ id: "C1", indicadoresLogro: [{ id: "I1" }, { id: "I2" }, { id: "I3" }] }];
const nivel = "Secundaria";
const maximos = { I1: 34, I2: 33, I3: 33 };
const aspectos = ["U1", "U2"].flatMap((u) => Object.entries(maximos).map(([ind, max]) => ({ aspectoId: `${u}_${ind}`, indicadorId: ind, puntajeMaximo: max, estado: "activo" })));
const instrumentos = aspectos.map((a) => ({ id: `ins_${a.aspectoId}`, aspectoRegistroIds: [a.aspectoId], puntajeMaximo: a.puntajeMaximo, criterios: [{ id: "c", puntajeMaximo: a.puntajeMaximo }] }));
// Puntos por aspecto (U1_I1, U1_I2, U1_I3, U2_I1, U2_I2, U2_I3) y la C.F. esperada
const ESTUDIANTES = {
  ana: [[32.3, 31.35, 31.35, 32.18, 31.23, 31.23], 95],
  bruno: [[29.92, 29.04, 29.04, 25.5, 24.75, 24.75], 82],
  carla: [[27.51, 27, 27, 27, 27, 27], 81],
  daniel: [[23, 22, 22, 23, 22, 22], 67],
  elena: [[30, 30, 30, 30, 29, 29], 89],
  felix: [[22.61, 21.95, 21.95, 18.7, 18.15, 18.15], 61],
  gabriela: [[30, 30, 30, 30, 30, 30], 90],
  hector: [[24, 23, 23, 24, 23, 23], 70],
};
const resultados = [], notas = [];
for (const [id, [puntos]] of Object.entries(ESTUDIANTES)) {
  aspectos.forEach((a, k) => {
    resultados.push({ instrumentoId: `ins_${a.aspectoId}`, estudianteId: id, estado: "evaluado", fechaEvaluacion: "2026-11-30", puntaje: puntos[k], puntajeMaximo: a.puntajeMaximo });
    notas.push({ aspectoId: a.aspectoId, estudianteId: id, valorObtenido: puntos[k], ajusteManual: true });
  });
}
const indicadores = { competencias, aspectos, instrumentos, resultados, notas, nivel, area: "Inglés" };
// Lo guardado: solo la RP 50 de Félix en la celda P2 (la celda automática se recalcula)
const registroCalificaciones = { notasEstudiantes: { felix: { competencias: [{ periodos: [{ p: "", rp: "" }, { p: 60.755, rp: "50", origenCelda: "indicadores", fuente: "instrumentos", ajusteManual: false }, { p: "", rp: "" }, { p: "", rp: "" }] }] } } };

// El mismo camino que Mi Registro (calculoCF → notasGuardables → notasVista → getNotasEstudiante)
const cfComoElRegistro = (id) => {
  const registro = columnasDelRegistro(competencias, { nivel, area: "Inglés" });
  const { celdas } = celdasDesdeIndicadores({ ...indicadores, ids: [id] });
  const guardables = notasCalculadas(registroCalificaciones.notasEstudiantes[id], { registro, celdas, estadoCalculo: "listo" });
  const vista = vistaEnColumnas(guardables, registro);
  return calcularResumenEstudiante(normalizarNotasCompetencias(vista, vista.competencias.length)).cf;
};

paso("los ocho de 2do B: Mi Registro y cfDelRegistro dan la misma C.F. (95, 82, 81, 67, 89, 61, 90, 70)", () => {
  for (const [id, [, esperada]] of Object.entries(ESTUDIANTES)) {
    const delRegistro = cfComoElRegistro(id);
    const fuera = cfDelRegistro({ registroCalificaciones, ids: [id], indicadores, estado: { estado: "listo" } });
    assert.equal(delRegistro, esperada, `${id} en el Registro`);
    assert.equal(fuera.cf, esperada, `${id} en cfDelRegistro`);
  }
});

paso("con una lectura fallida, cfDelRegistro no da número ni situación (solo el motivo)", () => {
  for (const errores of [{ calificaciones: "x" }, { malla: "x" }, { registro: "x" }, { resultados: "x" }, { instrumentos: "x" }]) {
    const estado = estadoCfInforme({ errores, competencias });
    assert.equal(estado.estado, "error", JSON.stringify(errores));
    const cf = cfDelRegistro({ registroCalificaciones, ids: ["felix"], indicadores, estado });
    assert.equal(cf.cf, null); assert.equal(cf.situacion, null); assert.ok(cf.motivo);
  }
});

paso("informe a la familia con las notas por indicador sin leer: «sin datos» con el motivo, nunca la celda guardada", () => {
  const inf = construirInformeFamilia({ estudiante: { id: "felix", nombre: "Félix" }, registroCalificaciones, ids: ["felix"], competencias, instrumentos, resultados, aspectos, notas, nivel, errores: { registro: "offline" } });
  assert.equal(inf.cf.cf, null);
  const texto = textoInformeFamilia(inf);
  assert.match(texto, /C\.F\.: sin datos \(no se pudo calcular: no se pudieron leer: notas por indicador\)/);
  assert.doesNotMatch(texto, /C\.F\.: \d/);
});

paso("un curso sin notas es «sin datos», no 0 % ni «Reprobado»", () => {
  assert.equal(cfDelRegistro({ registroCalificaciones: { notasEstudiantes: {} }, ids: ["nuevo"], indicadores: { ...indicadores, resultados: [], notas: [] }, estado: { estado: "listo" } }), null);
  const inf = construirInformeFamilia({ estudiante: { id: "nuevo", nombre: "Nuevo" }, registroCalificaciones: { notasEstudiantes: {} }, ids: ["nuevo"], competencias, instrumentos, nivel });
  const texto = textoInformeFamilia(inf);
  assert.match(texto, /C\.F\.: sin datos/);
  assert.doesNotMatch(texto, /Reprobado|0 %|C\.F\.: 0/);
});

paso("sin malla = «listo» sin celdas automáticas: la C.F. sale de las notas guardadas, como en el Registro", () => {
  assert.deepEqual(estadoCfInforme({ errores: {}, competencias: [] }), { estado: "listo", motivo: "", sinMalla: true });
  const guardadas = { notasEstudiantes: { m: { competencias: [{ periodos: [{ p: 75, rp: "", ajusteManual: true }, { p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }] }] } } };
  assert.equal(cfDelRegistro({ registroCalificaciones: guardadas, ids: ["m"], indicadores: null, estado: estadoCfInforme({ competencias: [] }) }).cf, 75);
});

console.log(`\ncfDelRegistro = Mi Registro: ${pasos} pasos, 0 fallos`);
