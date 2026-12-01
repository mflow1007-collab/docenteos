/**
 * Mi Registro: abrir no escribe nada. Lo guardado va por competencia; los bloques
 * del registro oficial son solo presentación (src/utils/registroVista.js).
 *
 * Ejecutar:  node scripts/test-registro-abrir.mjs
 *
 * Lo que NO cubre: la página de React montada (el proyecto no tiene jsdom). Que
 * la página no dispare el guardado al abrir se comprueba aquí leyendo su código
 * (las tres vías de escritura exigen un cambio del docente) y, de verdad, en la
 * vista previa contra Firestore (curso de laboratorio, comparación byte a byte).
 */
import { readFileSync } from "node:fs";
import { columnasDelRegistro } from "../src/utils/bloquesCompetencia.js";
import { aceptarCalculo, editarCelda, notasCalculadas, notasPorCompetencia, vistaEnColumnas } from "../src/utils/registroVista.js";
import { calcularResumenEstudiante, normalizarNotasCompetencias } from "../src/utils/resumenCalificaciones.js";
import { cfDelRegistro } from "../src/services/informesSeguimiento.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igual = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`); };
const congelar = (o) => { if (o && typeof o === "object") { Object.values(o).forEach(congelar); Object.freeze(o); } return o; };

const DIR = new URL("../src/data/curriculo/mallas/", import.meta.url);
const malla = JSON.parse(readFileSync(new URL("malla_ingles_2do_secundaria_2023.json", DIR)));
const competencias = (malla.payload || malla).competencias;
const registro = columnasDelRegistro(competencias, { nivel: "Secundaria", area: "Inglés" });
const vacio = () => ({ p: "", rp: "" });
const notas7 = (celdas) => ({
  competencias: Array.from({ length: 7 }, (_, ci) => ({ periodos: Array.from({ length: 4 }, (_, pi) => celdas[`${ci + 1}|${pi + 1}`] || vacio()) })),
  ceCompletiva: "", ceExtraordinaria: "",
});
const bloque23 = registro.columnas.findIndex((c) => c.id === "CE-LEI2 / CE-LEI3");

console.log("\nMi Registro: abrir no escribe; bloques solo en pantalla\n");

check("abrir (calcular la vista y la C.F. en memoria) no cambia lo guardado: byte a byte", () => {
  const guardado = { notasEstudiantes: { e1: notas7({ "3|1": { p: 80, rp: "", ajusteManual: true } }), e2: notas7({ "1|1": { p: 90, rp: "" } }) }, asistencia: [{ id: "e1" }], updatedAt: "2026-11-01T00:00:00.000Z" };
  const antes = JSON.stringify(guardado);
  congelar(guardado);
  for (const notas of Object.values(guardado.notasEstudiantes)) {
    vistaEnColumnas(notasCalculadas(notas, { registro, celdas: { "1|0": 75 } }), registro);
  }
  igual(JSON.stringify(guardado), antes, "el documento leído cambió");
});

check("las vías de escritura de la página exigen un cambio del docente (autoguardado, borrador, salida)", () => {
  const src = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  // 2026-12-01: además exige lectura «ok» del registro (puedeEscribirRegistro)
  if (!/const guardarBorradorLocal = useCallback\(\(\) => \{\n(\s*\/\/[^\n]*\n)?\s+if \(!cursoId \|\| !cambioDocente( \|\| !puedeEscribirRegistro)?\) return;/.test(src)) throw new Error("el borrador local no exige cambio");
  // Cada efecto: desde «useEffect(» hasta su lista de dependencias
  const efectos = src.split("useEffect(").slice(1).map((e) => e.slice(0, e.indexOf("\n  }, ["))).filter((e) => e.includes("guardarRegistroCalificaciones(") || e.includes('addEventListener("beforeunload"'));
  if (efectos.length !== 2) throw new Error(`se esperaban 2 efectos que escriben, hay ${efectos.length}`);
  for (const e of efectos) if (!/!cambioDocente( \|\| !puedeEscribirRegistro)?\) return;/.test(e.slice(0, 200))) throw new Error("un efecto escribe sin cambio del docente");
  // El recálculo de la C.F. es un useMemo: al abrir no toca el estado
  if (/useEffect\([^]*?recalcularCFDesdeIndicadores\(\)/.test(src)) throw new Error("la C.F. se recalcula sola al abrir");
  if (/notasEnBloques|notasDelRegistro/.test(src)) throw new Error("la página vuelve a convertir lo guardado a bloques");
});

check("lo guardado sigue por competencia; la vista une en bloques (una nota: tal cual)", () => {
  const n = notas7({ "3|1": { p: 80, rp: "" } });
  const vista = vistaEnColumnas(n, registro);
  igual(vista.competencias.length, 4, "4 columnas en pantalla");
  igual(vista.competencias[bloque23].periodos[0].p, 80, "el bloque 2+3 muestra la nota de CE-3");
  igual(notasCalculadas(n, { registro, celdas: {} }).competencias.length, 7, "se guardaría con 7 competencias");
});

check("escribir en la celda de un bloque va a sus dos competencias, como ajuste manual", () => {
  const n = editarCelda(notas7({ "3|1": { p: 80, rp: "" } }), { registro, columna: bloque23, periodo: 0, campo: "p", valor: 72 });
  const [i2, i3] = registro.columnas[bloque23].indices;
  igual([n.competencias[i2].periodos[0].p, n.competencias[i3].periodos[0].p], [72, 72], "las dos competencias");
  igual([n.competencias[i2].periodos[0].ajusteManual, n.competencias[i3].periodos[0].ajusteManual], [true, true], "a mano");
  igual(vistaEnColumnas(n, registro).competencias[bloque23].periodos[0].p, 72, "el bloque muestra lo escrito");
});

check("regla 12: tras escribir 80 en el bloque, un cálculo nuevo de CE-2 no lo cambia (sale ⚠️)", () => {
  const [i2] = registro.columnas[bloque23].indices;
  const escrito = editarCelda(notas7({ "3|1": { p: 80, rp: "" } }), { registro, columna: bloque23, periodo: 0, campo: "p", valor: 80 });
  const calculado = notasCalculadas(escrito, { registro, celdas: { [`${i2}|0`]: 60 } });
  const celda = vistaEnColumnas(calculado, registro).competencias[bloque23].periodos[0];
  igual(celda.p, 80, "el bloque sigue en 80");
  igual([celda.desactualizado, celda.valorCalculado], [true, 70], "⚠️ con el cálculo (60 y 80 → 70)");
  const aceptado = aceptarCalculo(calculado, { registro, columna: bloque23, periodo: 0 });
  igual(vistaEnColumnas(aceptado, registro).competencias[bloque23].periodos[0].p, 70, "al aceptarlo, el bloque toma el cálculo");
});

check("sin nada escrito a mano, la C.F. desde los indicadores entra en su competencia y en su bloque", () => {
  const [, i3] = registro.columnas[bloque23].indices;
  const calculado = notasCalculadas(null, { registro, celdas: { [`${i3}|1`]: 88 } });
  igual(calculado.competencias[i3].periodos[1].p, 88, "CE-3 P2");
  igual(vistaEnColumnas(calculado, registro).competencias[bloque23].periodos[1].p, 88, "bloque 2+3 P2");
});

check("un registro ya convertido a bloques (enBloques) se separa en memoria", () => {
  const [i2, i3] = registro.columnas[bloque23].indices;
  const convertido = { enBloques: true, ceCompletiva: "", competencias: registro.columnas.map((_, bi) => ({ periodos: [
    bi === bloque23 ? { p: 75, rp: "", separadas: [{ competencia: i2 + 1, p: 70, rp: "", ajusteManual: true }, { competencia: i3 + 1, p: 80, rp: "", ajusteManual: false }] } : vacio(),
    bi === 0 ? { p: 90, rp: "" } : vacio(), vacio(), vacio()] })) };
  const sep = notasPorCompetencia(convertido, registro);
  igual([sep.competencias[i2].periodos[0].p, sep.competencias[i3].periodos[0].p], [70, 80], "con separadas, cada una lo suyo");
  igual(sep.competencias[registro.columnas[0].indices[0]].periodos[1].p, 90, "una sola competencia: su nota");
  igual("enBloques" in sep, false, "sin la marca");
});

check("Mi Registro, el informe a la familia y las tarjetas: la misma C.F. (cfDelRegistro = vista en bloques)", () => {
  const guardadas = notas7({ "1|1": { p: 90, rp: "" }, "2|1": { p: 60, rp: "" }, "3|1": { p: 80, rp: "" }, "4|1": { p: 70, rp: "" }, "5|1": { p: 75, rp: "" } });
  const enPagina = calcularResumenEstudiante(normalizarNotasCompetencias(vistaEnColumnas(notasCalculadas(guardadas, { registro, celdas: {} }), registro), 4)).cf;
  const cf = cfDelRegistro({ registroCalificaciones: { notasEstudiantes: { e1: guardadas } }, ids: ["e1"], indicadores: { competencias, aspectos: [], instrumentos: [], resultados: [], notas: [], nivel: "Secundaria", area: "Inglés" } });
  igual(cf.cf, enPagina, "misma C.F.");
  // 7 columnas promediadas por igual (lo que hacían las tarjetas) da otro número
  const sieteColumnas = Math.round((90 + 60 + 80 + 70 + 75) / 5);
  if (sieteColumnas === enPagina) throw new Error("el caso no distingue 7 columnas de 4 bloques");
});

console.log(`\nRegistro al abrir: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
