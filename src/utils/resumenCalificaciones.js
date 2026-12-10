/**
 * C.F. por competencias del Registro › Calificaciones (canal registroCalificaciones).
 * Sacado tal cual de RegistroCalificacionesPage.jsx (F6) para que el informe
 * de la familia muestre exactamente el mismo número que el Registro.
 */
import { aplicarNotaEnCelda, consolidarNotaAspecto, parteDelIndicador } from "../services/hiloPedagogico.js";
import { proximaEntregaReportes } from "../data/calendarioEscolarMINERD.js";
import { diaRDDe } from "./fechaRD.js";


export function crearNotasVacias(cantidadCompetencias = 4) {
  return {
    competencias: Array.from({ length: Math.max(1, cantidadCompetencias) }, () => ({
      periodos: Array.from({ length: 4 }, () => ({ p: "", rp: "" })),
    })),
    ceCompletiva: "",
    ceExtraordinaria: "",
  };
}

export function normalizarNotasCompetencias(notas, cantidadCompetencias = 4) {
  const base = notas || crearNotasVacias(cantidadCompetencias);
  return {
    ...base,
    competencias: Array.from({ length: Math.max(1, cantidadCompetencias) }, (_, ci) => {
      const comp = base.competencias?.[ci] || {};
      return {
        ...comp,
        periodos: Array.from({ length: 4 }, (_, pi) => comp.periodos?.[pi] || { p: "", rp: "" }),
      };
    }),
  };
}

// ═══ PUNTO ÚNICO DE LAS REGLAS DE CALIFICACIÓN (Ordenanza 04-2023) ═══════════
// Toda la app calcula con estas funciones: Registro, informe a la familia,
// expediente, bloques. No copiar la regla en otro sitio.
//
// NIVEL SECUNDARIO (lo que está implementado):
//   - Mínimo aprobatorio 70 por período (Art. 47) y en la final (Art. 50).
//   - Final de cada bloque = promedio de las finales de sus períodos (Art. 49),
//     con TODOS sus decimales (73,75 se muestra y se calcula como 73,75).
//   - C.F. = promedio de los bloques, redondeado UNA sola vez al final (Art. 50).
//   - Completiva = 50 % C.F. + 50 % examen (Art. 51); extraordinaria = 30 % C.F.
//     + 70 % examen (Art. 52). La C.F. que entra es la entera oficial del Art. 50;
//     la suma se redondea una vez, nunca cada parte por separado.
//   - RP (Art. 48 Párrafo I): va la SUMA del período más lo obtenido en la
//     recuperación, y esa suma es la final del período. La pantalla lo rotula y
//     avisa si RP < P. Medido el 2026-12-01: 0 RP capturadas en toda la base, así
//     que no hubo nada que convertir (decisión de César).
//
// NIVEL PRIMARIO (NO implementado, decisión de César 2026-12-01): el mínimo es
// 65 (Art. 30 y 37) y la RP REEMPLAZA al período (Art. 30 inciso e), p. ej.
// (RP1 + P2 + RP3 + P4) / 4. Hoy la app aplica a TODOS los niveles el 70 y el
// reemplazo: en Primaria el mínimo sale mal. Arreglarlo antes de que entren
// docentes de Primaria.

export const MINIMO_APROBATORIO = 70; // Secundaria (Art. 47 y 50). Primaria: 65, ver arriba

/**
 * Redondeo oficial (Art. 50): ,5 sube (decisión de César, 2026-12-01). Se usa
 * UNA vez, sobre el valor exacto. El 1e-9 solo quita el ruido de coma flotante
 * (p. ej. 69,49999999999999 que en realidad es 69,5); ninguna nota real cae a
 * menos de una milésima de ,5.
 */
export const redondearOficial = (valor) => Math.round(Number(valor) + 1e-9);

/**
 * Quita el residuo de coma flotante SIN redondear la nota: deja 12 cifras
 * significativas (60.754999999999995 → 60.755; 81,5 sigue 81,5). Ninguna nota
 * real usa tantas cifras: lo que se pierde es solo ruido de la división.
 */
export const limpiarFlotante = (valor) => {
  const n = Number(valor);
  return Number.isFinite(n) ? Number(n.toPrecision(12)) : n;
};

/**
 * RP inválida (Art. 48 Párrafo I): en la RP va P + lo obtenido en la
 * recuperación, así que nunca puede ser menor que P. Mientras lo sea, NO cuenta
 * (decisión de César, 2026-12-01): la final del período se queda en P y la
 * casilla sigue marcada en rojo hasta que el docente la corrija.
 */
export const rpInvalida = ({ p, rp } = {}) => {
  if (rp === "" || rp === null || rp === undefined || !Number.isFinite(Number(rp))) return false;
  return Number(rp) < (Number(p) || 0);
};

/**
 * Final de UN período (Secundaria, Art. 48 Párrafo I): P si llega al mínimo; si
 * no, la RP escrita, que ya es P + lo obtenido en la recuperación; si no hay RP,
 * P. Una RP menor que P es inválida (rpInvalida) y no cuenta: queda P.
 */
export const notaFinalPeriodo = ({ p, rp } = {}) => {
  const np = Number(p) || 0;
  const nrp = Number(rp) || 0;
  if (np >= MINIMO_APROBATORIO) return np;
  if (nrp > 0 && !rpInvalida({ p, rp })) return nrp;
  return np;
};

/** Final de un bloque (Art. 49): promedio EXACTO de los períodos con nota; 0 sin ninguno. */
export const finalBloque = (periodos = []) => {
  const validos = periodos.map(notaFinalPeriodo).filter((v) => v > 0);
  return validos.length ? limpiarFlotante(validos.reduce((a, b) => a + b, 0) / validos.length) : 0;
};

/** C.F. (Art. 50): promedio exacto de los bloques y un solo redondeo. */
export const calificacionFinal = (finalesBloque = []) => {
  const validos = finalesBloque.filter((v) => v > 0);
  const exacta = validos.length ? limpiarFlotante(validos.reduce((a, b) => a + b, 0) / validos.length) : 0;
  return { exacta, cf: exacta > 0 ? redondearOficial(exacta) : 0 };
};

/** Completiva (Art. 51): 50 % de la C.F. entera + 50 % del examen; un solo redondeo. */
export const calificacionCompletiva = (cf, examen) => {
  const parteCF = limpiarFlotante((Number(cf) || 0) * 0.5);
  const parteExamen = limpiarFlotante((Number(examen) || 0) * 0.5);
  return { parteCF, parteExamen, total: redondearOficial(parteCF + parteExamen) };
};

/** Extraordinaria (Art. 52): 30 % de la C.F. entera + 70 % del examen; un solo redondeo. */
export const calificacionExtraordinaria = (cf, examen) => {
  const parteCF = limpiarFlotante((Number(cf) || 0) * 0.3);
  const parteExamen = limpiarFlotante((Number(examen) || 0) * 0.7);
  return { parteCF, parteExamen, total: redondearOficial(parteCF + parteExamen) };
};

/**
 * Cómo se MUESTRA la nota de un período en su casilla: entera, como en el
 * formulario del MINERD. Solo vista: el cálculo usa el valor guardado exacto.
 */
export const mostrarPeriodo = (valor) => {
  if (valor === "" || valor === null || valor === undefined) return "";
  const n = Number(valor);
  return Number.isFinite(n) ? redondearOficial(n) : valor;
};

/**
 * Cómo se MUESTRA un valor con decimales (bloque, C.F. exacta, partes): 2
 * decimales, ,5 sube (60,755 → 60,76). Antes `toFixed` mostraba 60,75 por el
 * ruido binario. Solo vista: nunca se calcula desde aquí.
 */
export const mostrarDecimales = (valor, decimales = 2, { fijos = false } = {}) => {
  const n = limpiarFlotante(valor);
  if (!Number.isFinite(n)) return "";
  if (Number.isInteger(n) && !fijos) return String(n);
  const f = 10 ** decimales;
  // El ,5 se decide sobre el valor ya limpio; toFixed solo da formato a un
  // número que ya tiene `decimales` cifras (no vuelve a redondear el crudo)
  return (Math.round(n * f + 1e-9) / f).toFixed(decimales);
};

/**
 * Muestra una calificación guardada como texto («60.755%») con mostrarDecimales
 * («60.76%»). Lo que no sea «número%» se devuelve tal cual. Solo vista.
 */
export const mostrarCalificacionTexto = (texto) => {
  const m = String(texto ?? "").trim().match(/^(-?\d+(?:\.\d+)?)\s*%$/);
  return m ? `${mostrarDecimales(Number(m[1]))}%` : texto;
};

export function calcularResumenEstudiante(notas) {
  const compAvgs = notas.competencias.map((comp) => finalBloque(comp.periodos));
  const { exacta: cfExacto, cf } = calificacionFinal(compAvgs);

  // 2.ª entrega (2026-11-30): sin la nota de la completiva, la C.C.F. no se
  // calcula (null → «—») y la situación es «Pendiente de completiva», no
  // «Reprobado». Un 0 escrito sí es una nota.
  const vacio = (v) => v === "" || v === null || v === undefined || !Number.isFinite(Number(v));
  const completivaPendiente = vacio(notas.ceCompletiva);
  const completiva = calificacionCompletiva(cf, notas.ceCompletiva);
  const extraordinaria = calificacionExtraordinaria(cf, notas.ceExtraordinaria);

  const necesitaComp  = cf > 0 && cf < MINIMO_APROBATORIO;
  const pendienteComp = necesitaComp && completivaPendiente;
  const ccf           = pendienteComp ? null : completiva.total;
  const necesitaExtra = necesitaComp && ccf !== null && ccf < MINIMO_APROBATORIO;
  // Mientras la completiva esté pendiente, la extraordinaria tampoco aplica
  const cexf          = pendienteComp ? null : extraordinaria.total;

  let situacion = cf > 0 ? "Reprobado" : "—";
  let aprobado = false, reprobado = false;
  if      (cf >= MINIMO_APROBATORIO)   { situacion = "Aprobado";       aprobado = true; }
  else if (pendienteComp)              { situacion = "Pendiente de completiva"; }
  else if (ccf >= MINIMO_APROBATORIO)  { situacion = "Completiva";     aprobado = true; }
  else if (cexf >= MINIMO_APROBATORIO) { situacion = "Extraordinaria"; aprobado = true; }
  else if (cf > 0)                     { reprobado = true; }

  // Partes exactas, para mostrarlas en las columnas 50 % / 30 % / 70 % del registro
  const partes = {
    completivaCF: completiva.parteCF, completivaExamen: completiva.parteExamen,
    extraordinariaCF: extraordinaria.parteCF, extraordinariaExamen: extraordinaria.parteExamen,
  };
  return { compAvgs, cfExacto, cf, ccf, cexf, partes, necesitaComp, necesitaExtra, situacion, aprobado, reprobado };
}

// ─── F7 — C.F. desde las notas por indicador (opción A de César) ─────────────

/**
 * Columnas = competencias de la malla (curricularContent). Cada indicador va a
 * la columna de su competencia según la malla; cada resultado va al período
 * por su fecha de evaluación y los cortes del calendario MINERD.
 * Celda (competencia × período) = puntos / máximo de los aspectos activos de esa
 * competencia, solo con lo evaluado (los pendientes no bajan la nota). Solo
 * cuentan los indicadores con nota en el Registro (registroNotas, lo que se ve
 * en Registro › Instrumentos); los resultados dan el período.
 * PURO. Devuelve { celdas: {"ci|pi": porcentaje}, sinCompetencia, sinPeriodo }.
 *
 * Sale de detalleDesdeIndicadores (Etapa 1, «ver la nota por dentro»): la celda y
 * su desglose son la MISMA pasada, así que no pueden dar números distintos.
 * Verificación: scripts/test-celdas-referencia.mjs (salida idéntica a db2ba01).
 */
export function celdasDesdeIndicadores(entrada = {}) {
  return celdasDeDetalle(detalleDesdeIndicadores(entrada));
}

/** Las celdas (como celdasDesdeIndicadores) de un detalle ya calculado. PURO. */
export function celdasDeDetalle(detalle) {
  const celdas = {};
  for (const [clave, celda] of Object.entries(detalle?.celdas || {})) celdas[clave] = celda.porcentaje;
  return { celdas, sinCompetencia: detalle?.sinCompetencia || [], sinPeriodo: detalle?.sinPeriodo || 0 };
}

/** Datos de un resultado que el desglose muestra (sin copiar el documento entero). */
const resumenResultado = (r, indicadorId) => {
  const parte = parteDelIndicador(r, indicadorId);
  return {
    resultadoId: String(r?.resultadoId || r?.id || ""),
    instrumentoId: String(r?.instrumentoId || ""),
    estado: r?.estado || "",
    fechaEvaluacion: r?.fechaEvaluacion || "",
    planificacionId: r?.planificacionId || "",
    claseId: r?.claseId || "",
    puntajeObtenido: r?.puntajeObtenido ?? null,
    puntajeMaximo: r?.puntajeMaximo ?? null,
    // Puntos de las filas de ESTE indicador (detalleCriterios) o el resultado completo
    parteIndicador: { puntos: parte?.puntajeObtenido ?? null, maximo: parte?.puntajeMaximo ?? null, porFilas: parte !== r },
  };
};

/**
 * El cálculo de celdasDesdeIndicadores con su detalle: de qué indicadores y
 * resultados sale cada celda y qué NO cuenta, con su motivo (antes se saltaba en
 * silencio). PURO. Mismo bucle y mismo orden de sumas que antes de extraerlo.
 *
 * @returns {{
 *   celdas: { [ "ci|pi" ]: { competencia, periodo, puntos, maximo, porcentaje,
 *     aspectos: [{ aspectoId, indicadorId, puntos, maximo, manual, valorManual,
 *       evaluados, pendientes, esParcial, resultados: [...] }] } },
 *   sinCompetencia: string[], sinPeriodo: number,
 *   noCuenta: [{ motivo, aspectoId?, indicadorId?, resultadoId?, instrumentoId?, periodos? }]
 * }}
 * Motivos de noCuenta: "aspecto_inactivo", "sin_nota", "fuera_de_malla",
 * "sin_periodo", "pendiente", "no_entrego", "excluido",
 * "ajuste_manual_varios_periodos", "sin_calculo".
 */
export function detalleDesdeIndicadores({
  competencias = [], aspectos = [], instrumentos = [], resultados = [], notas = [], ids = [], nivel = "",
} = {}) {
  const columna = new Map();
  competencias.forEach((comp, ci) => {
    for (const ind of comp?.indicadoresLogro || []) {
      const id = typeof ind === "string" ? "" : ind?.id;
      if (id) columna.set(String(id), ci);
    }
  });
  const buscados = new Set(ids.filter(Boolean).map(String));
  const delEstudiante = resultados.filter((r) => buscados.has(String(r?.estudianteId || "")));
  // Para el desglose: por qué un instrumento del indicador no cuenta en un período
  const estadoPendiente = (insId) => {
    const suyos = delEstudiante.filter((r) => String(r.instrumentoId) === insId);
    if (suyos.some((r) => r.estado === "evaluado")) {
      return suyos.some((r) => r.estado === "evaluado" && periodoDe(r) === null) ? "sin_periodo" : "otro_periodo";
    }
    if (suyos.some((r) => r.estado === "no_entrego")) return "no_entrego";
    if (suyos.some((r) => r.estado === "pendiente")) return "pendiente";
    return "sin_resultado";
  };
  const periodoDe = (r) => {
    // Día en hora de RD al LEER: también vale para los resultados ya guardados en UTC
    const fecha = diaRDDe(r?.fechaEvaluacion);
    const corte = fecha ? proximaEntregaReportes(nivel, fecha) : null;
    const n = Number(String(corte?.periodo || "").replace(/\D/g, ""));
    return n >= 1 && n <= 4 ? n - 1 : null;
  };

  const suma = new Map();
  const sinCompetencia = new Set();
  let sinPeriodo = 0;
  const noCuenta = [];
  const instrumentosDe = (aspectoId) => instrumentos.filter((ins) => (ins.aspectoRegistroIds || []).includes(aspectoId));
  const esDe = (lista) => (r) => lista.some((ins) => String(ins.id || ins.instrumentoId) === String(r.instrumentoId));

  // Solo informativo (no entra en el cálculo): aspectos fuera del bucle con algo evaluado
  for (const aspecto of aspectos.filter((a) => !((a?.estado || "activo") === "activo" && a?.indicadorId))) {
    const aspectoId = aspecto?.aspectoId || aspecto?.id;
    if (delEstudiante.some((r) => r.estado === "evaluado" && esDe(instrumentosDe(aspectoId))(r))) {
      noCuenta.push({ motivo: "aspecto_inactivo", aspectoId: String(aspectoId || ""), indicadorId: String(aspecto?.indicadorId || "") });
    }
  }

  for (const aspecto of aspectos.filter((a) => (a?.estado || "activo") === "activo" && a?.indicadorId)) {
    const aspectoId = aspecto.aspectoId || aspecto.id;
    const indicadorId = String(aspecto.indicadorId);
    const instrumentosAspecto = instrumentosDe(aspectoId);
    // Informativo: lo del estudiante en este indicador que no está evaluado
    for (const r of delEstudiante.filter((x) => x.estado !== "evaluado" && esDe(instrumentosAspecto)(x))) {
      noCuenta.push({ motivo: r.estado === "no_entrego" ? "no_entrego" : "pendiente", aspectoId: String(aspectoId), indicadorId,
        resultadoId: String(r.resultadoId || r.id || ""), instrumentoId: String(r.instrumentoId || "") });
    }
    const nota = notas.find((n) => String(n?.aspectoId || "") === String(aspectoId)
      && buscados.has(String(n?.estudianteId || "")));
    const propios = delEstudiante.filter((r) => r.estado === "evaluado" && esDe(instrumentosAspecto)(r));
    if (!nota || nota.valorObtenido === "" || nota.valorObtenido === null || nota.valorObtenido === undefined) {
      if (propios.length) noCuenta.push({ motivo: "sin_nota", aspectoId: String(aspectoId), indicadorId });
      continue;
    }
    if (!propios.length) continue;
    const ci = columna.get(indicadorId);
    if (ci === undefined) {
      sinCompetencia.add(indicadorId);
      noCuenta.push({ motivo: "fuera_de_malla", aspectoId: String(aspectoId), indicadorId });
      continue;
    }

    const porPeriodo = new Map();
    for (const r of propios) {
      const pi = periodoDe(r);
      if (pi === null) {
        sinPeriodo += 1;
        noCuenta.push({ motivo: "sin_periodo", aspectoId: String(aspectoId), indicadorId,
          resultadoId: String(r.resultadoId || r.id || ""), instrumentoId: String(r.instrumentoId || "") });
        continue;
      }
      porPeriodo.set(pi, [...(porPeriodo.get(pi) || []), r]);
    }
    // Ajuste manual del indicador (regla 12): vale si todo cae en un solo período
    const manual = nota.ajusteManual && porPeriodo.size === 1;
    if (nota.ajusteManual && porPeriodo.size > 1) {
      noCuenta.push({ motivo: "ajuste_manual_varios_periodos", aspectoId: String(aspectoId), indicadorId,
        valorManual: nota.valorObtenido, periodos: [...porPeriodo.keys()] });
    }

    for (const [pi, lista] of porPeriodo) {
      const c = consolidarNotaAspecto({ aspecto, instrumentos, resultados: lista });
      const puntos = manual ? Number(nota.valorObtenido) : c.valorCalculadoPuntos;
      if (puntos === null || !Number.isFinite(puntos)) {
        noCuenta.push({ motivo: "sin_calculo", aspectoId: String(aspectoId), indicadorId, periodos: [pi] });
        continue;
      }
      const clave = `${ci}|${pi}`;
      const previo = suma.get(clave) || { puntos: 0, maximo: 0, aspectos: [] };
      // Informativo: resultados de una actividad excluida no entran en consolidarNotaAspecto
      const excluidos = new Set(instrumentosAspecto.filter((ins) => ins.excluidoDeNota).map((ins) => String(ins.id || ins.instrumentoId)));
      for (const r of lista.filter((x) => excluidos.has(String(x.instrumentoId)))) {
        noCuenta.push({ motivo: "excluido", aspectoId: String(aspectoId), indicadorId,
          resultadoId: String(r.resultadoId || r.id || ""), instrumentoId: String(r.instrumentoId || "") });
      }
      suma.set(clave, {
        puntos: previo.puntos + puntos,
        maximo: previo.maximo + c.puntajeMaximo,
        aspectos: [...previo.aspectos, {
          aspectoId: String(aspectoId),
          indicadorId,
          puntos,
          maximo: c.puntajeMaximo,
          manual: Boolean(manual),
          valorManual: manual ? Number(nota.valorObtenido) : null,
          evaluados: c.evaluados || [],
          pendientes: c.pendientes || [],
          // Solo informa: en qué estado está cada instrumento que no cuenta en este período
          pendientesDetalle: (c.pendientes || []).map((insId) => ({ instrumentoId: String(insId), estado: estadoPendiente(String(insId)) })),
          esParcial: Boolean(c.esParcial),
          resultados: lista.map((r) => resumenResultado(r, indicadorId)),
          // Lo que aporta cada instrumento (consolidarNotaEstudiante): puntos, máximo y peso
          aportes: c.aportes || [],
          ponderacionTotal: c.ponderacionTotal ?? null,
          instrumentosConPeso: c.instrumentosConPeso ?? 0,
        }],
      });
    }
  }

  const celdas = {};
  for (const [clave, { puntos, maximo, aspectos: deLaCelda }] of suma) {
    // Valor EXACTO del período (p. ej. 81,5): la casilla lo muestra entero
    // (mostrarPeriodo) pero el bloque y la C.F. se calculan con el decimal (Art. 49-50)
    if (!(maximo > 0)) continue;
    const [ci, pi] = clave.split("|").map(Number);
    celdas[clave] = {
      competencia: ci, periodo: pi, puntos, maximo,
      porcentaje: limpiarFlotante((puntos / maximo) * 100),
      aspectos: deLaCelda,
    };
  }
  return { celdas, sinCompetencia: [...sinCompetencia], sinPeriodo, noCuenta };
}

/**
 * Lleva las celdas calculadas a las notas de UN estudiante con la regla 12
 * (aplicarNotaEnCelda): la celda automática se actualiza; la puesta a mano no
 * se pisa, queda con «Nuevo cálculo». Una celda que venía de los indicadores y
 * ya no tiene nada evaluado se vacía. PURO.
 */
export function aplicarCeldasIndicadores(notas, celdas = {}, cantidadCompetencias = 4) {
  const base = normalizarNotasCompetencias(notas, cantidadCompetencias);
  let cambios = 0;
  const competencias = base.competencias.map((comp, ci) => ({
    ...comp,
    periodos: comp.periodos.map((per, pi) => {
      const calculo = celdas[`${ci}|${pi}`];
      let nueva = per;
      if (calculo !== undefined) {
        nueva = aplicarNotaEnCelda(per, calculo, { origenCelda: "indicadores" });
      } else if (per.origenCelda === "indicadores" && !per.ajusteManual && per.fuente === "instrumentos") {
        nueva = { ...per, p: "", valorCalculado: null, desactualizado: false };
      } else if (per.origenCelda === "indicadores" && per.desactualizado) {
        nueva = { ...per, valorCalculado: null, desactualizado: false };
      }
      if (JSON.stringify(nueva) !== JSON.stringify(per)) cambios += 1;
      return nueva;
    }),
  }));
  return { notas: { ...base, competencias }, cambios };
}

/** Las notas con cada celda «Nuevo cálculo» aceptada (C.F. según los indicadores). */
export function notasConCalculoAceptado(notas) {
  return {
    ...notas,
    competencias: (notas?.competencias || []).map((comp) => ({
      ...comp,
      periodos: (comp.periodos || []).map((per) => (per?.desactualizado && per.valorCalculado !== null && per.valorCalculado !== undefined
        ? { ...per, p: per.valorCalculado, rp: "" } : per)),
    })),
  };
}

/**
 * ¿La extraordinaria aplica a este estudiante? No si aprobó (C.F. ≥ 70 o
 * completiva ≥ 70) ni si la completiva está pendiente (cexf null): entonces su
 * columna va entera en «—». PURO.
 */
export const extraordinariaAplica = ({ cf, ccf, cexf } = {}) => {
  if (cexf === null || cexf === undefined) return false;
  if (Number(cf) >= MINIMO_APROBATORIO) return false;
  if (ccf !== null && ccf !== undefined && Number(ccf) >= MINIMO_APROBATORIO) return false;
  return true;
};

/**
 * ¿La completiva aplica? No si aprobó directo (C.F. ≥ 70) ni sin C.F.: entonces
 * su columna va entera en «—», como la extraordinaria. PURO.
 */
export const completivaAplica = ({ cf } = {}) => Number(cf) > 0 && Number(cf) < MINIMO_APROBATORIO;
