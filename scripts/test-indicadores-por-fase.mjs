/**
 * test-indicadores-por-fase.mjs — Una fase no puede tener más indicadores de los que caben
 * en sus clases (como máximo 3 por clase).
 *
 * Caso real (comparación de modelos, 2026-12-09): unidad de 1 semana de Inglés 2do, 3 clases,
 * competencias Comunicativa y Científica. Al unir fases, la fase 2 quedó con 4 indicadores y
 * 1 clase. La regla R1 deja 3 por clase y validarFaseCompleta exige todos: la IA fallaba
 * siempre, en los tres intentos, y se pagaban las llamadas. Ahora la vista previa lo frena
 * ANTES de llamar a la IA, con qué hacer.
 *
 * Ejecutar: node scripts/test-indicadores-por-fase.mjs
 */
import { readFileSync } from "node:fs";
import {
  PLAN_MAESTRO_INICIAL, elegirEstrategia, alternarCompetencia, prepararPlanMaestroGeneracion,
  estadoPlanMaestroParaGenerar, calcularVistaPrevia,
} from "../src/services/vistaPreviaPlanMaestroService.js";
import { MAX_INDICADORES_POR_CLASE } from "../src/services/planMaestroService.js";
import { TOPE_INDICADORES_POR_CLASE } from "../src/services/mapaClasesService.js";
import { INDICADORES_INGLES_2DO_ESTRUCTURADOS as IND } from "../src/data/indicadoresIngles2doEstructurados.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

const malla = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_ingles_2do_secundaria_2023.json", import.meta.url), "utf8"));
const LMX = ["Lunes", "Martes", "Miércoles"];
const conCompetencias = (estrategia, comps) => {
  let pm = elegirEstrategia(PLAN_MAESTRO_INICIAL, estrategia);
  for (const c of comps) pm = alternarCompetencia(pm, c, IND);
  return { ...pm, prellenado: true };
};
const args = (estrategia, semanas, comps = ["ING-2-C01", "ING-2-C05"], dias = LMX) => ({
  datos: { titulo: "People Around Me", productoFinalTexto: "una presentación de perfiles", planMaestro: conCompetencias(estrategia, comps) },
  mallaPayload: malla,
  horario: { semanas, diasClase: dias, horasPorDia: 1 },
});
const errorDe = (a) => { try { prepararPlanMaestroGeneracion(a); return ""; } catch (e) { return e.message; } };

console.log("\n[Indicadores por fase: como máximo 3 por clase]\n");

check("el tope es el mismo que el del mapa de clases y el de la regla R1 (3)", () => {
  assert(MAX_INDICADORES_POR_CLASE === 3 && TOPE_INDICADORES_POR_CLASE === 3, `${MAX_INDICADORES_POR_CLASE} / ${TOPE_INDICADORES_POR_CLASE}`);
  const fase = readFileSync(new URL("../src/services/phaseAService.js", import.meta.url), "utf8");
  assert(/codigosIndicadores\.length > 3/.test(fase) && /de 1 a 3 indicadores precargados/.test(fase), "la regla R1 ya no es «de 1 a 3»");
});

for (const estrategia of ["proyectos", "estudio_caso"]) {
  check(`1 semana (3 clases), ${estrategia}: la vista previa frena la fase de 4 indicadores y 1 clase y dice qué hacer`, () => {
    const msg = errorDe(args(estrategia, 1));
    assert(/la fase 2 \(«[^»]+»\) tiene 4 indicadores y 1 clase; cada clase trabaja como máximo 3\./.test(msg), msg);
    assert(/Quita 1 indicador de esa fase \(ING-2-I01, ING-2-I02, ING-2-I13, ING-2-I14\)/.test(msg), msg);
    assert(/o amplía la unidad con más semanas o días de clase\./.test(msg), msg);
    assert(!/el horario da \d+ sesiones/.test(msg), "muestra el error de faltan sesiones en vez del de indicadores");
  });
}

check("con ese error el botón Generar queda desactivado: no se llama a la IA", () => {
  const estado = estadoPlanMaestroParaGenerar(args("proyectos", 1));
  assert(estado.aplica === true && estado.listo === false, JSON.stringify(estado));
  assert(/tiene 4 indicadores y 1 clase/.test(estado.falta || ""), estado.falta);
});

check("la misma unidad con 2 semanas (6 clases) no da error de indicadores", () => {
  for (const estrategia of ["proyectos", "estudio_caso"]) {
    const msg = errorDe(args(estrategia, 2));
    assert(!/cada clase trabaja como máximo/.test(msg), `${estrategia}: ${msg}`);
  }
});

check("con fases unidas a mano por el docente, el error también sale en la vista previa", () => {
  const pm = { ...conCompetencias("estudio_caso", ["ING-2-C01", "ING-2-C05"]), unir: [[2, 3], [4, 5]] };
  const { error } = calcularVistaPrevia({ datos: { titulo: "People Around Me", productoFinalTexto: "x", planMaestro: pm, numSemanas: 1, diasClase: LMX, horasPorDia: 1 }, mallaPayload: malla });
  assert(/tiene 4 indicadores y 1 clase/.test(error || ""), error);
});

check("invariante: ningún plan que se deja generar tiene una fase con más de 3 × sus clases", () => {
  const combos = [["ING-2-C01"], ["ING-2-C01", "ING-2-C05"], ["ING-2-C01", "ING-2-C02", "ING-2-C05"], ["ING-2-C01", "ING-2-C02", "ING-2-C03", "ING-2-C05"]];
  let planes = 0;
  for (const estrategia of ["proyectos", "estudio_caso"]) for (const semanas of [1, 2, 3, 4]) for (const comps of combos) {
    for (const dias of [LMX, ["Lunes", "Miércoles"], ["Lunes", "Martes", "Miércoles", "Jueves"]]) {
      const pm = conCompetencias(estrategia, comps);
      const { plan, error } = calcularVistaPrevia({ datos: { titulo: "People Around Me", productoFinalTexto: "x", planMaestro: pm, numSemanas: semanas, diasClase: dias, horasPorDia: 1 }, mallaPayload: malla });
      if (error) continue;
      planes += 1;
      for (const f of plan.fases) assert(f.indicadores.length <= 3 * f.sesiones, `${estrategia} ${semanas} sem: fase ${f.numero} con ${f.indicadores.length} y ${f.sesiones} clases`);
    }
  }
  assert(planes > 20, `pocos planes comprobados: ${planes}`);
});

console.log(`\nIndicadores por fase: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
