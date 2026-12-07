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
import { DATO_OMITIDO, contieneNombre, crearSeudonimos, limpiarTextoParaIA, ocultarDatosContacto, ocultarNombresEnTexto, reponerNombres } from "../src/utils/seudonimosIA.js";
import { construirPeticionInformeFamilia } from "../src/utils/informeFamiliaIA.js";
import { promptSugerirApoyo } from "../src/services/ai/ContextBuilder.js";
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

console.log("\nTeléfonos, cédulas y correos\n");

check("se cambian por «[dato omitido]»: teléfonos (con y sin código), cédulas (con y sin guiones) y correos", () => {
  for (const t of ["809-555-1234", "(829) 555 1234", "+1 849.555.1234", "8095551234", "555-1234", "001-1234567-8", "00112345678", "ana.perez@gmail.com", "tutor_1@centro.edu.do"]) {
    assert(ocultarDatosContacto(`x ${t} y`) === `x ${DATO_OMITIDO} y`, `${t} → ${ocultarDatosContacto(`x ${t} y`)}`);
  }
});
check("no toca notas, porcentajes, fechas ni grados", () => {
  const t = "Nota 85, asistencia 92%, el 2026-12-07, 2do A, C.F. 61,5, matrícula 2026-0012, 3 de 4";
  assert(ocultarDatosContacto(t) === t, ocultarDatosContacto(t));
});

console.log("\nLas 5 rutas: ni nombres de la lista ni datos de contacto, tampoco en el texto libre\n");

// Lo que nunca debe salir: los nombres (y cada nombre de pila o apellido) y los datos de contacto.
const LIBRE = "Llamar a la madre de Andrea al 809-555-1234 o (829) 555 1234, cédula 001-1234567-8, correo madre.andrea@gmail.com; se sienta con josé y con MARÍA núñez. Tel. 555-1234, 00112345678.";
const sinDatos = (prompt, ruta) => {
  assert(!contieneNombre(prompt, NOMBRES), `${ruta}: sale un nombre completo:\n${prompt}`);
  for (const palabra of ["andrea", "perez", "pérez", "gomez", "gómez", "jose", "josé", "ramirez", "ramírez", "maria", "maría", "nunez", "núñez", "carla", "pedro", "luis", "andres", "andrés", "peña"]) {
    assert(!new RegExp(`(^|[^\\p{L}])${palabra}([^\\p{L}]|$)`, "iu").test(prompt), `${ruta}: sale «${palabra}»:\n${prompt}`);
  }
  assert(!/@/.test(prompt), `${ruta}: sale un correo`);
  assert(!/\d{3}[\s.-]?\d{3,7}[\s.-]?\d{1,4}/.test(prompt.replace(/\b\d{4}-\d{2}-\d{2}\b/g, "")), `${ruta}: sale un número largo (teléfono o cédula):\n${prompt}`);
  assert(prompt.includes(DATO_OMITIDO), `${ruta}: no se ve la marca ${DATO_OMITIDO}`);
};
const listaCurso = cursos[0].estudiantesDetalle.map(({ id, nombre }) => ({ id, nombre }));

check("1. Reportes (con la solicitud del docente)", () => {
  const { prompt } = construirPeticionReportes({ cursos, accion: { titulo: "Reporte" }, solicitud: LIBRE });
  sinDatos(prompt, "Reportes");
});
check("2. Mi Registro «Sugerir apoyo» (observaciones libres de cada estudiante)", () => {
  const { prompt, seudonimos } = promptSugerirApoyo({
    area: "Inglés", grado: "2do A", docente: "César Báez",
    estudiantesCurso: listaCurso,
    estudiantesEnRiesgo: [
      { id: "e1", nombre: "Andrea Pérez Gómez", cf: 55, asistencia: 80, competenciasDebiles: ["C1"], observacion: LIBRE },
      { id: "e4", nombre: "Luis Andrés Peña", cf: null, observacion: "Cel 809 555 1234" },
    ],
  });
  sinDatos(prompt, "Registro");
  assert(/- Estudiante 1: CF 55/.test(prompt) && /- Estudiante 2: sin calificaciones registradas/.test(prompt), prompt);
  assert(reponerNombres("Estudiante 1 y Estudiante 2", seudonimos) === "Andrea Pérez Gómez y Luis Andrés Peña", "no se reponen");
});
check("3. Estudiantes, panel IA (más la solicitud del docente, que la página limpia)", () => {
  const ctx = promptSugerirApoyo({
    area: "Inglés", grado: "2do A", estudiantesCurso: listaCurso,
    estudiantesEnRiesgo: [{ id: "e2", nombre: "José Ramírez", cf: 92, observacion: "Nivel de riesgo: bajo" }],
  });
  const prompt = `${ctx.prompt}\n\nSolicitud específica del docente:\n${limpiarTextoParaIA(LIBRE, ctx.seudonimos)}`;
  sinDatos(prompt, "Estudiantes");
  const pagina = fuente("pages/EstudiantesPage.jsx");
  assert(/Solicitud específica del docente:\\n\$\{limpiarTextoParaIA\(solicitud, ctx\.seudonimos\)\}/.test(pagina), "la página no limpia la solicitud");
});
check("4. Detalle del curso «Sugerir apoyo»", () => {
  const { prompt } = promptSugerirApoyo({
    area: "Inglés", grado: "Secundaria", estudiantesCurso: listaCurso,
    estudiantesEnRiesgo: [{ id: "e1", nombre: "Andrea Pérez Gómez", cf: 55, observacion: LIBRE }],
  });
  sinDatos(prompt, "Detalle del curso");
});
check("5. Ficha «Redactar con IA» (informe a la familia con anotaciones libres)", () => {
  const texto = [
    "Informe para la familia de Andrea Pérez Gómez · 2do A · Inglés · 7 de diciembre de 2026",
    "", "## Logros", "- Comprensión oral: 18/25 (72%)",
    "", "## Observaciones del docente", `- 2026-12-01: ${LIBRE} Acuerdo: llamar a Pedro Sánchez (tutor) al 849-555-0000.`,
  ].join("\n");
  const { prompt, seudonimos } = construirPeticionInformeFamilia({ texto, estudiante: { id: "e1", nombre: "Andrea Pérez Gómez" }, companeros: [...listaCurso.slice(1), { id: "e6", nombre: "Pedro Sánchez" }] });
  sinDatos(prompt, "Ficha");
  assert(/Informe para la familia de Estudiante 1/.test(prompt) && /18\/25 \(72%\)/.test(prompt) && /2026-12-01/.test(prompt), prompt);
  assert(reponerNombres("Querida familia de Estudiante 1:", seudonimos) === "Querida familia de Andrea Pérez Gómez:", "no se repone");
});
check("las 4 pantallas reponen los nombres sobre el texto acumulado", () => {
  for (const [ruta, estado, seud] of [
    ["pages/RegistroCalificacionesPage.jsx", "setIaTexto", "ctx.seudonimos"],
    ["pages/EstudiantesPage.jsx", "setPanelIaTexto", "ctx.seudonimos"],
    ["components/DetalleCurso.jsx", "setIaApoyoTexto", "ctx.seudonimos"],
    ["pages/EstudianteDetallePage.jsx", "setInformeIa", "peticion.seudonimos"],
  ]) {
    const t = fuente(ruta);
    assert(new RegExp(`recibidoIa \\+= chunk;\\s*\\n\\s*${estado}\\(reponerNombres\\(recibidoIa, ${seud.replace(".", "\\.")}\\)\\)`).test(t), `${ruta} no repone`);
    assert(!new RegExp(`${estado}\\(\\(prev\\) => prev \\+ chunk\\)`).test(t), `${ruta} sigue pegando el texto crudo`);
  }
  const ficha = fuente("pages/EstudianteDetallePage.jsx");
  assert(/prompt:\s+peticion\.prompt,/.test(ficha) && !/\$\{textoPlantilla\}/.test(ficha), "la ficha manda textoPlantilla tal cual");
});
check("la línea de aviso está junto a cada botón que manda datos de estudiantes", () => {
  const esperados = { "pages/ReportesPage.jsx": 1, "pages/RegistroCalificacionesPage.jsx": 1, "pages/EstudiantesPage.jsx": 3, "components/DetalleCurso.jsx": 1, "pages/EstudianteDetallePage.jsx": 1 };
  for (const [ruta, n] of Object.entries(esperados)) {
    const usos = (fuente(ruta).match(/<AvisoSeudonimos \/>/g) || []).length;
    assert(usos === n, `${ruta}: ${usos} en vez de ${n}`);
  }
  assert(/Se enviará con seudónimos\. Revisa que tus notas no incluyan otros datos personales/.test(fuente("components/AvisoSeudonimos.jsx")), "texto");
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
