/**
 * Desglose de una celda del Registro (Etapa 1, «ver la nota por dentro»).
 *
 * De qué sale el número de una casilla (bloque × período): competencias del bloque,
 * indicadores con sus puntos y máximo, el resultado de cada instrumento con su peso,
 * la fecha en que se evaluó, el plan y la clase de donde salió, y lo que NO cuenta con
 * su motivo. PURO: recibe lo que la página ya calculó (detalleDesdeIndicadores, las
 * notas por competencia que guardaría y el estado de la lectura y del cálculo) y no
 * lee nada por su cuenta.
 *
 * Regla: el desglose nunca enseña un número que la casilla no tenga. Si la lectura del
 * registro o el cálculo no están «ok»/«listo», no hay líneas por indicador.
 *
 * Verificación: scripts/test-desglose-nota.mjs
 */
import { notaFinalPeriodo, rpInvalida, mostrarDecimales, mostrarPeriodo } from "./resumenCalificaciones.js";
import { vistaEnColumnas } from "./registroVista.js";
import { diaRDDe } from "./fechaRD.js";

const lleno = (v) => v !== "" && v !== null && v !== undefined;

export const MOTIVOS_NO_CUENTA = {
  aspecto_inactivo: "el indicador está desactivado en el Registro",
  sin_nota: "el indicador no tiene nota en Registro › Instrumentos",
  fuera_de_malla: "el indicador no está en la malla del curso: no entra en ninguna columna",
  sin_periodo: "la fecha del resultado no cae en ningún período del calendario",
  pendiente: "pendiente: no cuenta (no baja la nota)",
  no_entrego: "«no entregó»: no cuenta hasta que el docente decida",
  excluido: "actividad excluida de la nota por el docente",
  ajuste_manual_varios_periodos: "la nota a mano del indicador no se usa: sus resultados caen en más de un período, y cada período sale del cálculo",
  sin_calculo: "no se pudo calcular",
};

/** «P1 y P2», «P1, P2 y P3»: los períodos (índices 0-3) en orden. */
const nombrarPeriodos = (periodos = []) => {
  const p = [...new Set(periodos)].sort((a, b) => a - b).map((i) => `P${i + 1}`);
  return p.length > 1 ? `${p.slice(0, -1).join(", ")} y ${p[p.length - 1]}` : p.join("");
};
/** Texto de «No cuenta»; el del ajuste manual nombra los períodos en que caen sus resultados. */
const textoNoCuenta = (n) => (n.motivo === "ajuste_manual_varios_periodos" && Array.isArray(n.periodos) && n.periodos.length > 1
  ? `la nota a mano del indicador no se usa: sus resultados caen en ${nombrarPeriodos(n.periodos)}, y cada período sale del cálculo`
  : MOTIVOS_NO_CUENTA[n.motivo] || n.motivo);

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «4 dic 2026» desde la parte AAAA-MM-DD de la fecha (la misma que decide el período). */
export const fechaCorta = (iso = "") => {
  const m = diaRDDe(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[3])} ${MESES[Number(m[2]) - 1]} ${m[1]}` : "";
};

// La app guarda «tema: … || "Tema no definido"» en la raíz (firebase.js, guardarPlanificacionDetallada):
// ese texto de relleno no es un título
const RELLENO_TITULO = new Set(["tema no definido"]);
const textoTitulo = (v) => {
  const t = String(v ?? "").trim();
  return t && !RELLENO_TITULO.has(t.toLowerCase()) ? t : "";
};

/**
 * Título del plan para «Plan: …». Orden, según cómo guarda la app un plan
 * (guardarPlanificacionDetallada y construirCapaCurricular):
 *   1. capaCurricular.secuencia (= metadatos.tema || metadatos.titulo del plan);
 *   2. contenido.metadatos.tema / .titulo (la misma fuente, si el plan no tiene capa);
 *   3. metadatos.tema / .titulo y titulo en la raíz (documentos que no guardó la app,
 *      p. ej. el plan sembrado en el emulador);
 *   4. tema en la raíz (la app lo rellena con «Tema no definido» si no hay tema: se ignora).
 * PURO.
 */
export const tituloDePlan = (p = {}) => {
  const capa = p.capaCurricular || p.contenido?.capaCurricular || {};
  const candidatos = [
    capa.secuencia,
    p.contenido?.metadatos?.tema, p.contenido?.metadatos?.titulo,
    p.metadatos?.tema, p.metadatos?.titulo, p.titulo,
    p.tema,
  ];
  return candidatos.map(textoTitulo).find(Boolean) || "";
};

/**
 * Referencias mínimas de los planes para «Plan: … · Clase N». Acepta el documento del
 * plan (con capaCurricular en la raíz o en contenido). PURO.
 * @returns {{ [planificacionId]: { secuencia, clases: { [claseId]: { numeroClase, titulo } } } }}
 */
export const referenciasDePlanes = (planes = []) => Object.fromEntries((planes || [])
  .filter((p) => p?.id)
  .map((p) => {
    const capa = p.capaCurricular || p.contenido?.capaCurricular || {};
    const clases = Object.fromEntries((capa.clases || []).filter((c) => c?.claseId)
      .map((c) => [String(c.claseId), { numeroClase: c.numeroClase ?? null, titulo: c.titulo || "" }]));
    return [String(p.id), { secuencia: tituloDePlan(p), clases }];
  }));

/** Origen de la celda de UNA competencia, como la deja notasCalculadas. */
const origenDe = (celda) => {
  if (!celda || !lleno(celda.p)) return { origen: "vacia", texto: "sin nota" };
  if (celda.desactualizado && lleno(celda.valorCalculado)) {
    return { origen: "a_mano_distinta", texto: `a mano; según los indicadores sería ${mostrarPeriodo(celda.valorCalculado)}` };
  }
  if (celda.ajusteManual || celda.fuente !== "instrumentos") return { origen: "a_mano", texto: "puesta a mano por el docente" };
  if (celda.origenCelda === "indicadores") return { origen: "calculada", texto: "calculada desde los indicadores" };
  return { origen: "instrumentos", texto: "desde los instrumentos" };
};

const lineaPlan = (resultado, planes) => {
  const id = String(resultado.planificacionId || "");
  if (!id) return { texto: "sin plan", plan: null };
  const plan = planes?.[id];
  if (!plan) return { texto: "plan no encontrado", plan: null };
  const clase = resultado.claseId ? plan.clases?.[String(resultado.claseId)] : null;
  const nombre = plan.secuencia || "Plan sin título";
  if (!resultado.claseId) return { texto: `Plan: ${nombre} · sin clase`, plan: nombre };
  if (!clase) return { texto: `Plan: ${nombre} · clase no encontrada`, plan: nombre };
  return { texto: `Plan: ${nombre} · Clase ${clase.numeroClase ?? "?"}${clase.titulo ? ` (${clase.titulo})` : ""}`, plan: nombre };
};

const ETIQUETA_PENDIENTE = {
  pendiente: "pendiente",
  no_entrego: "no entregó",
  sin_resultado: "sin resultado",
  otro_periodo: "evaluado en otro período",
  sin_periodo: "evaluado, sin período en el calendario",
};

const ETIQUETA_EVIDENCIA = { producto: "Producto", desempeno: "Desempeño", conocimiento: "Conocimiento" };

/** Una línea por indicador con sus resultados (del detalle del cálculo). */
const lineaIndicador = (aspecto, { aspectos, instrumentos, planes }) => {
  const doc = (aspectos || []).find((a) => String(a.aspectoId || a.id) === aspecto.aspectoId) || {};
  const insPorId = new Map((instrumentos || []).map((i) => [String(i.id || i.instrumentoId), i]));
  const aportePorResultado = new Map((aspecto.aportes || []).map((a) => [a.resultadoId || a.instrumentoId, a]));
  const pesoTotal = (aspecto.aportes || []).reduce((s, a) => s + (Number(a.peso) || 0), 0);
  return {
    aspectoId: aspecto.aspectoId,
    codigo: aspecto.indicadorId,
    texto: doc.aspectoVisible || doc.nombre || doc.textoIndicadorOriginal || "",
    puntos: mostrarDecimales(aspecto.puntos),
    maximo: mostrarDecimales(aspecto.maximo),
    porcentaje: aspecto.maximo > 0 ? mostrarDecimales((aspecto.puntos / aspecto.maximo) * 100) : "",
    manual: aspecto.manual,
    // Con dos o más instrumentos cuyas ponderaciones no suman 100 (regla 10): se dice
    ponderacion: aspecto.instrumentosConPeso >= 2 && aspecto.ponderacionTotal !== null && aspecto.ponderacionTotal !== 100
      ? `Las ponderaciones configuradas suman ${mostrarDecimales(aspecto.ponderacionTotal)} (incluye instrumentos pendientes); se reparten en proporción`
      : "",
    // Regla 11 / decisión 3: lo pendiente no baja la nota; se dice qué falta y por qué
    parcial: aspecto.esParcial && !aspecto.manual
      ? `Nota parcial: sobre lo evaluado. Pendiente: ${(aspecto.pendientesDetalle || []).map((p) => {
        const i = insPorId.get(p.instrumentoId) || {};
        return `«${i.nombre || i.titulo || p.instrumentoId}» (${ETIQUETA_PENDIENTE[p.estado] || p.estado})`;
      }).join("; ")}`
      : "",
    nota: aspecto.manual ? `nota a mano del indicador: ${mostrarDecimales(aspecto.valorManual)} de ${mostrarDecimales(aspecto.maximo)} (manda sobre los resultados)` : "",
    resultados: (aspecto.resultados || []).map((r) => {
      const ins = insPorId.get(r.instrumentoId) || {};
      const aporte = aportePorResultado.get(r.resultadoId) || aportePorResultado.get(r.instrumentoId) || null;
      const parte = r.parteIndicador || {};
      return {
        resultadoId: r.resultadoId,
        instrumento: ins.nombre || ins.titulo || r.instrumentoId || "Instrumento",
        tipo: ins.tipo || "",
        puntos: lleno(parte.puntos) ? `${mostrarDecimales(parte.puntos)} / ${mostrarDecimales(parte.maximo)}` : "",
        porFilas: Boolean(parte.porFilas),
        detalleFilas: parte.porFilas ? "filas de este indicador en la rúbrica" : "resultado completo (el instrumento no separa puntos por indicador)",
        peso: aporte && pesoTotal > 0 ? `peso sobre lo evaluado: ${mostrarDecimales((aporte.peso / pesoTotal) * 100)} %` : "",
        fecha: r.fechaEvaluacion ? `evaluado el ${fechaCorta(r.fechaEvaluacion)}` : "sin fecha",
        plan: lineaPlan(r, planes).texto,
        evidencia: ETIQUETA_EVIDENCIA[ins.evidenciaTipo] || "",
        cuenta: Boolean(aporte),
      };
    }),
  };
};

/**
 * Desglose de la casilla (columna visible × período) de UN estudiante.
 *
 * @param lectura         { estado: "cargando"|"error"|"ok", motivo }  (estadoLecturaRegistro)
 * @param estadoCalculo   { estado: "cargando"|"error"|"listo", motivo, sinMalla }  (estadoCalculoCF)
 * @param detalle         detalleDesdeIndicadores del estudiante (null si no hay cálculo)
 * @param notasPorCompetencia  lo que la página guardaría (notasCalculadas), por competencia
 * @param registro        columnasDelRegistro
 * @param columna, periodo  índices de la casilla visible (0..)
 * @param competencias    las de la malla (para nombres e indicadores), mismo orden que el cálculo
 */
export const desgloseCelda = ({
  lectura = { estado: "ok" }, estadoCalculo = { estado: "listo" }, detalle = null, notasPorCompetencia = null,
  registro = { columnas: [], agrupadas: false }, columna = 0, periodo = 0,
  competencias = [], aspectos = [], instrumentos = [], planes = {},
} = {}) => {
  const etiquetaPeriodo = `P${periodo + 1}`;
  if (lectura?.estado === "cargando") return { estado: "cargando", periodo: etiquetaPeriodo, mensaje: "Leyendo el registro…" };
  if (lectura?.estado === "error") {
    return { estado: "error", periodo: etiquetaPeriodo, mensaje: `No se pudo leer el registro${lectura.motivo ? ` (${lectura.motivo})` : ""}. No se muestra ningún número.` };
  }

  const vista = notasPorCompetencia ? vistaEnColumnas(notasPorCompetencia, registro) : null;
  const casilla = vista?.competencias?.[columna]?.periodos?.[periodo] || { p: "", rp: "" };
  const col = registro?.agrupadas ? registro.columnas?.[columna] : null;
  const indices = col ? col.indices : [columna];
  const nombreColumna = col ? col.nombre || col.id : (registro?.columnas?.[columna]?.nombre || competencias[columna]?.nombre || competencias[columna]?.descripcion || `Competencia ${columna + 1}`);
  const base = {
    periodo: etiquetaPeriodo,
    columna: nombreColumna,
    casilla: {
      valor: lleno(casilla.p) ? String(mostrarPeriodo(casilla.p)) : "",
      exacto: lleno(casilla.p) ? mostrarDecimales(casilla.p) : "",
      rp: lleno(casilla.rp) ? String(casilla.rp) : "",
      final: lleno(casilla.p) || lleno(casilla.rp) ? mostrarDecimales(notaFinalPeriodo(casilla)) : "",
      rpNoCuenta: rpInvalida(casilla),
    },
  };

  if (estadoCalculo?.estado === "cargando") {
    return { ...base, estado: "calculando", mensaje: "Calculando desde los indicadores… La casilla muestra lo guardado." };
  }
  if (estadoCalculo?.estado === "error") {
    return { ...base, estado: "error_calculo", mensaje: `No se pudo calcular desde los indicadores${estadoCalculo.motivo ? `: ${estadoCalculo.motivo}` : ""}. La casilla muestra lo guardado; no se muestran cifras por indicador.` };
  }

  const competenciasBloque = indices.map((ci) => {
    const celda = notasPorCompetencia?.competencias?.[ci]?.periodos?.[periodo] || { p: "", rp: "" };
    const { origen, texto } = origenDe(celda);
    const comp = competencias[ci] || {};
    const salida = {
      indice: ci,
      codigo: comp.id || `C${ci + 1}`,
      nombre: comp.nombre || comp.descripcion || "",
      valor: lleno(celda.p) ? mostrarDecimales(celda.p) : "",
      rp: lleno(celda.rp) ? String(celda.rp) : "",
      rpNoCuenta: rpInvalida(celda),
      final: lleno(celda.p) || lleno(celda.rp) ? mostrarDecimales(notaFinalPeriodo(celda)) : "",
      origen,
      origenTexto: texto,
      indicadores: [],
      total: null,
      noCuenta: [],
    };
    if (estadoCalculo?.sinMalla) return salida;

    const cel = detalle?.celdas?.[`${ci}|${periodo}`];
    if (cel) {
      salida.indicadores = cel.aspectos.map((a) => lineaIndicador(a, { aspectos, instrumentos, planes }));
      salida.total = { puntos: mostrarDecimales(cel.puntos), maximo: mostrarDecimales(cel.maximo), porcentaje: mostrarDecimales(cel.porcentaje) };
      // El cálculo que la casilla NO usa (a mano) se rotula como tal
      salida.calculoAplicado = origen === "calculada";
    }
    const deEsta = new Set((comp.indicadoresLogro || []).map((i) => String(typeof i === "string" ? "" : i?.id || "")).filter(Boolean));
    const enLinea = new Set((cel?.aspectos || []).filter((a) => a.esParcial && !a.manual)
      .flatMap((a) => (a.pendientes || []).map((id) => `${a.aspectoId}|${id}`)));
    salida.noCuenta = (detalle?.noCuenta || [])
      .filter((n) => !(["pendiente", "no_entrego"].includes(n.motivo) && enLinea.has(`${n.aspectoId}|${n.instrumentoId}`)))
      .filter((n) => n.motivo !== "fuera_de_malla" && deEsta.has(String(n.indicadorId || "")))
      .filter((n) => !Array.isArray(n.periodos) || n.periodos.includes(periodo))
      .map((n) => ({ ...n, texto: textoNoCuenta(n) }));
    return salida;
  });

  const union = indices.length > 1
    ? {
      texto: competenciasBloque.filter((c) => c.valor).length > 1
        ? `promedio de ${competenciasBloque.filter((c) => c.valor).map((c) => c.valor).join(" y ")} = ${base.casilla.exacto}`
        : "una sola competencia del bloque tiene nota: la casilla es la suya",
    }
    : null;

  if (estadoCalculo?.sinMalla) {
    return {
      ...base, estado: "sin_malla", competencias: competenciasBloque, union,
      mensaje: "Sin malla oficial del curso: no hay cálculo desde los indicadores. La casilla es la que se escribió a mano o la calculada antes (se conserva, no se recalcula).",
    };
  }
  const fueraDeMalla = (detalle?.noCuenta || []).filter((n) => n.motivo === "fuera_de_malla")
    .map((n) => ({ ...n, texto: MOTIVOS_NO_CUENTA.fuera_de_malla }));
  return { ...base, estado: "listo", competencias: competenciasBloque, union, fueraDeMalla };
};
