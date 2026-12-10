/**
 * test-regenerar-fase.mjs — «Regenerar esta fase» (decisión de César, 2026-12-10):
 * consume cupo normal (o 1 crédito si el grado está ocupado, con confirmación); actualiza
 * la MISMA planificación; no regenera si alguna clase de la fase ya se dio o tiene
 * instrumentos aplicados (y lo explica); conserva claseId y fechas.
 *
 * Ejecutar: node scripts/test-regenerar-fase.mjs
 */
import { readFileSync } from "node:fs";
import { datosGeneracionDe, datosGeneracionParaGuardar, sustituirFaseRegenerada } from "../src/services/unidadAprendizajeService.js";
import { bloqueoRegenerarFase, fasesDeBaseCurricular } from "../src/utils/origenFases.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const igual = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

const dia = (n, semana, extra = {}) => ({ numero: String(n), numeroGlobal: n, numeroEnSemana: ((n - 1) % 3) + 1, semana, diaCalendario: ["Lunes", "Martes", "Miércoles"][(n - 1) % 3], hora: 1, titulo: `Clase ${n}`, ...extra });
const unidad = {
  metadatos: { titulo: "Relaciones humanas y sociales" },
  fasesSemanales: [
    { numero: "1", nombre: "Recogida", origen: { tipo: "base_curricular", motivo: "R14: falta observacionesSemana" }, dias: [dia(1, 1, { origen: "base_curricular" }), dia(2, 1, { origen: "base_curricular" })] },
    { numero: "2", nombre: "Selección", origen: { tipo: "ia" }, dias: [dia(3, 1, { origen: "ia" }), dia(4, 2, { origen: "ia" })] },
  ],
  fasesBaseCurricular: [{ semana: "1", fase: "1", nombre: "Recogida", motivo: "R14: falta observacionesSemana" }],
  datosGeneracionJSON: datosGeneracionParaGuardar({ grado: "2do Secundaria", asignatura: "Francés", numSemanas: 2, planMaestro: { unir: [[2, 3]] }, onProgress: () => {}, cupoGeneracion: { planId: "x" } }),
};

console.log("\n[Regenerar esta fase]\n");

check("los datos de generación se guardan como texto (sin funciones ni cupo) y se leen igual", () => {
  const d = datosGeneracionDe(unidad);
  assert(d && d.grado === "2do Secundaria" && d.asignatura === "Francés" && d.numSemanas === 2, JSON.stringify(d));
  igual(d.planMaestro.unir, [[2, 3]], "listas anidadas");
  assert(!("onProgress" in d) && !("cupoGeneracion" in d) && !("regeneracion" in d), "guardó funciones o cupo");
  assert(typeof unidad.datosGeneracionJSON === "string", "no es texto (Firestore no admite listas anidadas)");
});
check("una unidad guardada antes (sin datos de generación) no se puede regenerar", () => {
  assert(datosGeneracionDe({}) === null && datosGeneracionDe({ datosGeneracionJSON: "{roto" }) === null, "devolvió datos");
  const h = fuente("hooks/useUnidadAprendizaje.js");
  assert(/if \(!datosGen\) \{\s*setRegeneracionFase\(\{ fase: numeroFase, estado: "no_disponible", motivo: "Esta unidad se generó antes/.test(h), "no lo explica");
});

const faseNueva = {
  numero: "1", nombre: "Recogida", origen: { tipo: "ia", generadaEn: "2026-12-10T15:00:00Z" },
  dias: [
    { numero: "9", numeroGlobal: 99, semana: 9, diaCalendario: "Viernes", hora: 5, titulo: "Nueva clase 1", origen: "ia" },
    { numero: "9", numeroGlobal: 98, semana: 9, diaCalendario: "Viernes", hora: 5, titulo: "Nueva clase 2", origen: "ia" },
  ],
};
check("sustituye SOLO esa fase: contenido nuevo con la identidad de cada clase guardada", () => {
  const u = sustituirFaseRegenerada(unidad, faseNueva, "1", "2026-12-10T15:00:00Z");
  const f1 = u.fasesSemanales[0];
  igual(f1.dias.map((d) => d.titulo), ["Nueva clase 1", "Nueva clase 2"], "contenido nuevo");
  igual(f1.dias.map((d) => [d.numeroGlobal, d.semana, d.diaCalendario, d.hora]), [[1, 1, "Lunes", 1], [2, 1, "Martes", 1]], "identidad");
  igual(u.fasesSemanales[1], unidad.fasesSemanales[1], "tocó otra fase");
});
check("si la IA la redactó, sale de fasesBaseCurricular y queda en fasesRegeneradas", () => {
  const u = sustituirFaseRegenerada(unidad, faseNueva, "1", "2026-12-10T15:00:00Z");
  assert(u.fasesBaseCurricular.length === 0 && fasesDeBaseCurricular(u).length === 0, "sigue de base");
  igual(u.fasesRegeneradas, [{ fase: "1", fecha: "2026-12-10T15:00:00Z", resultado: "ia", motivoAnterior: "R14: falta observacionesSemana" }], "anotación");
});
check("si la IA vuelve a fallar, la fase sigue marcada de base (y se anota el intento)", () => {
  const otraVezBase = { ...faseNueva, origen: { tipo: "base_curricular", motivo: "R1" } };
  const u = sustituirFaseRegenerada(unidad, otraVezBase, "1");
  assert(fasesDeBaseCurricular(u).length === 1 && u.fasesRegeneradas[0].resultado === "base_curricular", JSON.stringify(u.fasesRegeneradas));
});
check("una fase regenerada con otro número de clases no se acepta", () => {
  let error = "";
  try { sustituirFaseRegenerada(unidad, { ...faseNueva, dias: faseNueva.dias.slice(0, 1) }, "1"); } catch (e) { error = e.message; }
  assert(/no tiene las mismas clases/.test(error), error);
});

const capa = { clases: [1, 2, 3, 4].map((n) => ({ numeroClase: n, claseId: `clase-${n}` })) };
check("bloqueo: una clase de la fase ya dada → no se regenera, y dice cuál", () => {
  const b = bloqueoRegenerarFase({ unidad, numeroFase: "1", capa, planId: "p1", clasesDadas: [{ planId: "p1", claseId: "clase-2", fecha: "2026-12-15" }] });
  assert(b.bloqueada && b.motivo === "No se puede regenerar: la clase 2 ya se dio en el aula.", b.motivo);
});
check("bloqueo: instrumentos aplicados (con resultados) → no se regenera", () => {
  const b = bloqueoRegenerarFase({ unidad, numeroFase: "1", capa, planId: "p1", resultados: [{ planificacionId: "p1", claseId: "clase-1", estado: "evaluado" }] });
  assert(b.bloqueada && /la clase 1 tiene instrumentos aplicados/.test(b.motivo), b.motivo);
});
check("sin bloqueo: clases dadas o resultados de OTRA fase u OTRO plan, e instrumentos solo planeados", () => {
  const b = bloqueoRegenerarFase({
    unidad, numeroFase: "1", capa, planId: "p1",
    clasesDadas: [{ planId: "p1", claseId: "clase-3" }, { planId: "otro", claseId: "clase-1" }],
    resultados: [{ planificacionId: "p1", claseId: "clase-4" }, { planificacionId: "otro", claseId: "clase-2" }],
  });
  assert(!b.bloqueada && b.motivo === "", JSON.stringify(b));
});

check("la generación reutiliza las fases guardadas sin IA y solo redacta la pedida", () => {
  const s = fuente("services/unidadAprendizajeService.js");
  assert(/if \(contexto\.regeneracion && String\(fase\.numero\) !== String\(contexto\.regeneracion\.soloFase\)\) \{[\s\S]{0,900}continue;/.test(s), "no salta las demás fases");
  assert(/datosGeneracionJSON: datosGeneracionParaGuardar\(datos\)/.test(s), "la unidad no guarda sus datos de generación");
});
check("el hook: bloqueo antes del cupo; cupo ocupado → pide 1 crédito sin reservar; guarda en la misma planificación", () => {
  const h = fuente("hooks/useUnidadAprendizaje.js");
  const cuerpo = h.slice(h.indexOf("const manejarRegenerarFase"), h.indexOf("const cargarUnidadGuardada"));
  const iBloqueo = cuerpo.indexOf("bloqueoRegenerarFase(");
  const iCupo = cuerpo.indexOf("consultarCupoGrado(");
  const iReserva = cuerpo.indexOf("reservarCupoGrado(");
  assert(iBloqueo > 0 && iBloqueo < iCupo && iCupo < iReserva, "orden bloqueo → cupo → reserva");
  assert(/if \(cupo\.estado === "bloqueado" && !usarCredito\) \{[\s\S]{0,400}estado: "credito"[\s\S]{0,400}return;/.test(cuerpo), "no pide el crédito");
  assert(/if \(planCargadoId\) await actualizarUnidadGuardada\(planCargadoId, payloadDeUnidad\(nueva\)\);/.test(cuerpo), "no guarda en la misma planificación");
});
check("la vista: «Regenerar esta fase», explica por qué no se puede y ofrece «Usar 1 crédito»", () => {
  const v = fuente("components/ResultadoUnidadAprendizaje.jsx");
  assert(/onClick=\{\(\) => onRegenerarFase\(fase\.numero\)\}/.test(v) && /🔁 Regenerar esta fase/.test(v), "falta el botón");
  assert(/\["bloqueada", "no_disponible", "error"\]\.includes\(estado\.estado\)/.test(v), "no explica el bloqueo");
  assert(/onRegenerarFase\(fase\.numero, \{ usarCredito: true \}\)/.test(v) && /Usar 1 crédito/.test(v), "no ofrece el crédito");
});

console.log(`\nRegenerar fase: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
