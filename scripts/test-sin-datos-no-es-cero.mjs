/**
 * Sin datos no es 0 (rama 3, 2026-12-02): un estudiante o un curso sin notas es
 * «sin datos» / «—», nunca 0 ni «En riesgo» por no tener notas.
 *
 * Ejecutar:  node scripts/test-sin-datos-no-es-cero.mjs
 *
 * Cubre las reglas puras y que cada pantalla las use (DetalleCurso y Estudiantes
 * en el contexto de la IA; Reportes; Inicio). NO cubre las pantallas montadas.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let pasos = 0;
const paso = async (n, fn) => { await fn(); pasos += 1; console.log(`  ✓ ${n}`); };
const leer = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
const { lineaEstudianteEnRiesgo } = await import("../src/services/ai/ContextBuilder.js");
const { contarPorTramo, mostrarPromedio, promedioGlobal, textoSobreCursos, tienePromedio } = await import("../src/utils/promediosCurso.js");

await paso("IA — DetalleCurso: un estudiante sin notas va con cf null y «sin calificaciones registradas»", () => {
  assert.equal(lineaEstudianteEnRiesgo({ nombre: "Ana", cf: null }), "- Ana: sin calificaciones registradas");
  assert.equal(lineaEstudianteEnRiesgo({ nombre: "Ana" }), "- Ana: sin calificaciones registradas");
  assert.equal(lineaEstudianteEnRiesgo({ nombre: "Bruno", cf: 61, asistencia: 80 }), "- Bruno: CF 61 | Asist: 80%");
  const p = leer("components/DetalleCurso.jsx");
  assert.match(p, /cf:\s+e\.promedio \?\? null/);
  assert.doesNotMatch(p, /cf:\s+e\.promedio \?\? 0/);
});

await paso("IA — Estudiantes: el panel IA del estudiante sin notas manda cf null", () => {
  const p = leer("pages/EstudiantesPage.jsx");
  assert.match(p, /cf:\s+est\.promedio \?\? null/);
  assert.doesNotMatch(p, /cf:\s+est\.promedio \?\? 0/);
  assert.equal(lineaEstudianteEnRiesgo({ nombre: "Nuevo", cf: null, observacion: "Nivel de riesgo: —" }), "- Nuevo: sin calificaciones registradas | Nivel de riesgo: —");
});

await paso("Reportes: el promedio global excluye los cursos sin notas y dice sobre cuántos; un curso sin notas es «Sin datos», sin barra", () => {
  const cursos = [{ promedio: 79 }, { promedio: null }, { promedio: 85 }];
  assert.deepEqual(promedioGlobal(cursos), { valor: 82, conNotas: 2, total: 3 }); // antes (79+0+85)/3 = 55
  assert.equal(textoSobreCursos(promedioGlobal(cursos)), "sobre 2 de 3 cursos");
  assert.deepEqual(promedioGlobal([{ promedio: null }, {}]), { valor: null, conNotas: 0, total: 2 });
  assert.equal(textoSobreCursos({ conNotas: 0, total: 2 }), "ningún curso tiene notas todavía");
  assert.equal(mostrarPromedio(null), "—"); assert.equal(mostrarPromedio(79, "%"), "79%");
  assert.equal(tienePromedio(0), true); assert.equal(tienePromedio(null), false); assert.equal(tienePromedio(NaN), false);
  const p = leer("pages/ReportesPage.jsx");
  assert.match(p, /promedioGlobal\(cursosFiltrados\)/);
  assert.match(p, /textoSobreCursos\(global\)/);
  assert.match(p, /\{conNotas && \(\s*<div\s+className=\{`rep-barra/);
  assert.doesNotMatch(p, /c\.promedio \?\? 0\)/, "un curso sin notas no puede valer 0");
  assert.doesNotMatch(p, /\{c\.promedio \?\? 0\} ·/);
});

await paso("Inicio: el promedio global excluye los cursos sin notas y dice sobre cuántos; un curso sin notas sale «—» sin avance", () => {
  const p = leer("components/Inicio.jsx");
  assert.match(p, /const promedioGlobal = calcularPromedioGlobal\(cursos\);/);
  assert.match(p, /mostrarPromedio\(promedioGlobal\.valor, "%"\)/);
  assert.match(p, /textoSobreCursos\(promedioGlobal\)/);
  assert.match(p, /<span>\{conNotas \? `\$\{avance\}%` : "—"\}<\/span>/);
  assert.match(p, /"--progress": conNotas \? `\$\{avance\}%` : "0%"/);
  assert.doesNotMatch(p, /curso\.promedio \|\| 0/, "un curso sin notas no puede valer 0");
  assert.equal(mostrarPromedio(promedioGlobal([{ promedio: null }]).valor, "%"), "—");
});

await paso("Detalle del curso: sin estudiantes con nota el promedio general es «—», nunca 0", () => {
  const p = leer("components/DetalleCurso.jsx");
  assert.match(p, /: \(tienePromedio\(data\.promedio\) \? data\.promedio : null\)/);
  assert.match(p, /<strong>\{mostrarPromedio\(promedioGeneral, "%"\)\}<\/strong>/);
  assert.doesNotMatch(p, /data\.promedio \|\| 0/);
  assert.equal(mostrarPromedio(null, "%"), "—");
});

await paso("«En riesgo»: un estudiante sin nota no entra (detalle del curso y resumen del curso); Reportes ya lo excluía", () => {
  assert.deepEqual(contarPorTramo([{ promedio: 95 }, { promedio: 82 }, { promedio: 61 }, { promedio: 55 }, { promedio: null }, {}]),
    { excelente: 1, bueno: 1, regular: 1, riesgo: 1, sinNotas: 2 }); // antes: riesgo 3
  assert.match(leer("components/DetalleCurso.jsx"), /const conteosGrado = contarPorTramo\(estudiantesDetalle\);/);
  assert.match(leer("utils/cursoUtils.js"), /const resumenGrado = contarPorTramo\(estudiantesDetalle\);/);
  // Reportes: los filtros de «en riesgo» tratan «sin nota» como 100 (no entra) y los de destacados como 0 (no entra)
  // (la petición a la IA vive desde 2026-12-07 en utils/reportesIA.js, con seudónimos: se cuentan los dos)
  const r = leer("pages/ReportesPage.jsx") + leer("utils/reportesIA.js");
  assert.equal((r.match(/promedio \?\? 100\) < 70/g) || []).length, 3);
  assert.doesNotMatch(r, /promedio \?\? 0\) < /);
});

console.log(`\nSin datos no es 0: ${pasos} pasos, 0 fallos`);
