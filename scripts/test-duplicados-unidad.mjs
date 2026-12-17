/**
 * test-duplicados-unidad.mjs — Unidades largas que no cabían en Firestore.
 *
 * Una unidad de 7 semanas / 21 clases pesó 1,031 KB y el límite seguro es
 * 1,016 KB. matrizCurricularInterna repetía cinco partes de la unidad
 * (competencias, contenidos del PDF, ruta, arquitectura y progresión curricular). Al guardar se quitan
 * esas copias si son idénticas a su fuente, y al leer se rellenan, así que las
 * pantallas ven la unidad igual. Aquí se mide cuánto pesa una unidad de 21
 * clases antes y después, y que la ida y vuelta no cambia la unidad.
 *
 * Ejecutar: node scripts/test-duplicados-unidad.mjs
 */
import { readFileSync } from "node:fs";
import {
  UMBRAL_SEGURO_DOCUMENTO,
  medirTamanoDocumento,
  fusionarComoFirestore,
  verificarTamanoDocumento,
  quitarDuplicadosUnidad,
  rellenarDuplicadosUnidad,
} from "../src/utils/tamanoDocumento.js";

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};
const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), "utf8");
const cuerpoDe = (src, inicio) => {
  const i = src.indexOf(inicio);
  if (i < 0) throw new Error(`no se encontró ${inicio}`);
  const j = src.indexOf("\nexport ", i + inicio.length);
  return src.slice(i, j < 0 ? undefined : j);
};
// JSON con las claves ordenadas: Firestore no conserva el orden de los mapas.
const canonico = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]]))
  : x));
const mismo = (a, b, msg) => { if (canonico(a) !== canonico(b)) throw new Error(msg); };
// Lo que devuelve Firestore: una copia sin referencias compartidas.
const idaYVuelta = (v) => JSON.parse(JSON.stringify(v));
const kb = (b) => `${(b / 1024).toFixed(1)} KB`;
const pesoUnidad = (u) => medirTamanoDocumento({ contenido: u });

const fixture = (nombre) => JSON.parse(leer(`scripts/fixtures/unidades/${nombre}.json`));
const FIXTURES = ["alimentacion-6-semanas", "escuela-4-semanas", "problemas-5-semanas", "rutinas-4-semanas"];

// Unidad sintética de 7 semanas / 21 clases: la de Alimentación (6 semanas,
// 18 clases) con una fase más de 3 clases, copia de las 3 últimas.
const unidad21 = () => {
  const u = fixture("alimentacion-6-semanas");
  const dias = u.fasesSemanales.flatMap((f) => f.dias || []);
  const ultima = u.fasesSemanales.at(-1);
  const nuevas = idaYVuelta(dias.slice(-3)).map((d, i) => ({ ...d, semana: 7, numeroGlobal: dias.length + i + 1, numeroEnSemana: i + 1 }));
  u.fasesSemanales.push({ ...idaYVuelta(ultima), numero: u.fasesSemanales.length + 1, dias: nuevas });
  return u;
};

console.log("\nUnidad de 21 clases: peso antes y después");

await check("la unidad sintética tiene 7 semanas y 21 clases", () => {
  const u = unidad21();
  const dias = u.fasesSemanales.flatMap((f) => f.dias || []);
  if (dias.length !== 21) throw new Error(`tiene ${dias.length} clases`);
  if (Math.max(...dias.map((d) => Number(d.semana) || 0)) !== 7) throw new Error("no llega a la semana 7");
});

await check("quitar las copias libera más de los 15 KB que le faltaron a la unidad real", () => {
  const u = unidad21();
  const antes = pesoUnidad(u);
  const despues = pesoUnidad(quitarDuplicadosUnidad(u));
  const ahorro = antes - despues;
  console.log(`      antes ${kb(antes)} · después ${kb(despues)} · ahorro ${kb(ahorro)}`);
  if (ahorro <= 15 * 1024) throw new Error(`solo ahorra ${kb(ahorro)}`);
});

await check("se quitan exactamente las cinco copias y queda la marca", () => {
  const guardada = quitarDuplicadosUnidad(unidad21());
  const m = guardada.matrizCurricularInterna;
  mismo(m.duplicadosOmitidos, ["competencias", "contenidosSeleccionadosPDF", "rutaCurricular", "arquitecturaCurricular", "progresionCurricular"], `marca: ${JSON.stringify(m.duplicadosOmitidos)}`);
  for (const campo of m.duplicadosOmitidos) if (campo in m) throw new Error(`${campo} sigue en la matriz`);
  for (const campo of ["contenidosMalla", "temaOficial", "indicadoresTrabajadosUnidad"]) {
    if (!(campo in m)) throw new Error(`se perdió ${campo}`);
  }
});

console.log("\nIda y vuelta: la unidad se lee igual que antes");

for (const nombre of FIXTURES) {
  await check(`${nombre}: guardar sin copias y leer devuelve la misma unidad`, () => {
    const original = fixture(nombre);
    const leida = rellenarDuplicadosUnidad(idaYVuelta(quitarDuplicadosUnidad(original)));
    mismo(leida, original, "la unidad leída no es igual a la original");
  });
}

await check("guardar no cambia el objeto que sigue en pantalla", () => {
  const u = unidad21();
  const copia = canonico(u);
  quitarDuplicadosUnidad(u);
  if (canonico(u) !== copia) throw new Error("quitarDuplicadosUnidad modificó la unidad");
});

await check("unidad ya guardada (sin marca): se lee tal cual", () => {
  const vieja = fixture("escuela-4-semanas");
  if (rellenarDuplicadosUnidad(vieja) !== vieja) throw new Error("tocó una unidad sin marca");
});

await check("una copia que ya no es igual a su fuente se guarda (no se pierde nada)", () => {
  const u = fixture("rutinas-4-semanas");
  u.matrizCurricularInterna.rutaCurricular = { ...u.matrizCurricularInterna.rutaCurricular, temas: ["Otro"] };
  const guardada = quitarDuplicadosUnidad(u);
  if (!("rutaCurricular" in guardada.matrizCurricularInterna)) throw new Error("quitó una ruta distinta");
  if (guardada.matrizCurricularInterna.duplicadosOmitidos.includes("rutaCurricular")) throw new Error("marcó una ruta distinta");
  mismo(rellenarDuplicadosUnidad(idaYVuelta(guardada)), u, "la ida y vuelta cambió la unidad");
});

await check("una arquitectura que ya no es igual a la de la especificación se guarda", () => {
  const u = fixture("problemas-5-semanas");
  u.especificacionCurricular = { ...u.especificacionCurricular, arquitecturaCurricular: { cambiada: true } };
  const guardada = quitarDuplicadosUnidad(u);
  if (!("arquitecturaCurricular" in guardada.matrizCurricularInterna)) throw new Error("quitó una arquitectura distinta");
  if ("progresionCurricular" in guardada.matrizCurricularInterna) throw new Error("no quitó la progresión idéntica");
  mismo(rellenarDuplicadosUnidad(idaYVuelta(guardada)), u, "la ida y vuelta cambió la unidad");
});

await check("Modo Aula sobre una unidad ya guardada con copias (merge): se lee bien", () => {
  const vieja = idaYVuelta(fixture("alimentacion-6-semanas"));
  const conGuia = { ...vieja, guiaMaestro: { fichas: [{ titulo: "Ficha 1" }] } };
  const final = fusionarComoFirestore({ contenido: vieja }, { contenido: quitarDuplicadosUnidad(conGuia) });
  mismo(rellenarDuplicadosUnidad(idaYVuelta(final.contenido)), conGuia, "la unidad con guía no se lee igual");
});

await check("unidad sin matriz curricular: no se toca", () => {
  const u = { metadatos: { titulo: "x" }, fasesSemanales: [] };
  if (quitarDuplicadosUnidad(u) !== u) throw new Error("tocó una unidad sin matriz");
  if (quitarDuplicadosUnidad(null) !== null) throw new Error("falla con null");
});

console.log("\nAviso cuando aun así no cabe");

await check("el error dice qué partes de la unidad pesan más", () => {
  const u = unidad21();
  u.fasesSemanales[0].relleno = "a".repeat(UMBRAL_SEGURO_DOCUMENTO);
  let error = null;
  try { verificarTamanoDocumento({ contenido: u }); } catch (e) { error = e; }
  if (!error) throw new Error("no lanzó");
  if (error.code !== "documento-demasiado-grande") throw new Error(`código ${error.code}`);
  if (!error.message.includes("Lo que más pesa: las clases (")) throw new Error(error.message);
  if (error.partes[0]?.campo !== "fasesSemanales") throw new Error(`primera parte: ${error.partes[0]?.campo}`);
  if (error.partes.length !== 3) throw new Error(`${error.partes.length} partes`);
});

console.log("\nEl guardado usa la unidad sin copias");

await check("guardarPlanificacionDetallada quita las copias del contenido que mide y escribe", () => {
  const cuerpo = cuerpoDe(leer("src/firebase.js"), "export const guardarPlanificacionDetallada");
  if (!cuerpo.includes("contenido: quitarDuplicadosUnidad(planificacion)")) throw new Error("no quita las copias");
});

await check("actualizarPlanificacionDetallada quita las copias del parche", () => {
  const cuerpo = cuerpoDe(leer("src/firebase.js"), "export const actualizarPlanificacionDetallada");
  if (!cuerpo.includes("quitarDuplicadosUnidad(patch.contenido)")) throw new Error("no quita las copias");
});

await check("obtenerPlanificacionesDetalladas rellena las copias al leer", () => {
  const cuerpo = cuerpoDe(leer("src/firebase.js"), "export const obtenerPlanificacionesDetalladas");
  if (!cuerpo.includes("rellenarDuplicadosUnidad(datos.contenido)")) throw new Error("no rellena");
});

console.log(`\nDuplicados de la unidad: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
