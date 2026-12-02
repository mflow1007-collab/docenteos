/**
 * Mi Registro › Aspectos: los indicadores de la malla se pintan como texto
 * (2026-12-02). La malla llega normalizada como objeto ({ id, descripcion,
 * texto, competenciaId, competenciaFundamental }) y la pestaña hacía
 * <li>{indicador}</li>: React rompía la página con cualquier curso con malla.
 *
 * Ejecutar:  node scripts/test-aspectos-indicadores.mjs
 *
 * Cubre textoIndicador (registroVista.js) con un indicador objeto y otro texto,
 * la lista pintada con react-dom/server tal como la pinta la pestaña, y que la
 * página use textoIndicador (Aspectos y Evaluaciones). NO cubre: la página montada en un navegador.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { textoIndicador } from "../src/utils/registroVista.js";

let pasos = 0;
const paso = (n, fn) => { fn(); pasos += 1; console.log(`  ✓ ${n}`); };

const objeto = {
  id: "ING-1-I01",
  descripcion: "Responde de forma adecuada a preguntas e indicaciones.",
  texto: "Responde de forma adecuada a preguntas e indicaciones.",
  competenciaId: "CE-LEI1",
  competenciaFundamental: "Comunicativa",
};
const texto = "Se expresa en inglés mediante frases breves.";

// Igual que la pestaña: <ul>{indicadores.map((ind, i) => <li key=…>{…}</li>)}</ul>
const lista = (indicadores, pintar) => renderToStaticMarkup(
  h("ul", null, indicadores.map((ind, i) => h("li", { key: i }, pintar(ind)))),
);

paso("antes: pintar el objeto tal cual rompe (el fallo medido en el emulador)", () => {
  assert.throws(() => lista([objeto], (ind) => ind), /Objects are not valid as a React child/);
});

paso("indicador objeto → su descripción", () => {
  assert.equal(textoIndicador(objeto), objeto.descripcion);
  assert.equal(textoIndicador({ id: "X-1", texto: "Solo texto" }), "Solo texto");
  assert.equal(textoIndicador({ id: "X-2" }), "X-2");
  assert.equal(textoIndicador({ id: "X-3", descripcion: "  " , texto: "Con texto" }), "Con texto");
});

paso("indicador texto → el mismo texto", () => {
  assert.equal(textoIndicador(texto), texto);
  assert.equal(textoIndicador(null), "");
  assert.equal(textoIndicador(undefined), "");
});

paso("nunca devuelve un objeto (ni con campos que no son texto)", () => {
  for (const ind of [objeto, texto, {}, { descripcion: { es: "x" } }, { id: 7 }, 12, null]) {
    assert.equal(typeof textoIndicador(ind), "string");
  }
});

paso("la lista con los dos formatos se pinta y muestra el texto de ambos", () => {
  const html = lista([objeto, texto], textoIndicador);
  assert.equal(html, `<ul><li>${objeto.descripcion}</li><li>${texto}</li></ul>`);
  assert.ok(!html.includes("[object Object]"));
});

paso("la pestaña Aspectos usa textoIndicador (y no pinta el indicador tal cual)", () => {
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.match(p, /comp\.indicadoresLogro\.map\(\(indicador, idxIl\) => \(\s*<li key=\{`\$\{per\}-\$\{ci\}-\$\{idxIl\}`\}>\{textoIndicador\(indicador\)\}<\/li>/);
  assert.ok(!/<li key=\{`\$\{per\}-\$\{ci\}-\$\{idxIl\}`\}>\{indicador\}<\/li>/.test(p));
});

paso("la pestaña Evaluaciones también usa textoIndicador con los indicadores de la evaluación", () => {
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  assert.match(p, /\(evaluacion\.indicadores \|\| \[\]\)\.map\(\(indicador, index\) => \(\s*<span key=\{`\$\{evaluacion\.id\}-ind-\$\{index\}`\}>\{textoIndicador\(indicador\)\}<\/span>/);
  // Con los dos formatos, como la pestaña: un <span> por indicador
  const html = renderToStaticMarkup(h("div", null, [objeto, texto].map((ind, i) => h("span", { key: i }, textoIndicador(ind)))));
  assert.equal(html, `<div><span>${objeto.descripcion}</span><span>${texto}</span></div>`);
});

console.log(`\nAspectos con indicadores de la malla: ${pasos} pasos, 0 fallos`);
