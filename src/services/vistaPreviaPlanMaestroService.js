/**
 * vistaPreviaPlanMaestroService — Puente entre el formulario de unidad y el
 * plan maestro (Etapa 3 de docs/DISENO_CORAZON_DOCENTEOS.md).
 *
 * Convierte los datos del formulario + la malla oficial (curricularContent) en
 * la entrada de construirPlanMaestro, y ofrece las operaciones de ajuste que
 * usa la vista previa (unir, subdividir, sesiones, competencias, indicadores,
 * aspectos). Sin IA ni Firebase: la malla la lee el formulario.
 *
 * Los ajustes del docente viven en `datos.planMaestro` (solo las entradas; el
 * plan se recalcula). Desde la Etapa 5 el generador lo consume
 * (prepararPlanMaestroGeneracion) y la vista previa es obligatoria donde existe.
 * Fail-closed: si falta algo, error visible; nunca contenidos generales en
 * lugar de los del tema.
 * Verificación: scripts/test-vista-previa-plan-maestro.mjs
 */

import { ALCANCE_POR_SEMILLA } from "../data/tareasPorTipoTrabajo.js";
import { construirPlanMaestro } from "./planMaestroService.js";
import { _extraerContenidosMallaCorpus } from "./unidadAprendizajeService.js";
import { INDICADORES_INGLES_2DO_ESTRUCTURADOS } from "../data/indicadoresIngles2doEstructurados.js";
import { indicadoresEstructuradosDeMalla } from "./indicadoresDesdeMallaService.js";
import { FUNCIONES_POR_TEMA } from "../data/funcionesPorTemaLenguas.js";
import {
  validarSituacion, propuestasParaTemas, usarSemilla, alinearSiNoHay, recomendarEstrategia, aceptarRealineacion,
  borradorSituacion, productoSugerido, seccionesSugeridas,
} from "./situacionAprendizajeService.js";

// Mallas con indicadores estructurados (Etapa 1). Solo Inglés 2do por ahora.
const ESTRUCTURADOS_DISPONIBLES = [
  { etiqueta: "Inglés 2do de Secundaria", indicadores: INDICADORES_INGLES_2DO_ESTRUCTURADOS },
];

export const PLAN_MAESTRO_INICIAL = {
  estrategia: "",
  competenciasElegidas: [],
  indicadoresElegidos: [],
  aspectosElegidos: {},
  unir: [],
  subdividir: {},
  sesionesPorFase: null,
  // Etapa 4 (situacionAprendizajeService.js): situación por elementos y
  // secciones del producto.
  situacion: null,
  secciones: [],
};

const error = (msg) => new Error(`Vista previa: ${msg}`);

const indicadoresDeMalla = (payload) => {
  if (Array.isArray(payload?.indicadoresLogro) && payload.indicadoresLogro.length) return payload.indicadoresLogro;
  return Array.isArray(payload?.indicadores) ? payload.indicadores : [];
};

/**
 * Indicadores estructurados que corresponden a la malla, comparando ids y
 * competencias. null si la malla no tiene estructura todavía; error si
 * coincide a medias (malla y estructura desalineadas).
 */
export const resolverIndicadoresEstructurados = (mallaPayload) => {
  const porId = new Map(indicadoresDeMalla(mallaPayload).map((ind) => [ind?.id, ind]));
  for (const { etiqueta, indicadores } of ESTRUCTURADOS_DISPONIBLES) {
    const presentes = indicadores.filter((ind) => porId.has(ind.id));
    if (!presentes.length) continue;
    const faltan = indicadores.filter((ind) => !porId.has(ind.id)).map((ind) => ind.id);
    if (faltan.length) throw error(`la malla cargada no trae ${faltan.join(", ")} de ${etiqueta}. Reimporta la malla oficial.`);
    const distintos = indicadores
      .filter((ind) => porId.get(ind.id).competenciaId && porId.get(ind.id).competenciaId !== ind.competenciaId)
      .map((ind) => ind.id);
    if (distintos.length) throw error(`en la malla cargada, ${distintos.join(", ")} pertenecen a otra competencia que en ${etiqueta}.`);
    return { etiqueta, indicadores };
  }
  // Los demás grados de Inglés: estructurados desde su malla oficial, sin tocar el texto (César, 2026-11-11:
  // el motor es para todos los grados). Solo Inglés: el mapa de clases es de Inglés.
  if ([...porId.keys()].some((id) => /^ING-\d+-I\d+$/.test(String(id)))) {
    const indicadores = indicadoresEstructuradosDeMalla(mallaPayload);
    if (indicadores?.length) return { etiqueta: `Inglés ${mallaPayload?.grade || ""}`.trim(), indicadores };
  }
  return null;
};

/** Competencias de la malla que tienen indicadores estructurados, con su nombre. */
export const competenciasDeMalla = (mallaPayload, indicadores) => {
  const ids = [...new Set(indicadores.map((ind) => ind.competenciaId))];
  const comps = Array.isArray(mallaPayload?.competencias) ? mallaPayload.competencias : [];
  return ids.map((id) => {
    const c = comps.find((x) => x?.id === id);
    return { id, nombre: c?.fundamental || c?.competenciaFundamental || id };
  });
};

/** Temas de la unidad: los combinados o, si no hay, el título (igual que el generador). */
export const temasDeLaUnidad = ({ temasSeleccionados = [], titulo = "", tema = "" } = {}) => {
  const lista = (temasSeleccionados || []).map((t) => String(t || "").trim()).filter(Boolean);
  if (lista.length) return lista;
  const unico = String(tema || titulo || "").trim();
  return unico ? [unico] : [];
};

/** Contenidos de cada tema, solo del bloque contenidosPorTema de la malla. */
export const contenidosDeTemas = (mallaPayload, temas) => {
  if (!temas.length) throw error("escribe o elige el tema de la unidad.");
  return temas.map((tema) => {
    const c = _extraerContenidosMallaCorpus(mallaPayload, tema);
    if (c.fuenteContenido !== "contenidosPorTema") {
      throw error(`"${tema}" no tiene contenidos propios en la malla oficial (contenidosPorTema). Elige un tema oficial.`);
    }
    return { tema, vocabulario: c.vocabulario, gramatica: c.gramatica, expresiones: c.expresiones, funcionales: c.funcionales };
  });
};

/**
 * Entrada de construirPlanMaestro a partir del formulario y la malla.
 * @returns {{entrada: object|null, estructura: {etiqueta, indicadores}|null}}
 */
export const armarEntradaPlanMaestro = ({ datos = {}, mallaPayload } = {}) => {
  if (!mallaPayload) throw error("no hay malla oficial cargada para este grado y asignatura.");
  const estructura = resolverIndicadoresEstructurados(mallaPayload);
  if (!estructura) return { entrada: null, estructura: null };
  const pm = { ...PLAN_MAESTRO_INICIAL, ...(datos.planMaestro || {}) };
  if (!pm.estrategia) throw error("elige la estrategia de la unidad.");
  const entrada = {
    estrategia: pm.estrategia,
    horario: {
      semanas: Number(datos.numSemanas),
      diasClase: Array.isArray(datos.diasClase) ? datos.diasClase : [],
      horasPorDia: Number(datos.horasPorDia),
    },
    producto: datos.productoFinalTexto,
    indicadoresEstructurados: estructura.indicadores,
    competenciasElegidas: pm.competenciasElegidas,
    indicadoresElegidos: pm.indicadoresElegidos,
    aspectosElegidos: pm.aspectosElegidos,
    contenidosPorTema: contenidosDeTemas(mallaPayload, temasDeLaUnidad(datos)),
    secciones: pm.secciones || [],
    propositosSecciones: pm.propositosSecciones || {},
    piezasSecciones: pm.piezasSecciones || {},
    terminosSecciones: pm.terminosSecciones || {},
    tiposTrabajoSecciones: pm.tiposTrabajoSecciones || {},
    partenDeSecciones: pm.partenDeSecciones || {},
    tareasOmitidas: ALCANCE_POR_SEMILLA[pm.situacion?.semillaId]?.conInvitado?.tareasOmitidas || [],
    ajustes: {
      unir: pm.unir,
      subdividir: pm.subdividir,
      ...(pm.sesionesPorFase ? { sesionesPorFase: pm.sesionesPorFase } : {}),
    },
  };
  return { entrada, estructura };
};

/** Arma la entrada y construye el plan; los errores se devuelven, no se ocultan. */
export const calcularVistaPrevia = ({ datos, mallaPayload }) => {
  try {
    const { entrada, estructura } = armarEntradaPlanMaestro({ datos, mallaPayload });
    if (!entrada) return { plan: null, estructura: null, error: null, noDisponible: true };
    return { plan: construirPlanMaestro(entrada), estructura, error: null, noDisponible: false };
  } catch (e) {
    return { plan: null, estructura: null, error: e.message, noDisponible: false };
  }
};

/**
 * Etapa 5: la vista previa es obligatoria antes de generar donde existe
 * (asignaturas con indicadores estructurados). Lanza error visible si falta
 * algo. `horario` es el que usará el generador (semanas, días, horas).
 * @returns {{aplica:false}|{aplica:true, plan, estructura, situacionTexto}}
 */
export const prepararPlanMaestroGeneracion = ({ datos: datosEntrada = {}, mallaPayload, horario }) => {
  const estructura = resolverIndicadoresEstructurados(mallaPayload);
  if (!estructura) return { aplica: false };
  // Plan tocado antes del prellenado: DocenteOS completa lo que falta sin pisar lo que eligió el docente.
  const datos = !datosEntrada.planMaestro?.prellenado && String(datosEntrada.titulo || "").trim()
    && !(datosEntrada.planMaestro?.competenciasElegidas || []).length
    ? { ...datosEntrada, ...prellenarSinPisar({ datos: datosEntrada, indicadores: estructura.indicadores, competencias: competenciasDeMalla(mallaPayload, estructura.indicadores) }) }
    : datosEntrada;
  const datosPlan = {
    ...datos,
    numSemanas: horario.semanas,
    diasClase: horario.diasClase,
    horasPorDia: horario.horasPorDia,
  };
  let vista = calcularVistaPrevia({ datos: datosPlan, mallaPayload });
  // Menos sesiones que fases y el docente no unió ninguna: DocenteOS las une solo, seguidas y lo más parejo
  // posible (una clase puede llevar dos o más fases, César 2026-11-06). El docente no tiene que saber unir fases.
  const faltan = /el horario da (\d+) sesiones y la estrategia tiene (\d+) fases/.exec(vista.error || "");
  if (faltan && !(datos.planMaestro?.unir || []).length) {
    const [total, nFases] = [Number(faltan[1]), Number(faltan[2])];
    const grupos = Array.from({ length: total }, (_, i) => {
      const desde = Math.floor((i * nFases) / total) + 1;
      const hasta = Math.floor(((i + 1) * nFases) / total);
      return Array.from({ length: hasta - desde + 1 }, (_, k) => desde + k);
    }).filter((g) => g.length >= 2);
    const conUnion = { ...datosPlan, planMaestro: { ...(datos.planMaestro || {}), unir: grupos, subdividir: {}, sesionesPorFase: null } };
    const intento = calcularVistaPrevia({ datos: conUnion, mallaPayload });
    if (!intento.error) vista = intento;
  }
  if (vista.error) {
    // `detalle` = solo lo que falta (sin repetir «Vista previa»): lo muestra el formulario.
    const detalle = vista.error.replace(/^Vista previa: /, "");
    throw Object.assign(error(`completa la «Vista previa del plan maestro» antes de generar: ${detalle}`), { detalle });
  }
  const pmDatos = { ...PLAN_MAESTRO_INICIAL, ...(datos.planMaestro || {}) };
  // Si el docente cambió la estrategia y no aceptó la situación realineada, se acepta sola: el docente
  // no tiene que entender la realineación para poder generar (César, 2026-11-11).
  const pm = pmDatos.situacion?.estrategiaAlineada && pmDatos.estrategia && pmDatos.situacion.estrategiaAlineada !== pmDatos.estrategia
    ? aceptarRealineacion(pmDatos) : pmDatos;
  const { texto, errores, avisos = [] } = validarSituacion({
    situacion: pm.situacion, producto: datos.productoFinalTexto, estrategia: pm.estrategia,
  });
  if (errores.length) {
    const detalle = `la situación de aprendizaje no está lista: ${errores.join(" ")}`;
    throw Object.assign(error(detalle), { detalle });
  }
  return { aplica: true, plan: vista.plan, estructura, situacionTexto: texto, avisosSituacion: avisos };
};

/** Versión que no lanza, para habilitar el botón Generar en el formulario. */
export const estadoPlanMaestroParaGenerar = (args) => {
  try {
    const r = prepararPlanMaestroGeneracion(args);
    return { aplica: r.aplica, listo: true, motivo: "" };
  } catch (e) {
    return { aplica: true, listo: false, motivo: e.message, falta: e.detalle || e.message.replace(/^Vista previa: /, "") };
  }
};

// ── Ajustes (puros: reciben planMaestro y devuelven uno nuevo) ──────────────
// Cambiar la forma de las fases invalida las sesiones fijadas: se reparten de nuevo.

export const elegirEstrategia = (pm, estrategia) => ({
  ...pm, estrategia, unir: [], subdividir: {}, sesionesPorFase: null,
});

/** Une o separa la fase `num` de la siguiente (números de la Guía). */
export const alternarUnionConSiguiente = (pm, num) => {
  const grupos = (pm.unir || []).map((g) => [...g]);
  const g = grupos.findIndex((grupo) => grupo.includes(num) && grupo.includes(num + 1));
  let nuevos;
  if (g >= 0) {
    const grupo = grupos[g];
    const corte = grupo.indexOf(num) + 1;
    const partes = [grupo.slice(0, corte), grupo.slice(corte)].filter((p) => p.length >= 2);
    nuevos = [...grupos.slice(0, g), ...partes, ...grupos.slice(g + 1)];
  } else {
    const a = grupos.find((grupo) => grupo.includes(num)) || [num];
    const b = grupos.find((grupo) => grupo.includes(num + 1)) || [num + 1];
    nuevos = [...grupos.filter((grupo) => grupo !== a && grupo !== b), [...a, ...b]].sort((x, y) => x[0] - y[0]);
  }
  const subdividir = { ...(pm.subdividir || {}) };
  nuevos.flat().forEach((n) => { delete subdividir[n]; });
  return { ...pm, unir: nuevos, subdividir, sesionesPorFase: null };
};

export const fijarPartes = (pm, num, partes) => {
  const subdividir = { ...(pm.subdividir || {}) };
  if (partes > 1) subdividir[num] = partes; else delete subdividir[num];
  return { ...pm, subdividir, sesionesPorFase: null };
};

/** Fija las sesiones de una fase del plan; las demás quedan como están ahora. */
export const fijarSesiones = (pm, plan, indiceFase, sesiones) => {
  const base = pm.sesionesPorFase || plan.fases.map((f) => f.sesiones);
  const siguiente = [...base];
  siguiente[indiceFase] = sesiones;
  return { ...pm, sesionesPorFase: siguiente };
};

export const repartirDeNuevo = (pm) => ({ ...pm, sesionesPorFase: null });

/** Marca o desmarca una competencia; al marcarla entran todos sus indicadores. */
export const alternarCompetencia = (pm, competenciaId, indicadores) => {
  const ids = indicadores.filter((ind) => ind.competenciaId === competenciaId).map((ind) => ind.id);
  if (pm.competenciasElegidas.includes(competenciaId)) {
    const aspectos = { ...pm.aspectosElegidos };
    ids.forEach((id) => { delete aspectos[id]; });
    return {
      ...pm,
      competenciasElegidas: pm.competenciasElegidas.filter((c) => c !== competenciaId),
      indicadoresElegidos: pm.indicadoresElegidos.filter((id) => !ids.includes(id)),
      aspectosElegidos: aspectos,
    };
  }
  return {
    ...pm,
    competenciasElegidas: [...pm.competenciasElegidas, competenciaId],
    indicadoresElegidos: [...pm.indicadoresElegidos, ...ids.filter((id) => !pm.indicadoresElegidos.includes(id))],
  };
};

export const alternarIndicador = (pm, id) => {
  if (pm.indicadoresElegidos.includes(id)) {
    const aspectos = { ...pm.aspectosElegidos };
    delete aspectos[id];
    return { ...pm, indicadoresElegidos: pm.indicadoresElegidos.filter((x) => x !== id), aspectosElegidos: aspectos };
  }
  return { ...pm, indicadoresElegidos: [...pm.indicadoresElegidos, id] };
};

/** Marca o desmarca un aspecto literal de la lista `l` del indicador. */
export const alternarAspecto = (pm, indicador, l, aspecto) => {
  const actuales = pm.aspectosElegidos[indicador.id] || indicador.listas.map(() => []);
  const lista = actuales[l] || [];
  const nueva = lista.includes(aspecto)
    ? lista.filter((a) => a !== aspecto)
    // Orden literal de la malla, no el del clic.
    : indicador.listas[l].aspectos.filter((a) => a === aspecto || lista.includes(a));
  const marcados = actuales.map((x, i) => (i === l ? nueva : x));
  const aspectos = { ...pm.aspectosElegidos };
  if (marcados.every((x) => !x.length)) delete aspectos[indicador.id];
  else aspectos[indicador.id] = marcados;
  return { ...pm, aspectosElegidos: aspectos };
};

// ── Modo rápido: plan maestro prellenado (sin IA) ──────────────────────────

/** El docente todavía no tocó el plan maestro: se puede prellenar sin pisar nada suyo. */
export const planMaestroSinTocar = (planMaestro) => {
  const pm = { ...PLAN_MAESTRO_INICIAL, ...(planMaestro || {}) };
  return !pm.estrategia && !pm.situacion && !pm.competenciasElegidas.length && !(pm.secciones || []).length;
};

/**
 * Prellena el plan maestro para que el docente pueda generar solo con el
 * título: situación propuesta del tema (o un borrador), estrategia que
 * recomienda la Guía 1.2.4, competencia Comunicativa (o la primera de la malla)
 * con todos sus indicadores, producto y secciones. Todo queda visible y
 * editable en la vista previa; nada sustituye a la malla oficial.
 * @returns {{planMaestro: object, productoFinalTexto: string}}
 */
// ─── Indicadores por tema (César, 2026-11-16) ────────────────────────────────
// Un indicador encaja con el tema si las funciones que nombra son funciones del tema (tabla de funciones por tema,
// aprobada por César); si no nombra ninguna función, es general y vale para cualquier tema. BORRADOR de la relación:
// César la valida.
// Ya trabajados (César, 2026-12-01): son información, no exclusión. En lenguas el currículo va en espiral; entre los
// que encajan van delante los menos trabajados con el curso y, a igual número de veces, los más antiguos.
const textoNormal = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Tabla de funciones por tema del grado y asignatura de la unidad, o null si no hay. */
export const tablaFuncionesDe = ({ grado = "", asignatura = "" } = {}) => {
  const g = String(grado || "").trim().split(/\s+/)[0].toLowerCase();
  const a = /ingl/i.test(asignatura) ? "ingles" : /franc/i.test(asignatura) ? "frances" : "";
  return (a && g && FUNCIONES_POR_TEMA[`${a}-${g}`]) || null;
};
/** Cuánto encaja un indicador con los temas: 0 no encaja, 1 general (o tema fuera de la tabla), más de 2 nombra funciones del tema. */
export const encajeConTema = (indicador, temas = [], tabla = null) => {
  if (!tabla) return 1;
  // Tema que no está en la tabla (p. ej. un título propio como «Free Time and Hobbies»): no se sabe qué funciones
  // trabaja, así que ningún indicador se descarta por el tema (neutral, como sin tabla).
  if (!temas.some((t) => tabla.temas[t])) return 1;
  const texto = textoNormal(JSON.stringify([indicador?.tronco, indicador?.listas, indicador?.entre, indicador?.cierre]));
  const funciones = tabla.funciones.filter((f) => f.patron.test(texto));
  if (!funciones.length) return 1;
  const delTema = new Set(temas.flatMap((t) => tabla.temas[t] || []));
  const propias = funciones.filter((f) => delTema.has(f.nombre)).length;
  return propias ? 2 + propias / funciones.length : 0;
};
// Reparte por rondas: el primero de cada competencia, luego el segundo… hasta el límite.
const porRondas = (listas, limite) => {
  const elegidos = [];
  for (let ronda = 0; elegidos.length < limite; ronda += 1) {
    const antes = elegidos.length;
    listas.forEach((lista) => { if (lista[ronda] && elegidos.length < limite) elegidos.push(lista[ronda]); });
    if (elegidos.length === antes) break;
  }
  return elegidos;
};
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/**
 * Historial de indicadores normalizado: acepta el de obtenerHistorialIndicadores ({código: {veces, ultima}}) o una
 * lista de códigos (cada uno, una vez y sin fecha). Devuelve un Map con los códigos en mayúsculas.
 */
export const historialNormalizado = (trabajados) => {
  if (Array.isArray(trabajados)) return new Map(trabajados.map((c) => [String(c).toUpperCase(), { veces: 1, ultima: "" }]));
  return new Map(Object.entries(trabajados || {}).map(([c, h]) => [String(c).toUpperCase(), { veces: Number(h?.veces) || 0, ultima: String(h?.ultima || "") }]));
};
/** «trabajado 2 veces con este curso · última: 29 nov 2026», o "" si no se ha trabajado. */
export const textoHistorialIndicador = (h) => {
  if (!h?.veces) return "";
  const [y, m, d] = String(h.ultima || "").split("-").map(Number);
  const fecha = y && m && d ? ` · última: ${d} ${MESES[m - 1]} ${y}` : "";
  return `trabajado ${h.veces === 1 ? "1 vez" : `${h.veces} veces`} con este curso${fecha}`;
};
/**
 * Nota de un indicador en el documento y en el resultado: cuántas veces y cuándo se trabajó con el curso, o «trabajado
 * antes con este curso» si solo se sabe que se trabajó (unidades guardadas antes del conteo). Nunca se tacha
 * (César, 2026-12-01): igual en el plan maestro y en el motor anterior.
 */
export const textoTrabajadoAntes = (ind) =>
  textoHistorialIndicador(ind?.historialAntes) || (ind?.trabajadoAntes ? "trabajado antes con este curso" : "");
/**
 * Indicadores que DocenteOS marca por defecto: de las competencias elegidas, los que encajan con el tema, al menos uno
 * por competencia y en total los que caben (3, lo que soportan las clases sumativas de una unidad corta). Orden: más
 * encaje, luego menos veces trabajados con el curso, luego los trabajados hace más tiempo, luego el de la malla. Una
 * competencia sin ningún indicador que encaje no aporta ninguno: no corresponde al tema (no se fuerza).
 */
export const indicadoresSugeridos = ({ indicadores = [], competenciasIds = [], temas = [], tabla = null, trabajados = [], tope = 3 } = {}) => {
  const historial = historialNormalizado(trabajados);
  const de = (id) => historial.get(String(id).toUpperCase()) || { veces: 0, ultima: "" };
  const porCompetencia = competenciasIds.map((cid) => indicadores
    .filter((i) => i.competenciaId === cid)
    .map((i, k) => ({ id: i.id, s: encajeConTema(i, temas, tabla), h: de(i.id), k }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.h.veces - b.h.veces || a.h.ultima.localeCompare(b.h.ultima) || a.k - b.k)
    .map((x) => x.id));
  return porRondas(porCompetencia, Math.max(tope, competenciasIds.length));
};
/** Competencias elegidas en las que ningún indicador encaja con el tema de la unidad. */
export const competenciasSinEncaje = ({ indicadores = [], competenciasIds = [], temas = [], tabla = null } = {}) =>
  competenciasIds.filter((cid) => {
    const suyos = indicadores.filter((i) => i.competenciaId === cid);
    return suyos.length > 0 && suyos.every((i) => encajeConTema(i, temas, tabla) === 0);
  });
const argsSugeridos = (pm, { indicadores = [], datos = {}, trabajados = [] } = {}) => ({
  indicadores, competenciasIds: pm.competenciasElegidas || [], temas: temasDeLaUnidad(datos), tabla: tablaFuncionesDe(datos), trabajados,
});
/** Ajusta los indicadores del plan a los sugeridos para sus competencias (sin tocar las competencias). */
export const conIndicadoresSugeridos = (pm, opciones = {}) => {
  const args = argsSugeridos(pm, opciones);
  if (!args.competenciasIds.length || !args.indicadores.length) return pm;
  const elegidos = indicadoresSugeridos(args);
  const aspectos = Object.fromEntries(Object.entries(pm.aspectosElegidos || {}).filter(([id]) => elegidos.includes(id)));
  return { ...pm, indicadoresElegidos: elegidos, aspectosElegidos: aspectos };
};
/**
 * Avisos de la vista previa sobre los indicadores.
 * - porCompetencia[id]: la competencia elegida no tiene ningún indicador que encaje con el tema → no corresponde a esta
 *   unidad; el docente debe quitarla (no se fuerza un indicador que la unidad no trabajaría).
 * - general: hay indicadores marcados que ya se trabajaron con el curso (se informa, no se excluye).
 * @returns {{general: string[], porCompetencia: Object<string, string>}}
 */
export const avisosIndicadores = (pm, opciones = {}) => {
  const args = argsSugeridos(pm, opciones);
  const general = [];
  const porCompetencia = {};
  if (!args.competenciasIds.length || !args.indicadores.length) return { general, porCompetencia };
  const temas = args.temas.map((t) => `«${t}»`).join(" · ") || "el tema";
  competenciasSinEncaje(args).forEach((cid) => {
    porCompetencia[cid] = `Ningún indicador de esta competencia encaja con ${temas}: no corresponde a esta unidad. Quítala. Si la dejas sin indicadores, no saldrá en el documento: una unidad no declara una competencia que no evalúa.`;
  });
  const historial = historialNormalizado(args.trabajados);
  const repetidos = (pm.indicadoresElegidos || []).filter((id) => historial.get(String(id).toUpperCase())?.veces > 0);
  if (repetidos.length) {
    general.push(`${repetidos.length === 1 ? "Un indicador marcado ya se trabajó" : `${repetidos.length} indicadores marcados ya se trabajaron`} con este curso: en lenguas el currículo va en espiral y se puede volver a ellos. DocenteOS pone delante los menos trabajados y los de hace más tiempo; cámbialos si quieres.`);
  }
  return { general, porCompetencia };
};

/**
 * Para generar: quita las competencias elegidas que no corresponden al tema (ningún indicador encaja) y que el docente
 * dejó sin indicadores marcados, también de las «Competencias Fundamentales» del formulario. Así el documento no
 * declara una competencia que no evalúa (César, 2026-12-01). No bloquea Generar. Si el docente marcó a mano un
 * indicador de esa competencia, se respeta. Si quitarlas dejara la unidad sin competencias, no se quita ninguna.
 * @returns {{datos: object, quitadas: string[]}} quitadas = nombres de las competencias quitadas.
 */
export const sinCompetenciasQueNoCorresponden = ({ datos = {}, mallaPayload } = {}) => {
  let estructura = null;
  try { estructura = mallaPayload ? resolverIndicadoresEstructurados(mallaPayload) : null; } catch { estructura = null; }
  if (!estructura?.indicadores?.length) return { datos, quitadas: [] };
  const pm = { ...PLAN_MAESTRO_INICIAL, ...(datos.planMaestro || {}) };
  const elegidas = pm.competenciasElegidas || [];
  const marcadas = new Set((pm.indicadoresElegidos || []).map((id) => estructura.indicadores.find((i) => i.id === id)?.competenciaId));
  const quitar = competenciasSinEncaje({
    indicadores: estructura.indicadores, competenciasIds: elegidas, temas: temasDeLaUnidad(datos), tabla: tablaFuncionesDe(datos),
  }).filter((cid) => !marcadas.has(cid));
  if (!quitar.length || quitar.length === elegidas.length) return { datos, quitadas: [] };
  const competencias = competenciasDeMalla(mallaPayload, estructura.indicadores);
  const quitadas = competencias.filter((c) => quitar.includes(c.id));
  const fundamentales = (datos.competenciasFundamentalesSeleccionadas || [])
    .filter((n) => !competenciasDelFormulario(quitadas, [n]).length);
  return {
    datos: {
      ...datos,
      planMaestro: { ...pm, competenciasElegidas: elegidas.filter((c) => !quitar.includes(c)) },
      ...(Array.isArray(datos.competenciasFundamentalesSeleccionadas) ? { competenciasFundamentalesSeleccionadas: fundamentales } : {}),
    },
    quitadas: quitadas.map((c) => c.nombre),
  };
};

const nombreComp = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]+/g, " ").trim();
/** Competencias de la malla que corresponden a las casillas «Competencias Fundamentales» del formulario, en el orden de la malla. */
export const competenciasDelFormulario = (competencias = [], seleccionadas = []) => {
  const marcadas = (seleccionadas || []).map(nombreComp).filter(Boolean);
  return competencias.filter((c) => {
    const n = nombreComp(c.nombre);
    return marcadas.some((m) => n === m || n.startsWith(m) || m.startsWith(n) || n.split(" ")[0] === m.split(" ")[0]);
  });
};

export const prellenarPlanMaestro = ({ datos = {}, indicadores = [], competencias = [], trabajados = [] } = {}) => {
  const temas = temasDeLaUnidad(datos);
  const semilla = propuestasParaTemas(temas)[0] || null;
  let pm = { ...PLAN_MAESTRO_INICIAL };
  // El producto que puso un prellenado anterior no cuenta como del docente.
  const productoPrevio = String(datos.productoFinalTexto || "").trim();
  let producto = productoPrevio === datos.planMaestro?.prellenado?.producto ? "" : productoPrevio;
  if (semilla) {
    pm = usarSemilla(pm, semilla, { centro: datos.centro });
    producto = producto || semilla.producto.nombre;
  } else {
    pm = { ...pm, situacion: borradorSituacion(datos), secciones: seccionesSugeridas(datos), propositosSecciones: {}, piezasSecciones: {}, terminosSecciones: {}, tiposTrabajoSecciones: {}, partenDeSecciones: {} };
    producto = producto || productoSugerido(datos);
  }
  const rec = recomendarEstrategia(pm.situacion.rasgos);
  const estrategia = rec.recomendada.disponible ? rec.recomendada.clave : rec.mejorDisponible?.clave;
  if (estrategia) pm = alinearSiNoHay({ ...pm, estrategia });
  // Las competencias que el docente marcó en el formulario (por su nombre fundamental); sin ninguna, la Comunicativa
  // (César, 2026-11-16: marcó varias y el plan solo tomó una).
  const elegidas = competenciasDelFormulario(competencias, datos.competenciasFundamentalesSeleccionadas);
  const iniciales = elegidas.length ? elegidas : [competencias.find((c) => /comunicativa/i.test(c.nombre)) || competencias[0]].filter(Boolean);
  iniciales.forEach((c) => { pm = alternarCompetencia(pm, c.id, indicadores); });
  pm = conIndicadoresSugeridos(pm, { indicadores, datos, trabajados });
  const titulo = String(datos.titulo || "").trim();
  return {
    planMaestro: { ...pm, prellenado: { titulo, producto, firma: firmaPlanMaestro(pm) } },
    productoFinalTexto: producto,
  };
};

/**
 * Prellena sin pisar lo que el docente ya eligió (estrategia, situación, secciones, competencias, producto).
 * Cubre la trampa de tocar el plan antes de que DocenteOS lo prellene: el plan quedaba sin competencias y bloqueaba
 * con «el docente no ha elegido ninguna competencia» (César, 2026-11-11).
 */
export const prellenarSinPisar = ({ datos = {}, indicadores = [], competencias = [], trabajados = [] } = {}) => {
  const pre = prellenarPlanMaestro({ datos, indicadores, competencias, trabajados });
  const propio = { ...PLAN_MAESTRO_INICIAL, ...(datos.planMaestro || {}) };
  const pm = { ...pre.planMaestro };
  if (propio.estrategia) pm.estrategia = propio.estrategia;
  if (propio.situacion) pm.situacion = propio.situacion;
  if ((propio.secciones || []).length) {
    ["secciones", "propositosSecciones", "piezasSecciones", "terminosSecciones", "tiposTrabajoSecciones", "partenDeSecciones"]
      .forEach((k) => { if (propio[k] !== undefined) pm[k] = propio[k]; });
  }
  if ((propio.competenciasElegidas || []).length) {
    pm.competenciasElegidas = propio.competenciasElegidas;
    pm.indicadoresElegidos = propio.indicadoresElegidos;
    pm.aspectosElegidos = propio.aspectosElegidos;
  }
  ["unir", "subdividir", "sesionesPorFase", "modalidadVisita"].forEach((k) => { if (propio[k] && (!Array.isArray(propio[k]) || propio[k].length)) pm[k] = propio[k]; });
  const producto = String(datos.productoFinalTexto || "").trim() || pre.productoFinalTexto;
  return { planMaestro: pm, productoFinalTexto: producto };
};

/** Firma del plan sin la marca de prellenado: si cambia, el docente lo tocó. */
const firmaPlanMaestro = (pm) => JSON.stringify({ ...(pm || {}), prellenado: undefined });

/**
 * ¿Toca prellenar? Cuando el docente no ha tocado el plan, o cuando lo que hay
 * es el prellenado de otro título y nadie lo cambió (el docente sigue
 * escribiendo el título). Nunca pisa lo que el docente ajustó.
 */
export const debePrellenarPlanMaestro = ({ planMaestro, titulo = "", productoFinalTexto = "" } = {}) => {
  const t = String(titulo || "").trim();
  if (!t) return false;
  if (planMaestroSinTocar(planMaestro)) return true;
  const marca = planMaestro?.prellenado;
  // Tocado antes del prellenado y sin competencias: se completa sin pisar lo elegido (prellenarSinPisar).
  if (!marca && !(planMaestro?.competenciasElegidas || []).length) return true;
  if (!marca || marca.titulo === t) return false;
  return firmaPlanMaestro(planMaestro) === marca.firma && String(productoFinalTexto || "") === marca.producto;
};
