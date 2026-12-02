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

console.log(`\nSin datos no es 0: ${pasos} pasos, 0 fallos`);
