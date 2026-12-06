/**
 * Desglose de una celda del Registro (Etapa 1, «ver la nota por dentro»).
 *
 * Ejecutar:  node scripts/test-desglose-nota.mjs
 *
 * Regla principal: el desglose nunca enseña un número que la casilla no tenga. Se
 * comprueba armando la casilla con el MISMO camino que Mi Registro
 * (detalleDesdeIndicadores → celdasDeDetalle → notasCalculadas → vistaEnColumnas) y
 * comparando con lo que dice el desglose.
 * Cubre: estados (lectura cargando/error, cálculo cargando/error, sin malla); los ocho
 * de 2do B (curso de pruebas); un bloque de dos competencias con la malla real de
 * Inglés 2do, una de ellas a mano; nota a mano distinta del cálculo; RP inválida; lo
 * que no cuenta (fuera de la malla, sin período, ajuste manual en dos períodos,
 * pendiente); plan y clase; peso de cada instrumento; fecha.
 * NO cubre: la pantalla (sin navegador: queda para la cuenta de prueba) ni Firestore.
 */
import { readFileSync } from "node:fs";
import { columnasDelRegistro } from "../src/utils/bloquesCompetencia.js";
import { notasCalculadas, vistaEnColumnas } from "../src/utils/registroVista.js";
import { celdasDeDetalle, detalleDesdeIndicadores, mostrarDecimales, mostrarPeriodo } from "../src/utils/resumenCalificaciones.js";
import { desgloseCelda, fechaCorta, referenciasDePlanes } from "../src/utils/desgloseNota.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igual = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`); };
const verdad = (v, m) => { if (!v) throw new Error(m); };

const P1 = "2026-09-15", P2 = "2026-11-30";
const LISTO = { estado: "listo", motivo: "" };
const OK = { estado: "ok", motivo: "" };

/** El mismo camino que Mi Registro para UN estudiante. */
const comoElRegistro = ({ competencias, aspectos, instrumentos, resultados, notas, ids, guardadas = null, area = "Inglés", estado = LISTO }) => {
  const registro = columnasDelRegistro(competencias, { nivel: "Secundaria", area });
  const detalle = detalleDesdeIndicadores({ competencias, aspectos, instrumentos, resultados, notas, ids, nivel: "Secundaria" });
  const { celdas } = celdasDeDetalle(detalle);
  const notasPorCompetencia = notasCalculadas(guardadas, { registro, celdas, estadoCalculo: estado.estado, sinMalla: Boolean(estado.sinMalla) });
  return { registro, detalle, notasPorCompetencia, vista: vistaEnColumnas(notasPorCompetencia, registro) };
};
const desglose = (calc, extra) => desgloseCelda({
  lectura: OK, estadoCalculo: LISTO, detalle: calc.detalle, notasPorCompetencia: calc.notasPorCompetencia, registro: calc.registro, ...extra,
});

/** La regla: cada número del desglose sale de la casilla o del cálculo que la casilla usa. */
const cuadra = (d, calc, columna, periodo, m) => {
  const casilla = calc.vista.competencias[columna].periodos[periodo];
  igual(d.casilla.valor, casilla.p === "" ? "" : String(mostrarPeriodo(casilla.p)), `${m}: casilla`);
  for (const c of d.competencias || []) {
    const celda = calc.notasPorCompetencia.competencias[c.indice].periodos[periodo];
    igual(c.valor, celda.p === "" || celda.p === undefined ? "" : mostrarDecimales(celda.p), `${m}: competencia ${c.codigo}`);
    // Calculada: el total de sus indicadores ES su valor
    if (c.origen === "calculada") igual(c.total?.porcentaje, c.valor, `${m}: total de ${c.codigo} = su valor`);
  }
};

// ─── 2do B: los ocho, una competencia, dos unidades (34/33/33) ────────────────
const compUna = [{ id: "C1", nombre: "Comunicativa", indicadoresLogro: [{ id: "I1" }, { id: "I2" }, { id: "I3" }] }];
const maximos = { I1: 34, I2: 33, I3: 33 };
const aspectos2doB = ["U1", "U2"].flatMap((u) => Object.entries(maximos)
  .map(([ind, max]) => ({ aspectoId: `${u}_${ind}`, indicadorId: ind, puntajeMaximo: max, estado: "activo", aspectoVisible: `Indicador ${ind}` })));
const instrumentos2doB = aspectos2doB.map((a) => ({ id: `ins_${a.aspectoId}`, nombre: `Rúbrica ${a.aspectoId}`, tipo: "Rúbrica", aspectoRegistroIds: [a.aspectoId], valorMaximo: a.puntajeMaximo, evidenciaTipo: "producto" }));
const PUNTOS = {
  ana: [32.3, 31.35, 31.35, 32.18, 31.23, 31.23], bruno: [29.92, 29.04, 29.04, 25.5, 24.75, 24.75],
  carla: [27.51, 27, 27, 27, 27, 27], daniel: [23, 22, 22, 23, 22, 22], elena: [30, 30, 30, 30, 29, 29],
  felix: [22.61, 21.95, 21.95, 18.7, 18.15, 18.15], gabriela: [30, 30, 30, 30, 30, 30], hector: [24, 23, 23, 24, 23, 23],
};
const datos2doB = (id) => ({
  competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, ids: [id],
  resultados: aspectos2doB.map((a, k) => ({ resultadoId: `r_${a.aspectoId}_${id}`, instrumentoId: `ins_${a.aspectoId}`, estudianteId: id, estado: "evaluado",
    fechaEvaluacion: P2, puntajeObtenido: PUNTOS[id][k], puntajeMaximo: a.puntajeMaximo, planificacionId: a.aspectoId.startsWith("U1") ? "plan-viajes" : "plan-comida", claseId: "clase-s1-d3" })),
  notas: aspectos2doB.map((a, k) => ({ aspectoId: a.aspectoId, estudianteId: id, valorObtenido: PUNTOS[id][k] })),
});
const PLANES = referenciasDePlanes([
  { id: "plan-viajes", capaCurricular: { secuencia: "Viajes y turismo", clases: [{ claseId: "clase-s1-d3", numeroClase: 3, titulo: "Travel guide" }] } },
  { id: "plan-comida", contenido: { capaCurricular: { secuencia: "Comida", clases: [] } } },
]);

console.log("\nDesglose de la celda: estados\n");

check("lectura del registro «cargando»: ningún número", () => {
  const d = desgloseCelda({ lectura: { estado: "cargando" } });
  igual([d.estado, d.casilla, d.competencias], ["cargando", undefined, undefined], "cargando");
});
check("lectura del registro «error»: ningún número y el motivo", () => {
  const d = desgloseCelda({ lectura: { estado: "error", motivo: "sin conexión" } });
  igual([d.estado, d.casilla, d.competencias], ["error", undefined, undefined], "error");
  verdad(d.mensaje.includes("sin conexión"), "motivo");
});
check("cálculo «cargando»: lo guardado en la casilla, sin líneas por indicador", () => {
  const calc = comoElRegistro({ ...datos2doB("bruno"), guardadas: { competencias: [{ periodos: [{ p: "" }, { p: 80, rp: "" }, {}, {}] }] }, estado: { estado: "cargando" } });
  const d = desglose(calc, { estadoCalculo: { estado: "cargando" }, columna: 0, periodo: 1 });
  igual([d.estado, d.casilla.valor, d.competencias], ["calculando", "80", undefined], "calculando");
});
check("cálculo «error»: lo guardado y el motivo, sin cifras por indicador", () => {
  const calc = comoElRegistro({ ...datos2doB("bruno"), guardadas: { competencias: [{ periodos: [{ p: "" }, { p: 80, rp: "" }, {}, {}] }] }, estado: { estado: "error" } });
  const d = desglose(calc, { estadoCalculo: { estado: "error", motivo: "no se pudieron leer los resultados" }, columna: 0, periodo: 1 });
  igual([d.estado, d.casilla.valor, d.competencias], ["error_calculo", "80", undefined], "error");
  verdad(d.mensaje.includes("no se pudieron leer los resultados"), "motivo");
});
check("sin malla: origen de la casilla, sin indicadores", () => {
  const guardadas = { competencias: [{ periodos: [{ p: "" }, { p: 77, rp: "", fuente: "instrumentos", origenCelda: "indicadores", ajusteManual: false }, {}, {}] }] };
  const registro = columnasDelRegistro([], { nivel: "Secundaria", area: "Inglés" });
  const notasPorCompetencia = notasCalculadas(guardadas, { registro, celdas: {}, estadoCalculo: "listo", sinMalla: true });
  const d = desgloseCelda({ lectura: OK, estadoCalculo: { estado: "listo", sinMalla: true }, detalle: null, notasPorCompetencia, registro, columna: 0, periodo: 1 });
  igual([d.estado, d.casilla.valor, d.competencias[0].origen, d.competencias[0].indicadores], ["sin_malla", "77", "calculada", []], "sin malla");
});

console.log("\n2do B (curso de pruebas)\n");

check("los ocho: la casilla P2 y el total de sus indicadores cuadran con Mi Registro", () => {
  for (const id of Object.keys(PUNTOS)) {
    const calc = comoElRegistro(datos2doB(id));
    const d = desglose(calc, { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, planes: PLANES });
    igual(d.estado, "listo", id);
    cuadra(d, calc, 0, 1, id);
  }
});
check("Bruno P2: casilla 82 (exacto 81,50), 163/200, seis indicadores con su plan, clase, fecha y tipo", () => {
  const calc = comoElRegistro(datos2doB("bruno"));
  const d = desglose(calc, { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, planes: PLANES });
  igual([d.casilla.valor, d.casilla.exacto], ["82", "81.50"], "casilla");
  const c = d.competencias[0];
  igual([c.origen, c.total], ["calculada", { puntos: "163", maximo: "200", porcentaje: "81.50" }], "competencia");
  igual(c.indicadores.map((i) => [i.codigo, i.puntos, i.maximo]), [["I1", "29.92", "34"], ["I2", "29.04", "33"], ["I3", "29.04", "33"], ["I1", "25.50", "34"], ["I2", "24.75", "33"], ["I3", "24.75", "33"]], "indicadores");
  const r = c.indicadores[0].resultados[0];
  igual([r.instrumento, r.puntos, r.fecha, r.plan, r.evidencia, r.peso, r.porFilas], ["Rúbrica U1_I1", "29.92 / 34", "evaluado el 30 nov 2026", "Plan: Viajes y turismo · Clase 3 (Travel guide)", "Producto", "peso sobre lo evaluado: 100 %", false], "resultado");
  igual(c.indicadores[3].resultados[0].plan, "Plan: Comida · clase no encontrada", "clase que no está en el plan");
  igual(c.noCuenta, [], "nada fuera");
});

console.log("\nBloque de dos competencias (malla real de Inglés 2do)\n");

const malla = JSON.parse(readFileSync(new URL("../src/data/curriculo/mallas/malla_ingles_2do_secundaria_2023.json", import.meta.url)));
const compMalla = (malla.payload || malla).competencias;
// CE-LEI2 / CE-LEI3 = competencias 2 y 3 (índices 1 y 2), indicadores I04 e I07
const asp = [
  { aspectoId: "p_I04", indicadorId: "ING-2-I04", puntajeMaximo: 50, estado: "activo", aspectoVisible: "Interactúa oralmente" },
  { aspectoId: "p_I07", indicadorId: "ING-2-I07", puntajeMaximo: 50, estado: "activo", aspectoVisible: "Interactúa en situaciones" },
  { aspectoId: "p_LOC", indicadorId: "IL-LOCAL-x1", puntajeMaximo: 50, estado: "activo" },
  { aspectoId: "p_I05", indicadorId: "ING-2-I05", puntajeMaximo: 50, estado: "activo" },
];
const ins = [
  { id: "a", nombre: "Lista «How to get there»", tipo: "Lista de cotejo", aspectoRegistroIds: ["p_I04"], valorMaximo: 20, ponderacion: 70 },
  { id: "b", nombre: "Diálogo en parejas", tipo: "Escala", aspectoRegistroIds: ["p_I04"], valorMaximo: 10, ponderacion: 30 },
  { id: "c", nombre: "Rúbrica final", tipo: "Rúbrica", aspectoRegistroIds: ["p_I07"], valorMaximo: 25 },
  { id: "l", nombre: "Lista local", aspectoRegistroIds: ["p_LOC"], valorMaximo: 10 },
  { id: "d", nombre: "Prueba", aspectoRegistroIds: ["p_I05"], valorMaximo: 10 },
  { id: "e", nombre: "Prueba 2", aspectoRegistroIds: ["p_I05"], valorMaximo: 10 },
  { id: "f", nombre: "Pendiente", aspectoRegistroIds: ["p_I07"], valorMaximo: 10 },
];
const r = (instrumentoId, p, max, fecha, extra = {}) => ({ resultadoId: `${instrumentoId}__e1`, instrumentoId, estudianteId: "e1", estado: "evaluado", puntajeObtenido: p, puntajeMaximo: max, fechaEvaluacion: fecha, planificacionId: "plan-viajes", claseId: "clase-s1-d3", ...extra });
const datosBloque = {
  competencias: compMalla, aspectos: asp, instrumentos: ins, ids: ["e1"],
  resultados: [
    r("a", 13, 20, P2), r("b", 9, 10, P2), r("c", 20, 25, P2), r("l", 5, 10, P2),
    r("d", 5, 10, P1), r("e", 9, 10, P2), r("f", null, 10, P2, { estado: "pendiente" }),
  ],
  notas: [
    { aspectoId: "p_I04", estudianteId: "e1", valorObtenido: 36.25 },
    { aspectoId: "p_I07", estudianteId: "e1", valorObtenido: 40 },
    { aspectoId: "p_LOC", estudianteId: "e1", valorObtenido: 25 },
    { aspectoId: "p_I05", estudianteId: "e1", valorObtenido: 50, ajusteManual: true },
  ],
};
const ctx = { competencias: compMalla, aspectos: asp, instrumentos: ins, planes: PLANES };

check("bloque CE-LEI2 / CE-LEI3, ambas calculadas: casilla = promedio de las dos, y cuadra", () => {
  const calc = comoElRegistro(datosBloque);
  const col = calc.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const d = desglose(calc, { ...ctx, columna: col, periodo: 1 });
  cuadra(d, calc, col, 1, "bloque");
  igual(d.competencias.map((c) => [c.codigo, c.origen]), [["ING-2-C02", "calculada"], ["ING-2-C03", "calculada"]], "competencias");
  verdad(d.union.texto.startsWith("promedio de"), "unión");
});
check("peso de cada instrumento (70/30) y fecha del resultado", () => {
  const calc = comoElRegistro(datosBloque);
  const col = calc.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const i04 = desglose(calc, { ...ctx, columna: col, periodo: 1 }).competencias[0].indicadores.find((i) => i.codigo === "ING-2-I04");
  igual(i04.resultados.map((x) => [x.instrumento, x.peso, x.fecha]), [["Lista «How to get there»", "peso sobre lo evaluado: 70 %", "evaluado el 30 nov 2026"], ["Diálogo en parejas", "peso sobre lo evaluado: 30 %", "evaluado el 30 nov 2026"]], "I04");
});
check("ponderaciones que no suman 100 (40/40): una línea lo dice, con el peso normalizado (50/50); 70/30 y un solo instrumento no", () => {
  const datos = {
    ...datosBloque,
    instrumentos: [...ins.filter((i) => i.id !== "f").map((i) => (i.id === "c" ? { ...i, ponderacion: 40 } : i)), { id: "g", nombre: "Póster", aspectoRegistroIds: ["p_I07"], valorMaximo: 10, ponderacion: 40 }],
    resultados: [...datosBloque.resultados.filter((x) => x.instrumentoId !== "f"), r("g", 8, 10, P2)],
  };
  const calc = comoElRegistro(datos);
  const col = calc.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const d = desglose(calc, { ...ctx, instrumentos: datos.instrumentos, columna: col, periodo: 1 });
  cuadra(d, calc, col, 1, "40/40");
  const i07 = d.competencias[1].indicadores.find((i) => i.codigo === "ING-2-I07");
  igual([i07.ponderacion, i07.resultados.map((x) => x.peso)], ["Las ponderaciones configuradas suman 80 (incluye instrumentos pendientes); se reparten en proporción", ["peso sobre lo evaluado: 50 %", "peso sobre lo evaluado: 50 %"]], "I07");
  const i04 = d.competencias[0].indicadores.find((i) => i.codigo === "ING-2-I04");
  igual(i04.ponderacion, "", "70/30 suma 100: sin aviso");
  const bruno = desglose(comoElRegistro(datos2doB("bruno")), { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB });
  igual(bruno.competencias[0].indicadores.map((i) => i.ponderacion), ["", "", "", "", "", ""], "un solo instrumento: sin aviso");
});
check("70/30 con el de 30 pendiente (regla 11): nota 100 parcial, peso 100 % sobre lo evaluado; aviso solo si no suma 100", () => {
  const compI = [{ id: "C1", nombre: "Comunicativa", indicadoresLogro: [{ id: "I1" }] }];
  const aspI = [{ aspectoId: "A1", indicadorId: "I1", puntajeMaximo: 34, estado: "activo" }];
  const base = (ponderaciones, estadoB) => {
    const instrumentos = [
      { id: "x70", nombre: "Rúbrica", aspectoRegistroIds: ["A1"], valorMaximo: 10, ponderacion: ponderaciones[0] },
      { id: "x30", nombre: "Lista", aspectoRegistroIds: ["A1"], valorMaximo: 10, ponderacion: ponderaciones[1] },
    ];
    const resultados = [{ resultadoId: "r70", instrumentoId: "x70", estudianteId: "e1", estado: "evaluado", puntajeObtenido: 10, puntajeMaximo: 10, fechaEvaluacion: P2 }];
    if (estadoB) resultados.push({ resultadoId: "r30", instrumentoId: "x30", estudianteId: "e1", estado: estadoB, puntajeObtenido: null, puntajeMaximo: 10, fechaEvaluacion: P2 });
    const calc = comoElRegistro({ competencias: compI, aspectos: aspI, instrumentos, resultados, notas: [{ aspectoId: "A1", estudianteId: "e1", valorObtenido: 34 }], ids: ["e1"] });
    const d = desglose(calc, { columna: 0, periodo: 1, competencias: compI, aspectos: aspI, instrumentos });
    cuadra(d, calc, 0, 1, `70/30 ${estadoB || "sin resultado"}`);
    return d.competencias[0];
  };
  for (const [estadoB, texto] of [["pendiente", "pendiente"], ["no_entrego", "no entregó"], [null, "sin resultado"]]) {
    const c = base([70, 30], estadoB);
    const i1 = c.indicadores[0];
    igual([c.valor, i1.puntos, i1.maximo, i1.porcentaje], ["100", "34", "34", "100"], `nota 100 (${texto})`);
    igual(i1.resultados.map((x) => x.peso), ["peso sobre lo evaluado: 100 %"], `peso (${texto})`);
    igual(i1.parcial, `Nota parcial: sobre lo evaluado. Pendiente: «Lista» (${texto})`, `parcial (${texto})`);
    igual(i1.ponderacion, "", `70/30 suma 100: sin aviso (${texto})`);
    igual(c.noCuenta, [], `no se repite en «No cuenta» (${texto})`);
  }
  // La misma situación con una configuración que no suma 100 (60/30): sí avisa, y la nota no cambia
  const c = base([60, 30], "pendiente");
  igual([c.valor, c.indicadores[0].ponderacion], ["100", "Las ponderaciones configuradas suman 90 (incluye instrumentos pendientes); se reparten en proporción"], "60/30");
});
check("«No cuenta» en su celda: ajuste manual en dos períodos (P1 y P2); el pendiente va en «Nota parcial», no se repite; el indicador local aparte", () => {
  const calc = comoElRegistro(datosBloque);
  const col = calc.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const p2 = desglose(calc, { ...ctx, columna: col, periodo: 1 });
  igual(p2.competencias[0].noCuenta.map((n) => n.motivo), ["ajuste_manual_varios_periodos"], "C02 en P2");
  igual(p2.competencias[1].noCuenta.map((n) => n.motivo), [], "C03: el pendiente no se repite en «No cuenta»");
  igual(p2.competencias[1].indicadores.find((i) => i.codigo === "ING-2-I07").parcial,
    "Nota parcial: sobre lo evaluado. Pendiente: «Pendiente» (pendiente)", "I07 parcial");
  igual(p2.fueraDeMalla.map((n) => n.indicadorId), ["IL-LOCAL-x1"], "fuera de la malla");
  igual(p2.competencias[0].noCuenta[0].texto,
    "la nota a mano del indicador no se usa: sus resultados caen en P1 y P2, y cada período sale del cálculo", "el aviso nombra los períodos");
  const p1 = desglose(calc, { ...ctx, columna: col, periodo: 0 });
  igual(p1.competencias[0].noCuenta.map((n) => n.motivo), ["ajuste_manual_varios_periodos"], "C02 en P1");
  cuadra(p1, calc, col, 0, "P1");
});
check("el aviso del ajuste manual nombra los períodos (P1 y P2; P1, P2 y P3)", () => {
  // Un tercer instrumento del mismo indicador evaluado en P3
  const insTres = [...ins, { id: "h", nombre: "Prueba 3", aspectoRegistroIds: ["p_I05"], valorMaximo: 10 }];
  const calcTres = comoElRegistro({ ...datosBloque, instrumentos: insTres, resultados: [...datosBloque.resultados, r("h", 7, 10, "2027-03-10")] });
  const col = calcTres.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const textos = [0, 1, 2].map((pi) => desglose(calcTres, { ...ctx, instrumentos: insTres, columna: col, periodo: pi }).competencias[0].noCuenta.map((n) => n.texto));
  const esperado = "la nota a mano del indicador no se usa: sus resultados caen en P1, P2 y P3, y cada período sale del cálculo";
  igual(textos, [[esperado], [esperado], [esperado]], "tres períodos");
});
check("una competencia del bloque a mano (distinta del cálculo): lo dice y no aplica el cálculo", () => {
  const guardadas = { competencias: Array.from({ length: 7 }, (_, ci) => ({ periodos: Array.from({ length: 4 }, (_, pi) => (ci === 2 && pi === 1 ? { p: 95, rp: "", ajusteManual: true } : { p: "", rp: "" })) })) };
  const calc = comoElRegistro({ ...datosBloque, guardadas });
  const col = calc.registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");
  const d = desglose(calc, { ...ctx, columna: col, periodo: 1 });
  cuadra(d, calc, col, 1, "a mano");
  const c03 = d.competencias[1];
  igual([c03.origen, c03.valor, c03.calculoAplicado], ["a_mano_distinta", "95", false], "C03 a mano");
  verdad(c03.origenTexto.includes("80"), `el texto dice el cálculo: ${c03.origenTexto}`);
});
check("RP inválida (menor que P): no cuenta y la final del período queda en P", () => {
  const guardadas = { competencias: [{ periodos: [{ p: "" }, { p: 60, rp: "40", ajusteManual: true }, {}, {}] }] };
  const calc = comoElRegistro({ ...datos2doB("felix"), guardadas });
  const d = desglose(calc, { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, planes: PLANES });
  cuadra(d, calc, 0, 1, "RP");
  igual([d.competencias[0].rp, d.competencias[0].rpNoCuenta, d.competencias[0].final], ["40", true, "60"], "RP");
});

console.log("\nAyudas\n");
check("fechaCorta usa la parte AAAA-MM-DD (la misma que decide el período)", () => {
  igual([fechaCorta("2026-12-04T23:30:00.000Z"), fechaCorta(""), fechaCorta("basura")], ["4 dic 2026", "", ""], "fechas");
});
check("plan: sin plan, sin clase, no encontrado", () => {
  const calc = comoElRegistro({ ...datos2doB("ana"), resultados: datos2doB("ana").resultados.map((x, k) => ({ ...x, planificacionId: ["", "plan-viajes", "plan-x", "plan-viajes", "plan-viajes", "plan-viajes"][k], claseId: k === 1 ? "" : x.claseId })) });
  const lineas = desglose(calc, { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, planes: PLANES })
    .competencias[0].indicadores.slice(0, 3).map((i) => i.resultados[0].plan);
  igual(lineas, ["sin plan", "Plan: Viajes y turismo · sin clase", "plan no encontrado"], "planes");
});

check("título del plan: capa curricular, contenido.metadatos, raíz (titulo/metadatos) y «Tema no definido» ignorado", () => {
  const refs = referenciasDePlanes([
    // Como lo guarda la app: tema en la raíz, contenido.metadatos y capa con secuencia
    { id: "app", tema: "Viajes y turismo", contenido: { metadatos: { tema: "Viajes y turismo" } }, capaCurricular: { secuencia: "Viajes y turismo", clases: [] } },
    // Plan sin capa: el título sale de contenido.metadatos
    { id: "sinCapa", tema: "Tema no definido", contenido: { metadatos: { titulo: "La comida" } } },
    // Documento que no guardó la app (como el sembrado en el emulador): titulo y metadatos en la raíz
    { id: "emulador", titulo: "Plan de prueba (emulador)", metadatos: { grado: "1ro" }, capaCurricular: { clases: [] } },
    { id: "metaRaiz", metadatos: { tema: "Mi familia" }, titulo: "otro" },
    // Solo el relleno de la app: sin título
    { id: "relleno", tema: "Tema no definido", contenido: { metadatos: {} }, capaCurricular: { secuencia: "" } },
  ]);
  igual(Object.fromEntries(Object.entries(refs).map(([k, v]) => [k, v.secuencia])),
    { app: "Viajes y turismo", sinCapa: "La comida", emulador: "Plan de prueba (emulador)", metaRaiz: "Mi familia", relleno: "" }, "títulos");
  const calc = comoElRegistro({ ...datos2doB("ana"), resultados: datos2doB("ana").resultados.map((x) => ({ ...x, planificacionId: "emulador", claseId: "" })) });
  igual(desglose(calc, { columna: 0, periodo: 1, competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, planes: refs })
    .competencias[0].indicadores[0].resultados[0].plan, "Plan: Plan de prueba (emulador) · sin clase", "línea del plan");
});

console.log("\nSolo lectura (código)\n");
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");
check("el desglose no lee ni escribe: desgloseNota.js y DesgloseNota.jsx no importan Firebase ni servicios", () => {
  for (const ruta of ["utils/desgloseNota.js", "components/DesgloseNota.jsx"]) {
    const imports = fuente(ruta).match(/^import .*$/gm) || [];
    verdad(!imports.some((l) => /firebase|services\//.test(l)), `${ruta}: ${imports.join(" | ")}`);
  }
});
check("Mi Registro: abrir el desglose no entra en lo que se guarda (crearPayloadRegistro ni sus dependencias)", () => {
  const pagina = fuente("pages/RegistroCalificacionesPage.jsx");
  const ini = pagina.indexOf("const crearPayloadRegistro = useCallback(");
  verdad(ini > 0, "crearPayloadRegistro no encontrado");
  const bloque = pagina.slice(ini, pagina.indexOf("]);", ini) + 3);
  verdad(!/celdaDesglose|planesDesglose|detalles/.test(bloque), "crearPayloadRegistro menciona el desglose");
  verdad(/detalleDesdeIndicadores\(/.test(pagina) && /celdasDeDetalle\(detalle\)/.test(pagina), "las celdas salen del detalle");
});

console.log(`\nDesglose de la nota: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
