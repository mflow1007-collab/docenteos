/**
 * test-indicadores-por-defecto.mjs — Indicadores que DocenteOS marca por defecto (2026-11-30 / 2026-12-01).
 *
 * Caso real (2do B, Inglés): título «Free Time and Hobbies», que no es un tema de la tabla de funciones, y las
 * competencias que el formulario marca por defecto (Comunicativa y Científica y Tecnológica). Antes los 6 indicadores
 * de esas competencias tenían encaje 0, no había sugeridos y el plan se quedaba con los 6: Generar fallaba con «no
 * caben». Ahora:
 *  - un tema fuera de la tabla es neutral (encaje 1);
 *  - «ya trabajado» es información, no exclusión (César, 2026-12-01): ordena (menos veces, luego más antiguo);
 *  - una competencia sin ningún indicador que encaje no recibe ninguno forzado: el aviso dice que no corresponde;
 *  - invariante: cada competencia elegida tiene al menos un indicador CON ENCAJE, o el aviso dice que no corresponde;
 *  - el fallo del mapa («no caben») se ve en la vista previa antes de Generar.
 * Malla REAL de Inglés 2do.
 *
 * Ejecutar: node scripts/test-indicadores-por-defecto.mjs
 */
import { readFileSync } from "node:fs";
import {
  resolverIndicadoresEstructurados, competenciasDeMalla, prellenarPlanMaestro, indicadoresSugeridos, conIndicadoresSugeridos,
  avisosIndicadores, competenciasSinEncaje, historialNormalizado, textoHistorialIndicador, encajeConTema, tablaFuncionesDe,
  temasDeLaUnidad, alternarIndicador, sinCompetenciasQueNoCorresponden, calcularVistaPrevia,
} from "../src/services/vistaPreviaPlanMaestroService.js";
import { fallosMapaAntesDeGenerar, prepararMapaClases } from "../src/services/unidadAprendizajeService.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const igual = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`);

const malla = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_ingles_2do_secundaria_2023.json", import.meta.url), "utf8"));
const { indicadores } = resolverIndicadoresEstructurados(malla);
const competencias = competenciasDeMalla(malla, indicadores);
const porId = (id) => indicadores.find((i) => i.id === id);
const SEIS = ["ING-2-I01", "ING-2-I02", "ING-2-I03", "ING-2-I13", "ING-2-I14", "ING-2-I15"];
const COMPS = ["ING-2-C01", "ING-2-C05"];
const base = {
  grado: "2do Secundaria", asignatura: "Inglés", titulo: "Free Time and Hobbies",
  competenciasFundamentalesSeleccionadas: ["Comunicativa", "Científica y Tecnológica"],
  numSemanas: 4, diasClase: ["Lunes", "Martes", "Miércoles"], horasPorDia: 1, usarMapaClases: true,
};
const prellenado = (datos = base, trabajados = {}) => ({ ...datos, ...prellenarPlanMaestro({ datos, indicadores, competencias, trabajados }) });
const horario = { mallaPayload: malla, numSemanas: 4, diasClase: base.diasClase, horasPorDia: 1, duracionMin: 45 };
const tabla = tablaFuncionesDe(base);
// Forma del historial de 2do A (Comunicativa trabajada en varias unidades); las cifras son de prueba.
const HIST_A = {
  "ING-2-I01": { veces: 4, ultima: "2026-11-29" }, "ING-2-I02": { veces: 4, ultima: "2026-11-29" },
  "ING-2-I03": { veces: 7, ultima: "2026-11-29" }, "ING-2-I13": { veces: 1, ultima: "2026-07-16" },
  "ING-2-I14": { veces: 1, ultima: "2026-08-03" },
};

console.log("\nIndicadores por defecto: encaje, historial y avisos");

check("tema fuera de la tabla: encaje neutral (1) en los 6, no 0", () => {
  const temas = temasDeLaUnidad(base);
  igual(temas, ["Free Time and Hobbies"], "el título es el tema");
  assert(!tabla.temas[temas[0]], "el título no es un tema de la tabla de funciones");
  igual(SEIS.map((id) => encajeConTema(porId(id), temas, tabla)), [1, 1, 1, 1, 1, 1], "encaje 1 en los 6");
  igual(encajeConTema(porId("ING-2-I01"), [], tabla), 1, "sin tema: neutral");
});

check("tema de la tabla: el encaje no cambia (0 si no encaja, más de 2 si nombra funciones del tema)", () => {
  igual(encajeConTema(porId("ING-2-I16"), ["Viajes y turismo"], tabla), 0, "I16 no encaja con Viajes");
  assert(encajeConTema(porId("ING-2-I16"), ["Escuela y educación"], tabla) > 2, "I16 encaja con Escuela");
  igual(encajeConTema(porId("ING-2-I13"), ["Free Time and Hobbies", "Viajes y turismo"], tabla), 0, "con un tema de la tabla, ese manda");
});

check("2do B por defecto, sin historial: 3 sugeridos por rondas en el orden de la malla, sin avisos", () => {
  igual(indicadoresSugeridos({ indicadores, competenciasIds: COMPS, temas: temasDeLaUnidad(base), tabla }), ["ING-2-I01", "ING-2-I13", "ING-2-I02"], "sugeridos");
  const d = prellenado();
  igual(d.planMaestro.competenciasElegidas, COMPS, "las dos competencias del formulario");
  igual(d.planMaestro.indicadoresElegidos, ["ING-2-I01", "ING-2-I13", "ING-2-I02"], "los sugeridos, no los 6");
  igual(avisosIndicadores(d.planMaestro, { indicadores, datos: d }), { general: [], porCompetencia: {} }, "sin avisos");
});

check("trabajado NO excluye: con toda la Comunicativa trabajada, la Comunicativa sigue teniendo indicador", () => {
  const sug = indicadoresSugeridos({ indicadores, competenciasIds: COMPS, temas: temasDeLaUnidad(base), tabla, trabajados: HIST_A });
  igual(sug, ["ING-2-I01", "ING-2-I15", "ING-2-I02"], "la Comunicativa entra; I15 (nunca trabajado) antes que I13/I14");
  assert(sug.some((id) => porId(id).competenciaId === "ING-2-C01"), "Comunicativa con indicador");
});

check("orden: a igual encaje, menos veces primero; a igual veces, el más antiguo primero", () => {
  const una = (veces, ultima) => ({ veces, ultima });
  const solo = (h) => indicadoresSugeridos({ indicadores, competenciasIds: ["ING-2-C01"], temas: temasDeLaUnidad(base), tabla, trabajados: h, tope: 3 });
  igual(solo({ "ING-2-I01": una(3, "2026-10-01"), "ING-2-I02": una(1, "2026-10-01"), "ING-2-I03": una(2, "2026-10-01") }), ["ING-2-I02", "ING-2-I03", "ING-2-I01"], "por veces");
  igual(solo({ "ING-2-I01": una(2, "2026-11-01"), "ING-2-I02": una(2, "2026-07-01"), "ING-2-I03": una(2, "2026-09-01") }), ["ING-2-I02", "ING-2-I03", "ING-2-I01"], "por antigüedad");
  igual(solo({ "ING-2-I01": una(1, "2026-07-01") }), ["ING-2-I02", "ING-2-I03", "ING-2-I01"], "nunca trabajado antes que trabajado");
});

check("el encaje manda sobre el historial", () => {
  const temas = ["Escuela y educación"];
  const s = (id) => encajeConTema(porId(id), temas, tabla);
  const mejor = indicadoresSugeridos({ indicadores, competenciasIds: ["ING-2-C01"], temas, tabla, tope: 1 })[0];
  const conH = indicadoresSugeridos({ indicadores, competenciasIds: ["ING-2-C01"], temas, tabla, tope: 1, trabajados: { [mejor]: { veces: 9, ultima: "2026-11-29" } } })[0];
  const empatados = ["ING-2-I01", "ING-2-I02", "ING-2-I03"].filter((id) => s(id) === s(mejor));
  assert(empatados.length > 1 ? conH !== mejor : conH === mejor, `mejor ${mejor} (${s(mejor)}), con historial ${conH} (${s(conH)})`);
  assert(s(conH) === s(mejor), "nunca gana uno con menos encaje");
});

check("lista de códigos (motor anterior) se acepta: cada uno 1 vez y sin fecha", () => {
  igual(historialNormalizado(["ing-2-i01"]).get("ING-2-I01"), { veces: 1, ultima: "" }, "lista");
  igual(historialNormalizado({ "ING-2-I03": { veces: 2, ultima: "2026-11-29" } }).get("ING-2-I03"), { veces: 2, ultima: "2026-11-29" }, "objeto");
});

check("texto del historial", () => {
  igual(textoHistorialIndicador({ veces: 1, ultima: "2026-11-29" }), "trabajado 1 vez con este curso · última: 29 nov 2026", "una vez");
  igual(textoHistorialIndicador({ veces: 4, ultima: "" }), "trabajado 4 veces con este curso", "sin fecha");
  igual(textoHistorialIndicador(null), "", "nunca");
});

check("aviso amarillo general cuando hay marcados ya trabajados (informa, no excluye)", () => {
  const d = prellenado(base, HIST_A);
  const { general, porCompetencia } = avisosIndicadores(d.planMaestro, { indicadores, datos: d, trabajados: HIST_A });
  igual(porCompetencia, {}, "ninguna competencia sin encaje");
  assert(general.length === 1 && /ya se trabajaron con este curso/.test(general[0]) && /espiral/.test(general[0]), general.join());
});

check("encaje 0 en una competencia: no se fuerza indicador y el aviso dice que no corresponde", () => {
  const datos = { ...base, titulo: "Deporte, tiempo libre y recreación" };
  const d = prellenado(datos);
  igual(competenciasSinEncaje({ indicadores, competenciasIds: COMPS, temas: temasDeLaUnidad(datos), tabla }), ["ING-2-C05"], "Científica no encaja con Deporte");
  assert(d.planMaestro.indicadoresElegidos.every((id) => porId(id).competenciaId === "ING-2-C01"), `nada de C05: ${d.planMaestro.indicadoresElegidos}`);
  const { porCompetencia } = avisosIndicadores(d.planMaestro, { indicadores, datos: d });
  assert(/no corresponde a esta unidad\. Quítala/.test(porCompetencia["ING-2-C05"] || ""), JSON.stringify(porCompetencia));
});

check("invariante: cada competencia elegida tiene un indicador CON ENCAJE, o el aviso dice que no corresponde", () => {
  const temasPrueba = ["Free Time and Hobbies", ...malla.temas];
  const combinaciones = [COMPS, ["ING-2-C01"], ["ING-2-C05"], ["ING-2-C01", "ING-2-C02", "ING-2-C06"], competencias.map((c) => c.id)];
  const historiales = [{}, HIST_A, Object.fromEntries(indicadores.map((i) => [i.id, { veces: 2, ultima: "2026-11-29" }]))];
  let casos = 0;
  temasPrueba.forEach((titulo) => combinaciones.forEach((ids) => historiales.forEach((h) => {
    const datos = { ...base, titulo };
    const pm = conIndicadoresSugeridos({ competenciasElegidas: ids, indicadoresElegidos: [], aspectosElegidos: {} }, { indicadores, datos, trabajados: h });
    const { porCompetencia } = avisosIndicadores(pm, { indicadores, datos, trabajados: h });
    const temas = temasDeLaUnidad(datos);
    ids.forEach((cid) => {
      const conEncaje = pm.indicadoresElegidos.some((id) => porId(id).competenciaId === cid && encajeConTema(porId(id), temas, tabla) > 0);
      assert(conEncaje || porCompetencia[cid], `${titulo} · ${ids} · ${cid}: ni indicador con encaje ni aviso`);
      assert(!(conEncaje && porCompetencia[cid]), `${titulo} · ${cid}: aviso de «no corresponde» con indicador que encaja`);
    });
    assert(pm.indicadoresElegidos.length <= Math.max(3, ids.length), "tope");
    casos += 1;
  })));
  assert(casos === temasPrueba.length * combinaciones.length * historiales.length, "todos los casos");
});

check("la caja roja queda para lo que hace el docente: desmarcar a mano no da el aviso de «no corresponde»", () => {
  const d = prellenado();
  const sinI13 = alternarIndicador(d.planMaestro, "ING-2-I13");
  const { porCompetencia } = avisosIndicadores(sinI13, { indicadores, datos: d });
  assert(!porCompetencia["ING-2-C05"], "C05 encaja: no es «no corresponde»");
  assert(!sinI13.indicadoresElegidos.some((id) => porId(id).competenciaId === "ING-2-C05"), "C05 sin marcados (la vista previa muestra la caja roja)");
});

check("conIndicadoresSugeridos conserva los aspectos de los que quedan y no toca las competencias", () => {
  const pm = { competenciasElegidas: COMPS, indicadoresElegidos: SEIS, aspectosElegidos: { "ING-2-I01": [["x"]], "ING-2-I15": [["y"]] } };
  const r = conIndicadoresSugeridos(pm, { indicadores, datos: base });
  igual(r.indicadoresElegidos, ["ING-2-I01", "ING-2-I13", "ING-2-I02"], "sugeridos");
  igual(Object.keys(r.aspectosElegidos), ["ING-2-I01"], "solo los aspectos de los marcados");
  igual(r.competenciasElegidas, COMPS, "las competencias no se tocan");
});

check("fallo del mapa antes de Generar: el mismo «no caben» que da prepararMapaClases con los 6", () => {
  const d = prellenado();
  const seis = { ...d, planMaestro: { ...d.planMaestro, indicadoresElegidos: SEIS } };
  const f = fallosMapaAntesDeGenerar({ datos: seis, ...horario });
  assert(f.some((x) => /no caben/.test(x)), `fallos: ${f}`);
  let mensaje = "";
  try { prepararMapaClases({ datos: seis, asignatura: "Inglés", ...horario }); } catch (e) { mensaje = e.message; }
  assert(f.every((x) => mensaje.includes(x)), `la vista previa muestra lo mismo que Generar:\n${mensaje}`);
});

check("con los sugeridos el mapa cabe y la unidad se arma (sin historial y con historial)", () => {
  [{}, HIST_A].forEach((h) => {
    const d = prellenado(base, h);
    igual(fallosMapaAntesDeGenerar({ datos: d, ...horario }), [], "sin fallos");
    assert(prepararMapaClases({ datos: d, asignatura: "Inglés", ...horario })?.mapa, "hay mapa");
  });
});

check("sin mapa de clases (apagado o sin estrategia) no hay fallos que mostrar", () => {
  const d = prellenado();
  const seis = { ...d, planMaestro: { ...d.planMaestro, indicadoresElegidos: SEIS } };
  igual(fallosMapaAntesDeGenerar({ datos: { ...seis, usarMapaClases: false }, ...horario }), [], "apagado");
  igual(fallosMapaAntesDeGenerar({ datos: { ...seis, planMaestro: { ...seis.planMaestro, estrategia: "" } }, ...horario }), [], "sin estrategia: lo muestra la vista previa");
});

check("competencia que no corresponde y sin indicadores: sale del plan y de las fundamentales, sin bloquear", () => {
  const datos = { ...base, titulo: "Deporte, tiempo libre y recreación" };
  const d = prellenado(datos);
  const { datos: filtrados, quitadas } = sinCompetenciasQueNoCorresponden({ datos: d, mallaPayload: malla });
  igual(quitadas, ["Científica y Tecnológica"], "quitada");
  igual(filtrados.planMaestro.competenciasElegidas, ["ING-2-C01"], "fuera del plan");
  igual(filtrados.competenciasFundamentalesSeleccionadas, ["Comunicativa"], "fuera de las fundamentales del documento");
  const vista = calcularVistaPrevia({ datos: filtrados, mallaPayload: malla });
  assert(!vista.error, vista.error);
  igual(vista.plan.competencias.filter((c) => c.elegida).map((c) => c.id), ["ING-2-C01"], "el plan solo declara la Comunicativa");
  igual(d.planMaestro.competenciasElegidas, COMPS, "no toca los datos del formulario");
});

check("lo que el docente marca a mano se respeta; nunca se quitan todas; fuera del plan maestro no se toca", () => {
  const datos = { ...base, titulo: "Deporte, tiempo libre y recreación" };
  const d = prellenado(datos);
  const conI15 = { ...d, planMaestro: alternarIndicador(d.planMaestro, "ING-2-I15") };
  igual(sinCompetenciasQueNoCorresponden({ datos: conI15, mallaPayload: malla }).quitadas, [], "marcó I15: la competencia se queda");
  const soloC05 = prellenado({ ...datos, competenciasFundamentalesSeleccionadas: ["Científica y Tecnológica"] });
  igual(sinCompetenciasQueNoCorresponden({ datos: soloC05, mallaPayload: malla }).quitadas, [], "la única competencia no se quita");
  const frances = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_frances_2do_secundaria_2023.json", import.meta.url), "utf8"));
  const r = sinCompetenciasQueNoCorresponden({ datos: d, mallaPayload: frances });
  assert(r.datos === d && !r.quitadas.length, "Francés (motor anterior): sin cambios");
  igual(sinCompetenciasQueNoCorresponden({ datos: prellenado(), mallaPayload: malla }).quitadas, [], "Free Time: todas corresponden");
});

console.log(`\n${pasos} pasos OK, ${fallos} fallos`);
if (fallos) process.exit(1);
