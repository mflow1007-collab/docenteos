/**
 * test-frances-planificacion.mjs — Planificación de Francés con la malla de Francés 2do.
 *
 * En la comparación de modelos (2026-12-10), 8 de 12 fases de Francés cayeron a la base
 * curricular, con gpt-4o y con gpt-6-luna. Tres causas en el código:
 *  A) priorizarYEnriquecerGramatica/Vocabulario añadían listas curadas en INGLÉS
 *     («Can / may / could»…) a unidades de Francés;
 *  B) nombreCortoEstructura no entendía «Etiqueta: ejemplo.» y el validador del foco
 *     exigía copiar el ejemplo de la malla («Anne parle espagnol»);
 *  C) R11 no conocía formatos franceses («galerie de fiches»).
 *
 * Ejecutar: node scripts/test-frances-planificacion.mjs
 */
import { readFileSync } from "node:fs";
import {
  buildEspecificacionCurricular, focoCorrespondeAlBloque, nombreCortoEstructura, nombresFocoBloque,
  priorizarYEnriquecerGramatica, priorizarYEnriquecerVocabulario, validarProductoFinalAutentico,
} from "../src/services/phaseAService.js";
import { _extraerContenidosMallaCorpus } from "../src/services/unidadAprendizajeService.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

const malla = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_frances_2do_secundaria_2023.json", import.meta.url), "utf8"));
const TEMA = "Relaciones humanas y sociales";
const contenidos = _extraerContenidosMallaCorpus(malla, TEMA);
const gramaticaMalla = [...new Set((malla.contenidosPorTema || []).flatMap((t) => t?.conceptos?.gramatica || []))];
// Producto que activa el campo semántico «orientación / ayuda» (el que añadía gramática inglesa)
const PRODUCTO_ORIENTACION = "Guide de l’école — guía para orientar y ayudar a estudiantes nuevos, dirigida a familias del curso; socialización: feria";
const INGLES_CURADO = /can \/ may \/ could|next to, between|turn left|where is|excuse me|you're welcome/i;

console.log("\n[Francés 2do — planificación]\n");

console.log("A) Sin listas curadas de otra asignatura");
check("gramática: en Francés no entra «Can / may / could» ni las preposiciones inglesas", () => {
  const g = priorizarYEnriquecerGramatica({ gramaticaMalla: contenidos.gramatica, producto: PRODUCTO_ORIENTACION, tema: TEMA, asignatura: "Francés" });
  assert(g.length > 0, "sin gramática");
  assert(!g.some((x) => INGLES_CURADO.test(x)), `entró gramática inglesa: ${g.filter((x) => INGLES_CURADO.test(x)).join(" | ")}`);
  assert(g.every((x) => contenidos.gramatica.includes(x)), "añadió algo que no es de la malla");
});
check("vocabulario: en Francés no entra el vocabulario curado inglés («Where is…?»)", () => {
  const v = priorizarYEnriquecerVocabulario({ vocabMalla: contenidos.vocabulario, producto: PRODUCTO_ORIENTACION, tema: TEMA, asignatura: "Francés" });
  assert(!v.some((x) => INGLES_CURADO.test(x)), `entró vocabulario inglés: ${v.filter((x) => INGLES_CURADO.test(x)).join(" | ")}`);
});
check("en Inglés se sigue enriqueciendo como antes (Can / may / could)", () => {
  const g = priorizarYEnriquecerGramatica({ gramaticaMalla: ["Pasado simple para narrar experiencias", "Presente simple para rutinas"], producto: "Our School Survival Guide", tema: "Escuela y educación", asignatura: "Inglés" });
  assert(g.some((x) => /Can \/ may \/ could/.test(x)), g.join(" | "));
});
check("sin asignatura no se añade nada (nunca se supone Inglés)", () => {
  const g = priorizarYEnriquecerGramatica({ gramaticaMalla: ["Afirmativas: Anne parle espagnol."], producto: PRODUCTO_ORIENTACION, tema: TEMA });
  assert(!g.some((x) => INGLES_CURADO.test(x)), g.join(" | "));
});
check("la especificación real de una unidad de Francés (buildEspecificacionCurricular) solo trae gramática de la malla", () => {
  const spec = buildEspecificacionCurricular({
    mallaPayload: malla, titulo: TEMA, allInds: malla.indicadoresLogro || [], allComps: malla.competencias || [],
    mallaContenidos: contenidos, area: "Francés", grado: "2do", producto: PRODUCTO_ORIENTACION,
  });
  const g = spec.contenidosClaves?.gramatica || [];
  assert(g.length > 0, "la especificación no trae gramática");
  assert(!g.some((x) => INGLES_CURADO.test(x)), `gramática inglesa en la especificación: ${g.join(" | ")}`);
});

console.log("\nB) El foco entiende «Etiqueta: ejemplo.» sin exigir copiar el ejemplo");
check("nombreCortoEstructura deja solo la etiqueta en las 22 estructuras de la malla de Francés 2do", () => {
  assert(gramaticaMalla.length >= 20, `pocas estructuras: ${gramaticaMalla.length}`);
  for (const g of gramaticaMalla) {
    const n = nombreCortoEstructura(g);
    assert(n && !/:/.test(n), `«${g}» → «${n}»`);
    assert(!/Anne parle|ne parlent pas|J’adore|Je mange|Je vais/i.test(n), `el nombre trae el ejemplo: «${n}»`);
  }
  assert(nombreCortoEstructura("Afirmativas: Anne parle espagnol.") === "Afirmativas", nombreCortoEstructura("Afirmativas: Anne parle espagnol."));
  assert(nombreCortoEstructura("Negativas con ne/n’ ... pas..: Ils ne parlent pas chinois.") === "Negativas con ne/n’ ... pas", nombreCortoEstructura("Negativas con ne/n’ ... pas..: Ils ne parlent pas chinois."));
});
check("Inglés no cambia: «X para Y (ejemplo)» → «X»", () => {
  assert(nombreCortoEstructura("Presente simple para hablar sobre rutinas diarias (I wake up at 6:00 a.m.)") === "Presente simple", "presente simple");
  assert(nombreCortoEstructura("There + be en presente simple para describir lugares") === "There + be en presente simple", "there be");
});
check("el foco del día con su propio ejemplo se acepta (caso real rechazado en la unidad 11)", () => {
  const bloque = ["Afirmativas: Anne parle espagnol.", "Negativas con ne/n’ ... pas..: Ils ne parlent pas chinois.", "Definidos: le, la, l’, les. J’adore le chocolat."];
  assert(focoCorrespondeAlBloque("Afirmativas: _(Il est gentil. Elle parle français.)_", bloque), "rechaza «Afirmativas» con otro ejemplo");
  assert(focoCorrespondeAlBloque("Negativas con ne/n'...pas: Il n'aime pas le judo.", bloque), "rechaza negativas con apóstrofo recto");
});
check("un foco que no es del bloque se sigue rechazando", () => {
  const bloque = ["Afirmativas: Anne parle espagnol.", "Definidos: le, la, l’, les."];
  assert(!focoCorrespondeAlBloque("Passé composé: Hier, j’ai mangé une pomme.", bloque), "aceptó una estructura de otro bloque");
  assert(nombresFocoBloque(bloque).join("|") === "Afirmativas|Definidos", nombresFocoBloque(bloque).join("|"));
});

console.log("\nC) R11 conoce formatos franceses");
check("los productos rechazados en la comparación pasan R11", () => {
  for (const p of [
    "Les personnes autour de moi — galerie de fiches de profils en français para reconocer y respetar las relaciones humanas y sociales, dirigida a compañeros y familias del curso; socialización: rencontre orale en estaciones de intercambio.",
    "Les liens de notre classe — galerie de fiches de profils para presentar a las personas del entorno, dirigida a estudiantes y familias del curso; socialización: exposition en el aula.",
  ]) assert(validarProductoFinalAutentico(p, TEMA) === true, p.slice(0, 60));
});
check("formatos y audiencias en francés: fiche, dossier, carnet, exposition, bande dessinée, familles, camarades", () => {
  for (const [formato, audiencia] of [["fiches de lecture", "familles"], ["dossier", "camarades"], ["carnet de voyage", "élèves"], ["exposition", "familles"], ["bande dessinée", "camarades"]]) {
    const p = `Mon projet — ${formato} para presentar a mi familia, dirigida a ${audiencia}; socialización: exposición en clase.`;
    assert(validarProductoFinalAutentico(p, TEMA) === true, p);
  }
});
check("un producto sin formato sigue rechazado", () => {
  let error = "";
  try { validarProductoFinalAutentico("Les personnes autour de moi — quelque chose para aprender, dirigida a estudiantes; socialización: oral.", TEMA); }
  catch (e) { error = e.message; }
  assert(/R11/.test(error), `no rechazó: ${error}`);
});

console.log(`\nFrancés: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
