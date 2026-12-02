/**
 * Bloques de competencias del Registro de Grado (MINERD, Nivel Secundario).
 * El registro oficial (1ro y 2do, hojas de calificaciones de las 9 asignaturas;
 * «Valoración de las competencias específicas») califica en CUATRO columnas, no
 * en siete: la Comunicativa va sola y las demás van unidas de dos en dos.
 * El bloque sale de la competencia fundamental que declara la malla, nunca de la
 * posición. Si una competencia no se reconoce, no se agrupa nada y se dice. PURO.
 *
 * Verificación: scripts/test-bloques-competencia.mjs
 */
import { COMP_BLOQUES_MAP, COMP_DESCRIPCIONES } from "../constants/registroCodigos.js";
import { MINIMO_APROBATORIO, limpiarFlotante, notaFinalPeriodo } from "./resumenCalificaciones.js";

// Orden de las columnas impresas. `numeros` = número de la CE (CE-LEI4, CE-LEI7…)
const BLOQUES_REGISTRO = [[1], [2, 3], [4, 7], [5, 6]];

const limpio = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

const FUNDAMENTALES = [
  [1, /comunicativ/],
  [2, /pensamiento/],
  [3, /resolucion de problemas/],
  [4, /etica|ciudadan/],
  [5, /cientific|tecnologic/],
  [6, /ambiental|salud/],
  [7, /desarrollo personal|espiritual/],
];

// Prefijos impresos en el registro oficial, por asignatura
const PREFIJOS = {
  "lengua espanola": "CE-LE", "ingles": "CE-LEI", "frances": "CE-LEF",
  "matematica": "CE-MAT", "matematicas": "CE-MAT", "ciencias sociales": "CE-CS",
  "ciencias de la naturaleza": "CE-CN", "ciencias naturales": "CE-CN",
  "educacion artistica": "CE-EA", "educacion fisica": "CE-EF",
  "formacion integral humana y religiosa": "CE-FIHR",
};

const esSecundaria = (nivel) => /secundari/.test(limpio(nivel));

/** Número oficial (1-7) de la competencia; null si no se puede saber. */
export const numeroDeCompetencia = (comp = {}) => {
  const fundamental = limpio(comp.competenciaFundamental || comp.fundamental);
  if (fundamental) {
    const numeros = FUNDAMENTALES.filter(([, patron]) => patron.test(fundamental)).map(([n]) => n);
    return numeros.length === 1 ? numeros[0] : null;
  }
  const codigo = String(comp.id || comp.codigo || "").match(/^CE-[A-Z]+\s*([1-7])$/);
  return codigo ? Number(codigo[1]) : null;
};

const separada = (comp, i) => ({
  id: comp.id || `CE-${i + 1}`,
  codigos: [{ codigo: comp.id || `CE-${i + 1}`, nombre: comp.nombre || comp.descripcion || COMP_DESCRIPCIONES[comp.id] || "" }],
  nombre: comp.nombre || comp.descripcion || "",
  indicadoresLogro: comp.indicadoresLogro || [],
  indices: [i],
});

/**
 * Columnas de calificación del Registro.
 * @returns {{ columnas: object[], agrupadas: boolean, motivo: string }}
 *   columna = { id, codigos: [{ codigo, nombre }], nombre, indicadoresLogro, indices }
 *   (`indices` = posiciones de sus competencias en la lista recibida).
 */
export const columnasDelRegistro = (competencias = [], { nivel = "", area = "" } = {}) => {
  const sueltas = competencias.map(separada);
  if (!esSecundaria(nivel)) return { columnas: sueltas, agrupadas: false, motivo: "" };
  const numeros = competencias.map(numeroDeCompetencia);
  const sinNumero = competencias.map((c, i) => c.id || `C${i + 1}`).filter((_, i) => numeros[i] === null);
  if (!competencias.length || sinNumero.length) {
    return { columnas: sueltas, agrupadas: false, motivo: sinNumero.length ? `no se reconoce la competencia fundamental de ${sinNumero.join(", ")}` : "" };
  }
  const prefijo = PREFIJOS[limpio(area)] || "";
  const columnas = BLOQUES_REGISTRO.map((bloque) => {
    const indices = competencias.map((_, i) => i).filter((i) => bloque.includes(numeros[i]))
      .sort((a, b) => numeros[a] - numeros[b]);
    if (!indices.length) return null;
    let codigos = indices.map((i) => {
      const comp = competencias[i];
      return {
        codigo: prefijo ? `${prefijo}${numeros[i]}` : (comp.id || `C${numeros[i]}`),
        nombre: comp.nombre || comp.descripcion || COMP_DESCRIPCIONES[comp.id] || "",
      };
    });
    // Tabla de respaldo de Inglés (sin malla): trae solo la primera del bloque
    const respaldo = COMP_BLOQUES_MAP[competencias[indices[0]].id];
    if (codigos.length === 1 && respaldo) codigos = respaldo.map((c) => ({ codigo: c, nombre: COMP_DESCRIPCIONES[c] || c }));
    return {
      id: codigos.map((c) => c.codigo).join(" / "),
      codigos,
      nombre: codigos.map((c) => `${c.codigo}- ${c.nombre}`).join(" "),
      indicadoresLogro: indices.flatMap((i) => competencias[i].indicadoresLogro || []),
      indices,
    };
  });
  // Faltan competencias de un bloque entero: no se inventan columnas vacías
  if (columnas.some((c) => !c)) return { columnas: sueltas, agrupadas: false, motivo: "la malla no trae los cuatro bloques de competencias" };
  return { columnas, agrupadas: true, motivo: "" };
};

// ─── Notas guardadas con una columna por competencia ─────────────────────────

const lleno = (v) => v !== "" && v !== null && v !== undefined;
const conNota = (celda) => lleno(celda?.p) || lleno(celda?.rp);
// Promedio EXACTO: antes se redondeaba a entero y borraba los decimales del bloque
// (Art. 49-50: se redondea una sola vez, en la C.F.). Hoy la unión es solo vista
// (registroVista.js): no cambia lo ya guardado.
const media = (lista) => limpiarFlotante(lista.reduce((a, b) => a + b, 0) / lista.length);

/**
 * Une las celdas de un bloque en un período. Una sola con nota: queda igual. Dos:
 * promedio, y `separadas` conserva lo que había. Con alguna puesta a mano, la unión
 * cuenta como puesta a mano (regla 12: el cálculo no la pisa).
 */
export const unirCeldas = (celdas) => {
  const llenas = celdas.filter(({ celda }) => conNota(celda));
  if (!llenas.length) return { p: "", rp: "" };
  if (llenas.length === 1) return llenas[0].celda;
  const todas = llenas.map(({ celda }) => celda);
  const aMano = todas.filter((c) => c.ajusteManual || c.fuente !== "instrumentos");
  const p = media(todas.map((c) => Number(c.p) || 0));
  const final = media(todas.map(notaFinalPeriodo));
  const unida = {
    // Con P del bloque ≥ 70 la RP no cuenta: la recuperación ya ganada va en P
    p: p >= MINIMO_APROBATORIO ? final : p,
    rp: p < MINIMO_APROBATORIO && todas.some((c) => lleno(c.rp)) ? final : "",
    separadas: llenas.map(({ celda, indice }) => ({
      competencia: indice + 1, p: celda.p ?? "", rp: celda.rp ?? "", ajusteManual: Boolean(celda.ajusteManual),
    })),
  };
  if (aMano.length) return { ...unida, ajusteManual: true };
  const origen = todas.find((c) => c.origenCelda)?.origenCelda;
  return { ...unida, fuente: "instrumentos", ajusteManual: false, ...(origen ? { origenCelda: origen } : {}) };
};

/**
 * Notas de UN estudiante en los bloques del registro. Las guardadas con una columna
 * por competencia se unen una sola vez (marca `enBloques`); las demás no cambian.
 */
export const notasEnBloques = (notas, { columnas = [], agrupadas = false } = {}) => {
  if (!agrupadas || !notas || notas.enBloques) return notas;
  const guardadas = notas.competencias || [];
  // Cuatro o menos pueden venir ya por bloque (tabla de respaldo) o recortadas de
  // siete; si alguna celda la calculó F7 (malla), eran columnas por competencia.
  const porCompetencia = guardadas.length > columnas.length
    || guardadas.some((c) => (c?.periodos || []).some((per) => per?.origenCelda === "indicadores"));
  if (!porCompetencia) return { ...notas, enBloques: true };
  // Sin malla todavía (respaldo de 4), el orden guardado es el oficial: 1 a 7
  const deMalla = columnas.reduce((n, c) => n + c.indices.length, 0) > columnas.length;
  const grupos = deMalla ? columnas.map((c) => c.indices) : BLOQUES_REGISTRO.map((b) => b.map((n) => n - 1));
  return {
    ...notas,
    enBloques: true,
    competencias: grupos.map((indices) => ({
      ...(guardadas[indices[0]] || {}),
      periodos: Array.from({ length: 4 }, (_, pi) => unirCeldas(
        indices.map((indice) => ({ indice, celda: guardadas[indice]?.periodos?.[pi] })),
      )),
    })),
  };
};

/** Notas listas para escribir en ellas: nuevas o viejas, siempre con su marca. */
export const notasDelRegistro = (notas, registro) =>
  (registro?.agrupadas ? notasEnBloques(notas || { enBloques: true, competencias: [], ceCompletiva: "", ceExtraordinaria: "" }, registro) : notas);
