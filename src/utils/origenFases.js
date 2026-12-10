/**
 * Fases y clases que DocenteOS armó desde la BASE CURRICULAR porque la IA no las
 * redactó (unidadAprendizajeService: construirWeekPlanBaseCurricular). PURO.
 *
 * Unidades nuevas: cada fase guarda `origen: { tipo: "ia" | "base_curricular", motivo,
 * generadaEn, revisadaPorDocente? }` y cada clase `origen` (en `fasesSemanales[].dias[]`
 * y en `capaCurricular.clases[]`).
 * Unidades guardadas antes: la marca se deduce de `contenido.fasesBaseCurricular`
 * ([{ semana, fase, nombre, motivo }]); no se migra nada.
 *
 * Verificación: scripts/test-origen-fases.mjs
 */
export const ORIGEN_BASE = "base_curricular";

const txt = (x) => String(x ?? "").trim();

/** Fases de base curricular de una unidad (contenido), con sus clases y si ya se revisaron. */
export const fasesDeBaseCurricular = (unidad = {}) => {
  const fases = Array.isArray(unidad?.fasesSemanales) ? unidad.fasesSemanales : [];
  const lista = Array.isArray(unidad?.fasesBaseCurricular) ? unidad.fasesBaseCurricular : [];
  return fases.map((fase) => {
    const deLista = lista.find((b) => txt(b?.fase) === txt(fase?.numero));
    const esBase = fase?.origen?.tipo ? fase.origen.tipo === ORIGEN_BASE : Boolean(deLista);
    if (!esBase) return null;
    return {
      numero: fase.numero,
      nombre: txt(fase.nombre || deLista?.nombre),
      motivo: txt(fase.origen?.motivo || deLista?.motivo),
      revisada: fase.origen?.revisadaPorDocente === true,
      contingenciaSinIA: deLista?.contingenciaSinIA === true,
      clases: (fase.dias || []).map((d) => d?.numeroGlobal ?? d?.numero).filter((n) => n !== undefined && n !== null).map(Number),
    };
  }).filter(Boolean);
};

/** ¿Esta fase de la unidad la armó la base curricular? */
export const faseEsDeBase = (unidad, fase) => fasesDeBaseCurricular(unidad).some((f) => txt(f.numero) === txt(fase?.numero));

/** Fases de base que el docente aún no ha marcado como revisadas (las que necesitan aviso). */
export const fasesDeBaseSinRevisar = (unidad) => fasesDeBaseCurricular(unidad).filter((f) => !f.revisada);

/**
 * Marca una fase de base como revisada por el docente: el aviso desaparece, la marca
 * de origen se queda (sigue sin ser de la IA). Devuelve una unidad NUEVA.
 */
export const marcarFaseRevisada = (unidad = {}, numeroFase, ahora = new Date().toISOString()) => ({
  ...unidad,
  fasesSemanales: (unidad.fasesSemanales || []).map((fase) => (txt(fase?.numero) !== txt(numeroFase) ? fase : {
    ...fase,
    origen: {
      ...(fase.origen || {}),
      tipo: ORIGEN_BASE,
      ...(fase.origen?.motivo ? {} : { motivo: txt((unidad.fasesBaseCurricular || []).find((b) => txt(b?.fase) === txt(numeroFase))?.motivo) }),
      revisadaPorDocente: true,
      revisadaEn: ahora,
    },
  })),
});

/**
 * ¿Esta clase de la capa curricular (Modo Aula, mapa de clases) es de base curricular?
 * `contenido` (opcional) sirve para las unidades guardadas antes de que la clase
 * llevara su propia marca: se busca su número en las fases de base.
 */
export const claseEsDeBase = (clase = {}, contenido = null) => {
  if (clase?.origen) return clase.origen === ORIGEN_BASE;
  if (!contenido) return false;
  const numero = Number(clase?.numeroClase ?? clase?.numeroGlobal);
  if (!Number.isFinite(numero)) return false;
  return fasesDeBaseCurricular(contenido).some((f) => f.clases.includes(numero));
};
