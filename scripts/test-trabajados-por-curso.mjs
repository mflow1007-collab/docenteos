/**
 * test-trabajados-por-curso.mjs — Indicadores ya trabajados, por curso (César, 2026-12-01).
 *
 * Los documentos de Firestore guardan el plan dentro de `contenido` (metadatos, competenciasDetalle,
 * fasesSemanales); la función leía de la raíz y la lista salía siempre vacía. Criterio por curso: mismo grado,
 * misma sección y misma asignatura. 2do A y 2do B son grupos distintos.
 *
 * Ejecutar: node scripts/test-trabajados-por-curso.mjs
 */
import { obtenerIndicadoresTrabajadosPrevios } from "../src/services/planificacionDataService.js";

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

console.log(`\n${pasos} pasos OK, ${fallos} fallos`);
if (fallos) process.exit(1);
