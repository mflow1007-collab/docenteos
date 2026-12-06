/**
 * Test de igualdad de celdasDesdeIndicadores (Etapa 1, «ver la nota por dentro»).
 *
 * Antes de extraer el detalle del cálculo (detalleDesdeIndicadores), se guarda como
 * REFERENCIA la salida de celdasDesdeIndicadores tal como la da hoy el código
 * (commit db2ba01) para 2do B y para los casos límite. Después de cualquier cambio
 * en el cálculo, la salida tiene que ser idéntica, byte a byte (JSON).
 *
 * Ejecutar:   node scripts/test-celdas-referencia.mjs
 * Regenerar:  node scripts/test-celdas-referencia.mjs --generar
 *             (solo si un cambio de regla lo decide el usuario: la referencia es
 *             la prueba de que extraer el detalle no cambia ningún número)
 *
 * Datos: los ocho de 2do B (curso de pruebas) con los puntos por indicador medidos
 * el 2026-12-01 (dos unidades, 34/33/33 cada una), igual que test-cf-del-registro.mjs,
 * en dos variantes: calculados desde los resultados y con ajuste manual por indicador.
 * Más casos límite: dos competencias y dos períodos, indicador fuera de la malla,
 * resultado sin período, ajuste manual en uno y en dos períodos, pendiente y «no
 * entregó», aspecto inactivo, indicador sin nota, ponderación de dos instrumentos,
 * filas de rúbrica por indicador (detalleCriterios), actividad excluida, ids legado,
 * resultado de otro estudiante y curso vacío.
 * NO cubre: Firestore, la página ni la unión en bloques (eso va en test-cf-del-registro
 * y test-registro-abrir).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { celdasDesdeIndicadores } from "../src/utils/resumenCalificaciones.js";

const REFERENCIA = new URL("./fixtures/celdas-indicadores-referencia.json", import.meta.url);
const nivel = "Secundaria";
const P1 = "2026-09-15", P2 = "2026-11-30", P3 = "2027-03-10";

// ─── 2do B: dos unidades × tres indicadores (34/33/33) ────────────────────────
const maximos = { I1: 34, I2: 33, I3: 33 };
const aspectos2doB = ["U1", "U2"].flatMap((u) => Object.entries(maximos)
  .map(([ind, max]) => ({ aspectoId: `${u}_${ind}`, indicadorId: ind, puntajeMaximo: max, estado: "activo" })));
const instrumentos2doB = aspectos2doB.map((a) => ({ id: `ins_${a.aspectoId}`, aspectoRegistroIds: [a.aspectoId], valorMaximo: a.puntajeMaximo }));
const PUNTOS_2DO_B = {
  ana: [32.3, 31.35, 31.35, 32.18, 31.23, 31.23],
  bruno: [29.92, 29.04, 29.04, 25.5, 24.75, 24.75],
  carla: [27.51, 27, 27, 27, 27, 27],
  daniel: [23, 22, 22, 23, 22, 22],
  elena: [30, 30, 30, 30, 29, 29],
  felix: [22.61, 21.95, 21.95, 18.7, 18.15, 18.15],
  gabriela: [30, 30, 30, 30, 30, 30],
  hector: [24, 23, 23, 24, 23, 23],
};
const compUna = [{ id: "C1", indicadoresLogro: [{ id: "I1" }, { id: "I2" }, { id: "I3" }] }];

const datos2doB = ({ manual }) => {
  const resultados = [], notas = [];
  for (const [id, puntos] of Object.entries(PUNTOS_2DO_B)) {
    aspectos2doB.forEach((a, k) => {
      // Con ajuste manual, el resultado da otro número: la celda debe tomar el manual
      const obtenido = manual ? Math.max(0, puntos[k] - 5) : puntos[k];
      resultados.push({ resultadoId: `r_${a.aspectoId}_${id}`, instrumentoId: `ins_${a.aspectoId}`, estudianteId: id, estado: "evaluado",
        fechaEvaluacion: P2, puntajeObtenido: obtenido, puntajeMaximo: a.puntajeMaximo });
      notas.push({ aspectoId: a.aspectoId, estudianteId: id, valorObtenido: puntos[k], ...(manual ? { ajusteManual: true } : {}) });
    });
  }
  return { competencias: compUna, aspectos: aspectos2doB, instrumentos: instrumentos2doB, resultados, notas, nivel };
};

// ─── Ayudas para los casos límite ─────────────────────────────────────────────
const asp = (aspectoId, indicadorId, puntajeMaximo, extra = {}) => ({ aspectoId, indicadorId, puntajeMaximo, estado: "activo", ...extra });
const ins = (id, aspectoRegistroIds, valorMaximo, extra = {}) => ({ id, aspectoRegistroIds, valorMaximo, ...extra });
const res = (instrumentoId, estudianteId, puntajeObtenido, puntajeMaximo, fechaEvaluacion, extra = {}) => ({
  resultadoId: `${instrumentoId}__${estudianteId}__${fechaEvaluacion}`, instrumentoId, estudianteId, estado: "evaluado",
  puntajeObtenido, puntajeMaximo, fechaEvaluacion, ...extra });
const nota = (aspectoId, estudianteId, valorObtenido, extra = {}) => ({ aspectoId, estudianteId, valorObtenido, ...extra });
const compDos = [
  { id: "C1", indicadoresLogro: [{ id: "I1" }, { id: "I2" }] },
  { id: "C2", indicadoresLogro: [{ id: "I3" }] },
];

const CASOS = [];
for (const id of Object.keys(PUNTOS_2DO_B)) {
  CASOS.push({ nombre: `2do B calculado — ${id}`, entrada: { ...datos2doB({ manual: false }), ids: [id] } });
  CASOS.push({ nombre: `2do B ajuste manual — ${id}`, entrada: { ...datos2doB({ manual: true }), ids: [id] } });
}

CASOS.push({
  nombre: "dos competencias y dos períodos",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("A2", "I2", 50), asp("A3", "I3", 100)],
    instrumentos: [ins("x1", ["A1"], 20), ins("x2", ["A2"], 10), ins("x3", ["A3"], 25)],
    resultados: [res("x1", "e1", 17, 20, P1), res("x2", "e1", 7, 10, P2), res("x3", "e1", 20, 25, P1), res("x3", "e1", 15, 25, P3, { resultadoId: "x3-b" })],
    notas: [nota("A1", "e1", 42.5), nota("A2", "e1", 35), nota("A3", "e1", 70)],
  },
});

CASOS.push({
  nombre: "indicador fuera de la malla (IL-LOCAL)",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("AL", "IL-LOCAL-abc123", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("xl", ["AL"], 10)],
    resultados: [res("x1", "e1", 8, 10, P2), res("xl", "e1", 4, 10, P2)],
    notas: [nota("A1", "e1", 40), nota("AL", "e1", 20)],
  },
});

CASOS.push({
  nombre: "resultado sin período (sin fecha y fuera del calendario)",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A1"], 10), ins("x3", ["A1"], 10)],
    resultados: [res("x1", "e1", 9, 10, P2), res("x2", "e1", 5, 10, ""), res("x3", "e1", 1, 10, "2027-07-15")],
    notas: [nota("A1", "e1", 45)],
  },
});

CASOS.push({
  nombre: "ajuste manual en un solo período",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("A2", "I2", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A2"], 10)],
    resultados: [res("x1", "e1", 5, 10, P2), res("x2", "e1", 6, 10, P2)],
    notas: [nota("A1", "e1", 45, { ajusteManual: true }), nota("A2", "e1", 30)],
  },
});

CASOS.push({
  nombre: "ajuste manual que abarca dos períodos (se ignora)",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A1"], 10)],
    resultados: [res("x1", "e1", 5, 10, P1), res("x2", "e1", 9, 10, P2)],
    notas: [nota("A1", "e1", 50, { ajusteManual: true })],
  },
});

CASOS.push({
  nombre: "pendiente y «no entregó» no cuentan",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("A2", "I2", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A1"], 10), ins("x3", ["A2"], 10)],
    resultados: [
      res("x1", "e1", 8, 10, P2),
      res("x2", "e1", null, 10, P2, { estado: "pendiente" }),
      res("x3", "e1", null, 10, P2, { estado: "no_entrego" }),
    ],
    notas: [nota("A1", "e1", 40), nota("A2", "e1", 0)],
  },
});

CASOS.push({
  nombre: "aspecto inactivo y aspecto sin nota",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("A2", "I2", 50, { estado: "inactivo" }), asp("A3", "I3", 100)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A2"], 10), ins("x3", ["A3"], 10)],
    resultados: [res("x1", "e1", 7, 10, P2), res("x2", "e1", 10, 10, P2), res("x3", "e1", 10, 10, P2)],
    notas: [nota("A1", "e1", 35), nota("A2", "e1", 50), nota("A3", "e1", "")],
  },
});

CASOS.push({
  nombre: "ponderación de dos instrumentos en un indicador (70/30 y sin ponderación)",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 34), asp("A2", "I2", 33)],
    instrumentos: [ins("x1", ["A1"], 20, { ponderacion: 70 }), ins("x2", ["A1"], 10, { ponderacion: 30 }), ins("x3", ["A2"], 25), ins("x4", ["A2"], 50)],
    resultados: [res("x1", "e1", 13, 20, P2), res("x2", "e1", 9, 10, P2), res("x3", "e1", 21, 25, P2), res("x4", "e1", 31, 50, P2)],
    notas: [nota("A1", "e1", 25), nota("A2", "e1", 24)],
  },
});

CASOS.push({
  nombre: "una rúbrica para dos indicadores con filas por indicador (detalleCriterios)",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50), asp("A2", "I2", 50), asp("A3", "I3", 100)],
    instrumentos: [ins("rub", ["A1", "A2"], 50), ins("lis", ["A3"], 25)],
    resultados: [
      res("rub", "e1", 38, 50, P2, { detalleCriterios: [
        { criterioId: "c1", indicadorId: "I1", puntos: 15, puntajeMaximo: 17 },
        { criterioId: "c2", indicadorId: "I1", puntos: 10, puntajeMaximo: 15 },
        { criterioId: "c3", indicadorId: "I2", puntos: 13, puntajeMaximo: 18 },
      ] }),
      // Sin detalleCriterios: el % completo va a su único indicador
      res("lis", "e1", 19, 25, P2),
    ],
    notas: [nota("A1", "e1", 39.06), nota("A2", "e1", 36.11), nota("A3", "e1", 76)],
  },
});

CASOS.push({
  nombre: "actividad excluida de la nota",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x2", ["A1"], 10, { excluidoDeNota: true })],
    resultados: [res("x1", "e1", 6, 10, P2), res("x2", "e1", 10, 10, P2)],
    notas: [nota("A1", "e1", 30)],
  },
});

CASOS.push({
  nombre: "ids legado: resultados y nota con el id viejo",
  entrada: {
    competencias: compDos, nivel, ids: ["est-ana-0", "est-1"],
    aspectos: [asp("A1", "I1", 50), asp("A3", "I3", 100)],
    instrumentos: [ins("x1", ["A1"], 10), ins("x3", ["A3"], 10)],
    resultados: [res("x1", "est-1", 9, 10, P2), res("x3", "est-ana-0", 6, 10, P2)],
    notas: [nota("A1", "est-1", 45), nota("A3", "est-ana-0", 60)],
  },
});

CASOS.push({
  nombre: "resultados y notas de otro estudiante no cuentan",
  entrada: {
    competencias: compDos, nivel, ids: ["e1"],
    aspectos: [asp("A1", "I1", 50)],
    instrumentos: [ins("x1", ["A1"], 10)],
    resultados: [res("x1", "e1", 4, 10, P2), res("x1", "e2", 10, 10, P2)],
    notas: [nota("A1", "e1", 20), nota("A1", "e2", 50)],
  },
});

CASOS.push({ nombre: "curso vacío", entrada: { competencias: compDos, nivel, ids: ["e1"], aspectos: [], instrumentos: [], resultados: [], notas: [] } });
CASOS.push({ nombre: "sin competencias (sin malla)", entrada: {
  competencias: [], nivel, ids: ["e1"],
  aspectos: [asp("A1", "I1", 50)], instrumentos: [ins("x1", ["A1"], 10)],
  resultados: [res("x1", "e1", 8, 10, P2)], notas: [nota("A1", "e1", 40)],
} });

// ─── Generar o comparar ───────────────────────────────────────────────────────
const salida = Object.fromEntries(CASOS.map(({ nombre, entrada }) => [nombre, celdasDesdeIndicadores(entrada)]));

if (process.argv.includes("--generar")) {
  writeFileSync(REFERENCIA, `${JSON.stringify({ generadoCon: "celdasDesdeIndicadores @ db2ba01", casos: salida }, null, 1)}\n`);
  console.log(`Referencia escrita: ${CASOS.length} casos en scripts/fixtures/celdas-indicadores-referencia.json`);
  process.exit(0);
}

const { casos: esperado } = JSON.parse(readFileSync(REFERENCIA, "utf8"));
let pasos = 0, fallos = 0;
console.log("\nceldasDesdeIndicadores = referencia (db2ba01)\n");
const nombres = new Set([...Object.keys(esperado), ...Object.keys(salida)]);
for (const nombre of nombres) {
  const a = JSON.stringify(salida[nombre]);
  const b = JSON.stringify(esperado[nombre]);
  if (a === b) { pasos += 1; console.log(`  ✓ ${nombre}`); }
  else { fallos += 1; console.log(`  ✗ ${nombre}\n      referencia: ${b}\n      ahora:      ${a}`); }
}
console.log(`\nIgualdad con la referencia: ${pasos} pasos, ${fallos} fallos`);

// ─── El detalle explica la celda (detalleDesdeIndicadores) ────────────────────
const { detalleDesdeIndicadores } = await import("../src/utils/resumenCalificaciones.js");
const { limpiarFlotante } = await import("../src/utils/resumenCalificaciones.js");
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const entradaDe = (nombre) => CASOS.find((c) => c.nombre === nombre).entrada;
const motivos = (nombre) => detalleDesdeIndicadores(entradaDe(nombre)).noCuenta.map((n) => n.motivo).sort();
const igualJ = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: esperado ${JSON.stringify(b)}, obtenido ${JSON.stringify(a)}`); };

console.log("\nEl detalle reproduce la celda y dice lo que no cuenta\n");
check("en todos los casos: cada celda = suma de sus indicadores (puntos y máximo) y el mismo %", () => {
  for (const { nombre, entrada } of CASOS) {
    const d = detalleDesdeIndicadores(entrada);
    const c = celdasDesdeIndicadores(entrada);
    igualJ(Object.keys(d.celdas), Object.keys(c.celdas), `${nombre}: celdas`);
    for (const [clave, celda] of Object.entries(d.celdas)) {
      const puntos = celda.aspectos.reduce((s, a) => s + a.puntos, 0);
      const maximo = celda.aspectos.reduce((s, a) => s + a.maximo, 0);
      igualJ([puntos, maximo], [celda.puntos, celda.maximo], `${nombre} ${clave}: suma de indicadores`);
      igualJ(limpiarFlotante((puntos / maximo) * 100), c.celdas[clave], `${nombre} ${clave}: %`);
      igualJ(celda.porcentaje, c.celdas[clave], `${nombre} ${clave}: porcentaje`);
    }
  }
});
check("2do B, Bruno: P2 = 163/200 = 81,5, con sus seis indicadores y un resultado cada uno", () => {
  const celda = detalleDesdeIndicadores(entradaDe("2do B calculado — bruno")).celdas["0|1"];
  igualJ([limpiarFlotante(celda.puntos), celda.maximo, celda.porcentaje], [163, 200, 81.5], "Bruno P2");
  igualJ(celda.aspectos.map((a) => a.indicadorId), ["I1", "I2", "I3", "I1", "I2", "I3"], "indicadores");
  igualJ(celda.aspectos.every((a) => a.resultados.length === 1 && !a.manual), true, "un resultado, sin ajuste");
});
check("ajuste manual en un período: el indicador dice manual y su valor a mano", () => {
  const a = detalleDesdeIndicadores(entradaDe("ajuste manual en un solo período")).celdas["0|1"].aspectos.find((x) => x.aspectoId === "A1");
  igualJ([a.manual, a.valorManual, a.puntos], [true, 45, 45], "A1");
});
check("fuera de la malla → «fuera_de_malla»", () => igualJ(motivos("indicador fuera de la malla (IL-LOCAL)"), ["fuera_de_malla"], "motivos"));
check("sin período → «sin_periodo» por cada resultado (2)", () => igualJ(motivos("resultado sin período (sin fecha y fuera del calendario)"), ["sin_periodo", "sin_periodo"], "motivos"));
check("ajuste manual que abarca dos períodos → «ajuste_manual_varios_periodos», con sus períodos", () => {
  const n = detalleDesdeIndicadores(entradaDe("ajuste manual que abarca dos períodos (se ignora)")).noCuenta;
  igualJ(n.map((x) => [x.motivo, x.valorManual, x.periodos]), [["ajuste_manual_varios_periodos", 50, [0, 1]]], "aviso");
});
check("pendiente y «no entregó» → «pendiente» y «no_entrego»", () => igualJ(motivos("pendiente y «no entregó» no cuentan"), ["no_entrego", "pendiente"], "motivos"));
check("aspecto inactivo y sin nota → «aspecto_inactivo» y «sin_nota»", () => igualJ(motivos("aspecto inactivo y aspecto sin nota"), ["aspecto_inactivo", "sin_nota"], "motivos"));
check("actividad excluida → «excluido»", () => igualJ(motivos("actividad excluida de la nota"), ["excluido"], "motivos"));
check("filas de rúbrica: la parte de I1 es 25/32 y la de la lista sin filas es el resultado completo", () => {
  const d = detalleDesdeIndicadores(entradaDe("una rúbrica para dos indicadores con filas por indicador (detalleCriterios)"));
  const i1 = d.celdas["0|1"].aspectos.find((a) => a.indicadorId === "I1").resultados[0].parteIndicador;
  const i3 = d.celdas["1|1"].aspectos[0].resultados[0].parteIndicador;
  igualJ([i1.puntos, i1.maximo, i1.porFilas], [25, 32, true], "I1");
  igualJ([i3.puntos, i3.maximo, i3.porFilas], [19, 25, false], "I3");
});
check("2do B y los casos sin incidencias no tienen nada en «No cuenta»", () => {
  for (const nombre of ["2do B calculado — ana", "2do B ajuste manual — felix", "dos competencias y dos períodos", "curso vacío"]) igualJ(motivos(nombre), [], nombre);
});

console.log(`\nTotal: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
