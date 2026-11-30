/**
 * Cálculo de la nota al aplicar un instrumento (InstrumentosPage › Aplicar).
 * PURO: sin React ni Firestore, para poder probarlo con node.
 *
 * Reglas (César, 2026-11-30):
 *  - El máximo de una rúbrica con puntos por criterio es la SUMA de esos puntos,
 *    no el total de la plantilla (antes quedaba en 50 aunque sumaran 100).
 *  - Un solo redondeo, a 2 decimales: la nota es la suma real de puntos (92.5).
 *  - Nada empieza marcado: un criterio sin marcar no vale Nivel 4 ni "Sí".
 */

const dosDecimales = (valor) => Number(Number(valor).toFixed(2));

/** Suma de puntajeMaximo de los criterios; null si la rúbrica no tiene puntos por criterio. */
export const maximoDeCriterios = (estructura) => {
  const criterios = estructura?.criterios || [];
  if (!criterios.some((criterio) => Number(criterio.puntajeMaximo) > 0)) return null;
  return dosDecimales(criterios.reduce((suma, criterio) => suma + (Number(criterio.puntajeMaximo) || 0), 0));
};

/** puntajeMaximo de cada criterio como número (el input lo guardaba como texto). */
export const criteriosConPuntajeNumerico = (estructura) => {
  if (!Array.isArray(estructura?.criterios)) return estructura;
  return {
    ...estructura,
    criterios: estructura.criterios.map((criterio) => (
      criterio.puntajeMaximo === undefined || criterio.puntajeMaximo === null || criterio.puntajeMaximo === ""
        ? criterio
        : { ...criterio, puntajeMaximo: Number(criterio.puntajeMaximo) || 0 }
    )),
  };
};

/**
 * Puntos de una rúbrica ponderada. Usa los puntos del nivel guardados en el
 * criterio (puntajesNiveles); si no los tiene, puntajeMaximo × nivel / 4.
 * Devuelve { obtenido, maximo, porcentaje } sin redondeo intermedio, o null si
 * la rúbrica no tiene puntos por criterio.
 */
export const resultadoCriteriosPonderados = (estructura, evaluacion = {}) => {
  const maximo = maximoDeCriterios(estructura);
  if (maximo === null) return null;
  const obtenido = (estructura?.criterios || []).reduce((suma, criterio) => {
    const nivel = Number(evaluacion[criterio.id]);
    if (!Number.isFinite(nivel) || nivel < 1) return suma;
    const puntajeNivel = Number(criterio.puntajesNiveles?.[`nivel${nivel}`]);
    if (Number.isFinite(puntajeNivel)) return suma + puntajeNivel;
    return suma + (Number(criterio.puntajeMaximo) || 0) * (nivel / 4);
  }, 0);
  return {
    obtenido: dosDecimales(obtenido),
    maximo,
    porcentaje: maximo ? dosDecimales((obtenido / maximo) * 100) : 0,
  };
};

/**
 * Lo que el docente no ha marcado. `clase`: "binario" (Sí/No), "escala"
 * (1–4) o "criterios" (niveles de rúbrica). Devuelve los textos de las filas.
 */
export const filasSinMarcar = (clase, estructura, evaluacion = {}) => {
  if (clase === "binario") {
    return (estructura?.indicadores || [])
      .filter((item) => evaluacion[item.id] !== true && evaluacion[item.id] !== false)
      .map((item) => item.indicador || item.id);
  }
  if (clase === "escala") {
    return (estructura?.indicadores || [])
      .filter((item) => !(Number(evaluacion[item.id]) >= 1))
      .map((item) => item.indicador || item.id);
  }
  if (clase === "criterios") {
    return (estructura?.criterios || [])
      .filter((criterio) => !(Number(evaluacion[criterio.id]) >= 1))
      .map((criterio) => criterio.criterio || criterio.id);
  }
  return [];
};

/**
 * Calificación libre (instrumentos sin casillas): un campo vacío no es 0.
 * true si no hay número que guardar.
 */
export const calificacionLibreVacia = (valor) => {
  if (valor === null || valor === undefined) return true;
  const texto = String(valor).trim();
  return texto === "" || !Number.isFinite(Number(texto));
};

/**
 * La aplicación ya evaluada de este estudiante en el instrumento, o null.
 * Las aplicaciones antiguas no tienen `estado`: cuentan como evaluadas si
 * tienen nota. Ojo: Number(null) es 0, por eso se mira null aparte.
 * Solo mira instrumento.aplicaciones (lo que escribe esta página); una nota
 * puesta desde Modo Aula vive en instrumentoResultados y no aparece aquí.
 */
export const aplicacionEvaluadaPrevia = (aplicaciones = [], estudianteId) => {
  const previa = (aplicaciones || []).find((a) => String(a?.estudianteId ?? "") === String(estudianteId ?? ""));
  if (!previa) return null;
  if ((previa.estado || "evaluado") !== "evaluado") return null;
  const bruto = previa.calificacionObtenida ?? previa.puntosObtenidos;
  if (bruto === null || bruto === undefined || bruto === "") return null;
  const obtenido = Number(bruto);
  if (!Number.isFinite(obtenido)) return null;
  const maximo = Number(previa.valorMaximo);
  return { obtenido, maximo: Number.isFinite(maximo) && maximo > 0 ? maximo : null };
};

/** Texto de la confirmación antes de reemplazar una nota por «No entregó». */
export const textoReemplazoNoEntrego = (previa) =>
  `Ya tiene ${previa.obtenido}${previa.maximo ? `/${previa.maximo}` : ""}. ¿Reemplazar por «No entregó»?`;

/** Nota de un resultado de instrumentoResultados si está evaluado, o null. */
export const resultadoEvaluadoPrevio = (resultado) => {
  if (!resultado || resultado.estado !== "evaluado") return null;
  const bruto = resultado.puntajeObtenido;
  if (bruto === null || bruto === undefined || bruto === "") return null;
  const obtenido = Number(bruto);
  if (!Number.isFinite(obtenido)) return null;
  const maximo = Number(resultado.puntajeMaximo);
  return { obtenido, maximo: Number.isFinite(maximo) && maximo > 0 ? maximo : null };
};

/**
 * ¿Hay que preguntar antes de guardar «No entregó»?
 * - El resultado (instrumentoResultados/{instrumentoId}__{estudianteId}) es la
 *   fuente de verdad y cubre la nota puesta desde Modo Aula: si existe, manda él.
 * - Si no existe, se mira instrumento.aplicaciones (notas del puente legacy).
 * - Si la lectura falló, no se sabe: se pregunta igual (sin fallback silencioso).
 * Devuelve { mensaje } para la confirmación, o null si se puede guardar directo.
 */
export const confirmacionNoEntrego = ({ resultado = null, lecturaFallida = false, aplicaciones = [], estudianteId }) => {
  const deAplicaciones = aplicacionEvaluadaPrevia(aplicaciones, estudianteId);
  if (lecturaFallida) {
    return {
      mensaje: deAplicaciones
        ? `${textoReemplazoNoEntrego(deAplicaciones)} (No se pudo comprobar la nota guardada en la nube.)`
        : "No se pudo comprobar si ya tiene una nota guardada. ¿Guardar «No entregó» de todos modos?",
    };
  }
  const previa = resultado ? resultadoEvaluadoPrevio(resultado) : deAplicaciones;
  return previa ? { mensaje: textoReemplazoNoEntrego(previa) } : null;
};

/**
 * Mensaje de éxito al guardar una aplicación. Si el instrumento no está ligado
 * a ningún indicador (sin aspectoRegistroIds), el Registro no cambia y se dice.
 * Por el puente legacy sí se escribe una nota en el Registro.
 */
export const textoGuardadoAplicacion = ({ noEntrego = false, aspectoRegistroIds = [], viaLegacy = false } = {}) => {
  const sinIndicador = !viaLegacy && !(aspectoRegistroIds || []).length;
  if (sinIndicador) {
    return noEntrego
      ? "Guardado como «No entregó» en el instrumento. No está ligado a ningún indicador: el Registro no cambia."
      : "Guardado en el instrumento. No está ligado a ningún indicador: el Registro no cambia.";
  }
  return noEntrego
    ? "Guardado como «No entregó»: no cuenta en la nota hasta que decidas."
    : "Evaluación guardada, evidencia creada y Registro actualizado.";
};
