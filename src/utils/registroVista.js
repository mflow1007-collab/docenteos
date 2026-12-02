/**
 * Mi Registro › Calificaciones: lo GUARDADO va siempre por competencia de la malla;
 * los bloques del registro oficial (1 | 2+3 | 4+7 | 5+6) son solo presentación.
 * Abrir y calcular no cambia lo guardado: la C.F. desde los indicadores se calcula
 * en memoria y se guarda solo con un cambio real del docente. PURO.
 *
 * Verificación: scripts/test-registro-abrir.mjs
 */
import { unirCeldas } from "./bloquesCompetencia.js";
import { aplicarCeldasIndicadores, normalizarNotasCompetencias, notasConCalculoAceptado } from "./resumenCalificaciones.js";

const cantidadDe = (registro) => Math.max(1, (registro?.columnas || []).reduce((n, c) => n + (c.indices?.length || 1), 0));

/**
 * Notas de un estudiante por competencia. Las que un registro anterior guardó ya
 * unidas en bloques (`enBloques`) se separan en memoria: con `separadas`, cada
 * competencia recupera lo suyo; sin ellas, la nota del bloque va a todas sus
 * competencias (misma regla que escribir en la celda del bloque).
 */
export const notasPorCompetencia = (notas, registro) => {
  if (!notas) return notas;
  if (!notas.enBloques || !registro?.agrupadas) return notas;
  const competencias = Array.from({ length: cantidadDe(registro) }, () => ({ periodos: Array.from({ length: 4 }, () => ({ p: "", rp: "" })) }));
  registro.columnas.forEach((columna, bi) => {
    const bloque = notas.competencias?.[bi] || {};
    (bloque.periodos || []).forEach((celda, pi) => {
      if (!celda) return;
      const { separadas, ...resto } = celda;
      if (Array.isArray(separadas) && separadas.length) {
        for (const s of separadas) {
          const ci = Number(s.competencia) - 1;
          if (!competencias[ci]) continue;
          competencias[ci].periodos[pi] = { p: s.p ?? "", rp: s.rp ?? "", ...(s.ajusteManual ? { ajusteManual: true } : {}) };
        }
      } else {
        for (const ci of columna.indices) competencias[ci].periodos[pi] = { ...resto };
      }
    });
  });
  const sinMarca = { ...notas, competencias };
  delete sinMarca.enBloques;
  return sinMarca;
};

/**
 * Estado del cálculo de la C.F. desde los indicadores: «cargando», «error» o
 * «listo». Solo con «listo» se escriben las celdas automáticas y el expediente
 * (2026-12-01: guardar antes de que cargue el cálculo las vaciaba). PURO.
 */
export const estadoCalculoCF = ({ cursoId = "", mallaEstado = "cargando", resultados = null, hilo = null, calculoListo = false } = {}) => {
  // Sin malla oficial no hay cálculo desde los indicadores: «listo» SIN celdas
  // automáticas (se guardan las notas a mano y el expediente; decisión de César,
  // 2026-12-01). Las celdas automáticas ya guardadas se conservan, no se vacían.
  if (mallaEstado === "sin_malla") return { estado: "listo", motivo: "", sinMalla: true };
  // Una lectura del hilo fallida (aspectos, notas por indicador, instrumentos)
  // es «error» aunque haya cálculo: con ella el mapa de celdas sale vacío
  if (hilo && String(hilo.cursoId) === String(cursoId) && hilo.motivo) return { estado: "error", motivo: hilo.motivo };
  if (calculoListo) return { estado: "listo", motivo: "" };
  if (mallaEstado === "error") return { estado: "error", motivo: "no se pudo leer la malla del curso" };
  if (resultados && String(resultados.cursoId) === String(cursoId) && resultados.error) {
    return { estado: "error", motivo: `no se pudieron leer los resultados (${resultados.error})` };
  }
  return { estado: "cargando", motivo: "" };
};

/**
 * Lo que se guardaría: por competencia, con la C.F. desde los indicadores aplicada
 * (regla 12). Si el cálculo NO está «listo», las celdas guardadas se devuelven tal
 * cual (con las ediciones a mano del docente): nunca se vacía una celda automática
 * por falta de cálculo.
 */
export const notasCalculadas = (notas, { registro, celdas = {}, estadoCalculo = "listo", sinMalla = false } = {}) => {
  const base = notasPorCompetencia(notas, registro);
  const cantidad = Math.max(cantidadDe(registro), base?.competencias?.length || 0);
  // Sin cálculo «listo», o sin malla (no hay cálculo posible): lo guardado tal cual
  if (estadoCalculo !== "listo" || sinMalla) return base ? normalizarNotasCompetencias(base, cantidad) : base;
  return aplicarCeldasIndicadores(base, celdas, cantidad).notas;
};

/**
 * Notas por competencia vistas en las columnas del registro (bloques si agrupa).
 * Una celda de bloque une las de sus competencias; si alguna tiene un cálculo
 * distinto de lo puesto a mano, el bloque lo muestra («⚠️») con el valor que
 * quedaría al aceptarlo.
 */
export const vistaEnColumnas = (notas, registro) => {
  if (!notas || !registro?.agrupadas) return notas;
  const aceptadas = notasConCalculoAceptado(notas);
  const celda = (lista, ci, pi) => ({ indice: ci, celda: lista.competencias?.[ci]?.periodos?.[pi] });
  return {
    ...notas,
    competencias: registro.columnas.map((columna) => ({
      periodos: Array.from({ length: 4 }, (_, pi) => {
        const unida = unirCeldas(columna.indices.map((ci) => celda(notas, ci, pi)));
        const desactualizado = columna.indices.some((ci) => notas.competencias?.[ci]?.periodos?.[pi]?.desactualizado);
        if (!desactualizado) return unida;
        const conCalculo = unirCeldas(columna.indices.map((ci) => celda(aceptadas, ci, pi)));
        return { ...unida, desactualizado: true, valorCalculado: conCalculo.p };
      }),
    })),
  };
};

/**
 * Escribir en una celda de la columna `columna` (bloque o competencia): el valor
 * va a TODAS las competencias del bloque. Así el bloque muestra lo escrito y un
 * cálculo posterior de una de ellas no lo cambia (regla 12: P a mano = ajuste).
 */
export const editarCelda = (notas, { registro, columna, periodo, campo, valor }) => {
  const indices = registro?.agrupadas ? registro.columnas[columna]?.indices || [] : [columna];
  const cantidad = Math.max(cantidadDe(registro), notas?.competencias?.length || 0, ...indices.map((i) => i + 1));
  const actual = normalizarNotasCompetencias(notas, cantidad);
  return {
    ...actual,
    competencias: actual.competencias.map((comp, ci) => (!indices.includes(ci) ? comp : {
      ...comp,
      periodos: comp.periodos.map((per, pi) => (pi !== periodo ? per
        : campo === "p" ? { ...per, p: valor, ajusteManual: valor !== "", desactualizado: false }
          : { ...per, [campo]: valor })),
    })),
  };
};

/** «Aceptar cálculo» en una columna: se acepta en cada competencia del bloque que lo tenga. */
export const aceptarCalculo = (notas, { registro, columna, periodo }) => {
  const indices = registro?.agrupadas ? registro.columnas[columna]?.indices || [] : [columna];
  return {
    ...notas,
    competencias: (notas?.competencias || []).map((comp, ci) => (!indices.includes(ci) ? comp : {
      ...comp,
      periodos: (comp.periodos || []).map((per, pi) => (pi !== periodo || !per?.desactualizado
        || per.valorCalculado === null || per.valorCalculado === undefined ? per : {
          ...per, p: per.valorCalculado, rp: "", fuente: "instrumentos", ajusteManual: false, desactualizado: false,
        })),
    })),
  };
};

/**
 * Texto de un indicador de logro para pintarlo. La malla llega normalizada como
 * objeto ({ id, descripcion, texto, … }); los datos viejos o el respaldo pueden
 * traer texto. Nunca devuelve un objeto (React no puede pintarlo: la pestaña
 * Aspectos se rompía con cualquier curso con malla, 2026-12-02). PURO.
 */
export const textoIndicador = (indicador) => {
  if (indicador === null || indicador === undefined) return "";
  if (typeof indicador !== "object") return String(indicador);
  const texto = [indicador.descripcion, indicador.texto, indicador.id]
    .find((v) => typeof v === "string" && v.trim());
  return texto ? texto.trim() : "";
};
