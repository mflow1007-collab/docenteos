/**
 * test-guardar-unidad-cargada.mjs — Una unidad abierta desde el historial queda ligada a
 * su planificación (decisión de César, 2026-12-10):
 *  1. «Ya la revisé» actualiza esa misma planificación;
 *  2. «Guardar» de una unidad cargada la actualiza (no crea otra);
 *  3. «Guardar como nueva» crea una copia aparte.
 * Al actualizar, la capa curricular se recalcula SIN tocar claseId ni fechas.
 *
 * Ejecutar: node scripts/test-guardar-unidad-cargada.mjs
 */
import { readFileSync } from "node:fs";
import { destinoGuardadoUnidad, fusionarCapaConservando } from "../src/services/planificacionDataService.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const igual = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

console.log("\n[Guardar una unidad cargada]\n");

check("caso 2 — unidad cargada: «Guardar» actualiza la misma planificación", () => {
  igual(destinoGuardadoUnidad({ planCargadoId: "plan-123" }), { accion: "actualizar", id: "plan-123" }, "destino");
});
check("caso 3 — «Guardar como nueva» crea otra aunque haya una cargada", () => {
  igual(destinoGuardadoUnidad({ planCargadoId: "plan-123", comoNueva: true }), { accion: "crear" }, "destino");
});
check("unidad recién generada (sin planificación): «Guardar» crea", () => {
  igual(destinoGuardadoUnidad({ planCargadoId: null }), { accion: "crear" }, "destino");
  igual(destinoGuardadoUnidad(), { accion: "crear" }, "sin argumentos");
});

const guardada = {
  cursoId: "curso-1", estado: "activa", seccion: "G", planOrigenId: "plan-origen", docenteId: "doc-1",
  clases: [
    { claseId: "clase-s1-d1", numeroClase: 1, nombreDia: "Lunes", fechaSugerida: "2026-12-14", advertenciaCalendario: "", titulo: "Antes 1" },
    { claseId: "clase-s1-d2", numeroClase: 2, nombreDia: "Martes", fechaSugerida: "2026-12-15", advertenciaCalendario: "", titulo: "Antes 2" },
  ],
};
const nueva = {
  cursoId: "", estado: "activa", docenteId: "doc-1",
  clases: [
    { claseId: "clase-s1-d1-OTRO", numeroClase: 1, nombreDia: "Lunes", fechaSugerida: "2027-01-04", titulo: "Después 1", origen: "base_curricular" },
    { claseId: "clase-s1-d2-OTRO", numeroClase: 2, nombreDia: "Martes", fechaSugerida: "2027-01-05", titulo: "Después 2" },
    { claseId: "clase-s1-d3", numeroClase: 3, nombreDia: "Miércoles", fechaSugerida: "2027-01-06", titulo: "Nueva 3" },
  ],
};
check("al actualizar, la capa conserva claseId, fechas y el vínculo (curso, sección, estado, copia)", () => {
  const f = fusionarCapaConservando(guardada, nueva);
  igual(f.clases.map((c) => c.claseId), ["clase-s1-d1", "clase-s1-d2", "clase-s1-d3"], "claseId");
  igual(f.clases.map((c) => c.fechaSugerida), ["2026-12-14", "2026-12-15", "2027-01-06"], "fechas");
  igual([f.cursoId, f.seccion, f.estado, f.planOrigenId], ["curso-1", "G", "activa", "plan-origen"], "vínculo");
});
check("… pero toma del contenido lo que cambió (títulos y marca de base curricular)", () => {
  const f = fusionarCapaConservando(guardada, nueva);
  igual(f.clases.map((c) => c.titulo), ["Después 1", "Después 2", "Nueva 3"], "títulos");
  assert(f.clases[0].origen === "base_curricular", "perdió la marca de base curricular");
});
check("sin capa guardada se usa la nueva; sin nueva, se conserva la guardada", () => {
  assert(fusionarCapaConservando(null, nueva) === nueva, "sin guardada");
  assert(fusionarCapaConservando(guardada, null) === guardada, "sin nueva");
});

check("el servicio actualiza con actualizarPlanificacionDetallada (no crea) y lee la capa guardada", () => {
  const s = fuente("services/planificacionDataService.js");
  const cuerpo = s.slice(s.indexOf("export const actualizarUnidadGuardada"), s.indexOf("export const guardarPlanificacionConHilo"));
  assert(/getDoc\(doc\(db, "planificaciones"/.test(cuerpo), "no lee la planificación guardada");
  assert(/actualizarPlanificacionDetallada\(String\(planificacionId\)/.test(cuerpo), "no actualiza la misma planificación");
  assert(/fusionarCapaConservando\(capaGuardada, capaNueva\)/.test(cuerpo), "no conserva claseId ni fechas");
  assert(!/crearPlanificacion|guardarPlanificacionDetallada\(/.test(cuerpo), "crea otra planificación");
});
check("el hook: Guardar decide con destinoGuardadoUnidad; tras crear, queda ligado a la nueva; al generar, se desliga", () => {
  const h = fuente("hooks/useUnidadAprendizaje.js");
  assert(/const destino = destinoGuardadoUnidad\(\{ planCargadoId, comoNueva \}\);/.test(h), "Guardar no decide");
  assert(/if \(destino\.accion === "actualizar"\) \{[\s\S]{0,120}await actualizarUnidadGuardada\(destino\.id, payloadDeUnidad\(unidad\)\);/.test(h), "no actualiza");
  assert(/if \(resultadoGuardado\?\.id\) setPlanCargadoId\(String\(resultadoGuardado\.id\)\);/.test(h), "tras crear no queda ligada");
  assert(/if \(job\.result\) \{ setUnidad\(job\.result\); setPlanCargadoId\(null\); \}/.test(h), "una unidad nueva sigue ligada a la anterior");
});
check("caso 1 — «Ya la revisé» guarda en la planificación cargada al momento", () => {
  const h = fuente("hooks/useUnidadAprendizaje.js");
  const cuerpo = h.slice(h.indexOf("const manejarRevisarFase"), h.indexOf("const cargarUnidadGuardada"));
  assert(/const revisada = marcarFaseRevisada\(unidad, numeroFase\);/.test(cuerpo), "no marca la fase");
  assert(/if \(!planCargadoId\) return;[\s\S]*await actualizarUnidadGuardada\(planCargadoId, payloadDeUnidad\(revisada\)\)/.test(cuerpo), "no guarda en la planificación cargada");
});
check("página y vista: cargar del historial liga el id; botón «Guardar como nueva»; «Ya la revisé» usa onRevisarFase", () => {
  const p = fuente("pages/PlanificacionPage.jsx");
  assert(/cargarUnidadGuardada\(contenidoNormalizado, planId\)/.test(p), "cargar no liga el id");
  assert(/cargarFormularioDesdeHistorial\(contenido, \{ duplicar: false, planId: encontrado\?\.id \|\| id \}\)/.test(p), "el historial no pasa el id");
  assert(/onRevisarFase=\{manejarRevisarFase\}/.test(p) && /esUnidadGuardada=\{Boolean\(planCargadoId\)\}/.test(p), "la vista no recibe las acciones");
  const v = fuente("components/ResultadoUnidadAprendizaje.jsx");
  assert(/onGuardar\?\.\(\{ cosecharActividades: cosechar, comoNueva: true \}\)/.test(v) && /Guardar como nueva/.test(v), "falta «Guardar como nueva»");
  assert(/onRevisarFase \? onRevisarFase\(fase\.numero\)/.test(v), "«Ya la revisé» no guarda");
});

console.log(`\nGuardar unidad cargada: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
