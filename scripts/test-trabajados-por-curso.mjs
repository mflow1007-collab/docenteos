/**
 * test-trabajados-por-curso.mjs — Indicadores ya trabajados, por curso (César, 2026-12-01).
 *
 * Los documentos de Firestore guardan el plan dentro de `contenido` (metadatos, competenciasDetalle,
 * fasesSemanales); la función leía de la raíz y la lista salía siempre vacía. Criterio por curso: mismo grado,
 * misma sección y misma asignatura. 2do A y 2do B son grupos distintos.
 * Historial (César, 2026-12-01): cuántas veces y cuándo; UNA VEZ = UNA UNIDAD DISTINTA (regenerar el mismo tema no
 * cuenta como haberlo dado otra vez).
 *
 * Ejecutar: node scripts/test-trabajados-por-curso.mjs
 */
import { obtenerIndicadoresTrabajadosPrevios, historialIndicadoresDePlanes, obtenerHistorialIndicadores } from "../src/services/planificacionDataService.js";

let pasos = 0, fallos = 0;
const check = async (n, fn) => { try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const igual = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`);

// Forma real de un documento de «planificaciones» (lo de la unidad va en `contenido`).
const doc = ({ id, grado = "2do Secundaria", seccion, asignatura = "Inglés", aplica = [], dias = [] }) => ({
  id, usuario: "u", cursoId: "", area: "Lenguas Extranjeras",
  contenido: {
    metadatos: { grado, seccion, asignatura, titulo: id },
    competenciasDetalle: [{ indicadores: [...aplica.map((c) => ({ codigo: `[${c}]`, aplicaTemaActual: true })), { codigo: "ING-2-I21", aplicaTemaActual: false }] }],
    fasesSemanales: [{ dias: [{ indicadoresTrabajados: dias }] }],
  },
});
const planes = [
  doc({ id: "a1", seccion: "A", aplica: ["ING-2-I01", "ING-2-I02"], dias: ["ing-2-i05"] }),
  doc({ id: "a2", seccion: "A", aplica: ["ING-2-I13"] }),
  doc({ id: "b1", seccion: "B", aplica: ["ING-2-I03"] }),
  doc({ id: "sinSeccion", seccion: "", aplica: ["ING-2-I16"] }),
  doc({ id: "a-otroGrado", grado: "1ro Secundaria", seccion: "A", aplica: ["ING-1-I01"] }),
  doc({ id: "a-frances", seccion: "A", asignatura: "Francés", aplica: ["FRA-2-I01"] }),
];
const leer = (seccion, extra = {}) => obtenerIndicadoresTrabajadosPrevios("2do Secundaria", "Inglés", { seccion, planes, ...extra }).then((l) => l.sort());

console.log("\nIndicadores trabajados por curso");
await check("lee de `contenido` (antes salía vacío)", async () => {
  assert((await leer("A")).length > 0, "2do A tiene trabajados");
});
await check("2do A: solo sus planes (competenciasDetalle con aplicaTemaActual y lo reportado por clase)", async () => {
  igual(await leer("A"), ["ING-2-I01", "ING-2-I02", "ING-2-I05", "ING-2-I13"], "2do A");
});
await check("2do B no hereda lo de 2do A", async () => {
  igual(await leer("B"), ["ING-2-I03"], "2do B");
});
await check("sección escrita de otra forma: «b», «Sección B»", async () => {
  igual(await leer("b"), ["ING-2-I03"], "minúscula");
  igual(await leer("Sección B"), ["ING-2-I03"], "con la palabra sección");
});
await check("sin sección no hay curso: no se tacha nada", async () => {
  igual(await leer(""), [], "vacío");
});
await check("un plan sin sección, de otro grado o de otra asignatura no cuenta", async () => {
  const a = await leer("A");
  assert(!a.includes("ING-2-I16") && !a.includes("ING-1-I01") && !a.includes("FRA-2-I01"), `${a}`);
});
await check("excluirId deja fuera el plan que se está editando", async () => {
  igual(await leer("A", { excluirId: "a2" }), ["ING-2-I01", "ING-2-I02", "ING-2-I05"], "sin a2");
});
await check("acepta también el plan en la raíz (copias locales)", async () => {
  const raiz = [{ id: "r", metadatos: { grado: "2do Secundaria", seccion: "C", asignatura: "Inglés" }, competenciasDetalle: [{ indicadores: [{ codigo: "ING-2-I07", aplicaTemaActual: true }] }] }];
  igual(await obtenerIndicadoresTrabajadosPrevios("2do", "Inglés", { seccion: "C", planes: raiz }), ["ING-2-I07"], "raíz");
});


// Historial por unidad distinta: regeneraciones del mismo tema cuentan una vez.
const unidad = ({ id, titulo, fechaInicio = "", creado = null, aplica = [], seccion = "A" }) => ({
  id, createdAt: creado ? { seconds: Date.parse(creado) / 1000 } : undefined,
  contenido: {
    metadatos: { grado: "2do Secundaria", seccion, asignatura: "Inglés", titulo, fechaInicio },
    competenciasDetalle: [{ indicadores: aplica.map((c) => ({ codigo: c, aplicaTemaActual: true })) }],
  },
});
const historialPlanes = [
  unidad({ id: "p1", titulo: "People Around Me", creado: "2026-07-17T23:25:00Z", aplica: ["ING-2-I03", "ING-2-I06"] }),
  unidad({ id: "p2", titulo: "People Around Me", creado: "2026-07-17T23:47:00Z", aplica: ["ING-2-I03", "ING-2-I11"] }),
  unidad({ id: "p3", titulo: "people around me ", creado: "2026-07-20T15:36:00Z", aplica: ["ING-2-I03"] }),
  unidad({ id: "d1", titulo: "Deporte, tiempo libre y recreación", fechaInicio: "2026-08-03", creado: "2026-07-24T04:01:00Z", aplica: ["ING-2-I03", "ING-2-I14"] }),
  unidad({ id: "v1", titulo: "Viajes y turismo", creado: "2026-11-29T14:52:00Z", aplica: ["ING-2-I01", "ING-2-I03"] }),
  unidad({ id: "b1", titulo: "Viajes y turismo", seccion: "B", creado: "2026-11-30T10:00:00Z", aplica: ["ING-2-I01", "ING-2-I02"] }),
];
const histA = historialIndicadoresDePlanes(historialPlanes, { grado: "2do Secundaria", asignatura: "Inglés", seccion: "A" });

await check("historial: una vez = una unidad distinta (3 regeneraciones de «People Around Me» = 1)", async () => {
  igual(histA["ING-2-I03"].veces, 3, "I03: People + Deporte + Viajes");
  igual(histA["ING-2-I06"].veces, 1, "I06: solo People (una vez)");
  igual(histA["ING-2-I11"].veces, 1, "I11: en una regeneración de People: la unidad lo trabajó");
});
await check("historial: última fecha = fecha de inicio de la unidad o, si no tiene, la de creación", async () => {
  igual(histA["ING-2-I03"].ultima, "2026-11-29", "Viajes (creación)");
  igual(histA["ING-2-I14"].ultima, "2026-08-03", "Deporte (fecha de inicio, no la de creación)");
  igual(histA["ING-2-I06"].ultima, "2026-07-20", "People: la fecha de la unidad es la de su última regeneración");
});
await check("historial: por curso (lo de 2do B no entra en 2do A) y con las unidades que lo trabajaron", async () => {
  igual(histA["ING-2-I02"], undefined, "I02 solo en 2do B");
  igual(histA["ING-2-I01"].veces, 1, "I01: solo la Viajes de 2do A");
  igual(histA["ING-2-I03"].unidades.length, 3, "tres unidades");
});
await check("obtenerHistorialIndicadores y los códigos del motor anterior salen del mismo historial", async () => {
  const h = await obtenerHistorialIndicadores("2do", "Inglés", { seccion: "A", planes: historialPlanes });
  igual(Object.keys(h).sort(), (await obtenerIndicadoresTrabajadosPrevios("2do", "Inglés", { seccion: "A", planes: historialPlanes })).sort(), "mismos códigos");
  igual(await obtenerHistorialIndicadores("2do", "Inglés", { seccion: "", planes: historialPlanes }), {}, "sin sección, vacío");
});

console.log(`\n${pasos} pasos OK, ${fallos} fallos`);
if (fallos) process.exit(1);
