/**
 * test-origen-fases.mjs — Fases y clases de BASE CURRICULAR (la IA no las redactó)
 * quedan marcadas en la unidad guardada y se ven en pantalla.
 *
 * Diseño aprobado por César (2026-12-10): origen por fase y por clase, también en
 * capaCurricular; las unidades antiguas se deducen de fasesBaseCurricular (sin migrar);
 * aviso por fase («Esta fase no la redactó la IA: revísala o regenérala») con «Ya la
 * revisé»; etiqueta en Modo Aula. En el PDF no se marca nada.
 *
 * Ejecutar: node scripts/test-origen-fases.mjs
 */
import { readFileSync } from "node:fs";
import { claseEsDeBase, fasesDeBaseCurricular, fasesDeBaseSinRevisar, faseEsDeBase, marcarFaseRevisada, ORIGEN_BASE } from "../src/utils/origenFases.js";
import { construirCapaCurricular } from "../src/services/hiloPedagogico.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

const dia = (n, origen) => ({ numero: String(n), numeroGlobal: n, titulo: `Clase ${n}`, momentos: [], ...(origen ? { origen } : {}) });
// Unidad NUEVA: cada fase y clase lleva su origen
const nueva = {
  metadatos: { titulo: "Relaciones humanas y sociales", fechaInicio: "2026-12-14" },
  fasesSemanales: [
    { numero: "1", nombre: "Recogida de saberes", origen: { tipo: "ia" }, dias: [dia(1, "ia"), dia(2, "ia")] },
    { numero: "2", nombre: "Selección de fuentes", origen: { tipo: ORIGEN_BASE, motivo: "R14: falta observacionesSemana" }, dias: [dia(3, ORIGEN_BASE), dia(4, ORIGEN_BASE)] },
    { numero: "3", nombre: "Presentación", origen: { tipo: "ia" }, dias: [dia(5, "ia"), dia(6, "ia")] },
  ],
  fasesBaseCurricular: [{ semana: "1", fase: "2", nombre: "Selección de fuentes", motivo: "R14: falta observacionesSemana" }],
};
// Unidad GUARDADA ANTES del cambio: sin origen; solo fasesBaseCurricular
const antigua = {
  fasesSemanales: [
    { numero: "1", nombre: "Recogida de saberes", dias: [dia(1), dia(2)] },
    { numero: "2", nombre: "Selección de fuentes", dias: [dia(3), dia(4)] },
    { numero: "3", nombre: "Presentación", dias: [dia(5), dia(6)] },
  ],
  fasesBaseCurricular: [{ semana: "2", fase: "3", nombre: "Presentación", motivo: "Foco: …", contingenciaSinIA: true }],
};

console.log("\n[Fases de base curricular marcadas]\n");

check("unidad nueva: la fase 2 es de base, con su motivo y sus clases 3 y 4", () => {
  const f = fasesDeBaseCurricular(nueva);
  assert(f.length === 1 && f[0].numero === "2", JSON.stringify(f));
  assert(f[0].motivo.startsWith("R14") && f[0].clases.join() === "3,4" && f[0].revisada === false, JSON.stringify(f[0]));
  assert(faseEsDeBase(nueva, { numero: "2" }) && !faseEsDeBase(nueva, { numero: "1" }), "faseEsDeBase");
});
check("unidad antigua (sin origen): se deduce de fasesBaseCurricular, sin migrar", () => {
  const f = fasesDeBaseCurricular(antigua);
  assert(f.length === 1 && f[0].numero === "3" && f[0].clases.join() === "5,6" && f[0].contingenciaSinIA === true, JSON.stringify(f));
});
check("el origen guardado manda sobre la lista (una fase regenerada con IA deja de ser de base)", () => {
  const u = { ...nueva, fasesSemanales: nueva.fasesSemanales.map((f) => (f.numero === "2" ? { ...f, origen: { tipo: "ia" } } : f)) };
  assert(fasesDeBaseCurricular(u).length === 0, "sigue marcada");
});
check("«Ya la revisé»: quita el aviso, conserva la marca y no toca la unidad original", () => {
  const revisada = marcarFaseRevisada(nueva, "2", "2026-12-10T12:00:00Z");
  assert(fasesDeBaseSinRevisar(revisada).length === 0, "sigue con aviso");
  const f = fasesDeBaseCurricular(revisada)[0];
  assert(f && f.revisada === true && f.motivo.startsWith("R14"), JSON.stringify(f));
  assert(revisada.fasesSemanales[1].origen.revisadaEn === "2026-12-10T12:00:00Z", "sin fecha de revisión");
  assert(nueva.fasesSemanales[1].origen.revisadaPorDocente === undefined, "mutó la unidad original");
  // En una unidad antigua, marcarla revisada guarda también el motivo de la lista
  const ant = marcarFaseRevisada(antigua, "3");
  assert(ant.fasesSemanales[2].origen.tipo === ORIGEN_BASE && ant.fasesSemanales[2].origen.motivo === "Foco: …", JSON.stringify(ant.fasesSemanales[2].origen));
});
check("Modo Aula: claseEsDeBase con la marca de la clase o deducida del contenido", () => {
  assert(claseEsDeBase({ numeroClase: 3, origen: ORIGEN_BASE }) === true, "marca propia");
  assert(claseEsDeBase({ numeroClase: 3, origen: "ia" }, antigua) === false, "la marca propia manda");
  assert(claseEsDeBase({ numeroClase: 5 }, antigua) === true, "deducida de una unidad antigua");
  assert(claseEsDeBase({ numeroClase: 1 }, antigua) === false, "una clase de la IA");
  assert(claseEsDeBase({ numeroClase: 5 }) === false, "sin contenido no se adivina");
});
check("la capa curricular (Modo Aula, Registro) guarda el origen de las clases de base", () => {
  const capa = construirCapaCurricular(nueva, { cursoId: "c1", docenteId: "d1" });
  const porNumero = Object.fromEntries((capa.clases || []).map((c) => [c.numeroClase, c.origen]));
  assert(porNumero[3] === ORIGEN_BASE && porNumero[4] === ORIGEN_BASE, JSON.stringify(porNumero));
  assert(porNumero[1] === undefined && porNumero[5] === undefined, "las clases de la IA no llevan marca");
});
check("la generación guarda el origen en cada fase y en cada clase (no solo _origenComposicion)", () => {
  const s = fuente("services/unidadAprendizajeService.js");
  assert(/const origenTipo = weekPlan\._origenComposicion === "base_curricular" \? "base_curricular" : "ia";/.test(s), "falta origenTipo");
  assert(/fase\.origen = \{\s*tipo: origenTipo,/.test(s), "la fase no guarda origen");
  assert(/const dia = fase\.dias\[i\];\s*dia\.origen = origenTipo;/.test(s), "la clase no guarda origen");
});
check("pantalla: aviso por fase con «Ya la revisé» y etiqueta «Sin IA» en Modo Aula; el PDF no se toca", () => {
  const vista = fuente("components/ResultadoUnidadAprendizaje.jsx");
  assert(/Esta fase no la redactó la IA:<\/strong> revísala o regenérala/.test(vista), "falta el aviso por fase");
  assert(/onEditarUnidad\(marcarFaseRevisada\(unidad, fase\.numero\)\)/.test(vista), "«Ya la revisé» no marca la fase");
  const aula = fuente("pages/ModoAulaPage.jsx");
  assert(/claseEsDeBase\(\{ origen: diaActivo\.origen, numeroClase: diaActivo\.diaNum/.test(aula) && /Sin IA:/.test(aula), "Modo Aula sin etiqueta");
  const pdf = fuente("services/unidadAprendizajeService.js").slice(fuente("services/unidadAprendizajeService.js").indexOf("export const formatearUnidadHTML"));
  assert(!/origenFases|no la redactó la IA|Sin IA/.test(pdf.slice(0, 20000)), "el PDF muestra la marca");
});

console.log(`\nOrigen de fases: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
