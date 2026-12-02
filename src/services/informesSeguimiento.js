/**
 * F6 — Informes desde los datos registrados. PURO (sin Firestore).
 *
 * Decisión 6: plantilla fija llenada con datos (sin créditos); la IA es
 * opcional y solo redacta a partir de este informe. Decisión 7: familia =
 * PDF (ventana de impresión) + texto corto para WhatsApp; DocenteOS no envía.
 *
 * Notas: se muestran LAS DOS del Registro, cada una con su origen:
 *   - por indicador = registroNotas (aspectos que alimentan las actividades);
 *   - C.F. por competencias = registroCalificaciones (Registro › Calificaciones).
 * Si no coinciden, el informe lo dice; no corrige nada (unificarlas es F7).
 * Fail-loud: una fuente que no se pudo leer sale en `sinComprobar`.
 */

import { actividadesConNota, senalesNecesitaApoyo, fechaDia, restarDias } from "./seguimientoEstudiante.js";
import { agregarResultadosPorIndicador, consolidarNotaAspecto, nivelLogroDesdePorcentaje } from "./hiloPedagogico.js";
import { ETIQUETAS_ENTREGA, fechaDeActividad } from "./actividadesPlan.js";
import { CALENDARIOS_ESCOLARES, calendarioParaFecha, proximaEntregaReportes } from "../data/calendarioEscolarMINERD.js";
import {
  calcularResumenEstudiante, celdasDesdeIndicadores, mostrarPeriodo, normalizarNotasCompetencias, notasConCalculoAceptado,
} from "../utils/resumenCalificaciones.js";
import { columnasDelRegistro } from "../utils/bloquesCompetencia.js";
import { notasCalculadas, vistaEnColumnas } from "../utils/registroVista.js";
import { escHtml } from "../utils/html.js";
import { depurarDatosLegado } from "../utils/idEstudiante.js";

const conjuntoIds = (ids = []) => new Set(ids.filter(Boolean).map(String));
const numero = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const codigoDe = (aspecto) => String(aspecto?.indicadorId || aspecto?.aspectoId || "");
// Misma regla que Registro › Instrumentos (aspectosActivos): los inactivos no son columnas
const activo = (aspecto) => (aspecto?.estado || "activo") === "activo";

// Lenguaje claro para la familia (mismos cortes que nivelLogroDesdePorcentaje)
const FRASE_NIVEL = {
  "Logrado": "lo ha logrado",
  "En proceso": "está en proceso",
  "Necesita apoyo": "necesita apoyo",
};

/** Notas por indicador del Registro (registroNotas) para el estudiante. */
export const notasPorIndicador = ({ aspectos = [], notas = [], ids = [] } = {}) => {
  const buscados = conjuntoIds(ids);
  return aspectos
    .filter(activo)
    .map((aspecto) => {
      const nota = notas.find((n) => String(n?.aspectoId || "") === String(aspecto.aspectoId || aspecto.id)
        && buscados.has(String(n?.estudianteId || "")));
      const obtenido = numero(nota?.valorObtenido);
      if (!nota || obtenido === null) return null;
      const maximo = numero(nota.puntajeMaximo) ?? numero(aspecto.puntajeMaximo);
      const porcentaje = numero(nota.porcentaje) ?? (maximo ? Math.round((obtenido / maximo) * 100) : null);
      const nivel = nivelLogroDesdePorcentaje(porcentaje);
      return {
        codigo: codigoDe(aspecto),
        texto: aspecto.aspectoVisible || aspecto.nombre || aspecto.textoIndicadorOriginal || "",
        obtenido, maximo, porcentaje, nivel,
        esParcial: nota.esParcial === true,
        ajusteManual: nota.ajusteManual === true,
      };
    })
    .filter(Boolean);
};

/**
 * Estado del cálculo de la C.F. para el informe, con las reglas de Mi Registro:
 * registro sin leer o cualquier lectura del cálculo fallida → «error» (con motivo);
 * sin malla → «listo» sin celdas automáticas. PURO.
 */
export const estadoCfInforme = ({ errores = {}, competencias = [] } = {}) => {
  if (errores.calificaciones) return { estado: "error", motivo: "no se pudo leer el registro" };
  if (errores.malla) return { estado: "error", motivo: "no se pudo leer la malla del curso" };
  if (!competencias.length) return { estado: "listo", motivo: "", sinMalla: true };
  const fallidas = [
    errores.registro && "notas por indicador",
    errores.resultados && "resultados",
    errores.instrumentos && "instrumentos",
  ].filter(Boolean);
  if (fallidas.length) return { estado: "error", motivo: `no se pudieron leer: ${fallidas.join(", ")}` };
  return { estado: "listo", motivo: "" };
};

/**
 * C.F. del Registro › Calificaciones con el mismo cálculo de esa página. Solo la
 * fila del estudiante (ids[0], la que muestra el Registro): un id legado como
 * «est-1» puede ser de otro (F7).
 * F7 (opción A): con `indicadores` ({ competencias, aspectos, instrumentos,
 * resultados, notas, nivel }) se aplica antes el cálculo desde las notas por
 * indicador, igual que al abrir el Registro (sin pisar lo puesto a mano), y se
 * explica de dónde sale cada celda.
 */
export const cfDelRegistro = ({ registroCalificaciones = null, ids = [], indicadores = null, estado = null } = {}) => {
  // Mismo estado que Mi Registro (lectura del registro + estadoCalculoCF): si el
  // cálculo no está «listo», ni nota ni situación; solo el motivo (2026-12-02).
  if (estado && estado.estado !== "listo") {
    return { cf: null, situacion: null, sinDatos: true, motivo: estado.motivo || "el cálculo aún no está listo" };
  }
  const propio = String(ids.filter(Boolean)[0] || "");
  const guardadas = registroCalificaciones?.notasEstudiantes?.[propio] || null;
  // Mismas columnas que el Registro: los bloques de competencias del registro oficial
  // (registroVista: guardado por competencia, cálculo en memoria, vista en bloques)
  const registro = columnasDelRegistro(indicadores?.competencias || [], { nivel: indicadores?.nivel, area: indicadores?.area });
  const competencias = registro.columnas;
  let notas = guardadas;
  if (competencias.length) {
    const { celdas } = celdasDesdeIndicadores({ ...indicadores, ids });
    notas = vistaEnColumnas(notasCalculadas(guardadas, { registro, celdas }), registro);
  }
  if (!notas) return null;
  const normalizadas = normalizarNotasCompetencias(notas, notas?.competencias?.length || 4);
  const resumen = calcularResumenEstudiante(normalizadas);
  if (!(resumen.cf > 0)) return null;
  const cf = { cf: resumen.cf, porCompetencia: resumen.compAvgs, situacion: resumen.situacion };
  if (!competencias.length) return cf;

  const nombreCelda = (ci, pi) => `${competencias[ci]?.id || `C${ci + 1}`} P${pi + 1}`;
  const desdeIndicadores = [], aMano = [], distintas = [];
  normalizadas.competencias.forEach((comp, ci) => comp.periodos.forEach((per, pi) => {
    if (per.p === "" || per.p === null || per.p === undefined) return;
    if (per.desactualizado) distintas.push({ celda: nombreCelda(ci, pi), aMano: mostrarPeriodo(per.p), calculo: mostrarPeriodo(per.valorCalculado) });
    if (per.origenCelda === "indicadores" && per.fuente === "instrumentos" && !per.ajusteManual) desdeIndicadores.push(nombreCelda(ci, pi));
    else aMano.push(nombreCelda(ci, pi));
  }));
  const conCalculo = calcularResumenEstudiante(notasConCalculoAceptado(normalizadas));
  return { ...cf, desdeIndicadores, aMano, distintas, cfConCalculo: distintas.length ? conCalculo.cf : null };
};

/** Totales de asistencia del pase de lista (Modo Aula) para el estudiante. */
export const asistenciaDe = ({ asistencia = [], ids = [] } = {}) => {
  const buscados = conjuntoIds(ids);
  const t = { dias: 0, presente: 0, tarde: 0, excusa: 0, ausente: 0 };
  for (const dia of asistencia) {
    const marca = Object.entries(dia?.marcas || {}).find(([k]) => buscados.has(String(k)))?.[1];
    if (!marca || !(marca in t)) continue;
    t.dias += 1;
    t[marca] += 1;
  }
  // Tardanza cuenta como asistió; la excusa no es falta
  t.porcentaje = t.dias ? Math.round(((t.presente + t.tarde + t.excusa) / t.dias) * 100) : null;
  return t;
};

/**
 * Informe a la familia de UN estudiante.
 * @param anotacionesElegidas  anotaciones anecdóticas que el docente marcó para compartir.
 */
export const construirInformeFamilia = ({
  estudiante = {}, cursoNombre = "", asignatura = "",
  actividades = [], resultados = [], aspectos = [], notas = [], registroCalificaciones = null,
  asistencia = [], anotacionesElegidas = [], ids = [], hoy = "", errores = {},
  competencias = [], instrumentos = [], nivel = "",
} = {}) => {
  const sinComprobar = [];
  if (errores.actividades || errores.resultados) sinComprobar.push("actividades");
  if (errores.registro) sinComprobar.push("notas por indicador");
  if (errores.calificaciones) sinComprobar.push("C.F. por competencias");
  if (errores.asistencia) sinComprobar.push("asistencia");
  if (errores.malla || errores.instrumentos) sinComprobar.push("C.F. desde los indicadores");

  const indicadores = errores.registro ? [] : notasPorIndicador({ aspectos, notas, ids });
  const codigosRegistro = new Set(indicadores.map((i) => i.codigo));
  // Resultados con indicadores que NO son columnas activas del Registro
  // (p. ej. listas de cotejo antiguas): se muestran aparte, con su origen.
  const buscados = conjuntoIds(ids);
  const otrosResultados = errores.resultados ? [] : agregarResultadosPorIndicador(
    resultados.filter((r) => buscados.has(String(r?.estudianteId || ""))),
  ).filter((i) => !codigosRegistro.has(i.codigo));

  const conNota = errores.actividades || errores.resultados ? [] : actividadesConNota({ actividades, resultados, ids });
  const pendientes = conNota.filter((a) =>
    (a.estado === "no_entrego" && !a.nota) || (a.estado === "pendiente" && a.fecha && hoy && a.fecha <= hoy));

  // F7: la C.F. con el MISMO estado que Mi Registro. Una lectura fallida (registro,
  // malla, notas por indicador, resultados o instrumentos) da «error»: sin número
  // (antes caía a las celdas guardadas, una instantánea). Sin malla = «listo» sin
  // celdas automáticas (las notas guardadas, como en el Registro).
  const estadoCF = estadoCfInforme({ errores, competencias });
  const puedeCalcular = estadoCF.estado === "listo" && competencias.length > 0;
  const cf = cfDelRegistro({
    registroCalificaciones, ids, estado: estadoCF,
    indicadores: puedeCalcular ? { competencias, aspectos, instrumentos, resultados, notas, nivel, area: asignatura } : null,
  });
  const promedioIndicadores = indicadores.length
    ? Math.round(indicadores.reduce((s, i) => s + (i.porcentaje ?? 0), 0) / indicadores.length)
    : null;

  return {
    estudiante: { nombre: estudiante.nombre || "", id: estudiante.id || "" },
    cursoNombre, asignatura, fecha: hoy,
    indicadores, otrosResultados,
    cf,
    // Aviso visible cuando las dos notas del Registro no dicen lo mismo; con la
    // C.F. calculada desde los indicadores (F7) la diferencia se explica celda a celda
    notasNoCoinciden: Boolean(cf?.cf && promedioIndicadores !== null && Math.abs(cf.cf - promedioIndicadores) >= 1),
    cfSinMalla: Boolean(cf?.cf && !puedeCalcular),
    promedioIndicadores,
    actividades: conNota,
    pendientes,
    asistencia: errores.asistencia ? null : asistenciaDe({ asistencia, ids }),
    apoyo: senalesNecesitaApoyo({ actividades, resultados, asistencia, ids, hoy, errores }),
    anotaciones: anotacionesElegidas.map((a) => ({
      fecha: fechaDia(a.fecha), hecho: a.hecho || a.texto || "", accion: a.accion || "", compromisos: a.compromisos || "",
    })),
    sinComprobar,
  };
};

const lineaAsistencia = (a) => (a && a.dias
  ? `${a.porcentaje} % (${a.dias} días: ${a.ausente} ausencia${a.ausente === 1 ? "" : "s"}, ${a.tarde} tardanza${a.tarde === 1 ? "" : "s"}, ${a.excusa} excusa${a.excusa === 1 ? "" : "s"})`
  : "sin pase de lista registrado");

const lineaPendiente = (a) => `Fase ${a.faseNumero}${a.faseNombre ? ` (${a.faseNombre})` : ""}: ${ETIQUETAS_ENTREGA[a.estado] || a.estado}`;

/** Texto de la plantilla (sin IA). Es también la única entrada de «Redactar con IA». */
export const textoInformeFamilia = (inf) => {
  const nombre = inf.estudiante.nombre || "El estudiante";
  const l = [];
  l.push(`Informe para la familia de ${nombre}${inf.cursoNombre ? ` · ${inf.cursoNombre}` : ""}${inf.asignatura ? ` · ${inf.asignatura}` : ""}${inf.fecha ? ` · ${inf.fecha}` : ""}`);
  l.push("");
  l.push("## Logros por indicador (Registro, desde las actividades)");
  if (!inf.indicadores.length) l.push("- Aún no hay indicadores evaluados.");
  for (const i of inf.indicadores) {
    l.push(`- ${i.texto || i.codigo}: ${FRASE_NIVEL[i.nivel] || "sin nivel"} (${i.obtenido}/${i.maximo} puntos, ${i.porcentaje} %${i.esParcial ? ", nota parcial" : ""}).`);
  }
  if (inf.otrosResultados.length) {
    l.push("");
    l.push("## Otros resultados de instrumentos (fuera de las columnas activas del Registro)");
    for (const o of inf.otrosResultados) l.push(`- ${o.codigo}: ${o.promedio} % (${o.evaluaciones} evaluación${o.evaluaciones === 1 ? "" : "es"}).`);
  }
  l.push("");
  l.push("## Calificación por competencias (Registro › Calificaciones)");
  l.push(inf.cf?.cf
    ? `- C.F.: ${inf.cf.cf} · ${inf.cf.situacion}.`
    : inf.cf?.motivo ? `- C.F.: sin datos (no se pudo calcular: ${inf.cf.motivo}).` : "- C.F.: sin datos (sin calificación por competencias registrada).");
  l.push(...lineasOrigenCF(inf).map((t) => `- ${t}`));
  l.push("");
  l.push("## Pendientes");
  if (!inf.pendientes.length) l.push("- No tiene actividades pendientes.");
  for (const p of inf.pendientes) l.push(`- ${lineaPendiente(p)}.`);
  l.push("");
  l.push("## Asistencia");
  l.push(`- ${lineaAsistencia(inf.asistencia)}.`);
  if (inf.apoyo.necesitaApoyo) {
    l.push("");
    l.push("## Necesita apoyo");
    for (const m of inf.apoyo.motivos) l.push(`- ${m.texto}`);
  }
  if (inf.anotaciones.length) {
    l.push("");
    l.push("## Observaciones del docente");
    for (const a of inf.anotaciones) l.push(`- ${a.fecha}: ${a.hecho}${a.compromisos ? ` Acuerdo: ${a.compromisos}` : ""}`);
  }
  if (inf.sinComprobar.length) {
    l.push("");
    l.push(`Sin comprobar (no se pudo leer): ${inf.sinComprobar.join(", ")}.`);
  }
  return l.join("\n");
};

/** De dónde sale la C.F. y por qué no coincide con el promedio por indicador (F7). */
export const lineasOrigenCF = (inf) => {
  const cf = inf.cf;
  if (!cf?.cf) return [];
  if (inf.cfSinMalla || !cf.aMano) {
    return inf.notasNoCoinciden
      ? [`Aviso: la C.F. (${cf.cf}) no coincide con el promedio por indicador (${inf.promedioIndicadores} %). Sin malla oficial del curso no se puede calcular desde los indicadores.`]
      : [];
  }
  const l = [];
  if (cf.desdeIndicadores.length) l.push(`Calculadas desde los indicadores: ${cf.desdeIndicadores.join(", ")}.`);
  if (cf.aMano.length) l.push(`Puestas a mano por el docente: ${cf.aMano.join(", ")}.`);
  for (const d of cf.distintas) l.push(`${d.celda}: a mano ${d.aMano}; según los indicadores ${d.calculo} (el docente aún no ha cambiado su nota).`);
  if (cf.cfConCalculo !== null && cf.cfConCalculo !== cf.cf) l.push(`Con el cálculo desde los indicadores, la C.F. sería ${cf.cfConCalculo}.`);
  if (inf.notasNoCoinciden) {
    l.push(`Por qué no es igual al promedio por indicador (${inf.promedioIndicadores} %): la C.F. promedia por competencia y período${cf.aMano.length ? " e incluye las notas puestas a mano" : ""}.`);
  }
  return l;
};

/** Texto corto para pegar en WhatsApp: logros, pendientes y asistencia. */
export const textoWhatsApp = (inf) => {
  const nombre = inf.estudiante.nombre || "el estudiante";
  const l = [`Saludos. Informe de ${nombre}${inf.asignatura ? ` en ${inf.asignatura}` : ""}${inf.fecha ? ` (${inf.fecha})` : ""}:`];
  const logros = inf.indicadores.map((i) => `${i.texto || i.codigo}: ${FRASE_NIVEL[i.nivel] || "sin nivel"} (${i.porcentaje} %)`);
  l.push(`✅ Logros: ${logros.length ? logros.join("; ") : "aún sin indicadores evaluados"}.`);
  l.push(`📌 Pendientes: ${inf.pendientes.length ? inf.pendientes.map(lineaPendiente).join("; ") : "ninguno"}.`);
  l.push(`🗓 Asistencia: ${lineaAsistencia(inf.asistencia)}.`);
  return l.join("\n");
};

const ESTILO_PDF = `body{font-family:system-ui,sans-serif;color:#111827;margin:24px;font-size:12px}
h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:16px 0 6px;border-bottom:1px solid #d1d5db;padding-bottom:3px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:4px 6px;text-align:left;vertical-align:top}
th{background:#f3f4f6}.aviso{color:#92400e}.meta{color:#4b5563}`;

/** HTML imprimible (PDF) del texto del informe: la plantilla o la redacción aprobada. */
export const htmlDocumento = (titulo, texto) => {
  const cuerpo = String(texto || "").split("\n").map((linea) => {
    if (linea.startsWith("## ")) return `<h2>${escHtml(linea.slice(3))}</h2>`;
    if (linea.startsWith("- ")) return `<li>${escHtml(linea.slice(2))}</li>`;
    if (!linea.trim()) return "";
    return `<p>${escHtml(linea)}</p>`;
  }).join("\n");
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escHtml(titulo)}</title><style>${ESTILO_PDF}</style></head>
<body><h1>${escHtml(titulo)}</h1>${cuerpo}<script>window.onload=()=>window.print()</script></body></html>`;
};

/**
 * Período (1-4) de una fecha: misma regla que la C.F. de F7
 * (celdasDesdeIndicadores), los cortes de Reportes del calendario MINERD.
 * null si no hay fecha o cae fuera del calendario cargado.
 */
export const periodoDeFecha = (nivel, fecha) => {
  const f = fechaDia(fecha);
  const corte = f ? proximaEntregaReportes(nivel, f) : null;
  const n = Number(String(corte?.periodo || "").replace(/\D/g, ""));
  return n >= 1 && n <= 4 ? n : null;
};

/**
 * Rango del período del año escolar de `hoy` (o del último cargado), para el
 * título. P1 no tiene «desde»: como en F7, todo lo anterior al primer corte es P1.
 * null si el nivel no tiene cortes de Reportes.
 */
export const rangoPeriodo = (nivel, numero, hoy) => {
  const cal = calendarioParaFecha(hoy)
    || Object.entries(CALENDARIOS_ESCOLARES).map(([anio, c]) => ({ anio, ...c })).pop();
  const nivelKey = cal ? proximaEntregaReportes(nivel, cal.docentes.inicio)?.nivel : "";
  const cortes = cal?.reportesEvaluacion?.[nivelKey] || [];
  const corte = cortes.find((c) => c.periodo === `P${numero}`);
  if (!corte) return null;
  const previo = cortes.find((c) => c.periodo === `P${numero - 1}`);
  return { numero, etiqueta: `P${numero}`, desde: previo ? restarDias(previo.fecha, -1) : "", hasta: corte.fecha };
};

/**
 * Promedio por indicador de UN período desde los resultados (registroNotas no
 * tiene fecha): por estudiante, consolidarNotaAspecto con sus resultados del
 * período. Como la C.F. de F7: solo cuenta quien tiene nota en el Registro, y
 * el ajuste manual vale si todo el indicador cae en un solo período.
 */
const indicadoresDelPeriodo = ({ aspectos, notas, instrumentos, resultados, estudiantes, periodoDe, periodo }) =>
  aspectos.filter(activo).map((aspecto) => {
    const aspectoId = String(aspecto.aspectoId || aspecto.id);
    const delAspecto = instrumentos.filter((ins) => (ins.aspectoRegistroIds || []).includes(aspecto.aspectoId || aspecto.id));
    const valores = [];
    for (const est of estudiantes) {
      const ids = conjuntoIds([est.id, ...(est.idsLegado || [])]);
      const propios = depurarDatosLegado({ resultados }, est.legadoAmbiguo).resultados.filter((r) => r?.estado === "evaluado"
        && ids.has(String(r.estudianteId || ""))
        && delAspecto.some((ins) => String(ins.id || ins.instrumentoId) === String(r.instrumentoId)));
      const periodos = new Set(propios.map(periodoDe).filter((p) => p !== null));
      const enPeriodo = propios.filter((r) => periodoDe(r) === periodo);
      if (!enPeriodo.length) continue;
      const nota = notas.find((n) => String(n?.aspectoId || "") === aspectoId && ids.has(String(n?.estudianteId || "")));
      const obtenido = numero(nota?.valorObtenido);
      if (obtenido === null) continue;
      const maximo = numero(nota?.puntajeMaximo) ?? numero(aspecto.puntajeMaximo);
      const valor = nota.ajusteManual && periodos.size === 1 && maximo
        ? Math.round((obtenido / maximo) * 100)
        : consolidarNotaAspecto({ aspecto, instrumentos, resultados: enPeriodo }).valorCalculado;
      if (valor !== null && Number.isFinite(Number(valor))) valores.push(Math.round(Number(valor)));
    }
    const promedio = valores.length ? Math.round(valores.reduce((s, v) => s + v, 0) / valores.length) : null;
    return {
      codigo: codigoDe(aspecto),
      texto: aspecto.aspectoVisible || aspecto.nombre || "",
      evaluados: valores.length,
      promedio,
      nivel: nivelLogroDesdePorcentaje(promedio),
    };
  }).filter((i) => i.evaluados > 0);

/**
 * Informe de coordinación de UN curso: % de entregas por actividad, promedio
 * por indicador (Registro), quién necesita apoyo y por qué, y asistencia.
 * Con `periodo` (1-4) cada dato se filtra por su fecha (decisión de César):
 * actividad = fecha ajustada o prevista; nota por indicador = fechaEvaluacion
 * de los resultados; asistencia = día. Lo que no tiene fecha se avisa en
 * `sinFecha`, nunca se reparte. Sin `periodo` = año completo (como en F6).
 */
export const construirInformeCurso = ({
  cursoNombre = "", asignatura = "", estudiantes = [], actividades = [], resultados = [],
  aspectos = [], notas = [], asistencia = [], hoy = "", errores = {},
  periodo = null, nivel = "", instrumentos = [],
} = {}) => {
  const rango = periodo ? rangoPeriodo(nivel, periodo, hoy) : null;
  // Fail-closed: sin cortes del nivel no se puede separar por período
  if (periodo && !rango) throw new Error(`No se puede separar por período: el nivel «${nivel || "sin nivel"}» no tiene cortes de Reportes en el calendario MINERD.`);

  const sinComprobar = [];
  if (errores.actividades) sinComprobar.push("entregas");
  if (errores.resultados) sinComprobar.push("resultados");
  if (errores.asistencia) sinComprobar.push("asistencia");
  if (errores.registro || (periodo && errores.instrumentos)) sinComprobar.push("promedio por indicador");

  // Filtro por período; lo que no tiene fecha se cuenta aparte
  const sinFecha = { actividades: [], resultados: 0, asistencia: 0 };
  const periodoResultado = (r) => periodoDeFecha(nivel, r?.fechaEvaluacion);
  let actividadesP = actividades, resultadosP = resultados, asistenciaP = asistencia;
  if (periodo) {
    actividadesP = actividades.filter((a) => {
      if (a?.activa === false) return false;
      const p = periodoDeFecha(nivel, fechaDeActividad(a));
      if (p === null) sinFecha.actividades.push(`Fase ${a.faseNumero}${a.faseNombre ? ` · ${a.faseNombre}` : ""}`);
      return p === periodo;
    });
    resultadosP = resultados.filter((r) => {
      const p = periodoResultado(r);
      if (p === null && r?.estado === "evaluado") sinFecha.resultados += 1;
      return p === periodo;
    });
    asistenciaP = asistencia.filter((dia) => {
      const p = periodoDeFecha(nivel, dia?.fecha);
      if (p === null) sinFecha.asistencia += 1;
      return p === periodo;
    });
  }
  // Ventana de ausencias: termina al cierre del período (o hoy si aún no cierra)
  const corteApoyo = rango && hoy && rango.hasta < hoy ? rango.hasta : hoy;

  const entregas = errores.actividades ? [] : actividadesP
    .filter((a) => a?.activa !== false)
    .map((a) => {
      const c = { entrego: 0, no_entrego: 0, excusa: 0, pendiente: 0 };
      for (const e of Object.values(a.entregas || {})) {
        const estado = e?.estado in c ? e.estado : "pendiente";
        c[estado] += 1;
      }
      const total = c.entrego + c.no_entrego + c.excusa + c.pendiente;
      return {
        faseNumero: a.faseNumero, faseNombre: a.faseNombre || "", ...c, total,
        excluidaDeNota: a.excluidaDeNota === true,
        porcentaje: total ? Math.round((c.entrego / total) * 100) : null,
      };
    })
    .sort((x, y) => x.faseNumero - y.faseNumero);

  const indicadores = periodo
    ? (errores.registro || errores.instrumentos || errores.resultados ? [] : indicadoresDelPeriodo({
        aspectos, notas, instrumentos, resultados, estudiantes, periodoDe: periodoResultado, periodo,
      }))
    : aspectos.filter(activo).map((aspecto) => {
      const valores = notas
        .filter((n) => String(n?.aspectoId || "") === String(aspecto.aspectoId || aspecto.id))
        .map((n) => numero(n.porcentaje) ?? (numero(n.valorObtenido) !== null && numero(n.puntajeMaximo)
          ? Math.round((numero(n.valorObtenido) / numero(n.puntajeMaximo)) * 100) : null))
        .filter((v) => v !== null);
      const promedio = valores.length ? Math.round(valores.reduce((s, v) => s + v, 0) / valores.length) : null;
      return {
        codigo: codigoDe(aspecto),
        texto: aspecto.aspectoVisible || aspecto.nombre || "",
        evaluados: valores.length,
        promedio,
        nivel: nivelLogroDesdePorcentaje(promedio),
      };
    }).filter((i) => i.evaluados > 0);

  const porEstudiante = estudiantes.map((est) => {
    const ids = [est.id, ...(est.idsLegado || [])];
    // F7: un «est-N» ambiguo cuenta solo para quien dice su nombre guardado
    const propios = depurarDatosLegado({ resultados: resultadosP, asistencia: asistenciaP }, est.legadoAmbiguo);
    return {
      nombre: est.nombre || est.id,
      apoyo: senalesNecesitaApoyo({ actividades: actividadesP, ...propios, ids, hoy: corteApoyo, errores }),
      asistencia: errores.asistencia ? null : asistenciaDe({ asistencia: propios.asistencia, ids }),
    };
  });
  const conAsistencia = porEstudiante.filter((e) => e.asistencia?.dias);
  return {
    cursoNombre, asignatura, fecha: hoy,
    periodo: rango,
    sinFecha: periodo ? sinFecha : null,
    entregas, indicadores,
    apoyo: porEstudiante.filter((e) => e.apoyo.necesitaApoyo).map((e) => ({ nombre: e.nombre, motivos: e.apoyo.motivos.map((m) => m.texto) })),
    asistencia: errores.asistencia ? null : {
      diasRegistrados: asistenciaP.length,
      promedio: conAsistencia.length
        ? Math.round(conAsistencia.reduce((s, e) => s + e.asistencia.porcentaje, 0) / conAsistencia.length) : null,
      ausencias: porEstudiante.filter((e) => e.asistencia?.ausente).map((e) => ({ nombre: e.nombre, ausente: e.asistencia.ausente })),
    },
    totalEstudiantes: estudiantes.length,
    sinComprobar,
  };
};

/** HTML imprimible (PDF) de la tabla de coordinación. */
export const htmlInformeCurso = (inf) => {
  const fila = (celdas) => `<tr>${celdas.map((c) => `<td>${escHtml(c)}</td>`).join("")}</tr>`;
  const cab = (celdas) => `<tr>${celdas.map((c) => `<th>${escHtml(c)}</th>`).join("")}</tr>`;
  const p = inf.periodo;
  const periodoTxt = p ? `${p.etiqueta} (${p.desde ? `${p.desde} → ` : "hasta "}${p.hasta})` : "Año completo";
  const titulo = `Informe para coordinación · ${inf.cursoNombre}${inf.asignatura ? ` · ${inf.asignatura}` : ""} · ${periodoTxt}`;
  const partes = [];
  partes.push(`<p class="meta">${escHtml(`${inf.totalEstudiantes} estudiantes · ${periodoTxt} · datos registrados hasta ${inf.fecha}`)}</p>`);
  if (p) partes.push(`<p class="meta">${escHtml("Período por fecha (cortes de Reportes del calendario MINERD): actividad = fecha ajustada o prevista; indicador = fecha de evaluación de los resultados; asistencia = día.")}</p>`);
  if (inf.sinComprobar.length) partes.push(`<p class="aviso">${escHtml(`Sin comprobar (no se pudo leer): ${inf.sinComprobar.join(", ")}.`)}</p>`);
  const sf = inf.sinFecha;
  if (sf?.actividades.length) partes.push(`<p class="aviso">${escHtml(`Sin fecha, no incluidas en ${p.etiqueta}: ${sf.actividades.join(", ")}.`)}</p>`);
  if (sf?.resultados) partes.push(`<p class="aviso">${escHtml(`${sf.resultados} resultado${sf.resultados === 1 ? "" : "s"} evaluado${sf.resultados === 1 ? "" : "s"} sin fecha de evaluación (o fuera del calendario), no incluido${sf.resultados === 1 ? "" : "s"} en ${p.etiqueta}.`)}</p>`);
  if (sf?.asistencia) partes.push(`<p class="aviso">${escHtml(`${sf.asistencia} día${sf.asistencia === 1 ? "" : "s"} de pase de lista fuera del calendario, no incluido${sf.asistencia === 1 ? "" : "s"} en ${p.etiqueta}.`)}</p>`);

  partes.push("<h2>Entregas por actividad</h2>");
  partes.push(inf.entregas.length
    ? `<table>${cab(["Fase", "Entregó", "No entregó", "Excusa", "Pendiente", "% entregas"])}${inf.entregas.map((e) => fila([
        `Fase ${e.faseNumero}${e.faseNombre ? ` · ${e.faseNombre}` : ""}${e.excluidaDeNota ? " (excluida de la nota)" : ""}`,
        e.entrego, e.no_entrego, e.excusa, e.pendiente, e.porcentaje === null ? "—" : `${e.porcentaje} %`,
      ])).join("")}</table>`
    : "<p>Sin actividades registradas.</p>");

  partes.push(p ? `<h2>Promedio por indicador (resultados de ${escHtml(p.etiqueta)})</h2>` : "<h2>Promedio por indicador (Registro)</h2>");
  partes.push(inf.indicadores.length
    ? `<table>${cab(["Indicador", "Aspecto", "Evaluados", "Promedio", "Nivel"])}${inf.indicadores.map((i) => fila([
        i.codigo, i.texto, i.evaluados, `${i.promedio} %`, i.nivel,
      ])).join("")}</table>`
    : "<p>Aún no hay indicadores evaluados.</p>");

  partes.push("<h2>Necesitan apoyo</h2>");
  partes.push(inf.apoyo.length
    ? `<table>${cab(["Estudiante", "Motivo"])}${inf.apoyo.map((a) => fila([a.nombre, a.motivos.join(" ")])).join("")}</table>`
    : "<p>Ningún estudiante con señales de apoyo.</p>");

  partes.push("<h2>Asistencia (pase de lista)</h2>");
  if (!inf.asistencia) partes.push("<p class=\"aviso\">Sin comprobar.</p>");
  else {
    partes.push(`<p>${escHtml(`${inf.asistencia.diasRegistrados} días con pase de lista · asistencia promedio ${inf.asistencia.promedio === null ? "—" : `${inf.asistencia.promedio} %`}`)}</p>`);
    if (inf.asistencia.ausencias.length) {
      partes.push(`<table>${cab(["Estudiante", "Ausencias"])}${inf.asistencia.ausencias.map((a) => fila([a.nombre, a.ausente])).join("")}</table>`);
    }
  }
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escHtml(titulo)}</title><style>${ESTILO_PDF}</style></head>
<body><h1>${escHtml(titulo)}</h1>${partes.join("\n")}<script>window.onload=()=>window.print()</script></body></html>`;
};
