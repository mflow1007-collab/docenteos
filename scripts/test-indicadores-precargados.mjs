/**
 * test-indicadores-precargados.mjs — El caso de la unidad 13 (comparación de modelos,
 * 2026-12-10): Francés 2do, «Relaciones humanas y sociales». Precargados I20, I13, I01,
 * I07, I12, I06; el modelo usó I02 e I03 y las tres fases cayeron a la base curricular.
 *
 *  - El prompt separa «Indicadores PRECARGADOS» (se usan) de «Otros indicadores del grado»
 *    (no se usan): antes los 21 iban bajo «PRECARGADOS… copia SOLO estos códigos».
 *  - El validador quita de la clase los indicadores no precargados y la fase lo avisa
 *    («se quitaron N indicadores fuera de la unidad»), en vez de rechazar la fase.
 *    Si la clase no trae NINGUNO precargado, se sigue rechazando.
 *
 * Ejecutar: node scripts/test-indicadores-precargados.mjs
 */
import { readFileSync } from "node:fs";
import { codigosIndicadoresPermitidos, listasIndicadoresPrompt, validateBatch } from "../src/services/phaseAService.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

const malla = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_frances_2do_secundaria_2023.json", import.meta.url), "utf8"));
const indicadores = (malla.indicadoresLogro || []).map((i) => ({ id: i.id, codigoOficial: i.id, descripcion: i.descripcion || i.texto || i.id }));
const PRECARGADOS = ["FRA-2-I20", "FRA-2-I13", "FRA-2-I01", "FRA-2-I07", "FRA-2-I12", "FRA-2-I06"];
const spec = { indicadores, indicadoresTrabajo: indicadores.filter((i) => PRECARGADOS.includes(i.id)) };
const codigoDe = (linea) => (linea.match(/^\[([^\]]+)\]/) || [])[1];

console.log("\n[Indicadores precargados — caso de la unidad 13]\n");

check("la malla de Francés 2do trae los 21 indicadores", () => {
  assert(indicadores.length === 21, `trae ${indicadores.length}`);
});
check("prompt: los 6 precargados en su lista y I02/I03 en «otros del grado»", () => {
  const { precargados, otros } = listasIndicadoresPrompt(spec);
  assert(precargados.map(codigoDe).sort().join() === [...PRECARGADOS].sort().join(), precargados.map(codigoDe).join());
  assert(otros.map(codigoDe).includes("FRA-2-I02") && otros.map(codigoDe).includes("FRA-2-I03"), "I02/I03 no van en «otros»");
  assert(precargados.length + otros.length === 21, "se perdió algún indicador");
  assert(![...precargados, ...otros].some((l) => /\*\*|~~/.test(l)), "quedan marcas de negrita o tachado");
});
check("prompt: el texto separa las dos listas y la regla 8 ya no habla de negrita", () => {
  const s = fuente("services/phaseAService.js");
  assert(/Otros indicadores del grado \(solo como referencia del currículo; NO los pongas en "indicadoresTrabajados"\)/.test(s), "falta la lista de otros");
  assert(/elige de 1 a 3 CÓDIGOS EXACTOS de la lista de indicadores PRECARGADOS de arriba/.test(s), "regla 8 sin actualizar");
  assert(!/marcados en \*\*negrita\*\* arriba/.test(s), "la regla 8 sigue hablando de negrita");
});
check("ya trabajados antes y de reforzar también son precargados (como en el validador)", () => {
  const s = { ...spec, indicadoresTrabajadosAntes: ["FRA-2-I02"], indicadoresDebiles: ["FRA-2-I03"] };
  const permitidos = codigosIndicadoresPermitidos(s);
  assert(permitidos.has("FRA-2-I02") && permitidos.has("FRA-2-I03"), [...permitidos].join());
  const { precargados } = listasIndicadoresPrompt(s);
  assert(precargados.some((l) => l.startsWith("[FRA-2-I02]") && /\(ya trabajado antes\)/.test(l)), "I02 sin «ya trabajado antes»");
  assert(precargados.some((l) => l.startsWith("[FRA-2-I03]") && /\(REFORZAR\)/.test(l)), "I03 sin «REFORZAR»");
});
check("sin selección de la unidad, todos los del grado son precargados", () => {
  const { precargados, otros } = listasIndicadoresPrompt({ indicadores });
  assert(precargados.length === 21 && otros.length === 0, `${precargados.length}/${otros.length}`);
});

// Lote mínimo que pasa las reglas de la semana y de estructura, para llegar a los indicadores
const lote = (indicadoresTrabajados) => ({
  adaptacionesSemana: {
    acceso: "Se leen en voz alta las instrucciones del foco de la semana.",
    metodologicas: "Se trabaja en parejas con un compañero tutor para el foco de la semana.",
    evaluacion: "Se evalúa de forma oral el foco de la semana con apoyo del docente.",
  },
  observacionesSemana: "Observar el uso del foco de la semana en las intervenciones orales.",
  clases: [{
    momentos: [{ nombre: "Inicio", actividades: ["a"] }, { nombre: "Desarrollo", actividades: ["b"] }, { nombre: "Cierre", actividades: ["c"] }],
    indicadoresTrabajados: [...indicadoresTrabajados],
  }],
});
const validar = (data) => {
  try { validateBatch(data, 45, 1, [], { indicadoresPermitidos: [...codigosIndicadoresPermitidos(spec)] }); return ""; }
  catch (e) { return e.message; }
};
check("validador: I01 + I02 + I03 → se quitan I02 e I03 y la clase sigue (no se rechaza por eso)", () => {
  const data = lote(["FRA-2-I01", "FRA-2-I02", "FRA-2-I03"]);
  const motivo = validar(data);  // puede fallar por otras reglas de la clase vacía, nunca por los indicadores
  assert(!/no precargados/.test(motivo), `rechazó por indicadores: ${motivo}`);
  assert(data.clases[0].indicadoresTrabajados.join() === "FRA-2-I01", data.clases[0].indicadoresTrabajados.join());
  assert(data.clases[0].indicadoresQuitados.join() === "FRA-2-I02,FRA-2-I03", String(data.clases[0].indicadoresQuitados));
});
check("validador: si la clase no trae NINGÚN precargado, se sigue rechazando", () => {
  const motivo = validar(lote(["FRA-2-I02", "FRA-2-I03"]));
  assert(/R1: clase 1 usa indicadores no precargados \(FRA-2-I02, FRA-2-I03\)/.test(motivo), motivo);
});
check("validador: con todos precargados no se quita nada", () => {
  const data = lote(["FRA-2-I01", "FRA-2-I07"]);
  validar(data);
  assert(data.clases[0].indicadoresTrabajados.join() === "FRA-2-I01,FRA-2-I07" && !data.clases[0].indicadoresQuitados, JSON.stringify(data.clases[0]));
});
check("la fase avisa «se quitaron N indicadores fuera de la unidad» y la vista lo muestra", () => {
  const s = fuente("services/unidadAprendizajeService.js");
  assert(/fase\.avisoIndicadores = `Se \$\{quitadosFase\.length === 1 \? "quitó 1 indicador" : `quitaron \$\{quitadosFase\.length\} indicadores`\} fuera de la unidad/.test(s), "la fase no guarda el aviso");
  assert(/advertenciasIA\.push\(`Fase \$\{fase\.numero\}: \$\{fase\.avisoIndicadores\}`\)/.test(s), "no va a los avisos de la generación");
  assert(/\{fase\.avisoIndicadores && \(/.test(fuente("components/ResultadoUnidadAprendizaje.jsx")), "la vista no lo muestra");
});

console.log(`\nIndicadores precargados: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
