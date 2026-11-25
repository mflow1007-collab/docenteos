/**
 * Etapa A — instrumentos del día en Modo Aula: cada clase con su instrumento, la
 * primera nota cuenta y «Ver» abre el instrumento que trae el plan.
 *
 * Ejecutar:  node scripts/test-instrumentos-aula.mjs
 *
 * Lo que NO cubre: lecturas/escrituras de Firestore ni la página.
 */
import { anexosDeInstrumento, criteriosDeClase, htmlDeInstrumento, idsInstrumentoAula, separarLegado, vistaDeInstrumento } from "../src/utils/instrumentoAula.js";
import { consolidarNotaAspecto, construirResultadoInstrumento, crearResultadoId, instrumentosConElAplicado } from "../src/services/hiloPedagogico.js";
import { EVALUACION_CIERRE_MAPA, EVALUACION_INICIO_MAPA } from "../src/services/mapaClasesService.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igual = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`); };
const cierto = (v, m) => { if (!v) throw new Error(m); };

const NOMBRE = "Escala de valoración (Anexo E.2) y Lista de cotejo oral (Anexo B)";
const BASE = `PLAN-Lista de cotejo-${NOMBRE}`;
const d6 = idsInstrumentoAula(BASE, "clase-s2-d6");
const d7 = idsInstrumentoAula(BASE, "clase-s2-d7");

console.log("\nEtapa A — instrumentos del día\n");

check("el mismo instrumento en dos clases son dos, y sus notas no se pisan", () => {
  cierto(d6.id !== d7.id, "ids distintos");
  cierto(crearResultadoId(d6.id, "ana") !== crearResultadoId(d7.id, "ana"), "resultados distintos");
  igual(idsInstrumentoAula(BASE, "clase-s2-d6"), d6, "volver a abrir la clase da el mismo id (corregir no duplica)");
});
check("el id viejo se reconoce tal como estaba guardado", () => {
  igual(d6.idLegado, BASE.replace(/\s+/g, "-").toLowerCase(), "legado");
  igual(idsInstrumentoAula(BASE, "").id, d6.idLegado, "sin clase, el de siempre");
  cierto(!idsInstrumentoAula("plan-Lista a/b", "c/1").id.includes("/"), "sin «/» (no cabe en un id de Firestore)");
});

const inferido6 = { ...d6, nombre: NOMBRE };
const inferido7 = { ...d7, nombre: NOMBRE };
const viejo = { id: d6.idLegado, claseId: "clase-s2-d6", nombre: NOMBRE };
check("lo guardado con el id viejo se queda en su clase, sin duplicarse", () => {
  const r = separarLegado([viejo], [inferido6], "clase-s2-d6");
  igual([r.guardados.length, r.inferidos.length], [1, 0], "una sola tarjeta");
});
check("en otra clase vale el instrumento nuevo", () => {
  const r = separarLegado([{ ...viejo, claseId: "" }], [inferido7], "clase-s2-d7");
  igual([r.guardados, r.inferidos.map((i) => i.id)], [[], [d7.id]], "el viejo sin clase no tapa al nuevo");
});
check("los demás guardados no se tocan", () => {
  const otro = { id: "ins-plan-guia_observacion-clase-s2-d6", claseId: "clase-s2-d6" };
  igual(separarLegado([otro], [inferido6], "clase-s2-d6"), { guardados: [otro], inferidos: [inferido6] }, "igual");
});

const aspecto = { aspectoId: "p_I1", indicadorId: "I1", puntajeMaximo: 100 };
const inst = (id, max) => ({ id, nombre: id, tipo: "Lista de cotejo", valorMaximo: max, planificacionId: "p", aspectoRegistroIds: ["p_I1"] });
const res = (i, puntos) => construirResultadoInstrumento({ instrumento: i, estudianteId: "ana", puntajeObtenido: puntos });
const nota = (lista, resultados) => consolidarNotaAspecto({ aspecto, instrumentos: lista, resultados }).valorCalculadoPuntos;
const guia = inst("guia", 25), nuevo = inst("nuevo", 100);
check("la primera nota de un instrumento que aún no está guardado sí cuenta", () => {
  igual(nota([guia], [res(guia, 20), res(nuevo, 60)]), 80, "antes: se quedaba fuera");
  igual(nota(instrumentosConElAplicado([guia], nuevo), [res(guia, 20), res(nuevo, 60)]), 64, "80/125");
  igual(nota(instrumentosConElAplicado([], nuevo), [res(nuevo, 60)]), 60, "el primero de todos");
});
check("la segunda nota se suma a la primera, en clases distintas", () => {
  const a = inst(d6.id, 100), b = inst(d7.id, 100);
  igual(nota(instrumentosConElAplicado([a], b), [res(a, 60), res(b, 100)]), 80, "60 y 100");
  const viejoId = inst(d6.idLegado, 100);
  igual(new Set([res(viejoId, 60), res(viejoId, 100)].map((r) => r.resultadoId)).size, 1, "con el id viejo quedaba una sola");
});
check("lo ya guardado conserva ponderación y exclusión; toma el puntaje de ahora", () => {
  const [r] = instrumentosConElAplicado([{ ...guia, ponderacion: 40, excluidoDeNota: true }], { ...guia, valorMaximo: 30 });
  igual([r.ponderacion, r.excluidoDeNota, r.valorMaximo], [40, true, 30], "campos");
});

const it = (criterio) => ({ criterio, indicadorCodigo: "ING-2-I01", indicadorDescripcion: "Responde…", evidencia: "Borrador" });
const anexos = {
  rubricaProducto: [{ ...it("Claridad"), n4: "a", n3: "b", n2: "c", n1: "d" }],
  listaCotejoOral: [it("Saluda"), it("Describe"), it("Pregunta")],
  registroAnecdotico: { columnas: ["Fecha", "Estudiante", "Situación", "Acción"], ejemplo: ["(ejemplo)", "A", "x", "y"] },
  coevaluacion: [it("Fortaleza")], autoevaluacion: [it("describe")], escalaValoracion: [it("Demuestra"), it("Presenta")],
  diagnostica: [{ habilidad: "Reading", tarea: "Lee", criterio: "Dos = listo" }],
};
check("qué anexos nombra cada instrumento que escribe el motor", () => {
  igual(anexosDeInstrumento(NOMBRE), ["E.2", "B"], "escala y lista");
  igual(anexosDeInstrumento(EVALUACION_INICIO_MAPA.instrumento), ["C"], "inicio");
  igual(anexosDeInstrumento(EVALUACION_CIERRE_MAPA.instrumento), ["E", "D"], "cierre");
  igual(anexosDeInstrumento("Rúbrica analítica (Anexo A) y lista de cotejo oral (Anexo B)"), ["A", "B"], "presentación");
  igual(anexosDeInstrumento("Evaluación diagnóstica (Anexo J)"), ["J"], "diagnóstica");
  igual(anexosDeInstrumento("Lista de cotejo; autoevaluación (Anexo E) y coevaluación (Anexo D)"), ["E", "D", "B"], "la lista sin letra también");
});
check("Ver abre todos sus anexos, con los criterios de la clase marcados", () => {
  const v = vistaDeInstrumento({ nombre: NOMBRE, criteriosClase: "Anexo B, criterios 1 y 3; Anexo E.2, criterio 2" }, anexos);
  igual(v.secciones.map((s) => s.titulo.slice(0, 9).trim()), ["Anexo E.2", "Anexo B —"], "secciones");
  igual(v.secciones[1].filas.map((f) => f.deLaClase), [true, false, true], "Anexo B");
  igual(v.secciones[0].filas.map((f) => f.deLaClase), [false, true], "Anexo E.2: el «2» del anexo no es un criterio");
  igual(criteriosDeClase("Anexo E, criterio 4", "E.2"), [], "E no es E.2");
});
check("la rúbrica de la Guía 2025 manda sobre la de criterios", () => {
  const conPlan = { ...anexos, rubricaPlan: [{ competencia: "Comunicativa", indicadorCodigo: "I01", indicador: "x", ponderacion: 100, niveles: [{ nombre: "Receptivo", porcentaje: 55, descriptor: "r" }] }] };
  igual(vistaDeInstrumento({ nombre: "Rúbrica analítica (Anexo A)", criteriosClase: "Anexo A, criterio 1" }, conPlan).secciones[0].columnas, ["Indicador o criterio", "Receptivo — 55 %", "Ponderación"], "columnas");
});
check("un instrumento con tabla propia muestra la suya", () => {
  const guiaObs = { nombre: "Guía de observación — Escribiendo el borrador", estructura: { indicadores: [{ indicador: "Participa", excelente: "Siempre", bueno: "Casi", regular: "A veces", necesitaApoyo: "Guía" }] } };
  igual(vistaDeInstrumento(guiaObs, anexos).secciones.map((s) => [s.columnas.length, s.filas[0].celdas[0]]), [[5, "Participa"]], "guía");
  const rubrica = { nombre: "Rúbrica — Entrega", estructura: { criterios: [{ criterio: "C", nivel1: "d", nivel4: "a", puntajesNiveles: { nivel4: 15 } }] } };
  igual(vistaDeInstrumento(rubrica, anexos).secciones[0].filas[0].celdas, ["C", "a (15 pts)", "d"], "rúbrica");
});
check("si el plan no lo trae, lo dice; nunca inventa uno", () => {
  const v = vistaDeInstrumento({ nombre: NOMBRE }, null);
  igual(v.secciones, [], "vacío");
  cierto(/no trae/.test(v.aviso), v.aviso);
  cierto(/Anexo B/.test(vistaDeInstrumento({ nombre: NOMBRE }, { escalaValoracion: [it("x")] }).aviso), "avisa del que falta");
});
check("lo impreso va escapado", () => {
  const html = htmlDeInstrumento(vistaDeInstrumento({ nombre: "Lista de cotejo (Anexo B)" }, { listaCotejoOral: [it("<img src=x onerror=1>")] }), "Clase <6>");
  cierto(!html.includes("<img") && html.includes("&lt;img") && html.includes("Clase &lt;6&gt;"), "escape");
});

console.log(`\n${pasos} ok, ${fallos} fallos\n`);
if (fallos) process.exit(1);
