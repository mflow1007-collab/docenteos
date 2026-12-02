/**
 * Mi Registro: una nota por indicador solo se escribe con la lectura de las notas
 * del hilo «ok» (decisión de César, 2026-12-02). Medido en el emulador: con la
 * lectura fallida, el temporizador de 900 ms escribía igual (20 → 21), con la
 * nota previa de la copia local.
 *
 * Ejecutar:  node scripts/test-notas-indicador-sin-lectura.mjs
 *
 * Cubre estadoLecturaNotasHilo, subirNotasIndicador (con un guardar espía, en
 * lugar de guardarRegistroNota) y el guardado al desmontar, y que la página use
 * las reglas en los dos sitios que escriben notas por indicador.
 * NO cubre: la página montada en un navegador (se comprueba en el emulador).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  escrituraNotasIndicadorPermitida, estadoLecturaNotasHilo, notasPendientesParaGuardar, subirNotasIndicador,
} from "../src/utils/registroGuardado.js";

let pasos = 0;
const paso = async (n, fn) => { await fn(); pasos += 1; console.log(`  ✓ ${n}`); };

const nota = { notaId: "est-1_asp-1", cursoId: "A", estudianteId: "est-1", aspectoId: "asp-1", valorObtenido: 21, puntajeMaximo: 25 };
const espia = () => { const llamadas = []; return { llamadas, guardar: async (n) => { llamadas.push(n); return { success: true }; } }; };
const lecturaRegistroOk = { cursoId: "A", estado: "ok" };

await paso("estado de la lectura de las notas del hilo: error / ok / cargando", () => {
  assert.equal(estadoLecturaNotasHilo({ cursoId: "A", hiloListo: "A", errorHilo: { cursoId: "A", motivo: "no se pudieron leer: notas por indicador" } }), "error");
  assert.equal(estadoLecturaNotasHilo({ cursoId: "A", hiloListo: "A", errorHilo: { cursoId: "A", motivo: "" } }), "ok");
  assert.equal(estadoLecturaNotasHilo({ cursoId: "A", hiloListo: "", errorHilo: { cursoId: "", motivo: "" } }), "cargando");
  // El hilo de OTRO curso no vale para este; el error de otro curso tampoco
  assert.equal(estadoLecturaNotasHilo({ cursoId: "A", hiloListo: "B", errorHilo: { cursoId: "", motivo: "" } }), "cargando");
  assert.equal(estadoLecturaNotasHilo({ cursoId: "A", hiloListo: "A", errorHilo: { cursoId: "B", motivo: "x" } }), "ok");
});

await paso("con la lectura de notas en error, editar una celda NO llama a guardarRegistroNota", async () => {
  const { llamadas, guardar } = espia();
  const r = await subirNotasIndicador([nota], { lecturaNotas: "error", guardar });
  assert.equal(llamadas.length, 0);
  assert.deepEqual(r, { escritas: 0, bloqueadas: 1 });
  assert.equal(escrituraNotasIndicadorPermitida("error"), false);
});

await paso("mientras la lectura de notas carga, tampoco se escribe", async () => {
  const { llamadas, guardar } = espia();
  assert.deepEqual(await subirNotasIndicador([nota], { lecturaNotas: "cargando", guardar }), { escritas: 0, bloqueadas: 1 });
  assert.equal(llamadas.length, 0);
});

await paso("con la lectura «ok» se escribe la celda editada (una llamada, la misma nota)", async () => {
  const { llamadas, guardar } = espia();
  assert.deepEqual(await subirNotasIndicador([nota], { lecturaNotas: "ok", guardar }), { escritas: 1, bloqueadas: 0 });
  assert.deepEqual(llamadas, [nota]);
});

await paso("al desmontar (cambio de curso), sin lectura de notas «ok» no se guarda lo pendiente", () => {
  assert.deepEqual(notasPendientesParaGuardar([nota], { cursoId: "A", lectura: lecturaRegistroOk, lecturaNotas: "error" }), []);
  assert.deepEqual(notasPendientesParaGuardar([nota], { cursoId: "A", lectura: lecturaRegistroOk, lecturaNotas: "cargando" }), []);
  assert.deepEqual(notasPendientesParaGuardar([nota], { cursoId: "A", lectura: lecturaRegistroOk, lecturaNotas: "ok" }), [nota]);
});

await paso("la página usa las reglas en el temporizador de 900 ms y al desmontar", () => {
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.match(p, /const lecturaNotasHilo = estadoLecturaNotasHilo\(\{ cursoId, hiloListo, errorHilo \}\);/);
  // Temporizador: sale antes si no hay lectura y sube por subirNotasIndicador con guardarRegistroNota
  assert.match(p, /if \(!escrituraNotasIndicadorPermitida\(lecturaNotasHilo\)\) \{[\s\S]{0,200}return undefined;\s*\}\s*\n\s*setEstadoNotasAspectos\("saving"\);/);
  assert.match(p, /subirNotasIndicador\(lote, \{ lecturaNotas: lecturaNotasHilo, guardar: guardarRegistroNota \}\)/);
  assert.match(p, /\}, \[registroNotas, lecturaNotasHilo\]\);/);
  // Desmontar: pasa la lectura de notas
  assert.match(p, /lectura: lecturaRegistroRef\.current, lecturaNotas: lecturaNotasHiloRef\.current/);
  // guardarRegistroNota no se llama directamente en ningún otro sitio de la página
  const directas = p.match(/guardarRegistroNota\(nota\)/g) || [];
  assert.equal(directas.length, 1, "solo el guardado al desmontar llama directo (tras notasPendientesParaGuardar)");
});

console.log(`\nNotas por indicador sin lectura: ${pasos} pasos, 0 fallos`);
