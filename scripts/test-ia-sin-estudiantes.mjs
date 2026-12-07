/**
 * Aviso de privacidad de la beta: «los datos de estudiantes quedan excluidos de las
 * solicitudes a servicios de IA».
 *
 * Ejecutar:  node scripts/test-ia-sin-estudiantes.mjs
 *
 * Cubre: los seudónimos («Estudiante N») y cómo se reponen los nombres en la respuesta
 * (también si el streaming corta un seudónimo), la petición de Reportes (ningún nombre,
 * ni siquiera si el docente lo escribe en su solicitud) y que la lectura de fotos de
 * listas esté apagada. NO cubre la pantalla montada.
 */
import { readFileSync } from "node:fs";
import { construirPeticionReportes } from "../src/utils/reportesIA.js";
import { contieneNombre, crearSeudonimos, ocultarNombresEnTexto, reponerNombres } from "../src/utils/seudonimosIA.js";
import { LECTURA_FOTO_LISTA } from "../src/config/funcionesBeta.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

const cursos = [
  { nombre: "2do A", area: "Inglés", promedio: 74, estudiantes: 4, estudiantesDetalle: [
    { id: "e1", nombre: "Andrea Pérez Gómez", promedio: 55 },
    { id: "e2", nombre: "José Ramírez", promedio: 92 },
    { id: "e3", nombre: "María Núñez", promedio: 81 },
    { id: "e4", nombre: "Luis Andrés Peña", promedio: null },
  ] },
  { nombre: "2do B", area: "Inglés", promedio: 68, estudiantes: 2, estudiantesDetalle: [
    { id: "e5", nombre: "Carla Díaz", promedio: 60 },
    { id: "e6", nombre: "Pedro Sánchez", promedio: 95 },
  ] },
];
const NOMBRES = cursos.flatMap((c) => c.estudiantesDetalle.map((e) => e.nombre));

console.log("\nSeudónimos\n");

check("cada estudiante recibe un seudónimo estable, en orden de aparición", () => {
  const s = crearSeudonimos([...cursos[0].estudiantesDetalle, cursos[0].estudiantesDetalle[0]]);
  assert(s.seudonimoDe({ id: "e1" }) === "Estudiante 1" && s.seudonimoDe({ id: "e4" }) === "Estudiante 4", "orden");
  assert(s.nombres.size === 4 && s.nombres.get("Estudiante 2") === "José Ramírez", "repetido o mal mapeado");
});
check("el texto del docente se limpia: nombre completo, palabras sueltas propias, sin tildes ni mayúsculas", () => {
  const s = crearSeudonimos(cursos.flatMap((c) => c.estudiantesDetalle));
  const t = ocultarNombresEnTexto("Informe de andrea perez gomez, de José y de MARIA. ¿Qué hago con Peña?", s);
  assert(!contieneNombre(t, NOMBRES) && !/andrea|jos[eé]|mar[ií]a|pe[ñn]a/i.test(t), t);
  assert(/Estudiante 1/.test(t) && /Estudiante 2/.test(t) && /Estudiante 3/.test(t) && /Estudiante 4/.test(t), t);
});
check("una palabra que comparten dos estudiantes no se asigna a ninguno (no se adivina), pero el nombre completo sí", () => {
  const s = crearSeudonimos([{ id: "a", nombre: "Ana Torres" }, { id: "b", nombre: "Ana Ruiz" }]);
  const t = ocultarNombresEnTexto("Ana Torres y Ana Ruiz; y Ana a secas.", s);
  assert(t.startsWith("Estudiante 1 y Estudiante 2;"), t);
});
check("los nombres se reponen en la respuesta, sin tocar otros números", () => {
  const s = crearSeudonimos(cursos[0].estudiantesDetalle);
  const r = reponerNombres("Estudiante 1 necesita apoyo; estudiante 2 destaca. Estudiante 9 no existe. Página 1.", s);
  assert(r === "Andrea Pérez Gómez necesita apoyo; José Ramírez destaca. Estudiante 9 no existe. Página 1.", r);
});
check("«Estudiante 1» no se confunde con «Estudiante 12»", () => {
  const muchos = Array.from({ length: 12 }, (_, i) => ({ id: `x${i + 1}`, nombre: `Nombre${i + 1} Apellido` }));
  const s = crearSeudonimos(muchos);
  assert(reponerNombres("Estudiante 12 y Estudiante 1", s) === "Nombre12 Apellido y Nombre1 Apellido", reponerNombres("Estudiante 12 y Estudiante 1", s));
});
check("streaming: aunque un trozo corte el seudónimo, el texto acumulado sale con el nombre", () => {
  const s = crearSeudonimos(cursos[0].estudiantesDetalle);
  const trozos = ["Hallazgos: Estud", "iante ", "1 tiene 55. Estudiante", " 2 tiene 92."];
  let recibido = ""; let pantalla = "";
  for (const t of trozos) { recibido += t; pantalla = reponerNombres(recibido, s); }
  assert(pantalla === "Hallazgos: Andrea Pérez Gómez tiene 55. José Ramírez tiene 92.", pantalla);
});

console.log("\nReportes: la petición a la IA\n");

check("ninguna petición contiene un nombre de estudiante (ni el de la solicitud del docente)", () => {
  const solicitudes = [
    "Reporte del grupo",
    "Plan de apoyo para Andrea Pérez Gómez y José Ramírez",
    "¿cómo va maria nuñez? y carla",
  ];
  for (const solicitud of solicitudes) {
    const { prompt } = construirPeticionReportes({ cursos, accion: { titulo: "Reporte" }, solicitud });
    assert(!contieneNombre(prompt, NOMBRES), `sale un nombre en:\n${prompt}`);
    for (const palabra of ["andrea", "jose", "josé", "maria", "maría", "carla", "pedro", "sanchez", "sánchez", "ramirez", "ramírez"]) {
      assert(!new RegExp(`\\b${palabra}\\b`, "i").test(prompt), `sale «${palabra}» en:\n${prompt}`);
    }
  }
});
check("la petición conserva lo útil: curso, área, promedios y quién está en riesgo o destaca (con seudónimo)", () => {
  const { prompt, seudonimos } = construirPeticionReportes({ cursos, solicitud: "x" });
  assert(/Curso: 2do A/.test(prompt) && /Área: Inglés/.test(prompt) && /Promedio: 74/.test(prompt), prompt);
  assert(/En riesgo: Estudiante 1 \(55\)/.test(prompt) && /Destacados: Estudiante 2 \(92\)/.test(prompt), prompt);
  assert(/En riesgo: Estudiante 5 \(60\)/.test(prompt) && /Destacados: Estudiante 6 \(95\)/.test(prompt), prompt);
  assert(seudonimos.nombres.get("Estudiante 5") === "Carla Díaz", "seudónimos entre cursos");
});
check("la página de Reportes manda la petición con seudónimos y repone sobre el texto acumulado", () => {
  const t = fuente("pages/ReportesPage.jsx");
  assert(/construirPeticionReportes\(\{ cursos: cursosFiltrados, accion, solicitud \}\)/.test(t), "no usa construirPeticionReportes");
  const i = t.indexOf("await AIService.generate({");
  const llamada = t.slice(i, t.indexOf("});", i));
  assert(/\n\s+prompt,\n/.test(llamada) && !/nombre/.test(llamada), `la llamada arma su propio prompt:\n${llamada}`);
  assert(/recibido \+= chunk;\s*\n\s*setReporteTexto\(reponerNombres\(recibido, seudonimos\)\)/.test(t), "no repone sobre el acumulado");
  const generar = t.slice(t.indexOf("const generarReporteIA = async"), t.indexOf("const guardarReporteActual"));
  assert(generar.length > 100 && !/\.nombre\b/.test(generar.replace(/curso\.nombre/g, "")), "la función que llama a la IA usa nombres");
});

console.log("\nLectura de fotos de listas\n");

check("apagada durante la beta (funcionesBeta.js)", () => {
  assert(LECTURA_FOTO_LISTA === false, `LECTURA_FOTO_LISTA = ${LECTURA_FOTO_LISTA}`);
});
check("ni la pestaña «Foto con IA» ni el lector se pintan, y el lector no manda nada aunque se monte", () => {
  const est = fuente("pages/EstudiantesPage.jsx");
  assert(/\{LECTURA_FOTO_LISTA && \(\s*<button[^]*?Foto con IA/.test(est), "pestaña de Estudiantes");
  assert(/\{LECTURA_FOTO_LISTA && <LectorFotoLista /.test(est), "lector en Estudiantes");
  const cur = fuente("components/Cursos.jsx");
  assert(/LECTURA_FOTO_LISTA \? \(<>\s*<LectorFotoLista /.test(cur), "lector en Cursos");
  const lector = fuente("components/LectorFotoLista.jsx");
  const iGuarda = lector.indexOf("if (!LECTURA_FOTO_LISTA)");
  assert(iGuarda > 0 && iGuarda < lector.indexOf("AIService.generate("), "el lector llama a la IA sin mirar el interruptor");
});

console.log(`\nIA sin datos de estudiantes: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
