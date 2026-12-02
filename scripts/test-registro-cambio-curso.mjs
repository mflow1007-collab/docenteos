/**
 * Mi Registro: cambio de curso A → B (2026-12-02).
 *
 * Ejecutar:  node scripts/test-registro-cambio-curso.mjs
 *
 * App monta la página con key = id del curso: al cambiar de curso se desmonta
 * y el estado del nuevo empieza de cero (antes quedaban observaciones y notas
 * del anterior y podían guardarse en el nuevo). Al desmontar, las notas por
 * indicador pendientes (temporizador de 900 ms) se guardan YA, solo con la
 * lectura del registro «ok» y en el curso capturado al montar.
 *
 * Cubre: la regla pura de qué se guarda al desmontar y que App y la página la
 * aplican (key, curso capturado, estado inicial vacío).
 * NO cubre: la página montada (en el repo no hay renderizador de pruebas).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { notasPendientesParaGuardar } from "../src/utils/registroGuardado.js";

let pasos = 0;
const paso = (n, fn) => { fn(); pasos += 1; console.log(`  ✓ ${n}`); };
const notaA = { notaId: "e1_a1", cursoId: "A", estudianteId: "e1", aspectoId: "a1", valorObtenido: 30 };
const notaA2 = { notaId: "e2_a1", cursoId: "A", estudianteId: "e2", aspectoId: "a1", valorObtenido: 25 };
const ajena = { notaId: "x_b1", cursoId: "B", estudianteId: "x", aspectoId: "b1", valorObtenido: 10 };

paso("A → B: las notas por indicador pendientes de A se guardan en A (lectura de A «ok»)", () => {
  const lote = notasPendientesParaGuardar([notaA, notaA2], { cursoId: "A", lectura: { cursoId: "A", estado: "ok" } });
  assert.deepEqual(lote.map((n) => n.notaId), ["e1_a1", "e2_a1"]);
  assert.ok(lote.every((n) => n.cursoId === "A"));
});

paso("al desmontar se usa el curso capturado al montar, nunca el actual: nada de otro curso entra en el lote", () => {
  const lote = notasPendientesParaGuardar([notaA, ajena], { cursoId: "A", lectura: { cursoId: "A", estado: "ok" } });
  assert.deepEqual(lote.map((n) => n.cursoId), ["A"]);
  // Si la lectura conocida ya es la de B (el curso actual), no se guarda nada de A
  assert.deepEqual(notasPendientesParaGuardar([notaA], { cursoId: "A", lectura: { cursoId: "B", estado: "ok" } }), []);
});

paso("sin lectura «ok» del registro de A, al desmontar no se guarda nada", () => {
  for (const estado of ["cargando", "error"]) {
    assert.deepEqual(notasPendientesParaGuardar([notaA], { cursoId: "A", lectura: { cursoId: "A", estado } }), []);
  }
  assert.deepEqual(notasPendientesParaGuardar([notaA], { cursoId: "A", lectura: null }), []);
});

paso("en B no queda nada de A: App monta la página con key = curso y el estado empieza vacío", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /<RegistroPage\s[^>]*key=\{cursoRegistro\?\.id \|\| "registro-general"\}/);
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  // Estado inicial de un montaje nuevo: sin observaciones ni notas; asistencia de SUS estudiantes
  assert.match(p, /const \[observaciones, setObservaciones\] = useState\(\{\}\);/);
  assert.match(p, /const \[notasEstudiantes, setNotasEstudiantes\] = useState\(\{\}\);/);
  assert.match(p, /const \[asistencia, setAsistencia\] = useState\(\s*crearAsistenciaParaEstudiantes\(estudiantes\)\s*\)/);
  // El guardado al desmontar captura el curso al montar y pasa por la regla
  assert.match(p, /const cursoAlMontar = cursoId;\s*return \(\) => \{\s*const lote = notasPendientesParaGuardar\(Object\.values\(notasPendientesRef\.current\), \{\s*cursoId: cursoAlMontar, lectura: lecturaRegistroRef\.current,/);
});

console.log(`\nCambio de curso: ${pasos} pasos, 0 fallos`);
