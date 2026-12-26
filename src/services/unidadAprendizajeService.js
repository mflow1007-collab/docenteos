/**
 * Servicio: Generador de Unidad de Aprendizaje — formato MINERD
 */

import { mezclarIndicadoresDebiles, resolverDebilesContraMalla } from "./diagnosticoIntegrationService.js";
import { resolverClave } from "../planning/areaAsignaturaMap.js";
import { getActividades } from "./bancoPedagogicoService.js";
import { combinarActividad } from "./combinadorActividadesService.js";
import { getCurricularContentForUnit, temasOficialesDeMalla, localizarPlaceholdersProhibidos } from "./bancoConocimientoService.js";
import { buildEspecificacionCurricular, generateWeekPlan, validarVozActividad, getFocoGramatical, validarProductoFinalAutentico, esErrorCreditosAgotados } from "./phaseAService.js";
import {
  resolverFocosCurriculares,
  obtenerPerfilPedagogicoArea,
  seleccionarRelacionParaEvidencia,
  extraerCriteriosEvaluacionCanonicos,
} from "./curriculumBrainService.js";
import { NIVELES_RUBRICA_GUIA, DESCRIPTORES_RUBRICA_POR_ACCION } from "../data/descriptoresRubricaGuia2025.js";
import {
  distribuirTemasEnSemanas,
  obtenerTemaSemana,
  sugerirTemaOficial,
  construirProductoEstructurado,
  formatearProductoFinal,
} from "./curriculumCombinacionService.js";
import { escHtml, escProfundo, markdownLigeroSeguro, cursivaMarkdownSegura } from "../utils/html.js";
import { logCaidaBaseCurricular, logFaseRedaccionFallida } from "./ai/usage.js";
import { prepararPlanMaestroGeneracion, armarEntradaPlanMaestro } from "./vistaPreviaPlanMaestroService.js";
import { bienvenidaFueraDeLugar, tituloSinBienvenida, modeloRepetido, seccionPrincipal, presupuestoDesarrollo, repartoConMinimo, vincularInstrumentosConClases, conGuiaEnTextos, fasesDeActividades, conReemplazos, focoDeFila, minutosInicioPresentacion, diagnosticoDeFases, titulosParecidos, titulosSimilares, alcanceDeSituacion, semillaVigente, asuntoDeLectura, sinEquiposEnModelo, sinEquiposEnTodo, tituloConLaFuncion, conConcordanciaEnTitulo, adaptacionSinTecnologia, adaptacionesNEAEDelMenu, avisoAudienciaMultiple, conObservacionesFijas, sinEstrategiasAjenas, sinEncuestaSiNoHay, recursosSinTruncar, conNivelSatisfactorio, tituloDeClase, titulosDeTareas, sinLugaresEnClase, armarMapaClases, ponerSecuencias, fallosQueDetienen, planDesdeMapa, conFichaDeUnidad, ambienteDeMapa, evaluacionDeFila, EVALUACION_CIERRE_MAPA, EVALUACION_INICIO_MAPA, humanosDeFila, muestraDeAudiencia, tituloCorto, tituloConSeccionTrabajada, minutosConTope, didacticosDeFila, conFirmas, inicioPresentacion, minutosPorTarea, sinEquipos, sinGrabado, conTitulosCorregidos, necesitaLugares, ampliacionSinLugares, minutosConDiagnostico, INICIO_PRIMERA_CLASE, organizadorDesdeMapa, checklistDesdeMapa } from "./mapaClasesService.js";
import { versionDeBuild } from "../utils/buildInfo.js";
import { ALCANCE_POR_SEMILLA, ASUNTO_LECTURA_POR_SEMILLA, ASUNTO_LECTURA_GENERAL, FUENTE_POR_SEMILLA, NOMBRE_MODELO_POR_SEMILLA, NOMBRE_MODELO_GENERAL, RETROALIMENTACION_SEGUNDA_CLASE } from "../data/tareasPorTipoTrabajo.js";
import { audienciasDeSituacion } from "./situacionAprendizajeService.js";
import {
  revisarUnidadConMapa, motivosClaseFinal, contenidosNoVistosEnUnidad, avisosParaAdministrador, construirContratoFase, recogerAmpliacion, recortarIndicador, segmentarIndicador, validarUnidadPlanMaestro,
  seccionesDeClase, estructurasDeMalla, ampliacionUsadaEnClases, VERBOS_IDIOMA, VERBOS_GESTION, conSecundariasDelCodigo,
} from "./redaccionFaseService.js";

// ─── Constantes ───────────────────────────────────────────────────────────────

const NOMBRES_FASES = [
  "Presentación de la Situación de Aprendizaje y apropiación de la unidad",
  "Desarrollo y exploración de los aprendizajes",
  "Profundización y aplicación de los aprendizajes",
  "Integración y consolidación de los saberes",
  "Síntesis y evaluación de los aprendizajes",
  "Cierre, socialización y evaluación sumativa",
];

// Pasos que PROGRESAN en los días de desarrollo de la fase final (integración).
// Antes todos los días de desarrollo repetían el mismo ensayo; ahora cada uno
// avanza hacia el producto (redactar → mejorar/integrar → afinar). Se conserva
// la esencia (fase de integración/socialización) pero los días no se clonan.
// Cada entrada es un micro-momento: { rotulo, actividades(ctx) }.
const INTEGRACION_DESARROLLO_PASOS = [
  {
    rotulo: "Redacción y primer ensayo del producto",
    intencion: ({ productoNombre, piezaProducto }) => `Desde el inicio hasta el final de la clase, los estudiantes redactan y ensayan por primera vez ${piezaProducto}, recibiendo retroalimentación de sus pares para avanzar hacia ${productoNombre}.`,
    actividades: ({ productoNombre, piezaProducto }) => [
      `Observan con propósito (Listen and Evaluate) una presentación modelo y evalúan con una rúbrica sencilla qué la hace clara (volumen, orden, contacto visual).`,
      `Redactan ${piezaProducto} con introducción, secciones del producto y un cierre con recomendación.`,
      `Ensayan en parejas (Pair Rehearsal): uno presenta y el otro completa una ficha de retroalimentación "dos estrellas y un deseo".`,
      `Ajustan ${piezaProducto} con la retroalimentación recibida antes de integrarlo a ${productoNombre}.`,
    ],
  },
  {
    rotulo: "Mejora e integración de las piezas",
    intencion: ({ productoNombre }) => `Desde el inicio hasta el final de la clase, los estudiantes integran y mejoran las piezas del portafolio para consolidar ${productoNombre}, verificando su coherencia y aplicando la retroalimentación recibida.`,
    actividades: ({ productoNombre, piezaProducto }) => [
      `Revisan todas las piezas del portafolio y verifican que ${productoNombre} esté completo, ordenado y coherente entre sus secciones.`,
      `Integran la retroalimentación del ensayo anterior en ${piezaProducto}, mejorando claridad, vocabulario y transiciones.`,
      `Practican en tríos una ronda de presentación cronometrada y anotan un aspecto a pulir en cada intervención.`,
      `Aplican una mejora concreta a ${productoNombre} y registran su avance en el portafolio.`,
    ],
  },
  {
    rotulo: "Afinamiento y preparación de la presentación final",
    intencion: ({ productoNombre }) => `Desde el inicio hasta el final de la clase, los estudiantes afinan y ensayan la versión final de ${productoNombre}, dejándolo listo para socializar ante su audiencia.`,
    actividades: ({ productoNombre, piezaProducto }) => [
      `Escuchan una presentación modelo final (Listen and Decide) y deciden qué estrategias la hacen convincente para su audiencia.`,
      `Afinan ${piezaProducto}: ensayan la entrada, el orden de las secciones y el cierre con una recomendación auténtica.`,
      `Realizan un ensayo general ante otro grupo, reciben coevaluación con la rúbrica del producto y ajustan lo señalado.`,
      `Dejan ${productoNombre} listo para socializar y preparan los apoyos (imágenes, guion, materiales) de la presentación.`,
    ],
  },
];

// ─── Gramática FUNCIONAL en las clases de práctica (Fase 2-3, idiomas) ─────────
// El usuario pidió que la estructura no se enseñe como regla suelta ni con una
// plantilla idéntica cada día, sino "aprendiendo haciendo": modelo
// contextualizado → observación → explicación breve SOLO cuando hace falta →
// tarea comunicativa → retroalimentación y mejora. Para que no se repita, hay
// varias secuencias que rotan por día; además se distingue si la estructura es
// NUEVA (necesita descubrimiento + explicación breve) o una REAPLICACIÓN (se
// recupera y se transfiere a un contexto nuevo, sin re-explicar la regla).
//
// Cada variante recibe {estructura, funcion, vocabTxt, temaSemana, interaccion,
// piezaProducto, productoNombre, listening} y devuelve los pasos del Desarrollo.
const SECUENCIAS_GRAMATICA_FUNCIONAL = [
  {
    rotulo: "Modelo → uso guiado → producción",
    nueva: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Escuchan o leen con propósito (${listening.nombre}) un modelo auténtico sobre ${temaSemana} donde alguien usa ${estructura} para ${funcion}; ${listening.consigna}.`,
      `Observan cómo funciona ${estructura} en ese modelo: subrayan los ejemplos e infieren en parejas cuándo y para qué se usa. El docente aclara en no más de tres minutos la forma clave (solo lo imprescindible para usarla).`,
      interaccion,
      `Elaboran ${piezaProducto} usando ${estructura} con vocabulario del tema (${vocabTxt}) para ${funcion} en su propio contexto. (Aporte a ${productoNombre}.)`,
      `Socializan su producción, reciben retroalimentación de un compañero ("una estrella y un deseo") y corrigen un detalle de ${estructura} antes de guardarla en el portafolio.`,
    ],
    reaplicacion: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Recuperan ${estructura} con un ejemplo breve de la clase anterior y anticipan cómo la usarán hoy para ${funcion} en un nuevo contexto de ${temaSemana}.`,
      `Escuchan o leen con propósito (${listening.nombre}) un modelo nuevo y ${listening.consigna}, comparándolo con lo que ya practicaron.`,
      interaccion,
      `Amplían ${piezaProducto} transfiriendo ${estructura} a situaciones y vocabulario nuevos del tema (${vocabTxt}). (Aporte a ${productoNombre}.)`,
      `Intercambian su producción, reciben una sugerencia concreta y aplican una mejora antes de integrarla al portafolio.`,
    ],
  },
  {
    rotulo: "Tarea comunicativa → necesidad de la estructura",
    nueva: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Enfrentan una tarea comunicativa breve sobre ${temaSemana} (${funcion}) y descubren que les falta una forma para lograrla con claridad.`,
      `Observan un modelo (${listening.nombre}) donde ${estructura} resuelve esa necesidad; ${listening.consigna}. El docente da una explicación breve (dos o tres minutos) solo de lo necesario para usarla.`,
      interaccion,
      `Vuelven a la tarea y la completan ahora con ${estructura} y vocabulario del tema (${vocabTxt}), elaborando ${piezaProducto}. (Aporte a ${productoNombre}.)`,
      `Presentan su versión mejorada a un compañero, reciben retroalimentación y ajustan ${estructura} antes de archivarla en el portafolio.`,
    ],
    reaplicacion: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Retoman una tarea comunicativa de ${temaSemana} (${funcion}) y valoran qué de lo ya aprendido pueden reutilizar.`,
      `Comparan con un modelo breve (${listening.nombre}) y ${listening.consigna}, notando variantes de ${estructura} sin necesidad de re-explicar la regla.`,
      interaccion,
      `Resuelven la tarea con ${estructura} aplicada a vocabulario nuevo del tema (${vocabTxt}) y suman el resultado a ${piezaProducto}. (Aporte a ${productoNombre}.)`,
      `Socializan, reciben una sugerencia y aplican una mejora concreta antes de guardar la pieza.`,
    ],
  },
  {
    rotulo: "Observación de contrastes → uso propio",
    nueva: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Escuchan o leen con propósito (${listening.nombre}) dos ejemplos contrastados sobre ${temaSemana}: uno que usa ${estructura} correctamente y otro que no logra ${funcion}; ${listening.consigna}.`,
      `En parejas, descubren qué hace funcionar el primer ejemplo y formulan con sus palabras cómo se usa ${estructura}. El docente confirma o precisa en pocas palabras solo lo esencial.`,
      interaccion,
      `Producen su propio ejemplo usando ${estructura} y vocabulario del tema (${vocabTxt}) para ${funcion}, elaborando ${piezaProducto}. (Aporte a ${productoNombre}.)`,
      `Intercambian producciones, marcan una fortaleza y una mejora en el uso de ${estructura} y ajustan antes de guardarla.`,
    ],
    reaplicacion: ({ estructura, funcion, vocabTxt, temaSemana, interaccion, piezaProducto, productoNombre, listening }) => [
      `Revisan un ejemplo propio de la clase anterior con ${estructura} y deciden cómo mejorarlo o ampliarlo para ${funcion}.`,
      `Escuchan o leen con propósito (${listening.nombre}) un modelo más completo y ${listening.consigna}, tomando ideas para su nueva versión.`,
      interaccion,
      `Reescriben o amplían ${piezaProducto} aplicando ${estructura} a vocabulario nuevo del tema (${vocabTxt}). (Aporte a ${productoNombre}.)`,
      `Comparten, reciben retroalimentación y aplican una mejora concreta antes de integrarla al portafolio.`,
    ],
  },
];

const ESTRATEGIAS_POR_AREA = {
  "Inglés": "Enfoque Comunicativo (Communicative Language Teaching)",
  "Lengua Española": "Enfoque Comunicativo Funcional y Lectoescritura",
  "Matemática": "Resolución de Problemas y Aprendizaje Colaborativo",
  "Ciencias de la Naturaleza": "Indagación Científica y Aprendizaje Basado en Preguntas",
  "Ciencias Sociales": "Aprendizaje Basado en Proyectos y Análisis Crítico",
  "Educación Artística": "Aprendizaje Experiencial y Expresión Creativa",
  "Educación Física": "Aprendizaje Cooperativo y Desarrollo Motor",
  "Formación Integral Humana y Religiosa": "Diálogo de Saberes y Reflexión Ética",
  "Francés": "Enfoque Comunicativo y Aprendizaje Significativo",
};

const COMPETENCIAS_FUND_POR_AREA = {
  "Inglés":                               ["Comunicativa", "Científica y Tecnológica"],
  "Lengua Española":                      ["Comunicativa", "Pensamiento Lógico, Creativo y Crítico"],
  "Matemática":                           ["Pensamiento Lógico, Creativo y Crítico", "Resolución de Problemas"],
  "Ciencias de la Naturaleza":            ["Científica y Tecnológica", "Ambiental y de la Salud"],
  "Ciencias Sociales":                    ["Ética y Ciudadana", "Ambiental y de la Salud"],
  "Educación Física":                     ["Desarrollo Personal y Espiritual", "Ambiental y de la Salud"],
  "Educación Artística":                  ["Comunicativa", "Desarrollo Personal y Espiritual"],
  "Formación Integral Humana y Religiosa":["Desarrollo Personal y Espiritual", "Ética y Ciudadana"],
  "Francés":                              ["Comunicativa", "Científica y Tecnológica"],
};

// ─── Helpers de contenido por área ────────────────────────────────────────────

const getEstrategia = (area) =>
  ESTRATEGIAS_POR_AREA[area] || "Aprendizaje Colaborativo e Indagación Dialógica";

// ─── R10/R11 — Estrategias E-A OFICIALES con sus fases (Referente págs. 18-24) ──
// Las 8 estrategias de enseñanza-aprendizaje del MINERD que SÍ tienen fases
// oficiales. Cada una trae sus fases oficiales agrupadas en 4 FASES DE UNIDAD
// (Opción A, avalada por Guía pág. 22: "las fases determinan cómo se distribuyen
// los BLOQUES de filas" → varias clases bajo una misma fase). TODAS terminan en
// F4 = presentación/evaluación/aplicación, preservando el patrón de la plantilla
// ("última fase = integración/socialización"). Esto es DATO: no cambia la
// cantidad de fases de unidad (siempre 4) ni la plantilla; solo da el TEXTO de
// `fase.nombre` según la estrategia elegida. clave = id interno estable.
const FASES_POR_ESTRATEGIA = {
  indagacion_dialogica: {
    nombre: "Indagación dialógica",
    fases: [
      "Recogida de saberes y definición del objeto",
      "Selección de fuentes y formulación de preguntas",
      "Análisis de información y construcción del producto",
      "Presentación de resultados y evaluación",
    ],
  },
  proyectos: {
    nombre: "Aprendizaje Basado en Proyectos",
    fases: [
      "Observación del tema y formulación de la pregunta",
      "Hipótesis y diseño del método",
      "Investigación y conclusiones",
      "Presentación y aplicación del producto",
    ],
  },
  problemas: {
    nombre: "Aprendizaje Basado en Problemas (ABP)",
    fases: [
      "Análisis y definición del problema",
      "Objetivos e investigación",
      "Reestructuración y aprendizaje",
      "Puesta en común y socialización",
    ],
  },
  conocimientos_previos: {
    nombre: "Exploración de conocimientos previos",
    fases: [
      "Presentación de la situación",
      "Recogida de saberes",
      "Socialización reflexiva",
      "Introducción del nuevo conocimiento",
    ],
  },
  expositiva: {
    nombre: "Expositiva de conocimientos elaborados",
    fases: [
      "Recogida y búsqueda de información",
      "Producción de la exposición",
      "Exposición de producciones",
      "Reflexión metacognitiva y sistematización",
    ],
  },
  descubrimiento: {
    nombre: "Descubrimiento e indagación",
    fases: [
      "Recuperación de experiencias y selección del tema",
      "Organización de la investigación",
      "Análisis y comprobación",
      "Conclusiones y cierre",
    ],
  },
  estudio_caso: {
    nombre: "Estudio de caso",
    fases: [
      "Conocimiento del caso",
      "Estudio del caso",
      "Elaboración de conclusiones",
      "Evaluación de las conclusiones",
    ],
  },
  insercion_entorno: {
    nombre: "Inserción en el entorno",
    fases: [
      "Preparación y elaboración de instrumentos",
      "Visita al entorno y reflexión",
      "Análisis y elaboración de propuestas",
      "Aplicación y evaluación",
    ],
  },
};

// R10 refinamiento — Estrategia AFÍN a la naturaleza del área (Referente §1.4).
// Se usa SOLO como desempate cuando la situación no da una señal clara: inclina
// el default hacia la estrategia coherente con la lógica propia de la disciplina
// (Adecuación Curricular). NO sustituye el análisis de la situación; es el piso.
const ESTRATEGIA_AFIN_POR_AREA = {
  "Inglés": "indagacion_dialogica",                 // comunicativo/intercultural
  "Francés": "indagacion_dialogica",
  "Lengua Española": "proyectos",                   // textual/funcional → producción de textos
  "Matemática": "problemas",                        // resolución de problemas
  "Ciencias de la Naturaleza": "descubrimiento",    // indagación científica/experimental
  "Ciencias Sociales": "estudio_caso",              // sociocrítico: persona en sociedad
  "Educación Artística": "proyectos",               // expresión/creación
  "Educación Física": "proyectos",                  // corporal/motriz cooperativo
  "Formación Integral Humana y Religiosa": "estudio_caso", // axiológico: dilema ético
};

// R10 — Selecciona la estrategia E-A según la NATURALEZA de la situación (Guía
// Paso 1.2.4, pág. 21), NO por área. Analiza el texto de la situación + tema +
// producto y devuelve la clave de FASES_POR_ESTRATEGIA más pertinente. Es
// MULTI-ÁREA: las señales son de contenido (no de asignatura). Cuando la
// situación NO da señal clara, cae a la estrategia AFÍN al área (Referente §1.4)
// en vez de un default fijo, respetando la lógica propia de la disciplina.
/**
 * Clave de la estrategia que eligió el docente: la del plan maestro (ya es una clave) o la que escribió, si es una
 * de las oficiales (por su nombre o su forma corta: «Proyectos», «ABP», «Inserción en el entorno»). null si no eligió
 * ninguna o no se reconoce.
 */
/** Prefijo de los avisos de motor anterior: solo los ve el administrador (ResultadoUnidadAprendizaje). */
export const PREFIJO_MOTOR_ANTERIOR = "🛠️ Motor anterior:";

export const claveEstrategiaElegida = (clavePlan = "", texto = "") => {
  if (clavePlan && FASES_POR_ESTRATEGIA[clavePlan]) return clavePlan;
  const t = String(texto || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!t.trim()) return null;
  const PATRONES = [
    ["problemas", /\bproblemas?\b/], ["proyectos", /\bproyectos?\b/], ["estudio_caso", /\bestudio de casos?\b/],
    ["insercion_entorno", /\binsercion\b/], ["indagacion_dialogica", /\bindagacion dialogica\b/],
    ["descubrimiento", /\bdescubrimiento\b/], ["expositiva", /\bexpositiva\b/], ["conocimientos_previos", /\bconocimientos previos\b/],
  ];
  return PATRONES.find(([, re]) => re.test(t))?.[0] || null;
};

const seleccionarEstrategiaPorSituacion = ({ situacion = "", tema = "", producto = "", area = "" } = {}) => {
  const t = `${situacion} ${tema} ${producto}`
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "");

  // Orden por PRIORIDAD: lo más inequívoco primero. Las señales amplias
  // (comunidad/barrio) NO disparan solas — exigen una ACCIÓN de campo real,
  // porque si no capturan casos que en realidad son Proyectos. Multi-área:
  // todas las señales son de contenido, no de asignatura.

  // 1) PRODUCTO tangible que resuelve una necesidad → Proyectos. Va PRIMERO
  // porque es el patrón más frecuente y específico (hay verbo de creación +
  // entregable nombrado). Cubre guía, periódico, feria, campaña, maqueta…
  const hayProducto = /\b(crear|elaborar|construir|disenar|disenaran|producir|produciran|guia|campana|maqueta|periodico|feria|mural|cartilla|folleto|boletin|exposicion|producto|guion)\b/.test(t);
  const hayNecesidad = /\b(necesit|problema|dificultad|dificultades|mejorar|resolver|solucion|falta|ayudar|orientar|informar a)\b/.test(t);
  if (hayProducto && hayNecesidad) return "proyectos";

  // 2) ACCIÓN de campo real (no solo mención de "comunidad") → Inserción en el entorno
  if (/\b(visita|excursion|mapeo|salida de campo|in situ|recorrido|trabajo de campo|entrevista(s|r)?\b)\b/.test(t)) {
    return "insercion_entorno";
  }
  // 3) Caso real/simulado para analizar y decidir → Estudio de caso
  if (/\b(caso|dilema|situacion de la vida real|que harias|analizar el caso|toma de decision)\b/.test(t)) {
    return "estudio_caso";
  }
  // 4) Fenómeno a explicar (por qué / cómo funciona / experimento) → Descubrimiento e indagación
  if (/\b(por que ocurre|como funciona|fenomeno|experiment|observ|comprob|explicar el|explicar como|hipotesis)\b/.test(t)) {
    return "descubrimiento";
  }
  // 5) Problema a INVESTIGAR que NO llega a producto tangible → ABP (propuesta)
  if (/\b(bajo indice|dificultad para|no logran|no pueden|problema|conflicto|reto|investigar)\b/.test(t)) {
    return "problemas";
  }
  // 6) Conocimiento elaborado a COMUNICAR → Expositiva
  if (/\b(dar a conocer|exponer|presentar informacion|divulgar|informar sobre)\b/.test(t)) {
    return "expositiva";
  }
  // 7) Sin señal clara en la situación → estrategia AFÍN a la naturaleza del área
  // (Referente §1.4). Último recurso: indagación dialógica (apta para explorar
  // cualquier tema por diálogo). Multi-área sin cablear ningún caso concreto.
  return ESTRATEGIA_AFIN_POR_AREA[area] || "indagacion_dialogica";
};

// getSituacion (plantilla corta legacy) fue reemplazada por
// construirSituacionNarrativa — situación al estilo del documento modelo.

const getAmbiente = (area) => {
  const a = {
    "Inglés": "Aula ordinaria organizada en estaciones comunicativas (Listening Corner, Speaking Corner, Reading Corner y Writing Corner), ambientada con vocabulario visual, flashcards, carteles de estructuras, producciones del portafolio y recursos del contexto del estudiante. Se utilizan pizarra, cartulinas, imágenes impresas, audios cortos, videos modelo, proyector o TV cuando estén disponibles, manteniendo alternativas físicas para continuar la clase sin electricidad o internet. El hogar, la escuela y la comunidad sirven como contexto auténtico para escuchar, hablar, leer y escribir en inglés.",
    "Matemática": "Aula de clases con espacio para trabajo colaborativo, área de materiales manipulativos y acceso a herramientas de cálculo. Contextos reales del entorno para aplicación de conceptos.",
    "Ciencias de la Naturaleza": "Aula de clases adaptada como laboratorio básico, espacio exterior (patio/jardín) para observación y experimentación. Acceso a materiales naturales del entorno.",
  };
  return a[area] || "Aula de clases organizada para trabajo colaborativo e individual. Entorno comunitario y familiar para extensión de los aprendizajes.";
};

const getEjesTematicos = (area) => {
  const ejes = {
    "Inglés": ["Alfabetización Imprescindible", "Ciudadanía y Convivencia"],
    "Matemática": ["Alfabetización Imprescindible", "Desarrollo Sostenible"],
    "Ciencias de la Naturaleza": ["Desarrollo Sostenible", "Ciudadanía y Convivencia"],
    "Ciencias Sociales": ["Ciudadanía y Convivencia", "Desarrollo Sostenible"],
    "Educación Física": ["Salud y Bienestar", "Ciudadanía y Convivencia"],
    "Lengua Española": ["Alfabetización Imprescindible", "Ciudadanía y Convivencia"],
  };
  return ejes[area] || ["Alfabetización Imprescindible", "Ciudadanía y Convivencia"];
};

// ─── Trazabilidad semántica dentro de la clase ───────────────────────────────

const STOPWORDS_TRAZA_AULA = new Set([
  "para", "como", "desde", "hasta", "entre", "sobre", "este", "esta", "estos",
  "estas", "cada", "donde", "cuando", "porque", "mediante", "tambien", "luego",
  "grupo", "clase", "actividad", "estudiante", "estudiantes", "docente",
]);

const tokensTrazaAula = (texto = "") => String(texto || "")
  .toLowerCase()
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .split(/[^a-z0-9ñ]+/)
  .filter((token) => token.length >= 4 && !STOPWORDS_TRAZA_AULA.has(token));

const idSeguroTraza = (...partes) => partes
  .map((parte) => String(parte ?? "").trim().replace(/[^a-zA-Z0-9_-]+/g, "-"))
  .filter(Boolean)
  .join("-");

const seleccionarActividadParaEvidencia = (evidencia, actividades = []) => {
  const tokensEvidencia = new Set(tokensTrazaAula(evidencia));
  const candidatos = actividades.map((actividad) => {
    const comunes = tokensTrazaAula(actividad.texto).filter((token) => tokensEvidencia.has(token));
    return { ...actividad, puntaje: comunes.length, coincidencias: comunes };
  }).sort((a, b) => b.puntaje - a.puntaje);
  return candidatos[0]?.puntaje > 0 ? candidatos[0] : null;
};

export const detectarContextoAplicado = ({ contexto = "", textos = [], referencias = [] } = {}) => {
  const fragmentos = String(contexto || "")
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((fragmento) => fragmento.trim())
    .filter(Boolean);
  const candidatos = fragmentos.map((fragmento) => {
    const tokensFragmento = [...new Set(tokensTrazaAula(fragmento))];
    const coincidencias = textos.map((texto, index) => {
      const tokensTexto = new Set(tokensTrazaAula(texto));
      const comunes = tokensFragmento.filter((token) => tokensTexto.has(token));
      return {
        referenciaId: referencias[index]?.id || "",
        tipoReferencia: referencias[index]?.tipo || "",
        comunes,
      };
    }).sort((a, b) => b.comunes.length - a.comunes.length)[0];
    const distintiva = coincidencias?.comunes?.some((token) => token.length >= 8);
    const puntaje = coincidencias?.comunes?.length || 0;
    return { fragmento, coincidencias, puntaje, distintiva };
  }).sort((a, b) => b.puntaje - a.puntaje);
  const mejor = candidatos[0];
  // Dos coincidencias significativas, o una palabra especialmente distintiva,
  // constituyen evidencia textual. Una palabra genérica no basta.
  if (!mejor || (mejor.puntaje < 2 && !(mejor.puntaje === 1 && mejor.distintiva))) return null;
  return {
    fragmento: mejor.fragmento,
    referenciaId: mejor.coincidencias.referenciaId,
    tipoReferencia: mejor.coincidencias.tipoReferencia,
    coincidencias: mejor.coincidencias.comunes,
    verificacion: "coincidencia_textual",
  };
};

export const asegurarAporteProductoUnico = ({
  aporte = "",
  faseNumero = 1,
  foco = "",
  claseNumero = 1,
  usados = new Set(),
} = {}) => {
  const limpiar = (texto) => String(texto || "").replace(/\s+/g, " ").trim();
  const clave = (texto) => limpiar(texto).toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const original = limpiar(aporte);
  if (!original || !usados.has(clave(original))) {
    if (original) usados.add(clave(original));
    return { texto: original, ajustado: false };
  }

  const etapaPorFase = {
    1: "Diseño inicial",
    2: "Borrador desarrollado",
    3: "Ampliación argumentada",
    4: "Versión integrada",
    5: "Versión revisada",
    6: "Versión final socializada",
  };
  const etapa = etapaPorFase[Number(faseNumero)] || "Versión mejorada";
  const focoCorto = limpiar(foco).split(" · ")[0]
    .replace(/^(Expresión|Estructura gramatical|Integración|Foco):\s*/i, "")
    .replace(/\s*[:(].*$/, "") // corta ejemplos "Can/may/could: May I…" → "Can/may/could"
    .trim();
  const base = original.replace(
    /^(diseño inicial|borrador desarrollado|ampliación argumentada|versión integrada|versión revisada|versión final socializada|versión mejorada)\s+de\s+/i,
    "",
  );
  // FASE 6 · P2 — si el aporte base es GENÉRICO ("producción escrita con el
  // contenido central del tema…"), prefijar "Borrador desarrollado N de …" solo
  // apila texto ilegible (el fantasma del Anexo H). En ese caso, si hay un FOCO
  // real del día, nómbralo como una SECCIÓN concreta del producto a partir del foco.
  const RE_APORTE_GENERICO = /producci[oó]n escrita con el contenido central|contenido central del tema|avance integrado del producto/i;
  if (RE_APORTE_GENERICO.test(base) && focoCorto) {
    const candsFoco = [
      `Sección «${focoCorto}» de la guía`,
      `Sección «${focoCorto}» (parte ${claseNumero}) de la guía`,
    ].map((t) => limpiar(t).slice(0, 120).trim());
    const textoFoco = candsFoco.find((c) => !usados.has(clave(c)));
    if (textoFoco) {
      usados.add(clave(textoFoco));
      return {
        texto: textoFoco,
        ajustado: true,
        original,
        motivo: "Aporte genérico repetido reescrito como sección nombrada del producto, a partir del foco real del día.",
      };
    }
  }
  const candidatos = [
    `${etapa} de ${base}`,
    `${etapa} de ${base}${focoCorto ? ` con ${focoCorto}` : ""}`,
    `${etapa} ${claseNumero} de ${base}${focoCorto ? ` con ${focoCorto}` : ""}`,
  ].map((texto) => limpiar(texto).slice(0, 120).trim());
  const texto = candidatos.find((candidato) => !usados.has(clave(candidato)))
    || limpiar(`${etapa} ${claseNumero} de ${base}`).slice(0, 120).trim();
  usados.add(clave(texto));
  return {
    texto,
    ajustado: true,
    original,
    motivo: "La clase profundiza una pieza ya iniciada y se identifica como una etapa distinta del producto.",
  };
};

export const estructurarActividadesVivas = ({
  actividades = [],
  momento = "Desarrollo",
  tema = "",
  foco = "",
  producto = "",
  aporte = "",
} = {}) => {
  const limpiar = (texto) => String(texto || "").replace(/\s+/g, " ").trim();
  const clave = (texto) => limpiar(texto).toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const cerrar = (texto) => {
    const limpio = limpiar(texto);
    return limpio && !/[.!?]$/.test(limpio) ? `${limpio}.` : limpio;
  };
  const originales = actividades.map(cerrar).filter(Boolean);
  const limite = momento === "Cierre" ? 3 : 5;
  const bloques = originales.length > limite
    ? [...originales.slice(0, limite - 1), originales.slice(limite - 1).join(" ")]
    : originales;
  const temaTx = limpiar(tema) || "el tema de la clase";
  const focoTx = limpiar(foco) || "el contenido trabajado";
  const productoTx = limpiar(producto) || "el producto de la unidad";
  const aporteTx = limpiar(aporte) || "la producción de la clase";
  const apoyos = momento === "Cierre"
    ? [
        `Explican qué aprendieron sobre ${focoTx} y cómo lo aplicaron en ${aporteTx}.`,
        `Escuchan la retroalimentación del docente y de sus compañeros, y señalan una mejora concreta para ${productoTx}.`,
        `Registran el avance alcanzado y una meta breve para continuar trabajando ${temaTx} en la próxima clase.`,
      ]
    : [
        `Durante la observación, lectura o escucha, registran información clave y responden preguntas de comprensión relacionadas con ${temaTx}.`,
        `Comparan ejemplos, identifican cómo se utiliza ${focoTx} y explican las diferencias con apoyo del docente.`,
        `Utilizan ${focoTx} en parejas o equipos para producir ejemplos propios vinculados con ${aporteTx}.`,
        `Socializan sus producciones, reciben retroalimentación sobre el contenido y aplican una mejora antes de integrarlas en ${productoTx}.`,
      ];
  const enriquecidos = bloques.map((bloque, index) => {
    const cantidadOraciones = (bloque.match(/[.!?](?:\s|$)/g) || []).length;
    return cantidadOraciones >= 2
      ? bloque
      : `${bloque} ${apoyos[Math.min(index, apoyos.length - 1)]}`;
  });
  if (enriquecidos.length) {
    const ultimo = enriquecidos.length - 1;
    const cierreProducto = momento === "Cierre"
      ? `Conservan ${aporteTx} como evidencia del avance en ${productoTx}.`
      : `Integran ${aporteTx} en ${productoTx} después de aplicar la retroalimentación recibida.`;
    if (!clave(enriquecidos.join(" ")).includes(clave(productoTx))) {
      enriquecidos[ultimo] = `${enriquecidos[ultimo]} ${cierreProducto}`;
    }
  }
  return enriquecidos;
};

export const distribuirTiempoActividades = ({
  totalMinutos = 30,
  cantidad = 4,
  momento = "Desarrollo",
} = {}) => {
  const total = Math.max(1, Number(totalMinutos) || 1);
  const n = Math.max(1, Number(cantidad) || 1);
  const patrones = momento === "Cierre"
    ? { 3: [2, 2, 1] }
    : {
        4: [5, 7, 10, 8],
        5: [4, 5, 7, 9, 5],
      };
  const patron = patrones[n];
  if (patron && patron.reduce((suma, minutos) => suma + minutos, 0) === total) {
    return patron;
  }
  const base = Math.floor(total / n);
  const resto = total - (base * n);
  return Array.from({ length: n }, (_, index) => base + (index < resto ? 1 : 0));
};

// Minutos del Desarrollo según lo que exige cada actividad, no según su posición:
// una entrevista no cabe en los 5 minutos que le tocaban por ir primera. Devuelve
// los minutos (suman el total) y cuánto harían falta como mínimo.
const MINIMOS_DESARROLLO = [
  { min: 15, re: /^(entrevistan|presentan|exponen|debaten|representan)$/ },
  { min: 8, re: /^(elaboran|escriben|redactan|crean|componen|disenan|diseñan|reescriben|producen|graban|practican|conversan|intercambian|preguntan)$/ },
  { min: 2, re: /^(guardan|archivan|entregan)$/ },
];
const MINIMO_POR_DEFECTO = 5;
export const minutosPorDemanda = ({ totalMinutos = 30, actividades = [] } = {}) => {
  const verbo = (a) => String(a?.texto || a || "").trim().split(/[\s(,.:;]+/)[0].toLowerCase();
  const minimos = actividades.map((a) => MINIMOS_DESARROLLO.find((d) => d.re.test(verbo(a)))?.min || MINIMO_POR_DEFECTO);
  const necesarios = minimos.reduce((s, m) => s + m, 0);
  if (!actividades.length) return { minutos: [], necesarios: 0 };
  // Si no cabe, se reparte en proporción (nunca más minutos que la clase) y el
  // llamador lo avisa; si sobra, el resto va en proporción a lo que exige.
  const factor = totalMinutos / necesarios;
  const minutos = minimos.map((m) => Math.max(1, Math.floor(m * factor)));
  let resto = totalMinutos - minutos.reduce((s, m) => s + m, 0);
  const orden = minimos.map((m, i) => [m, i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
  for (let i = 0; resto > 0; i = (i + 1) % orden.length, resto -= 1) minutos[orden[i]] += 1;
  for (let i = 0; resto < 0; i = (i + 1) % orden.length) {
    if (minutos[orden[i]] > 1) { minutos[orden[i]] -= 1; resto += 1; }
  }
  return { minutos, necesarios };
};

// ─── Template modelo (PDF "My Life and Daily Routines") ──────────────────────
// Secciones agregadas 2026-07-04 siguiendo el documento modelo del docente:
// ejes contextualizados, situación de aprendizaje narrativa, nota institucional,
// checkpoint formativo y anexos A-L. Todo template determinista parametrizado.

const ES_IDIOMA = (area) => area === "Inglés" || area === "Francés";
const NOMBRE_IDIOMA = (area) => (area === "Francés" ? "francés" : "inglés");

// Zona escolar → frase orientativa para la IA. No inventa datos locales; solo
// indica el TIPO de referentes cotidianos y de acceso tecnológico, para que los
// ejemplos, situaciones y el Plan B se ajusten (ciudad vs campo). El usuario
// pidió explícitamente diferenciar urbano/rural (no es igual un estudiante de la
// ciudad de San Juan que uno del campo de San Juan).
const describirZonaEscolar = (zona = "") => {
  switch (String(zona || "").toLowerCase().trim()) {
    case "urbana":
      return "Estudiantes de ZONA URBANA (ciudad): usa referentes de ciudad (transporte público, comercios, internet más disponible) en ejemplos y situaciones.";
    case "periurbana":
      return "Estudiantes de ZONA PERIURBANA (afueras/barrios): combina referentes de ciudad y de barrio; el acceso a internet y equipos puede ser intermitente.";
    case "rural":
      return "Estudiantes de ZONA RURAL (campo): usa referentes del entorno rural (conuco, comunidad, familia, naturaleza); prioriza actividades que NO dependan de internet o proyector y refuerza el Plan B tecnológico.";
    default:
      return "";
  }
};

// Sanea el textoModelo que produce la IA (mini-diálogo/texto modelo por clase).
// Devuelve {tipo, titulo, lineas[]} o null si viene vacío/malformado. Limita a
// 8 líneas para que sea un modelo breve, no un texto largo.
const sanearTextoModelo = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const lineas = (Array.isArray(raw.lineas) ? raw.lineas : [])
    .map((l) => String(l || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 8);
  if (lineas.length < 2) return null;
  const tipo = raw.tipo === "texto" ? "texto" : "dialogo";
  const titulo = String(raw.titulo || "").replace(/\s+/g, " ").trim();
  return { tipo, titulo, lineas };
};

// Nombre CORTO de una estructura gramatical, para títulos/actividades/intención.
// Las estructuras de la malla vienen con descripción larga + ejemplos:
// "Presente simple para solicitar y ofrecer información personal; referirse a
//  actividades cotidianas; … : I live in San Juan. I go to school…"
// Se corta en el primer " para ", " (", ":" o ";" para quedarnos con el nombre
// ("Presente simple"). Antes el respaldo imprimía TODO el bloque repetido en cada
// celda de las fases 3-4, volviendo el documento ilegible.
const nombreCortoEstructuraLocal = (estructura = "") => {
  const txt = String(estructura || "").trim();
  if (!txt) return "";
  const corto = txt.split(/\s+para\s+|\s*[·:;(]/)[0].replace(/[.,;:\s]+$/, "").trim();
  // Si el corte dejó algo demasiado breve (p. ej. la estructura no tenía
  // separadores), conserva el original recortado a un largo razonable.
  return corto.length >= 3 ? corto : txt.slice(0, 60).trim();
};

// Nombre CORTO del producto final para las actividades del día. El nombre
// completo ("A Day in My Life — diario visual para comparar rutinas y promover
// hábitos responsables, dirigida a compañeros del curso; socialización: …") se
// conserva en Datos Generales, Situación de Aprendizaje y Rúbrica; pero repetido
// entero en cada actividad cansa la lectura, así que en las actividades se usa
// solo el nombre propio (lo anterior al primer "—", ":" o "(").
const nombreCortoProducto = (producto = "") => {
  const txt = String(producto || "").trim();
  if (!txt) return "";
  const corto = txt.split(/\s*[—–:(]/)[0].replace(/[.,;:\s-]+$/, "").trim();
  return corto.length >= 3 ? corto : txt;
};

/**
 * esTemaLateral — ¿el tema de la semana es DISTINTO del tema central de la
 * unidad? Si lo es, las piezas del producto deben enmarcarse hacia el producto
 * (no quedarse en el tema lateral). Comparación laxa (sin acentos/mayúsculas),
 * tolerante a inclusión (un tema contiene al otro = no lateral).
 */
export const esTemaLateral = (temaSemanaCorto = "", temaCentralUnidad = "") => {
  const a = String(temaSemanaCorto || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  const b = String(temaCentralUnidad || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  return Boolean(a && b && a !== b && !a.includes(b) && !b.includes(a));
};

/**
 * componerBandaSemana — texto interno del separador de semana (R16). La semana
 * NO se presenta como un bloque de un tema ("Escuela y educación — SEMANA 3"),
 * sino como el avance hacia una SECCIÓN del producto, con el tema sólo como
 * apoyo cuando es lateral respecto al central de la unidad. Los temas siguen
 * combinándose igual (la distribución no cambia): esto es narrativa de render.
 *
 * Devuelve el contenido del <div class="semana-band">…</div> (sin el wrapper).
 * El escape de los campos crudos lo hace el llamador ANTES (porque algunos ya
 * vienen escapados por escProfundo y otros no: así se evita el doble escape);
 * `esc` queda como identidad por defecto y existe sólo como costura de test.
 * Fallbacks: sin producto → formato clásico (título de la unidad + fase); sin
 * temaApoyo lateral → no se añade la coletilla de apoyo.
 *
 * @param {object} a
 * @param {number|string} a.semana      - Número de semana calendario.
 * @param {number} a.nDias              - Días de la semana en esta fase.
 * @param {string} a.tituloSem          - Rótulo de fase ("Construcción guiada…").
 * @param {string} a.temaApoyo          - Tema real de la semana (dia.temaCurricular).
 * @param {string} a.producto           - Producto final (metadatos.productoFinal).
 * @param {string} a.temaCentral        - Título de la unidad (metadatos.titulo).
 * @param {string[]} [a.secciones]      - Secciones del producto que avanzan las clases de la semana (plan maestro, 4.7).
 * @param {string} [a.estado]           - Estado de la entrega de la fase ("Borrador", "Versión final"…).
 * @param {(s:string)=>string} [a.esc]  - Escapador (escHtml en render; identidad en test).
 */
export const componerBandaSemana = ({
  semana,
  nDias = 0,
  tituloSem = "",
  temaApoyo = "",
  producto = "",
  temaCentral = "",
  secciones = [],
  estado = "",
  esc = (s) => String(s ?? ""),
} = {}) => {
  const n = Number(nDias) || 0;
  const diasTxt = `${n} día${n === 1 ? "" : "s"}`;
  const faseTxt = String(tituloSem || "").trim();
  const seccion = nombreCortoProducto(producto);

  // Base: "SEMANA 3 (4 días)" + rótulo de fase si existe.
  let texto = `SEMANA ${esc(semana)} (${diasTxt})`;
  if (faseTxt) texto += ` · ${esc(faseTxt)}`;

  const propias = [...new Set((secciones || []).map((x) => String(x ?? "").trim()).filter(Boolean))];
  if (propias.length) {
    // Plan maestro (4.7): las secciones reales que avanzan las clases de la
    // semana, con el estado de la entrega de su fase.
    const estadoTxt = String(estado || "").trim();
    texto += ` — ${propias.length > 1 ? "Secciones" : "Sección"} ${propias.map((x) => `«${esc(x)}»`).join(" · ")}`;
    if (estadoTxt) texto += ` (${esc(estadoTxt.toLowerCase())})`;
  } else if (seccion) {
    // Con producto: la semana construye una SECCIÓN del producto.
    texto += ` — Sección «${esc(seccion)}»`;
    // El tema sólo se nombra como APOYO cuando es lateral al central (si es el
    // central, nombrarlo sería redundante y reintroduciría la lectura por tema).
    const apoyo = String(temaApoyo || "").trim();
    if (apoyo && esTemaLateral(apoyo, temaCentral)) {
      texto += ` · tema de apoyo: ${esc(apoyo)}`;
    }
  } else {
    // Fallback clásico (sin producto): título de la unidad al frente, como antes.
    const central = String(temaCentral || "").trim();
    if (central) texto = `${esc(central)} — ${texto}`;
  }
  return texto;
};

// Descripciones de ejes transversales contextualizadas al tema y al área
const construirEjesContextualizados = (ejes, { area, tema }) => {
  const idioma = ES_IDIOMA(area);
  const medio = idioma ? `en el idioma ${NOMBRE_IDIOMA(area)}` : `desde el área de ${area}`;
  const plantillas = {
    "Alfabetización Imprescindible": `Comprensión y expresión, ${medio} de forma oral y escrita, de ideas y saberes relacionados con "${tema}", fortaleciendo las habilidades comunicativas esenciales para aprender a lo largo de toda la vida y desenvolverse en situaciones reales del entorno escolar, familiar y comunitario.`,
    "Ciudadanía y Convivencia": `Comunicación e interacción ${medio} en intercambios sobre "${tema}" con cortesía, asertividad y respeto, reconociendo las diferencias individuales, asumiendo responsabilidades compartidas y promoviendo una sana convivencia en el hogar, la escuela y la comunidad.`,
    "Desarrollo Sostenible": `Interacción ${medio} con el propósito de vincular "${tema}" con el uso responsable de los recursos, la organización del tiempo y de los espacios, y decisiones cotidianas que aportan al bienestar propio, de la comunidad y del medio ambiente.`,
    "Salud y Bienestar": `Comunicación ${medio} con el propósito de relacionar "${tema}" con hábitos que impactan positivamente la salud física y emocional: alimentación balanceada, descanso adecuado, higiene, actividad física y manejo responsable del tiempo, valorando el bienestar como parte esencial de la vida del estudiante.`,
  };
  return (ejes || []).map((nombre) => ({
    nombre,
    descripcion: plantillas[nombre] || `Desarrollo del eje "${nombre}" a través de las experiencias de aprendizaje de la unidad "${tema}".`,
  }));
};

// Punto de partida del grupo (condición inicial de la situación de aprendizaje,
// Adecuación Curricular Secundaria 2023, pp. 38-39). Va FUERA de las 8 líneas de
// la situación (Guía 2025, 1.2.2). Solo con datos reales: lo que escribe el
// docente, el diagnóstico del grupo y las evaluaciones anteriores del curso.
// Sin ninguno → null y el bloque no se muestra (nada se inventa).
const MAX_APRENDIZAJES_PUNTO_PARTIDA = 5;
export const construirPuntoPartida = ({
  textoDocente = "", debilesDiagnostico = [], debilesEvaluaciones = [],
} = {}) => {
  const limpios = (lista) => [...new Set((Array.isArray(lista) ? lista : [])
    .map((t) => String(t || "").trim().replace(/\.$/, "")).filter(Boolean))];
  const enumerar = (lista) => {
    const visibles = lista.slice(0, MAX_APRENDIZAJES_PUNTO_PARTIDA).map((t) => `«${t}»`).join("; ");
    const resto = lista.length - MAX_APRENDIZAJES_PUNTO_PARTIDA;
    return resto > 0 ? `${visibles}; y ${resto} más` : visibles;
  };
  const diagnostico = limpios(debilesDiagnostico);
  const diagnosticoSet = new Set(diagnostico);
  const evaluaciones = limpios(debilesEvaluaciones).filter((t) => !diagnosticoSet.has(t));
  const lineas = [
    String(textoDocente || "").trim(),
    diagnostico.length ? `Diagnóstico del grupo — aprendizajes por reforzar: ${enumerar(diagnostico)}.` : "",
    evaluaciones.length ? `Evaluaciones anteriores del curso — logro bajo en: ${enumerar(evaluaciones)}.` : "",
  ].filter(Boolean);
  return lineas.length ? lineas.join("\n") : null;
};

// Situación de aprendizaje narrativa al estilo del documento modelo:
// contexto del centro/comunidad → realidad observada → necesidad auténtica →
// estrategia y recorrido → producto final progresivo.
export const construirSituacionNarrativa = ({
  area, tema, grado, centro, estrategia, producto,
  contextoComunitario = "", saberSer = "",
}) => {
  // Punto de llegada (saber ser) con que cierra la narrativa. Referente MINERD
  // pag. 39: la situacion de aprendizaje cierra en la TRANSFORMACION del saber
  // ser (actitudes/valores/comportamientos), no en un resultado comunicativo.
  // Si el llamador aporta el saber ser real de la malla, se usa; si no, un
  // cierre generico bien formado anclado a Etica/Ciudadana, Desarrollo Personal
  // y Ambiental/Salud (las 3 competencias que la norma asocia al punto de llegada).
  const cierreSaberSer = String(saberSer || "").trim()
    || "asumiendo una actitud de respeto, empatia y responsabilidad hacia las demas personas y su entorno, y valorando la convivencia y el servicio a la comunidad";
  // "Centro Hector Francisco Lopez - Hato Nuevo" → comunidad "Hato Nuevo"
  const comunidad = String(centro || "").includes("-")
    ? String(centro).split("-").pop().trim()
    : "";
  const nombreCentro = String(centro || "").split("-")[0].trim();
  const ubicacion = nombreCentro
    ? ` del ${nombreCentro}${comunidad ? `, en la comunidad de ${comunidad}` : ""}`
    : "";
  const contextoReal = String(contextoComunitario || "").trim();
  const quienes = `Los estudiantes de ${grado || "este grado"}${ubicacion}`;
  const productoLimpio = String(producto || "un producto aplicado al contexto")
    .trim()
    .replace(/[.\s]+$/, "");
  const temaNorm = String(tema || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  if (ES_IDIOMA(area)) {
    const idioma = NOMBRE_IDIOMA(area);
    const necesidad = /escuela|educacion|school|education/.test(temaNorm)
      ? `interactúan diariamente en distintos espacios y situaciones escolares; sin embargo, presentan dificultades para solicitar ayuda, pedir permiso, explicar horarios, describir espacios y ofrecer orientaciones sencillas en ${idioma}`
      : /identificacion|personal|relaciones|social|famil|amig|people|friends/.test(temaNorm)
        ? `conviven con personas de distintas experiencias e intereses; sin embargo, presentan dificultades para presentarse, intercambiar información personal y relacionarse con cortesía en ${idioma}`
        : /rutina|vida diaria|daily|routine|habito|horario/.test(temaNorm)
          ? `organizan responsabilidades escolares, familiares y recreativas; sin embargo, presentan dificultades para describir, comparar y explicar sus rutinas y horarios en ${idioma}`
          : `reconocen situaciones cotidianas relacionadas con "${tema}"; sin embargo, presentan dificultades para comprenderlas y comunicarse sobre ellas en ${idioma}`;
    const consecuencia = /escuela|educacion|school|education/.test(temaNorm)
      ? "lo que limita su capacidad para desenvolverse con autonomía, orientar a otras personas y participar en intercambios reales dentro de la comunidad escolar"
      : `lo que limita su participación en conversaciones, lecturas y producciones vinculadas con experiencias reales de su entorno`;
    const anclaje = contextoReal
      ? ` Esta realidad se relaciona con el contexto expresado por el centro: ${contextoReal.replace(/[.\s]+$/, "")}.`
      : "";
    return `${quienes} ${necesidad}, ${consecuencia}.${anclaje} Por ello, mediante ${estrategia}, los estudiantes analizarán situaciones auténticas de su entorno, explorarán el vocabulario y las funciones comunicativas de "${tema}", comprenderán modelos orales y escritos, practicarán intercambios con sus compañeros y producirán las piezas necesarias para elaborar ${productoLimpio}. Este producto será socializado con su audiencia real, ${cierreSaberSer}.`;
  }

  const areaNorm = String(area || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const perfil = /matematica/.test(areaNorm)
    ? {
        dificultad: "formular, representar y justificar soluciones a situaciones cuantificables",
        acciones: "recopilarán datos del entorno, formularán el problema, compararán estrategias de resolución, verificarán resultados y argumentarán sus conclusiones",
        resultado: "soluciones matemáticas comprensibles y útiles",
      }
    : /ciencias de la naturaleza|biologia|quimica|fisica/.test(areaNorm) && !/educacion fisica/.test(areaNorm)
      ? {
          dificultad: "formular explicaciones comprobables y relacionar evidencias con los fenómenos observados",
          acciones: "plantearán preguntas, formularán hipótesis, observarán o experimentarán, registrarán evidencias, analizarán resultados y comunicarán conclusiones",
          resultado: "explicaciones científicas sustentadas en evidencias",
        }
      : /ciencias sociales|historia|geografia|moral y civica/.test(areaNorm)
        ? {
            dificultad: "interpretar fuentes, reconocer perspectivas y explicar la relación entre hechos, territorio y ciudadanía",
            acciones: "investigarán fuentes, contrastarán perspectivas, ubicarán hechos y procesos en su contexto y formularán una interpretación o propuesta ciudadana",
            resultado: "interpretaciones históricas, geográficas o ciudadanas fundamentadas",
          }
        : /lengua espanola/.test(areaNorm)
          ? {
              dificultad: "comprender y producir textos adecuados a una intención, una estructura y destinatarios concretos",
              acciones: "leerán y analizarán textos modelo, planificarán su producción, escribirán o expondrán borradores, revisarán con criterios y publicarán una versión final",
              resultado: "textos coherentes, adecuados y dirigidos a lectores u oyentes reales",
            }
          : /educacion fisica/.test(areaNorm)
            ? {
                dificultad: "ejecutar, explicar y autorregular prácticas motrices seguras y saludables",
                acciones: "observarán su desempeño, practicarán secuencias motrices, aplicarán normas de seguridad, registrarán avances y orientarán una experiencia práctica",
                resultado: "desempeños motrices conscientes, seguros y cooperativos",
              }
            : /educacion artistica/.test(areaNorm)
              ? {
                  dificultad: "transformar ideas y referentes del entorno en una creación con intención expresiva",
                  acciones: "explorarán referentes y técnicas, experimentarán con materiales o lenguajes, elaborarán bocetos, recibirán retroalimentación y presentarán una obra",
                  resultado: "creaciones artísticas intencionales y contextualizadas",
                }
              : /tecnologia/.test(areaNorm)
                ? {
                    dificultad: "definir una necesidad y convertirla en una solución tecnológica funcional y responsable",
                    acciones: "identificarán requerimientos, investigarán alternativas, diseñarán, construirán o simularán un prototipo, lo probarán y documentarán mejoras",
                    resultado: "soluciones tecnológicas funcionales, explicadas y evaluadas",
                  }
                : {
                    dificultad: `explicar, representar y aplicar "${tema}" con las herramientas propias de ${area}`,
                    acciones: "investigarán la situación, analizarán información del entorno, aplicarán los conceptos y procedimientos curriculares y contrastarán sus ideas",
                    resultado: "hallazgos, propuestas o soluciones pertinentes",
                  };
  const anclaje = contextoReal
    ? ` En su contexto se observa la siguiente realidad: ${contextoReal.replace(/[.\s]+$/, "")}.`
    : "";
  return `${quienes} reconocen "${tema}" en experiencias de su vida escolar, familiar o comunitaria; sin embargo, presentan dificultades para ${perfil.dificultad}, lo que limita su capacidad para interpretar situaciones y actuar de manera fundamentada.${anclaje} Por ello, mediante ${estrategia}, ${perfil.acciones} y construirán progresivamente ${productoLimpio}. El producto será socializado con una audiencia vinculada al contexto y permitirá comunicar ${perfil.resultado}, ${cierreSaberSer}.`;
};

// Nota institucional de organización temporal (versión parametrizada del modelo)
// La nota del Plan B tecnológico solo va si el ambiente declara tecnología; sin ella, el Anexo L ya lo dice (revisión g44).
const NOTA_PLAN_B = "\nNota: ante fallas de electricidad, internet o equipos, las actividades que usan TV, proyector o audio se realizan con las alternativas físicas del Anexo L — Plan B tecnológico (imágenes impresas, flashcards, lectura en voz alta y dramatización).";
export const notaSinPlanBSiNoHayTecnologia = (nota = "", ambiente = "") => (/ninguna clase depende de electricidad|sin tecnolog/i.test(String(ambiente || "")) ? String(nota).replace(NOTA_PLAN_B, "") : nota);
const construirNotaInstitucional = ({ clasesPorSemana, durMin, producto, nivel = "" }) => `Conforme al enfoque de atención a la diversidad, evaluación formativa y aprendizaje centrado en el estudiante establecido en el Diseño Curricular del Nivel ${/primaria|primario/i.test(nivel) ? "Primario" : /inicial|kinder|preprimario/i.test(nivel) ? "Inicial" : "Secundario"} del MINERD, la presente unidad organiza su tiempo en torno a un núcleo esencial de ${clasesPorSemana === 1 ? "1 clase semanal" : `${clasesPorSemana} clases semanales`} de ${durMin} minutos, complementado por sesiones pedagógicas flexibles que fortalecen la calidad, la pertinencia y la equidad de los aprendizajes. Dichas sesiones no representan una sobreplanificación ni un error en la distribución temporal, sino una decisión metodológica intencional orientada a responder a la diversidad del aula.
Las sesiones flexibles permiten responder a los hallazgos de la evaluación diagnóstica de inicio, habilitar procesos de recuperación pedagógica, nivelación y ampliación según los ritmos de aprendizaje, dar seguimiento continuo a los indicadores de logro y acompañar la construcción progresiva del producto final (${producto.replace(/\.$/, "")}) antes de su valoración sumativa, además de absorber los ajustes propios del calendario escolar y las dinámicas institucionales sin afectar la secuencia didáctica.
Nota: ante fallas de electricidad, internet o equipos, las actividades que usan TV, proyector o audio se realizan con las alternativas físicas del Anexo L — Plan B tecnológico (imágenes impresas, flashcards, lectura en voz alta y dramatización).`;

// Checkpoint formativo de mitad de unidad (modelo: Semana 3)
const construirCheckpointFormativo = ({ tema, producto, numSemanas, aportesHastaMitad = [] }) => {
  // Evidencia derivada de los aportes REALES al producto hasta la mitad de la
  // unidad (contrato de la IA), no de una frase de plantilla. Se inserta UNA
  // sola vez, en la mitad real (ver formatearUnidadHTML, que exige que la
  // semana del checkpoint caiga dentro del grupo calendario que la contiene).
  const aportes = aportesHastaMitad.filter(Boolean);
  const evidenciaAportes = aportes.length
    ? `Producciones del portafolio: ${aportes.slice(0, 4).map((a) => String(a).replace(/\.$/, "")).join("; ")}.`
    : `Producciones del portafolio de las primeras semanas y primer avance del producto final (${String(producto).replace(/\.$/, "")}).`;
  return {
    semana: Math.ceil((numSemanas || 4) / 2),
    indicador: `El estudiante comprende y comunica los aprendizajes centrales de "${tema}" trabajados hasta la mitad de la unidad, de forma oral y escrita.`,
    evidencia: evidenciaAportes,
    accion: "Para quienes aún no logran el indicador: reforzar con frases y ejemplos modelo, práctica guiada en parejas y revisión acompañada del avance del producto antes de la siguiente fase.",
  };
};

// ─── Modelo curricular superior ──────────────────────────────────────────────
// Antes de entrar a las fases, DocenteOS arma una antesala curricular desde la
// malla oficial: ejes, competencias, contenidos y progresión. No copia un PDF;
// usa el patrón del documento modelo para decidir cómo consultar la malla.

const toArray = (value) => {
  if (Array.isArray(value)) return value;
  if (value === null || value === undefined || value === "") return [];
  return [value];
};

const textoPlano = (value) => {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  return String(
    value.descripcion ||
    value.texto ||
    value.nombre ||
    value.titulo ||
    value.tema ||
    value.estructura ||
    value.funcion ||
    value.valor ||
    ""
  ).trim();
};

const textoFuenteCurricular = (value) => {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  return [
    value.organismo || value.ministerio || value.entidad,
    value.documento || value.titulo || value.nombre,
    value.anio || value.year,
  ].map(textoPlano).filter(Boolean).join(" · ");
};

const textosUnicos = (items = []) => {
  const seen = new Set();
  const out = [];
  for (const raw of toArray(items)) {
    const texto = textoPlano(raw);
    const key = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!texto || seen.has(key)) continue;
    seen.add(key);
    out.push(texto);
  }
  return out;
};

// Normaliza la lista de actitudes/valores de la malla, que vienen mal extra\u00eddas
// del PDF oficial: con vi\u00f1eta "\u2022 " embebida en el texto (\u2192 doble vi\u00f1eta al
// renderizar en <li>) y con frases PARTIDAS en varios \u00edtems (p. ej.
// "Cumplimiento de las normas de" + "seguridad." \u2192 dos vi\u00f1etas, una hu\u00e9rfana).
// Quita la vi\u00f1eta embebida y re\u00fane las continuaciones (\u00edtem sin vi\u00f1eta cuyo
// anterior no cierra en . ! ? :). Idempotente: una lista ya limpia no cambia.
export const normalizarActitudes = (items = []) => {
  const out = [];
  for (const raw of toArray(items)) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    const esVinheta = /^[\u2022\-*]\s+/.test(t);
    const limpio = t.replace(/^[\u2022\-*]\s+/, "").trim();
    const previo = out[out.length - 1];
    const previoAbierto = previo && !/[.!?:]$/.test(previo);
    if (!esVinheta && previoAbierto) {
      out[out.length - 1] = `${previo} ${limpio}`.replace(/\s+/g, " ").trim();
    } else {
      out.push(limpio);
    }
  }
  return out;
};

const normalizarClaveContenido = (texto = "") =>
  String(texto || "")
    .replace(/^\*\*(.*?)\*\*$/g, "$1")
    .replace(/^~~(.*?)~~$/g, "$1")
    .replace(/^(Vocabulario|Gram[aá]tica|Expresi[oó]n|Funcional|Discursivo):\s*/i, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const crearEstadoContenidosMalla = ({
  mallaPayload = {},
  contenidosActivos = {},
  temasActivos = [],
  contenidosTrabajadosAntes = {},
} = {}) => {
  const bloques = construirBloquesContenidoMalla(mallaPayload);
  const activosSet = new Set([
    ...textosUnicos(contenidosActivos.conceptuales || []),
    ...textosUnicos(contenidosActivos.procedimentales || []),
    ...textosUnicos(contenidosActivos.actitudinales || []),
    ...textosUnicos(contenidosActivos.vocabulario || []),
    ...textosUnicos(contenidosActivos.gramatica || []),
    ...textosUnicos(contenidosActivos.expresiones || []),
    ...textosUnicos(contenidosActivos.funcionales || []),
  ].map(normalizarClaveContenido).filter(Boolean));
  const previosSet = new Set([
    ...textosUnicos(contenidosTrabajadosAntes.conceptuales || []),
    ...textosUnicos(contenidosTrabajadosAntes.procedimentales || []),
    ...textosUnicos(contenidosTrabajadosAntes.actitudinales || []),
  ].map(normalizarClaveContenido).filter(Boolean));
  const marcar = (items = [], tipo = "") => textosUnicos(items).map((texto) => {
    const key = normalizarClaveContenido(texto);
    const estado = previosSet.has(key) ? "trabajadoAntes" : activosSet.has(key) ? "activo" : "disponible";
    return { tipo, texto, estado };
  });
  return {
    version: 1,
    fuente: "malla_curricular",
    temasActivos: textosUnicos(temasActivos),
    conceptuales: [
      ...marcar(bloques.vocabulario.map((v) => `Vocabulario: ${v}`), "vocabulario"),
      ...marcar(bloques.gramatica.map((g) => `Gramática: ${g}`), "gramatica"),
      ...marcar(bloques.frases.map((e) => `Expresión: ${e}`), "expresion"),
      ...marcar(bloques.conceptuales, "conceptual"),
    ],
    procedimentales: [
      ...marcar(bloques.procedimientosFuncionales.map((p) => `Funcional: ${p}`), "funcional"),
      ...marcar(bloques.procedimientosDiscursivos.map((p) => `Discursivo: ${p}`), "discursivo"),
    ],
    actitudinales: marcar(bloques.actitudesValores, "actitudinal"),
    reglaImpresion: "El PDF imprime solo los contenidos con estado activo; el resto queda como trazabilidad curricular.",
  };
};

const extraerEjemplos = (items = []) => toArray(items).flatMap((item) => {
  if (typeof item === "string") return [item];
  if (!item || typeof item !== "object") return [];
  if (Array.isArray(item.ejemplos)) return item.ejemplos;
  if (Array.isArray(item.items)) return item.items;
  return [textoPlano(item)].filter(Boolean);
});

const textosDeObjetoListas = (obj = {}) =>
  Object.values(obj || {}).flatMap((value) => toArray(value));

const tieneEtiquetaContenido = (texto = "") =>
  /^(Vocabulario|Gram[aá]tica|Expresi[oó]n|Funcional|Discursivo):\s*/i.test(String(texto || "").trim());

const etiquetarContenido = (tipo, texto) => {
  const limpio = textoPlano(texto);
  if (!limpio) return "";
  return tieneEtiquetaContenido(limpio) ? limpio : `${tipo}: ${limpio}`;
};

const construirBloquesContenidoMalla = (payload = {}) => {
  const conceptos = payload.contenidos?.conceptos || {};
  const procedimientos = payload.contenidos?.procedimientos || {};
  const generales = payload.contenidosGenerales || {};
  const estrategicos = procedimientos.estrategicos || {};
  const actitudes = textosUnicos([
    ...toArray(generales.actitudinales),
    ...toArray(generales.actitudesValores),
    ...toArray(payload.contenidos?.actitudinales),
    ...toArray(payload.contenidos?.actitudesValores),
  ]);

  return {
    temas: textosUnicos([
      ...toArray(payload.temas),
      ...toArray(payload.temasCurriculares),
      ...toArray(conceptos.temas),
    ]),
    frases: textosUnicos([
      ...extraerEjemplos(conceptos.frases),
      ...extraerEjemplos(conceptos.expresiones),
      ...toArray(procedimientos.sociolinguisticosYSocioculturales),
      ...toArray(payload.frases),
      ...toArray(payload.expresiones),
    ]),
    vocabulario: textosUnicos([
      ...extraerEjemplos(conceptos.vocabulario),
      ...extraerEjemplos(payload.vocabulario),
    ]),
    gramatica: textosUnicos([
      ...toArray(conceptos.gramatica).map((g) => typeof g === "object" ? g.estructura : g),
      ...toArray(conceptos.gramática).map((g) => typeof g === "object" ? g.estructura : g),
      ...toArray(payload.gramatica).map((g) => typeof g === "object" ? g.estructura : g),
      ...toArray(payload.gramática).map((g) => typeof g === "object" ? g.estructura : g),
    ]),
    procedimientosFuncionales: textosUnicos([
      ...toArray(procedimientos.funcionales),
      ...toArray(procedimientos.items),
      ...toArray(generales.procedimentales),
      ...toArray(payload.funcionesComunicativas),
    ]),
    procedimientosDiscursivos: textosUnicos([
      ...toArray(procedimientos.discursivos),
      ...toArray(procedimientos.discurso),
      ...toArray(procedimientos.comprension),
      ...toArray(procedimientos.produccion),
      ...textosDeObjetoListas(estrategicos),
    ]),
    actitudesValores: actitudes,
    conceptuales: textosUnicos([
      ...toArray(generales.conceptuales),
      ...toArray(conceptos.items),
      ...toArray(conceptos.temas),
      ...extraerEjemplos(conceptos.frases),
      ...extraerEjemplos(conceptos.vocabulario),
      ...toArray(conceptos.gramatica),
    ]),
  };
};

const agruparIndicadoresPorCompetencia = (allComps = [], allInds = []) => {
  const indicadoresPlanos = toArray(allInds);
  return toArray(allComps).map((comp, index) => {
    const compId = comp.id || comp.codigo || "";
    const propios = toArray(comp.indicadoresLogro || comp.indicadores);
    const relacionados = propios.length
      ? propios
      : indicadoresPlanos.filter((ind) =>
          compId && String(ind.competenciaId || ind.competencia || "").trim() === String(compId).trim()
        );
    return {
      competenciaFundamental: textoPlano(comp.competenciaFundamental || comp.fundamental) || "",
      especifica: textoPlano(comp.especificaGrado || comp.especifica || comp.descripcion || comp.description),
      indicadores: textosUnicos(relacionados),
      orden: index + 1,
    };
  }).filter((item) => item.especifica || item.indicadores.length);
};

const construirProgresionCurricularSuperior = ({ payload = {}, titulo, producto, allComps = [], allInds = [] }) => {
  const bloques = construirBloquesContenidoMalla(payload);
  const temasBase = bloques.temas.length ? bloques.temas : textosUnicos([titulo]);
  const funciones = bloques.procedimientosFuncionales;
  const actitudes = bloques.actitudesValores;
  const indicadores = textosUnicos(allInds);

  return temasBase.map((tema, index) => ({
    tema,
    focoConceptual: textosUnicos([
      bloques.vocabulario[index],
      bloques.frases[index],
      bloques.gramatica[index],
      bloques.conceptuales[index],
    ]).slice(0, 4),
    procedimientos: textosUnicos([
      funciones[index],
      funciones[index + temasBase.length],
      bloques.procedimientosDiscursivos[index],
    ]).slice(0, 4),
    actitudesValores: textosUnicos([
      actitudes[index],
      actitudes[index + temasBase.length],
    ]).slice(0, 3),
    evidenciasEsperadas: textosUnicos([
      indicadores[index],
      `Producción oral o escrita vinculada a "${tema}" como aporte progresivo al producto final (${String(producto).replace(/\.$/, "")}).`,
    ]).slice(0, 3),
    competenciasRelacionadas: agruparIndicadoresPorCompetencia(allComps, allInds)
      .filter((_, i) => i === index || i % Math.max(1, temasBase.length) === index)
      .slice(0, 2)
      .map((c) => c.competenciaFundamental || `Competencia ${c.orden}`),
  }));
};

const construirModeloCurricularSuperior = ({
  payload = {}, titulo, area, estrategia, producto, ejes = [], allComps = [], allInds = [],
}) => {
  const bloques = construirBloquesContenidoMalla(payload);
  const competencias = agruparIndicadoresPorCompetencia(allComps, allInds);
  const ejesOficiales = toArray(payload.ejesTransversales).length
    ? toArray(payload.ejesTransversales).map((eje) => ({
        nombre: textoPlano(eje.eje || eje.nombre || eje.titulo) || "Eje transversal",
        descripcion: textoPlano(eje.descripcion || eje.texto || eje.contenido) || textoPlano(eje),
      })).filter((eje) => eje.nombre || eje.descripcion)
    : construirEjesContextualizados(ejes, { area, tema: titulo });

  return {
    fuente: textoFuenteCurricular(payload.fuente) || textoPlano(payload.ministerio) || "MINERD",
    versionCurriculo: textoPlano(payload.versionCurriculo || payload.version || payload.schemaVersion),
    nivelMCERL: textoPlano(payload.nivelMCERL || payload.nivelDominio),
    estrategia,
    productoFinal: producto,
    ejes: ejesOficiales,
    competencias,
    contenidos: {
      temas: bloques.temas,
      frases: bloques.frases,
      vocabulario: bloques.vocabulario,
      gramatica: bloques.gramatica,
      procedimientosFuncionales: bloques.procedimientosFuncionales,
      procedimientosDiscursivos: bloques.procedimientosDiscursivos,
      actitudesValores: bloques.actitudesValores,
    },
    contenidosSintesis: {
      conceptuales: textosUnicos([
        ...bloques.temas,
        ...bloques.frases,
        ...bloques.vocabulario,
        ...bloques.gramatica,
        ...bloques.conceptuales,
      ]),
      procedimentales: textosUnicos([
        ...bloques.procedimientosFuncionales,
        ...bloques.procedimientosDiscursivos,
      ]),
      actitudinales: bloques.actitudesValores,
    },
    progresion: construirProgresionCurricularSuperior({ payload, titulo, producto, allComps, allInds }),
  };
};

// ─── Anexo A con plan maestro: rúbrica de la Guía 2025 (pp. 40-42) ───────────
// Una fila por indicador elegido en el plan: competencia (código) · indicador
// recortado (aspectos clave, literal) · criterio oficial de referencia (el de la
// misma posición en su competencia: comprensión / producción / interacción) ·
// descriptores por nivel según la acción del indicador · ponderación que suma 100.
/**
 * Copia del plan maestro que se guarda en la unidad. Firestore no admite
 * listas dentro de listas: los aspectos marcados por lista del indicador
 * (string[][]) se guardan como [{ aspectos: string[] }]. El plan en memoria
 * que usa la redacción no cambia.
 */
export const planMaestroParaGuardar = (plan) => ({
  ...plan,
  fases: (plan?.fases || []).map((fase) => ({
    ...fase,
    // Idempotente: una copia ya convertida (sin aspectosElegidos) queda igual.
    indicadores: (fase.indicadores || []).map(({ aspectosElegidos, ...ind }) => (aspectosElegidos ? {
      ...ind,
      aspectosPorLista: aspectosElegidos.map((lista) => ({ aspectos: [...lista] })),
    } : ind)),
  })),
});

export const construirRubricaPlan = ({ competenciasDetalle = [], estructuraIndicadores = [] } = {}) => {
  const accionPorId = new Map((estructuraIndicadores || []).map((ind) => [ind.id, ind.accion]));
  const filas = (competenciasDetalle || []).flatMap((comp) => (comp.indicadores || [])
    .map((ind, posicion) => ({ ind, posicion }))
    .filter(({ ind }) => typeof ind === "object" && ind?.recorte)
    .map(({ ind, posicion }) => {
      const accion = accionPorId.get(ind.codigo);
      const descriptores = DESCRIPTORES_RUBRICA_POR_ACCION[accion];
      if (!descriptores) {
        throw new Error(`Rúbrica: el indicador ${ind.codigo} no tiene acción (responde / produce / interactúa) en los indicadores estructurados.`);
      }
      return {
        competencia: comp.competenciaFundamental || "",
        competenciaCodigo: comp.codigo || "",
        indicadorCodigo: ind.codigo,
        indicador: ind.recorte,
        criterioReferencia: (comp.criterios || [])[posicion] || "",
        accion,
        niveles: NIVELES_RUBRICA_GUIA.map((nivel) => ({ ...nivel, descriptor: descriptores[nivel.clave] })),
      };
    }));
  const base = filas.length ? Math.floor(100 / filas.length) : 0;
  const resto = 100 - base * filas.length;
  return filas.map((fila, i) => ({ ...fila, ponderacion: base + (i < resto ? 1 : 0) }));
};

// ─── Anexos A-L (parametrizados según el documento modelo) ───────────────────

// Proceso propio de una sección, sacado de lo planificado: las actividades del
// Desarrollo de las clases cuya pieza es de esa sección. No hay lista por sección
// ni operaciones supuestas: sin actividad, no hay paso. La gestión (guardar,
// archivar, compartir) no es una operación de la sección.
const VERBOS_SIN_OPERACION = new Set([...VERBOS_GESTION.filter((v) => !["Revisan", "Corrigen"].includes(v))].map((v) => v.toLowerCase()));
const etiquetaOperacion = (actividad = "") => {
  const palabras = String(actividad || "").replace(/\([^)]*\)/g, " ").replace(/_/g, "").split(/[:;.]/)[0].trim().split(/\s+/);
  const corte = palabras.findIndex((p, i) => (i >= 2 && (/^(para|sobre|utilizando|usando|con|mediante|que|según|en|y)$/i.test(p) || /(iendo|ando|ándo\w+|iéndo\w+)$/i.test(p)))
    || (i >= 3 && /^(de|del|al|a)$/i.test(p)));
  const corta = palabras.slice(0, corte > 0 ? Math.min(corte, 5) : 5);
  while (corta.length > 2 && /^(de|del|al|a|los|las|el|la|un|una|unos|unas|y)$/i.test(corta[corta.length - 1])) corta.pop();
  return corta.join(" ").replace(/,+$/, "");
};
export const operacionesDeSeccion = (fases = [], seccion = "") => {
  const marca = `«${String(seccion).toLowerCase()}»`;
  const vistas = new Set();
  return (fases || []).flatMap((f) => f?.dias || [])
    .filter((d) => String(d?.aporteProducto || "").toLowerCase().includes(marca))
    .flatMap((d) => (d?.momentos || []).find((m) => m?.nombre === "Desarrollo")?.actividades || [])
    .map((a) => String(a?.texto || a || ""))
    .filter((a) => {
      const verbo = a.trim().split(/[\s(,.:;]+/)[0].toLowerCase();
      if (!verbo || VERBOS_SIN_OPERACION.has(verbo) || vistas.has(verbo)) return false;
      vistas.add(verbo);
      return true;
    })
    .map(etiquetaOperacion)
    .slice(0, 6);
};

// Etapa de una pieza según su rótulo: «Sección «X» (borrador): …». Sin rótulo
// (unidades del motor anterior), null: la pieza vale para cualquier ítem.
const etapaDePieza = (texto = "") => {
  const rotulo = String(texto || "").match(/\(([^)]*)\)\s*:/)?.[1]?.toLowerCase() || "";
  if (/acuerdo|plan/.test(rotulo)) return "apertura";
  if (/insumo/.test(rotulo)) return "insumos";
  if (/borrador/.test(rotulo)) return "borrador";
  // Probar lo que ya tiene borrador sigue siendo la etapa del borrador (revisión g44).
  if (/en prueba/.test(rotulo)) return "borrador";
  if (/revisad/.test(rotulo)) return "revisada";
  if (/final/.test(rotulo)) return "final";
  return null;
};
const NOMBRE_DIMENSION = { comprension: "comprensión", produccion: "producción", interaccion: "interacción" };
// Diagnóstico orienta; lo formativo acompaña; solo lo sumativo califica.
const MOMENTO_EVALUATIVO_POR_INSTRUMENTO = {
  diagnostica: "diagnostico",
  rubrica: "sumativo",
  "lista-cotejo": "formativo",
  "escala-valoracion": "formativo",
  autoevaluacion: "formativo",
  coevaluacion: "formativo",
  "registro-anecdotico": "formativo",
};
// Lo que una clase pide demostrar, según el verbo inicial de sus actividades
// (listas de verbos de idioma de la regla 4.4). Solo verbos de la lista: lo demás no cuenta.
const VERBOS_DIMENSION = new Map([
  ...VERBOS_IDIOMA.responde.map((v) => [v.toLowerCase(), "comprension"]),
  ...VERBOS_IDIOMA.produce.map((v) => [v.toLowerCase(), "produccion"]),
  ...VERBOS_IDIOMA.interactua.map((v) => [v.toLowerCase(), "interaccion"]),
  ...["elaboran", "crean", "componen", "disenan", "diseñan"].map((v) => [v, "produccion"]),
]);
export const dimensionDeActividad = (texto = "") =>
  VERBOS_DIMENSION.get(String(texto || "").trim().split(/[\s(,.:;]+/)[0].toLowerCase()) || "";
const actividadesDeClase = (dia = {}) => (dia.momentos || [])
  .filter((m) => m?.nombre !== "Inicio")
  .flatMap((m) => m?.actividades || [])
  .map((a) => String(a?.texto || a || ""));
export const dimensionesDeClase = (dia = {}) => [...new Set(actividadesDeClase(dia).map(dimensionDeActividad).filter(Boolean))];
// La actividad que hace observable un desempeño oral, sin lo que deja escrito.
// Presentar o exponer pesa más que socializar, que suele ser una puesta en común.
const VERBOS_PRESENTACION = /^(presentan|exponen|representan|muestran)\b/i;
const VERBOS_PUESTA_EN_COMUN = /^socializan\b/i;
const primeraParte = (texto = "") => String(texto).split(":")[0].replace(/[.\s]+$/, "").trim();
const actividadDe = (dia, cumple) => primeraParte(actividadesDeClase(dia).find(cumple) || "");

// La pieza de una clase con lo que permite rastrear su evaluación.
export const aporteDeClase = (d = {}) => ({
  semana: d.semana || 1,
  clase: d.numeroGlobal || d.numero || null,
  actividades: actividadesDeClase(d).join(" "),
  texto: d.aporteProducto,
  indicadores: (Array.isArray(d.indicadoresTrabajados) ? d.indicadoresTrabajados : [])
    .map((ind) => String(ind?.codigoOficial || ind?.codigo || ind?.id || ind || "").trim()).filter(Boolean),
  dimensiones: dimensionesDeClase(d),
  actividadInteraccion: actividadDe(d, (a) => dimensionDeActividad(a) === "interaccion"),
  actividadOral: actividadDe(d, (a) => VERBOS_PRESENTACION.test(a.trim()))
    || actividadDe(d, (a) => VERBOS_PUESTA_EN_COMUN.test(a.trim())),
});

/**
 * Indicadores de cada clase según lo que sus actividades piden demostrar. El plan
 * reparte cada indicador a un solo tipo de fase y las demás retoman los anteriores,
 * así que entrevistar o pedir comida quedaba como I01. Conserva los que el plan
 * fija a la fase y lo declarado si ninguna actividad dice su dimensión; nunca sale
 * de lo elegido. Modifica las clases y devuelve cuántas cambió.
 */
export const ajustarIndicadoresPorActividad = (fases = [], { plan = null, relaciones = [], elegidos = [] } = {}) => {
  const clave = normalizarCodigoIndicador;
  const elegidosSet = new Set(elegidos.map(clave));
  const porDimension = new Map();
  relaciones
    .filter((r) => r?.dimension && elegidosSet.has(clave(r.indicadorId)))
    .forEach((r) => porDimension.set(r.dimension, [...(porDimension.get(r.dimension) || []), r.indicadorId]));
  if (!porDimension.size) return 0;
  let cambiadas = 0;
  (fases || []).forEach((fase, i) => {
    const delPlan = (plan?.fases?.[i]?.indicadores || []).map((ind) => String(ind?.id || ind));
    (fase?.dias || []).forEach((dia) => {
      const delaActividad = dimensionesDeClase(dia).flatMap((d) => porDimension.get(d) || []);
      if (!delaActividad.length) return;
      const nuevos = [...new Set([...delPlan, ...delaActividad])].slice(0, 3);
      const antes = (dia.indicadoresTrabajados || []).map(clave).sort().join();
      if (antes === [...nuevos].map(clave).sort().join()) return;
      dia.indicadoresTrabajados = nuevos;
      (dia.momentos || []).forEach((m) => {
        if (m?.evidenciasDetalle) m.evidenciasDetalle.indicadores = [...nuevos];
      });
      cambiadas += 1;
    });
  });
  return cambiadas;
};

/**
 * Secciones que no llegan a versión final o revisada, según sus piezas reales.
 * Las clases que avanzan la guía entera no cuentan: nada dice qué hicieron con
 * cada sección.
 */
export const seccionesSinFinal = (organizador = []) => (organizador || [])
  .filter((o) => o?.fases !== undefined && o.seccion !== "Título" && !/final|revisad/i.test(o.fases || ""))
  .map((o) => o.seccion);

// Un plan se escribe antes de la clase: lo que dice que ya pasó es inventado.
const HECHO_INVENTADO = /(^|[^\p{L}])(se observ[oó]|se observan?|se not[oó]|mostraron|muestran|han mostrado|han demostrado|demostraron|fomentaron|motivaron|participaron|lograron|respondieron|fueron|estuvieron|tuvieron|han sido|hubo)(?!\p{L})/iu;
export const sinHechosInventados = (texto = "") => {
  const oraciones = String(texto || "").split(/(?<=[.!?])\s+/);
  const quedan = oraciones.filter((o) => !HECHO_INVENTADO.test(o));
  return { texto: quedan.join(" ").trim(), quitadas: oraciones.length - quedan.length };
};

/**
 * La audiencia de la configuración, en inglés, para la autoevaluación (revisión g44, Anexo E): «los estudiantes de
 * 6.º de primaria y un visitante» → «the 6th-grade students and a visitor». Solo patrones conocidos; si no, "".
 */
export const audienciaEnIngles = (texto = "") => {
  const t = String(texto || "").toLowerCase().split(/;|\(/)[0];
  const ord = (n) => `${n}${n === "1" ? "st" : n === "2" ? "nd" : n === "3" ? "rd" : "th"}`;
  const partes = [];
  const curso = t.match(/estudiantes de (\d{1,2})\s*(?:\.\s*º|º|°|ro|do|to|vo|no)/);
  if (curso) partes.push(`the ${ord(curso[1])}-grade students`);
  else if (/nuevo ingreso/.test(t)) partes.push("the new students");
  else if (/compa[nñ]eros|otro grupo|otro curso/.test(t)) partes.push("my classmates");
  if (/familias|padres/.test(t)) partes.push("the families");
  if (/consejo de curso/.test(t)) partes.push("the class council");
  if (/\bun visitante|\bvisitantes?\b/.test(t)) partes.push(/visitantes\b/.test(t) ? "visitors" : "a visitor");
  if (/comunidad/.test(t)) partes.push("the community");
  if (!partes.length) return "";
  return partes.length > 1 ? `${partes.slice(0, -1).join(", ")} and ${partes[partes.length - 1]}` : partes[0];
};

export const construirAnexosUnidad = ({
  area, tema, producto, vocabulario = [], fases = [], numSemanas = 4,
  aportesProducto = [], indicadoresPriorizados = [], recursosTecnologicos = [],
  relacionesCriterioIndicador = [],
  // Etapa 5: ampliación de DocenteOS (glosario, marcada) y secciones del
  // producto (organizador del Anexo I, regla 4.7). Vacías → como antes.
  ampliacion = [], secciones = [],
  // Vocabulario clave del proyecto (semilla): sección → términos, para el Anexo F.
  terminosSecciones = {},
  // A quién se presenta el producto (evidencia de la rúbrica). Vacío → «la audiencia».
  audienciaPrincipal = "",
  // La audiencia completa de la configuración (principal y secundarias), para la autoevaluación en inglés.
  audienciaCompleta = "",
  // Etapa 6: fases del plan maestro (entrega y secciones que avanza cada una)
  // para la columna "Estados de la sección" del Anexo I. Vacías → como antes.
  fasesPlan = [],
  // Habilidades que la clase 1 diagnostica de verdad y asunto de su lectura (mapaClasesService.diagnosticoDeActividades).
  // Null → plantilla de siempre.
  diagnosticoClase1 = null,
}) => {
  const idioma = ES_IDIOMA(area);
  const nombreIdioma = NOMBRE_IDIOMA(area);
  // Solo el nombre: la descripción larga repetida en cada ítem no aporta y, si
  // lleva otra audiencia, contradice la situación.
  const productoCorto = nombreCortoProducto(producto) || String(producto).replace(/\.$/, "");

  const criteriosBase = [
    { criterio: `Propósito y contenido (${tema})`, n4: "Responde completamente a la necesidad y audiencia del producto con información pertinente.", n3: "Responde al propósito con la mayoría de la información necesaria.", n2: "Responde parcialmente al propósito y omite información importante.", n1: "El contenido no responde con claridad al propósito." },
    { criterio: idioma ? `Uso comunicativo del ${nombreIdioma}` : "Aplicación del lenguaje del área", n4: "Usa con precisión los recursos trabajados para comunicar o resolver la tarea.", n3: "Usa los recursos con errores menores que no afectan el sentido.", n2: "Usa recursos básicos con errores que dificultan parcialmente el sentido.", n1: "Requiere apoyo constante para aplicar los recursos del área." },
    { criterio: "Organización del producto", n4: secciones.length > 1 ? `Integra todas las secciones (${secciones.join(", ")}) en una secuencia clara, funcional y fácil de consultar.` : "Integra todas las secciones en una secuencia clara, funcional y fácil de consultar.", n3: "Integra las secciones con un orden comprensible.", n2: "Presenta secciones incompletas o conexiones débiles.", n1: "Las piezas aparecen aisladas o desorganizadas." },
    { criterio: "Claridad de la comunicación", n4: "El mensaje se comprende con facilidad y utiliza ejemplos pertinentes.", n3: "El mensaje se comprende con pocos apoyos.", n2: "El mensaje se comprende parcialmente y requiere aclaraciones.", n1: "El mensaje resulta difícil de comprender." },
    { criterio: "Interacción y respuesta a la audiencia", n4: "Presenta, escucha y responde con seguridad, respeto y argumentos pertinentes.", n3: "Presenta y responde adecuadamente a la mayoría de las preguntas.", n2: "Interactúa con respuestas breves o apoyo frecuente.", n1: "No logra sostener la interacción prevista." },
    { criterio: "Revisión y mejora", n4: "Incorpora la retroalimentación y entrega una versión final completa y cuidada.", n3: "Incorpora la mayoría de las mejoras acordadas.", n2: "Incorpora algunas mejoras, pero conserva errores señalados.", n1: "Entrega sin revisar o sin aplicar la retroalimentación." },
  ];
  const indicadoresTrazables = (Array.isArray(indicadoresPriorizados) ? indicadoresPriorizados : [])
    .map((ind) => typeof ind === "string"
      ? { codigo: ind, descripcion: "" }
      : {
          codigo: ind?.codigo || ind?.id || ind?.codigoOficial || "",
          descripcion: ind?.descripcion || ind?.texto || "",
        })
    .filter((ind) => ind.codigo || ind.descripcion);
  // Los instrumentos evalúan lo que el docente eligió: las relaciones de los
  // indicadores no elegidos no cuentan, ni aunque se parezcan más al ítem.
  const codigosElegidos = new Set(indicadoresTrazables.map((ind) => normalizarCodigoIndicador(ind.codigo)).filter(Boolean));
  const relacionesElegidas = (Array.isArray(relacionesCriterioIndicador) ? relacionesCriterioIndicador : [])
    .filter((rel) => !codigosElegidos.size || codigosElegidos.has(normalizarCodigoIndicador(rel?.indicadorId)));
  const relacionesConDimension = relacionesElegidas.some((rel) => rel?.dimension)
    || (Array.isArray(relacionesCriterioIndicador) ? relacionesCriterioIndicador : []).some((rel) => rel?.dimension);
  const tokensTraza = (texto = "") => String(texto || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9ñ]+/)
    .filter((token) => token.length >= 4);
  // El nombre del producto sale en casi todos los ítems y en casi todas las
  // piezas: no distingue nada, y hacía ganar siempre a la primera pieza.
  const tokensProducto = new Set(tokensTraza(productoCorto));
  const tokensDistintivos = (texto = "") => tokensTraza(texto).filter((token) => !tokensProducto.has(token));
  const piezasTrazables = (Array.isArray(aportesProducto) ? aportesProducto : [])
    .map((aporte) => ({
      texto: String(aporte?.texto || aporte || "").trim(),
      etapa: etapaDePieza(aporte?.texto || aporte),
      indicadores: (Array.isArray(aporte?.indicadores) ? aporte.indicadores : []).map(normalizarCodigoIndicador),
      dimensiones: Array.isArray(aporte?.dimensiones) ? aporte.dimensiones : [],
      actividadInteraccion: String(aporte?.actividadInteraccion || ""),
      actividadOral: String(aporte?.actividadOral || ""),
      clase: aporte?.clase || null,
      actividades: String(aporte?.actividades || ""),
    }))
    .filter((pieza) => pieza.texto);
  // Clases donde ocurre una presentación o un intercambio: el instrumento apunta a ellas en vez de decir que falta.
  const clasesCon = (campo) => [...new Set(piezasTrazables.filter((p) => p[campo] && p.clase).map((p) => `C${p.clase}`))];
  // Las clases se buscan por la FUNCIÓN del ítem (saludar, preguntar, cortesía) en sus actividades; nunca C1 por defecto
  // (revisión g48b, Anexo B). Sin función reconocida, null: se usan las de su dimensión.
  const FUNCIONES_ITEM = [
    [/salud|greet/i, /\bsalud|\bgreet|good (morning|afternoon)|\bhello\b/i],
    [/pregunt|question/i, /pregunt|question/i],
    [/cortes|respet|polite/i, /cortes|respet|amabl|please|thank you|excuse me/i],
  ];
  const clasesPorFuncion = (item) => {
    const regla = FUNCIONES_ITEM.find(([re]) => re.test(String(item || "")));
    if (!regla) return null;
    return [...new Set(piezasTrazables.filter((p) => p.clase && regla[1].test(p.actividades)).map((p) => `C${p.clase}`))].slice(0, 3);
  };
  // Selecciona la pieza disponible en la etapa que el ítem evalúa. «Acuerdo y
  // plan» no evidencia avances ni productos posteriores: solo entra si el ítem
  // lo pide. Dentro de la etapa se prefieren las piezas de las clases que
  // trabajaron ese indicador y esa dimensión; una coincidencia léxica fuerte
  // (≥ 2 palabras propias) desempata y, si no la hay, se rota por `indiceFila`
  // para que cada fila referencie una pieza real distinta.
  const seleccionarPieza = (texto = "", indiceFila = null, { etapas = null, codigo = "", dimension = "", oral = false } = {}) => {
    // La presentación del producto es la última que se planifica y, si la hay, la
    // que presenta o expone en vez de solo poner en común.
    // La clase de presentación del producto, si la hay, es la evidencia de presentarlo (revisión g44, Anexo E: C13 en vez de C15).
    const dePresentacion = oral ? piezasTrazables.filter((p) => /\(presentaci[oó]n\)/i.test(p.texto)) : [];
    if (dePresentacion.length) return dePresentacion.at(-1).texto;
    if (oral && piezasTrazables.some((p) => p.actividadOral)) {
      const orales = piezasTrazables.filter((p) => p.actividadOral);
      const fuertes = orales.filter((p) => VERBOS_PRESENTACION.test(p.actividadOral));
      return (fuertes.length ? fuertes : orales).at(-1).texto;
    }
    let grupo = piezasTrazables;
    const acotar = (cumple) => {
      const acotado = grupo.filter(cumple);
      if (acotado.length) grupo = acotado;
    };
    acotar(etapas ? (p) => etapas.includes(p.etapa) : (p) => p.etapa !== "apertura");
    if (dimension) acotar((p) => p.dimensiones.includes(dimension));
    // El indicador afina, sin dejar una sola pieza para todas las filas.
    if (codigo) {
      const delIndicador = grupo.filter((p) => p.indicadores.includes(normalizarCodigoIndicador(codigo)));
      if (delIndicador.length >= 2) grupo = delIndicador;
    }
    const tokensTexto = new Set(tokensDistintivos(texto));
    const candidatos = grupo.map((pieza) => ({
      pieza,
      puntaje: tokensDistintivos(pieza.texto).filter((token) => tokensTexto.has(token)).length,
    })).sort((a, b) => b.puntaje - a.puntaje);
    if (candidatos[0]?.puntaje >= 2) return candidatos[0].pieza.texto;
    if (grupo.length && Number.isInteger(indiceFila)) return grupo[indiceFila % grupo.length].texto;
    return candidatos[0]?.pieza.texto || productoCorto;
  };
  const avisosSeleccion = [];
  const avisosEvidencia = [];
  const crearTrazaInstrumento = ({
    tipo,
    item,
    index = 0,
    evidencia = "",
    piezaProducto = "",
    exige = "",
    etapas = null,
    // El ítem valora una presentación: su evidencia es lo observado, no un escrito.
    oral = false,
  }) => {
    // `exige` = lo que el ítem pide demostrar (comprensión, producción o
    // interacción). Si la selección no tiene un indicador de esa dimensión, no se
    // amplía ni se cae en el primero: el ítem queda sin indicador y se avisa.
    const dimension = relacionesConDimension ? exige : "";
    const fueraDeSeleccion = Boolean(dimension) && !relacionesElegidas.some((rel) => rel?.dimension === dimension);
    const relacion = fueraDeSeleccion ? null : seleccionarRelacionParaEvidencia({
      texto: [item, evidencia, piezaProducto].filter(Boolean).join(" "),
      relaciones: relacionesElegidas,
      dimension,
    });
    const codigoRelacion = relacion?.indicadorId || "";
    const pieza = piezaProducto
      || seleccionarPieza([item, evidencia].filter(Boolean).join(" "), index, { etapas, codigo: codigoRelacion, dimension: exige, oral });
    // FALLBACK sin dimensión (áreas sin tríada, ítems de meta-lenguaje): vínculo
    // general y transparente con el indicador priorizado de la unidad.
    const dominante = fueraDeSeleccion ? null : indicadoresTrazables.find((ind) => ind.codigo) || null;
    // Una relación de confianza "requiere_revision" existe pero NO está confirmada:
    // conserva su indicador/criterio como propuesta, pero el estado debe ser
    // "requiere_revision" (jamás "relacionado"), para no presentarla como cierta.
    const relacionDebil = relacion?.confianza === "requiere_revision";
    const usarFallback = !relacion && Boolean(dominante);
    const codigoFinal = relacion?.indicadorId || (usarFallback ? dominante.codigo : "");
    const descripcionFinal = relacion?.indicadorDescripcion || (usarFallback ? dominante.descripcion : "");
    const requiereRevision = !fueraDeSeleccion && ((!relacion && !usarFallback) || relacionDebil);
    if (fueraDeSeleccion) avisosSeleccion.push(`${tipo}: «${String(item).slice(0, 70)}» pide ${NOMBRE_DIMENSION[dimension]} y ningún indicador elegido la cubre`);
    const momentoEvaluativo = MOMENTO_EVALUATIVO_POR_INSTRUMENTO[tipo] || "formativo";
    const textoPieza = String(pieza).replace(/[.\s]+$/, "");
    // Una interacción o una presentación no se prueba con una pieza escrita: la
    // evidencia es lo que se observa en la actividad que la clase planificó. Si no
    // hay tal actividad, no se inventa: se dice y se avisa.
    const claseDePieza = piezasTrazables.find((p) => p.texto === pieza);
    let evidenciaObservada = "";
    if (!evidencia && tipo !== "diagnostica" && piezasTrazables.some((p) => p.etapa)) {
      // «Falta planificar» nunca va al documento del docente: se nombran las clases donde ocurre o un texto neutro,
      // y el hueco real va al panel de avisos (revisión g44, Anexos B y E).
      const neutro = fueraDeSeleccion ? "Seguimiento formativo; indicador no elegido para esta unidad." : "Seguimiento formativo.";
      if (oral) {
        const clases = clasesCon("actividadOral");
        evidenciaObservada = claseDePieza?.actividadOral
          ? `Presentación oral observada: ${claseDePieza.actividadOral}.`
          : clases.length ? `Presentación oral observada — ${clases.join(", ")}.` : neutro;
        if (!claseDePieza?.actividadOral && !clases.length) avisosEvidencia.push(`«${String(item).slice(0, 60)}»: ninguna clase planifica una presentación oral`);
      } else if (exige === "interaccion") {
        const clases = clasesPorFuncion(item) ?? clasesCon("actividadInteraccion");
        evidenciaObservada = claseDePieza?.actividadInteraccion
          ? `Intercambio observado: ${claseDePieza.actividadInteraccion}.`
          : clases.length ? `${fueraDeSeleccion ? "Seguimiento formativo (indicador no elegido)" : "Intercambio oral observado"} — ${clases.join(", ")}.` : neutro;
        if (!claseDePieza?.actividadInteraccion && !clases.length) avisosEvidencia.push(`«${String(item).slice(0, 60)}»: ninguna clase planifica ese intercambio`);
      }
    }
    return {
      instrumentoId: `${tipo}-${index + 1}`,
      criterioOficialId: relacion?.criterioId || "",
      criterioOficialTexto: relacion?.criterioTexto || "",
      indicadorCodigo: codigoFinal,
      indicadorDescripcion: descripcionFinal,
      tipoRelacion: relacion?.tipoRelacion || (fueraDeSeleccion ? "fuera_de_seleccion" : usarFallback ? "vinculo_general_unidad" : "sin_correspondencia_suficiente"),
      confianzaRelacion: relacion?.confianza || (fueraDeSeleccion ? "sin_indicador" : usarFallback ? "general" : "requiere_revision"),
      justificacionRelacion: relacion?.justificacion
        || (fueraDeSeleccion
          ? `Valora ${NOMBRE_DIMENSION[dimension]}, que los indicadores elegidos no cubren; no se amplió la selección.`
          : usarFallback
          ? "Vínculo general con el indicador priorizado de la unidad; ajústelo si otro encaja mejor."
          : "Requiere revisión docente; no se asignó un indicador por posición."),
      // Estado fiel: "relacionado" SOLO cuando hay criterio oficial real
      // (viene de `relacion`). El fallback vincula al indicador dominante pero
      // NO a un criterio oficial, así que su estado es "vinculo_general" — no
      // debe declararse "relacionado" sin criterio (rompía R1 del render).
      estadoTrazabilidad: fueraDeSeleccion
        ? "fuera_de_seleccion"
        : requiereRevision
        ? "requiere_revision"
        : usarFallback
          ? "vinculo_general"
          : "relacionado",
      exige: exige || "",
      momentoEvaluativo,
      evidencia: (typeof evidencia === "function" ? evidencia(textoPieza) : evidencia) || evidenciaObservada || `Desempeño observable en ${textoPieza}.`,
      piezaProducto: pieza,
      actividadOrigen: `Actividad de elaboración, práctica o revisión vinculada con ${textoPieza}.`,
      destinoRegistro: momentoEvaluativo === "diagnostico"
        ? "No va al Registro de calificaciones: orienta la planificación y las adaptaciones"
        : !codigoFinal
          ? (fueraDeSeleccion ? "Seguimiento formativo; no va al Registro de calificaciones" : "Pendiente de revisión docente antes de vincular al Registro")
          : momentoEvaluativo === "sumativo"
            ? `Registro de calificaciones → ${codigoFinal}`
            : `Seguimiento formativo → ${codigoFinal}`,
      item,
    };
  };
  const ETAPAS_FINALES = ["final", "revisada"];
  const ETAPAS_PROCESO = ["insumos", "borrador", "final"];
  // Lo que cada criterio de la rúbrica pide demostrar y la etapa de la que sale.
  const EXIGE_RUBRICA = ["produccion", "produccion", "produccion", "produccion", "interaccion", "produccion"];
  const rubricaProducto = criteriosBase.map((criterio, index) => ({
    ...criterio,
    ...crearTrazaInstrumento({
      tipo: "rubrica",
      item: criterio.criterio,
      index,
      exige: EXIGE_RUBRICA[index],
      etapas: index === 5 ? ["revisada", "final"] : ETAPAS_FINALES,
      evidencia: index === 4
        ? () => `Socialización de ${productoCorto} y respuestas ofrecidas a ${audienciaPrincipal || "la audiencia"}.`
        : index === 5
          ? (pieza) => `Versión revisada de ${pieza} con las mejoras incorporadas.`
          : (pieza) => `Desempeño observable y contenido verificable en ${pieza}.`,
    }),
  }));

  const listaCotejoOralBase = idioma ? [
    `Saluda y responde preguntas iniciales en ${nombreIdioma}.`,
    `Describe los contenidos de "${tema}" usando las estructuras trabajadas.`,
    `Usa el vocabulario y las expresiones de "${tema}".`,
    `Formula y responde preguntas sobre "${tema}".`,
    `Ofrece recomendaciones o instrucciones sobre "${tema}".`,
    "Interactúa con cortesía y respeto con sus compañeros.",
    `Responde a preguntas e indicaciones sobre "${tema}" después de escuchar o leer un texto breve.`,
  ] : [
    "Participa activamente en las actividades de la clase.",
    `Explica con sus palabras los contenidos centrales de "${tema}".`,
    `Usa el vocabulario técnico de "${tema}" con propiedad.`,
    `Formula y responde preguntas sobre "${tema}".`,
    `Relaciona "${tema}" con situaciones de su entorno.`,
    "Interactúa con cortesía y respeto con sus compañeros.",
  ];
  // Saludar, preguntar y conversar son interacción; describir y recomendar, producción.
  const EXIGE_LISTA_ORAL = ["interaccion", "produccion", "produccion", "interaccion", "produccion", "interaccion", "comprension"];
  const listaCotejoOral = listaCotejoOralBase.map((item, index) => ({
    criterio: item,
    ...crearTrazaInstrumento({ tipo: "lista-cotejo", item, index, exige: EXIGE_LISTA_ORAL[index], etapas: ETAPAS_PROCESO }),
  }));

  const registroAnecdotico = {
    columnas: ["Fecha", "Estudiante", "Situación observada", "Interpretación / Acción de mejora"],
    ejemplo: [
      "(ejemplo)",
      "Estudiante A",
      `Durante la actividad en parejas explicó el tema con seguridad, pero omitió pasos clave de "${tema}".`,
      "Comprende la idea general; reforzar con práctica guiada breve y verificar en la próxima clase.",
    ],
    trazabilidad: crearTrazaInstrumento({
      tipo: "registro-anecdotico",
      item: "Situación significativa observada durante el desempeño",
      evidencia: `Nota descriptiva sobre una actuación observable relacionada con "${tema}".`,
    }),
  };

  const autoevaluacionBase = idioma ? [
    `...describe "${tema}" in ${area === "Francés" ? "French" : "English"}.`,
    "...use the unit vocabulary and structures.",
    "...ask and answer questions about the topic.",
    "...give advice or suggestions about the topic.",
    "...understand the texts and instructions about the topic and respond.",
    `...present my ${productoCorto.toLowerCase().includes("poster") ? "poster" : "final product"} to ${audienciaEnIngles(audienciaCompleta || audienciaPrincipal) || "my audience"}.`,
  ] : [
    `...explicar los conceptos centrales de "${tema}".`,
    "...usar el vocabulario del área correctamente.",
    "...aplicar lo aprendido en situaciones de mi entorno.",
    "...trabajar en equipo y valorar los aportes de mis compañeros.",
    "...presentar mi producto final al grupo.",
  ];
  const EXIGE_AUTOEVALUACION = idioma ? ["produccion", "produccion", "interaccion", "produccion", "comprension", "produccion"] : [];
  const autoevaluacion = autoevaluacionBase.map((item, index) => ({
    criterio: item,
    ...crearTrazaInstrumento({
      tipo: "autoevaluacion",
      item,
      index,
      exige: EXIGE_AUTOEVALUACION[index] || "",
      etapas: index === autoevaluacionBase.length - 1 ? ETAPAS_FINALES : ETAPAS_PROCESO,
      oral: index === autoevaluacionBase.length - 1,
      evidencia: index === autoevaluacionBase.length - 1 ? "" : (pieza) => `Juicio del estudiante sustentado con una evidencia de ${pieza}.`,
    }),
  }));
  const coevaluacion = [
    `Una fortaleza observable en ${productoCorto}.`,
    `Otra fortaleza en el desempeño sobre "${tema}".`,
    `Una mejora concreta para la siguiente versión de ${productoCorto}.`,
  ].map((item, index) => ({
    criterio: item,
    // La mejora se pide sobre un avance que todavía puede cambiar.
    ...crearTrazaInstrumento({ tipo: "coevaluacion", item, index, exige: idioma ? "produccion" : "", etapas: index === 2 ? ["borrador", "final"] : ETAPAS_PROCESO }),
  }));
  const escalaValoracion = [
    `Demuestra el aprendizaje priorizado al trabajar "${tema}".`,
    `Presenta una evidencia completa y comprensible en ${productoCorto}.`,
    `Aplica la retroalimentación para mejorar ${productoCorto}.`,
    `Explica cómo su aporte contribuye a ${productoCorto}.`,
    ...(idioma ? [`Comprende los textos y las indicaciones que se usan para ${productoCorto} y responde de forma adecuada.`] : []),
  ].map((item, index) => ({
    criterio: item,
    escala: ["Logrado", "En proceso", "Requiere apoyo"],
    ...crearTrazaInstrumento({
      tipo: "escala-valoracion",
      item,
      index,
      exige: idioma ? (index === 4 ? "comprension" : "produccion") : "",
      etapas: [ETAPAS_PROCESO, ETAPAS_FINALES, ["revisada", "final"], ETAPAS_FINALES, ETAPAS_PROCESO][index],
    }),
  }));

  // Glosario: primero el vocabulario oficial de la malla; después, hasta 16,
  // la ampliación de DocenteOS (vocabulario y expresiones), marcada como tal
  // para no presentarla como contenido oficial (regla 4.6).
  // Dos bloques (César, 2026-11-03): primero el vocabulario clave del proyecto
  // (ampliación de DocenteOS, sin repetir singular y plural); después, los
  // términos del currículo, con lo trabajado en las clases primero.
  const limpiarTermino = (t) => String(t || "").replace(/_/g, "").replace(/[.;:]+$/, "").replace(/\s+/g, " ").trim();
  const MAX_GLOSARIO = 16;
  const claveTermino = (t) => limpiarTermino(String(t || "").replace(/^\s*vocabulario\s*:\s*/i, "")).toLowerCase();
  const usosMalla = new Map();
  fases.flatMap((f) => f?.dias || []).forEach((d) => (Array.isArray(d?.semillaUsada) ? d.semillaUsada : [])
    .forEach((s) => usosMalla.set(claveTermino(s), (usosMalla.get(claveTermino(s)) || 0) + 1)));
  const vocabularioMalla = [...new Set((vocabulario || []).map(String))];
  const usadosMalla = vocabularioMalla.filter((t) => usosMalla.has(claveTermino(t)))
    .sort((a, b) => usosMalla.get(claveTermino(b)) - usosMalla.get(claveTermino(a)));
  const restoMalla = vocabularioMalla.filter((t) => !usadosMalla.includes(t));
  const glosarioMalla = [...usadosMalla, ...restoMalla].slice(0, MAX_GLOSARIO)
    .map((termino) => ({ termino, traduccion: "", origen: "malla" }));
  // «ingredient» e «ingredients», «dish» y «dishes» cuentan como un solo término.
  const claveSingular = (t) => claveTermino(t).replace(/(?<=(?:sh|ch|ss|x))es$/, "").replace(/(?<=[a-z]{3})s$/, "");
  const vistosGlosario = new Set(vocabularioMalla.map(claveSingular));
  const ampliacionGlosario = Array.isArray(ampliacion) ? ampliacion : [];
  // Primero los términos clave de la semilla, siempre los mismos; después, lo que
  // la IA declaró como ampliación.
  const glosarioProyecto = [
    ...(Array.isArray(secciones) ? secciones : []).flatMap((s) => terminosSecciones?.[s] || []),
    ...ampliacionGlosario.filter((a) => a?.tipo === "vocabulario").flatMap((a) => String(a.texto || "").split(/\s*[,/]\s*/)),
    ...ampliacionGlosario.filter((a) => a?.tipo === "expresion").map((a) => a.texto),
  ]
    .map(limpiarTermino)
    .filter((t) => {
      const clave = claveSingular(t);
      // Una explicación larga de la IA no es un término de glosario.
      if (!t || t.split(" ").length > 8 || vistosGlosario.has(clave)) return false;
      vistosGlosario.add(clave);
      return true;
    })
    .slice(0, MAX_GLOSARIO)
    .map((termino) => ({ termino, traduccion: "", origen: "DocenteOS" }));
  const glosario = [...glosarioProyecto, ...glosarioMalla];

  const sentenceStarters = idioma ? [
    { funcion: "Describir / Informar", starter: "This is... / It has... / There is / There are..." },
    { funcion: "Hablar de mi experiencia", starter: "I usually... / In my case... / Every day, I..." },
    { funcion: "Preguntar", starter: "What...? / When...? / How often...? / Can you...?" },
    { funcion: "Sugerir", starter: "Let's... / We should... / How about...?" },
    { funcion: "Ofrecer ayuda", starter: "Can I help you...? / I can... / Let me help you..." },
    { funcion: "Secuenciar ideas", starter: "First... / Then... / After that... / Finally..." },
  ] : [
    { funcion: "Describir / Informar", starter: "Se trata de... / Está formado por... / Observamos que..." },
    { funcion: "Explicar", starter: "Esto ocurre porque... / La razón es... / Por lo tanto..." },
    { funcion: "Preguntar", starter: "¿Qué...? / ¿Cuándo...? / ¿Por qué...? / ¿Cómo...?" },
    { funcion: "Proponer", starter: "Podríamos... / Sugiero que... / Una alternativa es..." },
    { funcion: "Comparar", starter: "A diferencia de... / Ambos... / Mientras que..." },
    { funcion: "Concluir", starter: "En resumen... / Aprendimos que... / Lo más importante fue..." },
  ];

  const rangoSemanas = (fase) => {
    const semanas = [...new Set((fase.dias || []).map((d) => d.semana).filter(Boolean))];
    if (!semanas.length) return "";
    const min = Math.min(...semanas);
    const max = Math.max(...semanas);
    return min === max ? `Semana ${min}` : `Semanas ${min}-${max}`;
  };
  // Anexo H — checklist de progreso del producto: los aportes REALES que cada
  // clase depositó (contrato de la IA), mapeados por semana calendario. Si no
  // llegaron aportes (unidad legacy), se cae al mapeo por fase.
  const aportes = Array.isArray(aportesProducto) ? aportesProducto.filter((a) => a?.texto) : [];
  const checklistProducto = aportes.length
    ? [
        ...aportes.map((a) => ({
          paso: String(a.texto).replace(/\.$/, ""),
          semana: `Semana ${a.semana}`,
        })),
        { paso: `Presentación final: ${productoCorto}`, semana: `Semana ${numSemanas}` },
      ]
    : [
        ...(fases || []).map((fase) => ({
          paso: `Aporte de la Fase ${fase.numero}: ${fase.nombre}`,
          semana: rangoSemanas(fase),
        })),
        { paso: `Presentación final: ${productoCorto}`, semana: `Semana ${numSemanas}` },
      ];

  // Anexo I: con secciones del producto (plan maestro), el estudiante construye
  // la guía por SECCIONES, no por fases (regla 4.7); cada fila recoge las
  // piezas que la unidad deja en esa sección, agrupadas por su estado
  // (borrador → versión mejorada → versión final) para que se lean como etapas
  // de una misma pieza y no como piezas repetidas (auditoría 2026-11-02).
  const mayusculaInicial = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
  const piezasDeSeccion = (seccion) => (fases || [])
    .flatMap((fase) => fase.dias || [])
    .map((d) => String(d.aporteProducto || "").trim())
    .filter((a) => a && a.toLowerCase().includes(`«${seccion.toLowerCase()}»`))
    .map((a) => {
      const m = a.match(/^Secci[oó]n\s*«[^»]*»\s*(?:\(([^)]*)\))?\s*:\s*/i);
      return {
        estado: mayusculaInicial(String(m?.[1] || "").trim()),
        pieza: (m ? a.slice(m[0].length) : a).replace(/\.$/, ""),
      };
    });
  const piezasPorEstado = (piezas) => {
    const grupos = new Map();
    piezas.forEach(({ estado, pieza }) => grupos.set(estado, [...(grupos.get(estado) || []), pieza]));
    return [...grupos].map(([estado, lista]) => `${estado ? `${estado}: ` : ""}${lista.join("; ")}`).join(" · ");
  };
  const organizadorProducto = (Array.isArray(secciones) && secciones.length)
    ? [
        { seccion: "Título", incluye: `Mi nombre y el título del producto (${productoCorto}).`, ...(fasesPlan.length ? { fases: "" } : {}) },
        ...secciones.map((seccion) => {
          const piezas = piezasDeSeccion(seccion);
          // Solo los estados con una pieza real: declarar los de la fase afirmaba
          // avances (y un «Acuerdo y plan» por sección) que nadie planificó.
          const estadosSeccion = [...new Set(piezas.map((p) => p.estado).filter(Boolean))];
          const operaciones = operacionesDeSeccion(fases, seccion);
          return {
            seccion,
            ...(fasesPlan.length ? { fases: estadosSeccion.join(" → "), operaciones, evidencia: piezas[piezas.length - 1]?.pieza || "" } : {}),
            incluye: piezas.length
              ? `${piezasPorEstado(piezas)}.`
              : "Lo que el grupo acordó para esta sección en el plan del producto.",
          };
        }),
      ]
    : [
        { seccion: "Título", incluye: `Mi nombre y el título del producto (${productoCorto}).` },
        ...(fases || []).map((fase) => ({
          seccion: `Fase ${fase.numero} — ${fase.nombre}`,
          incluye: "Las evidencias y oraciones clave elaboradas en esta fase.",
        })),
        { seccion: "Cierre", incluye: "Una reflexión o recomendación final relacionada con el tema." },
      ];

  const diagnosticaBase = idioma ? [
    { habilidad: "Listening (Escuchar)", tarea: `El docente lee o reproduce oraciones sencillas sobre "${tema}"; el estudiante marca en imágenes lo que escucha.`, criterio: "Identifica 4-5 elementos = listo; 2-3 = en proceso; 0-1 = requiere apoyo intensivo de vocabulario." },
    { habilidad: "Speaking (Hablar)", tarea: `El estudiante responde oralmente preguntas básicas sobre "${tema}".`, criterio: "Responde con oraciones completas = listo; con palabras sueltas = en proceso; no responde en el idioma = requiere apoyo." },
    { habilidad: "Reading (Leer)", tarea: `El estudiante lee un texto breve (3-4 oraciones) sobre "${tema}" y responde dos preguntas de comprensión.`, criterio: "Responde ambas correctamente = listo; una = en proceso; ninguna = requiere apoyo lector." },
    { habilidad: "Writing (Escribir)", tarea: `El estudiante escribe tres oraciones sobre "${tema}" usando las estructuras básicas.`, criterio: "Tres oraciones con estructura clara = listo; una o dos con errores = en proceso; no logra estructurar = requiere apoyo." },
  ] : [
    { habilidad: "Comprensión oral", tarea: `El docente presenta una situación breve sobre "${tema}"; el estudiante identifica las ideas principales.`, criterio: "Identifica las ideas centrales = listo; parcialmente = en proceso; no las identifica = requiere apoyo." },
    { habilidad: "Expresión oral", tarea: `El estudiante explica con sus palabras lo que sabe de "${tema}".`, criterio: "Explica con claridad = listo; con apoyo = en proceso; no logra explicar = requiere apoyo." },
    { habilidad: "Lectura", tarea: `El estudiante lee un texto breve del área y responde dos preguntas de comprensión.`, criterio: "Responde ambas = listo; una = en proceso; ninguna = requiere apoyo lector." },
    { habilidad: "Producción escrita", tarea: `El estudiante escribe tres ideas sobre "${tema}".`, criterio: "Tres ideas claras = listo; una o dos = en proceso; ninguna = requiere apoyo." },
  ];
  // Lo que cada tarea diagnóstica exige, por su orden: escuchar y leer son
  // comprensión; responder oralmente, interacción; escribir, producción.
  const EXIGE_DIAGNOSTICA = ["comprension", "interaccion", "comprension", "produccion"];
  const CLAVE_DIAGNOSTICA = ["listening", "speaking", "reading", "writing"];
  // El anexo promete solo lo que la clase 1 hace, y habla de su asunto, no del nombre del tema (César, 2026-11-07).
  const asuntoDiagnostico = diagnosticoClase1?.asunto || "";
  // La cantidad de oraciones del Anexo J es la que pide la clase 1 (dos, no tres).
  const nEscritura = diagnosticoClase1?.oracionesEscritura || 0;
  if (idioma && nEscritura && nEscritura !== 3) {
    const PALABRA = { 1: "una oración", 2: "dos oraciones", 3: "tres oraciones", 4: "cuatro oraciones", 5: "cinco oraciones" };
    const w = diagnosticaBase[3];
    w.tarea = w.tarea.replace("tres oraciones", PALABRA[nEscritura] || `${nEscritura} oraciones`);
    w.criterio = `${(PALABRA[nEscritura] || `${nEscritura} oraciones`).replace(/^./, (c) => c.toUpperCase())} con estructura clara = listo; ${nEscritura > 1 ? "una" : "con errores"}${nEscritura > 1 ? " con errores" : ""} = en proceso; no logra estructurar = requiere apoyo.`;
  }
  const diagnostica = diagnosticaBase.map((item, index) => ({ item, index }))
    .filter(({ index }) => !diagnosticoClase1?.habilidades?.length || diagnosticoClase1.habilidades.includes(CLAVE_DIAGNOSTICA[index]))
    .map(({ item: base, index }) => ({
    ...(asuntoDiagnostico ? { ...base, tarea: base.tarea.replaceAll(`"${tema}"`, `"${asuntoDiagnostico}"`) } : base),
    ...crearTrazaInstrumento({
      tipo: "diagnostica",
      item: base.habilidad,
      index,
      exige: EXIGE_DIAGNOSTICA[index],
      evidencia: asuntoDiagnostico ? base.tarea.replaceAll(`"${tema}"`, `"${asuntoDiagnostico}"`) : base.tarea,
      piezaProducto: `Evidencia diagnóstica de ${base.habilidad}`,
    }),
  }));

  const neaePorPerfil = [
    { perfil: "Ritmo de aprendizaje más lento", acceso: "Dar más tiempo, fragmentar las tareas en pasos cortos, usar frases modelo y apoyos visuales.", evaluacion: "Reducir el número de producciones exigidas, permitir banco de palabras y valorar el avance personal." },
    { perfil: "Dificultad en la lectura", acceso: "Leer las consignas en voz alta, usar textos breves con imágenes y resaltar palabras clave.", evaluacion: "Permitir respuestas orales o con imágenes; evaluar la comprensión sin penalizar la velocidad lectora." },
    { perfil: "Dificultad de atención", acceso: "Ubicar cerca del docente, dar instrucciones cortas una a la vez y alternar actividades.", evaluacion: "Evaluar en tramos cortos, verificar comprensión con preguntas directas y permitir pausas." },
    { perfil: "Dificultad en la expresión oral", acceso: "Practicar con frases modelo y diálogos guiados; permitir ensayo previo en parejas y apoyos visuales.", evaluacion: "Valorar la intención comunicativa más que la perfección; permitir grabaciones." },
    { perfil: "Dificultad auditiva", acceso: "Dar las instrucciones por escrito, entregar la transcripción de cada audio o diálogo, usar apoyos visuales y ubicar al estudiante donde vea al docente y a sus compañeros.", evaluacion: "Valorar la comprensión con el texto o la transcripción y anotar la adecuación usada: se observa la comprensión de lo comunicado, no la comprensión auditiva." },
    { perfil: "Dificultad visual", acceso: "Leer en voz alta los textos y lo que se escribe en la pizarra, entregar material ampliado con buen contraste y describir las imágenes.", evaluacion: "Permitir respuestas orales o material ampliado y más tiempo, y anotar la adecuación usada." },
    { perfil: "Estudiantes avanzados", acceso: "Asignar retos adicionales, rol de tutor par y tareas de creación.", evaluacion: "Evaluar con criterios de mayor complejidad: riqueza de vocabulario, creatividad e interacción ampliada." },
  ];

  const recursosTecUnicos = textosUnicos(
    (Array.isArray(recursosTecnologicos) ? recursosTecnologicos : [])
      .flatMap((recurso) => String(recurso || "").split(","))
      .map((recurso) => recurso.trim())
      .filter((recurso) => recurso && !/no requerido/i.test(recurso)),
  );
  const alternativaFisica = (recurso) => {
    const clave = String(recurso || "").toLowerCase();
    if (/proyector|tv/.test(clave)) return "Láminas impresas, papelógrafo o esquema previamente trazado en la pizarra.";
    if (/video|clip|audiovisual/.test(clave)) return "Secuencia de imágenes impresas con texto breve o demostración presencial del docente.";
    if (/audio|grabaci[oó]n|parlante|bocina/.test(clave)) return "Lectura expresiva en voz alta por el docente o diálogo dramatizado por estudiantes.";
    if (/presentaci[oó]n digital|diapositiv/.test(clave)) return "Carteles, fichas impresas o esquema organizado en la pizarra.";
    if (/internet|plataforma/.test(clave)) return "Fuentes, consignas y ejercicios previamente impresos para trabajo individual o cooperativo.";
    if (/computadora|tableta|dispositivo/.test(clave)) return "Plantilla en papel, tarjetas de trabajo y registro manual en el cuaderno.";
    return "Material impreso equivalente y ejecución presencial de la misma tarea.";
  };
  const planB = recursosTecUnicos.length
    ? recursosTecUnicos.map((recurso) => ({ recurso, alternativa: alternativaFisica(recurso) }))
    : [{
        recurso: "No se prevén recursos tecnológicos indispensables",
        alternativa: "La unidad puede desarrollarse con los recursos didácticos físicos indicados en cada actividad.",
      }];

  // Cada indicador elegido tiene al menos un criterio en algún instrumento (I-20). Con dos indicadores de la misma
  // dimensión (dos «responde» de dos competencias), los ítems se iban todos al primero: el que queda sin ítem toma
  // uno de su dimensión cuyo indicador conserve otro (César, 2026-11-16: varias competencias por unidad).
  const itemsInstrumentos = [rubricaProducto, listaCotejoOral, escalaValoracion, autoevaluacion, coevaluacion].filter(Array.isArray).flat();
  const relacionDe = new Map();
  relacionesElegidas.forEach((rel) => { const cod = normalizarCodigoIndicador(rel?.indicadorId); if (cod && rel?.criterioId && !relacionDe.has(cod)) relacionDe.set(cod, rel); });
  const cuantos = (cod) => itemsInstrumentos.filter((x) => normalizarCodigoIndicador(x.indicadorCodigo) === cod).length;
  relacionDe.forEach((rel, cod) => {
    if (cuantos(cod)) return;
    const item = itemsInstrumentos.find((x) => {
      const actual = normalizarCodigoIndicador(x.indicadorCodigo);
      return actual && actual !== cod && cuantos(actual) >= 2 && (!rel.dimension || relacionDe.get(actual)?.dimension === rel.dimension);
    });
    if (!item) { avisosSeleccion.push(`${rel.indicadorId}: ningún instrumento lo evalúa`); return; }
    Object.assign(item, {
      indicadorCodigo: rel.indicadorId,
      indicadorDescripcion: rel.indicadorDescripcion || item.indicadorDescripcion,
      criterioOficialId: rel.criterioId,
      criterioOficialTexto: rel.criterioTexto || "",
      justificacionRelacion: "Reparto entre los indicadores elegidos de la misma dimensión: cada uno se evalúa en algún instrumento.",
      // El Registro sale del mismo indicador del ítem (revisión g44, Anexo B).
      destinoRegistro: item.momentoEvaluativo === "diagnostico" ? item.destinoRegistro
        : item.momentoEvaluativo === "sumativo" ? `Registro de calificaciones → ${rel.indicadorId}` : `Seguimiento formativo → ${rel.indicadorId}`,
    });
  });

  return {
    rubricaProducto,
    rubricaTrazable: true,
    instrumentosTrazables: true,
    avisosSeleccion: [...new Set(avisosSeleccion)],
    avisosEvidencia: [...new Set(avisosEvidencia)],
    indicadoresRubrica: textosUnicos(indicadoresTrazables.map((ind) =>
      [ind.codigo, ind.descripcion].filter(Boolean).join(" — ")
    )),
    listaCotejoOral,
    registroAnecdotico,
    twoStars: true,
    coevaluacion,
    autoevaluacion,
    escalaValoracion,
    glosario,
    sentenceStarters,
    checklistProducto,
    organizadorProducto,
    diagnostica,
    neaePorPerfil,
    planB,
    recursosTecnologicosPrevistos: recursosTecUnicos,
  };
};

// ─── Generador de momentos por día ────────────────────────────────────────────

// ─── Banco temático para Inglés — Retroalimentación y Recuperación narrativa ──

const _BANCO_TEMAS_INGLES = [
  {
    test: /rutina|routine|daily life|vida diaria|daily routine|my life|actividades diarias/i,
    preguntas: [
      ["What time do you wake up?", "What do you do before going to school?"],
      ["What do you do after school?", "What time do you have lunch?"],
      ["What do you do in the evenings?", "What time do you go to bed?"],
      ["What do you do on weekends?", "Do you have a morning routine?"],
    ],
    vocabulario: [
      "wake up, brush teeth, have breakfast, go to school",
      "have lunch, do homework, have dinner, go to bed",
      "morning, afternoon, evening, always, usually, sometimes",
      "daily activities, parts of the day, time expressions, daily schedule",
    ],
    temaHoy: [
      "actividades cotidianas y vocabulario de rutinas diarias",
      "actividades diarias y partes del día",
      "expresiones de tiempo y la rutina del hogar",
      "la rutina completa y los elementos del producto final",
    ],
    temaAnterior: [
      "las actividades cotidianas exploradas en la clase anterior",
      "el vocabulario de rutinas y las actividades de la mañana",
      "las expresiones de tiempo y la rutina escolar",
      "las actividades del hogar y los fines de semana",
    ],
  },
  {
    test: /greet|salud|introduc|hello|hi\b|presentation|presentaci/i,
    preguntas: [
      ["How are you today?", "What's your name?"],
      ["Where are you from?", "How old are you?"],
      ["What do you like to do?", "Do you have brothers or sisters?"],
      ["What is your favorite subject?", "What do you want to be when you grow up?"],
    ],
    vocabulario: [
      "hello, good morning, my name is, nice to meet you",
      "I'm from, I'm _ years old, I live in",
      "I like, I don't like, my favorite is, pleased to meet you",
      "greetings, introductions, personal information, formal and informal expressions",
    ],
    temaHoy: [
      "saludos y presentaciones básicas en inglés",
      "información personal y expresiones de presentación",
      "descripciones personales y preferencias",
      "presentaciones formales e informales en inglés",
    ],
    temaAnterior: [
      "los saludos y expresiones básicas de presentación",
      "el vocabulario de información personal",
      "las descripciones y preferencias personales",
      "las presentaciones formales e informales",
    ],
  },
  {
    test: /famil|family|relatives|mi familia/i,
    preguntas: [
      ["How many people are in your family?", "Who is in your family?"],
      ["What does your mother or father do?", "How old is your grandmother?"],
      ["What do you do together as a family?", "Who lives in your house?"],
      ["What is your family like?", "What traditions does your family have?"],
    ],
    vocabulario: [
      "mother, father, brother, sister, grandmother, grandfather",
      "aunt, uncle, cousin, family members, relatives",
      "tall, short, young, old, kind, funny, hard-working",
      "family activities, traditions, household chores, roles",
    ],
    temaHoy: [
      "los miembros de la familia y el vocabulario familiar en inglés",
      "descripciones físicas y de personalidad de los familiares",
      "las actividades familiares y las rutinas del hogar",
      "la familia y las relaciones interpersonales",
    ],
    temaAnterior: [
      "el vocabulario básico de los miembros de la familia",
      "los nombres y roles de los familiares",
      "las descripciones de los miembros de la familia",
      "las actividades y rutinas familiares",
    ],
  },
  {
    test: /food|comida|nutrition|nutrici|healthy|saludable|eat|comer|meal|aliment/i,
    preguntas: [
      ["What did you have for breakfast today?", "What is your favorite food?"],
      ["What do you eat for lunch?", "Do you like vegetables?"],
      ["What is a healthy meal?", "How often do you eat fruit?"],
      ["What food is popular in your community?", "What are the benefits of healthy eating?"],
    ],
    vocabulario: [
      "fruit, vegetables, bread, rice, chicken, water, juice",
      "breakfast, lunch, dinner, snack, meal",
      "delicious, healthy, sweet, salty, fresh, tasty",
      "nutrition, balanced diet, food groups, healthy habits",
    ],
    temaHoy: [
      "el vocabulario de alimentos y comidas del día",
      "los grupos alimenticios y los hábitos saludables",
      "las preferencias alimenticias y las descripciones de comidas",
      "la nutrición y la alimentación equilibrada",
    ],
    temaAnterior: [
      "el vocabulario básico de alimentos y comidas",
      "los alimentos y las comidas del día",
      "los hábitos alimenticios y los grupos de alimentos",
      "las preferencias y descripciones de comidas",
    ],
  },
  {
    test: /weather|clima|season|estaci|temperature|temperatura/i,
    preguntas: [
      ["What's the weather like today?", "What is your favorite season?"],
      ["What do you wear when it rains?", "What do you do on a sunny day?"],
      ["How does the weather affect what you do?", "What is the weather usually like in your town?"],
      ["What season is it now?", "How has the weather changed recently?"],
    ],
    vocabulario: [
      "sunny, rainy, cloudy, windy, hot, cold, warm",
      "spring, summer, autumn, winter, season",
      "umbrella, raincoat, sweater, sunscreen, boots",
      "temperature, forecast, climate, natural events",
    ],
    temaHoy: [
      "el vocabulario del tiempo y las condiciones climáticas",
      "las estaciones del año y las actividades relacionadas",
      "las descripciones del tiempo y su impacto en la vida diaria",
      "el clima, el medio ambiente y los cambios estacionales",
    ],
    temaAnterior: [
      "el vocabulario básico del tiempo y las condiciones climáticas",
      "los tipos de tiempo y el vocabulario de las estaciones",
      "las estaciones y las actividades según el clima",
      "las condiciones climáticas y su impacto cotidiano",
    ],
  },
  {
    test: /body|cuerpo|body parts|partes del cuerpo/i,
    preguntas: [
      ["Can you name five parts of the body in English?", "What do you use your hands for?"],
      ["What do you do to keep your body healthy?", "How many times a day do you brush your teeth?"],
      ["What do you do when you feel sick?", "Why is it important to exercise?"],
      ["How do you take care of your body?", "What healthy habits do you practice every day?"],
    ],
    vocabulario: [
      "head, shoulders, arms, legs, hands, feet, eyes, nose, mouth",
      "healthy, sick, exercise, rest, hygiene, nutrition",
      "doctor, medicine, hospital, feelings, symptoms",
      "body systems, health habits, physical activity, well-being",
    ],
    temaHoy: [
      "las partes del cuerpo y el vocabulario de salud en inglés",
      "los hábitos de higiene y el cuidado personal",
      "la salud, el ejercicio y los hábitos saludables",
      "el cuerpo humano y la salud integral",
    ],
    temaAnterior: [
      "el vocabulario básico de las partes del cuerpo",
      "las partes del cuerpo y los hábitos de higiene",
      "los hábitos saludables y el cuidado físico",
      "la salud y los hábitos de vida saludable",
    ],
  },
  {
    test: /school|escuela|community|comunidad|classroom|aula|places|lugares/i,
    preguntas: [
      ["What is your school like?", "What is your favorite subject?"],
      ["What places are in your community?", "Where do you go after school?"],
      ["What do you like most about your school?", "What is special about your community?"],
      ["How do people help each other in your community?", "What places are important in your town?"],
    ],
    vocabulario: [
      "classroom, teacher, student, school, subjects, schedule",
      "library, cafeteria, gym, playground, office, hall",
      "community, neighborhood, park, market, church, town",
      "places, buildings, community helpers, local services",
    ],
    temaHoy: [
      "el vocabulario de la escuela y las aulas en inglés",
      "los lugares de la comunidad y su descripción",
      "la escuela, la comunidad y los servicios locales",
      "la comunidad y las personas que la conforman",
    ],
    temaAnterior: [
      "el vocabulario básico de la escuela y las materias",
      "los lugares de la escuela y la comunidad cercana",
      "los lugares y las personas de la comunidad",
      "la escuela y la comunidad local",
    ],
  },
];

const _getBancoTemaIngles = (tema) => {
  for (const banco of _BANCO_TEMAS_INGLES) {
    if (banco.test.test(tema)) return banco;
  }
  return null;
};

const _getActsInicioIngles = (tema, fasePos, diaNum, mc = {}) => {
  const vSlice = (n) => mc.vocabulario?.slice(n, n + 4).join(', ') || `vocabulario de "${tema}"`;

  if (fasePos === 0 && diaNum === 0) {
    return [
      `**Responden** al saludo e indicaciones iniciales. _("Good morning, everyone! How are you today? Are you ready to start our new unit?")_`,
      `**Observan** imágenes o recursos relacionados con "${tema}" y **expresan** en inglés palabras o frases que ya **conocen**. **Organizan** el vocabulario en la pizarra como banco inicial de la unidad.`,
      `**Recuperan** saberes previos: _¿qué palabras en inglés conocen relacionadas con "${tema}"?_ Vocabulario esperado: _${vSlice(0)}_.`,
      `**Escuchan** la intención pedagógica de la unidad, el producto final y el propósito de aprender sobre "${tema}".`,
    ];
  }

  return [
    `**Responden** al saludo e indicaciones iniciales en inglés. _("Good morning! How are you today?")_`,
    `**Retroalimentan** la sesión anterior sobre "${tema}" respondiendo preguntas orales breves: _¿qué palabras o estructuras recuerdan?_`,
    `**Recuperan** saberes previos activando vocabulario relacionado con "${tema}". Vocabulario de activación: _${vSlice(fasePos * 4)}_.`,
    `**Escuchan** la intención pedagógica y el propósito de la clase de hoy.`,
  ];
};

// ─── Evaluación por momento: asignación DETERMINÍSTICA (no es tarea de la IA) ─
// Tabla de reglas momento+fase. El Resumen de Evaluación del día se deriva de
// esta MISMA tabla (ver generarDia) para que documento y resumen coincidan.
//   Inicio     → Diagnóstica / heteroevaluación / observación directa / lista de cotejo
//   Desarrollo → Formativa; Sumativa únicamente en la clase de valoración
//                final del producto, no durante toda la fase de cierre.
//   Cierre     → Formativa / autoevaluación-coevaluación

const TABLA_EVALUACION = {
  Inicio: {
    tipo: "Diagnóstica",
    agente: "Heteroevaluación",
    tecnica: "Observación directa",
    instrumento: "Lista de cotejo",
  },
  Desarrollo: {
    tipo: "Formativa",
    agente: "Heteroevaluación",
    tecnica: "Observación directa y revisión del trabajo",
    instrumento: "Lista de cotejo",
  },
  DesarrolloFaseFinal: {
    tipo: "Sumativa",
    agente: "Heteroevaluación",
    tecnica: "Revisión de producciones y observación",
    instrumento: "Rúbrica analítica",
  },
  Cierre: {
    tipo: "Formativa",
    agente: "Autoevaluación / Coevaluación",
    tecnica: "Reflexión oral / Ticket de salida",
    instrumento: "Escala de valoración",
  },
};

const getEvaluacion = (momento, esFaseFinal = false) => {
  if (momento === "Desarrollo" && esFaseFinal) return TABLA_EVALUACION.DesarrolloFaseFinal;
  return TABLA_EVALUACION[momento] || TABLA_EVALUACION.Inicio;
};

export const resolverEvaluacionMomento = ({
  momento,
  faseIdx = 0,
  numeroDia = 1,
  totalDiasFase = 1,
} = {}) => {
  const esValoracionFinalProducto =
    faseIdx === 3 && Number(numeroDia) === Math.max(1, Number(totalDiasFase) || 1);
  return getEvaluacion(momento, esValoracionFinalProducto);
};

// ─── Recursos derivados de actividades ─────────────────────────────────────────

const derivarRecursos = (actividades, area, _faseNum) => {
  const txt = actividades.join(" ").toLowerCase();
  const tiene = (re) => re.test(txt);

  const did = new Set();
  const tec = new Set();
  did.add("Pizarrón y marcadores");

  // Tecnológicos según actividades
  if (tiene(/video|clip|film|audiovisual/)) {
    tec.add("Proyector"); tec.add("Video / clip audiovisual"); tec.add("Parlantes");
  }
  if (tiene(/audio|podcast|grabaci[oó]n|grabadora|comprens[ioó]n auditiva/) && !tiene(/video/)) {
    tec.add("Grabación de audio"); tec.add("Parlantes");
  }
  if (tiene(/presentaci[oó]n digital|diapositiv|canva|powerpoin/)) {
    tec.add("Proyector"); tec.add("Presentación digital");
  }
  if (tiene(/internet|plataforma|liveworksheet|kahoot|digital/)) {
    tec.add("Computadora o tableta"); tec.add("Acceso a internet");
  }
  if (tiene(/computadora|ordenador|laptop|tableta/)) tec.add("Computadora o tableta");
  if (tiene(/celular|dispositivos? m[oó]vil|tel[eé]fono/)) tec.add("Teléfono o dispositivo móvil");
  // "proyecto" no significa que exista un proyector. Si se nombra, va siempre
  // (antes solo si no había otro tecnológico y se perdía junto a «digital»).
  if (tiene(/\bproyector(es)?\b|\bproyectan\b|\bproyecci[oó]n\b/)) {
    tec.add("Proyector");
  }

  // Didácticos según actividades
  if (tiene(/role.play|tarjeta de rol|situaci[oó]n comunicativa/)) {
    did.add("Tarjetas de roles"); did.add("Guías de conversación");
  }
  if (tiene(/flashcard|vocabulario/)) did.add("Flashcards de vocabulario");
  if (tiene(/organizador|mapa conceptual|esquema/)) did.add("Organizadores gráficos");
  if (tiene(/plantilla|hoja de trabajo|ficha/)) did.add("Hojas de trabajo / Plantillas");
  if (tiene(/texto|lectura|p[aá]rrafo/)) did.add("Texto de lectura");
  if (tiene(/imagen|foto|l[aá]mina|ilustraci[oó]n/)) did.add("Imágenes / Láminas temáticas");
  if (tiene(/plano|dise[nñ]o|maqueta/)) { did.add("Planos / Imágenes de referencia"); did.add("Cartulinas y marcadores"); }
  if (tiene(/cartel|papelógrafo|mural/)) { did.add("Papelógrafo / Carteles"); did.add("Marcadores de colores"); }
  if (tiene(/portafolio|carpeta/)) did.add("Carpeta de portafolio");
  if (tiene(/r[uú]brica|criterio de evaluaci[oó]n/)) did.add("Rúbrica de evaluación");
  if (tiene(/aut[oe]evaluaci[oó]n|coevaluaci[oó]n/)) did.add("Instrumento de autoevaluación / coevaluación");
  if (tiene(/exposici[oó]n|presentaci[oó]n (oral|final)/)) did.add("Rúbrica de exposición oral");
  if (tiene(/redact|escrib|prod[uú]cc[ioó]n escrita/)) did.add("Guías de redacción / Plantillas de escritura");
  if (tiene(/manipulativo|regleta|geoplano|ficha/)) did.add("Material manipulativo (regletas, fichas)");
  if (tiene(/calculadora/)) did.add("Calculadora");
  if (tiene(/libro|texto de clase/)) did.add("Libro de texto del área");

  // Recursos base por área si detectamos poco
  if (did.size < 2) {
    const base = {
      "Inglés": ["Cuaderno de inglés", "Tarjetas de vocabulario"],
      "Matemática": ["Cuaderno de matemática", "Material manipulativo"],
      "Lengua Española": ["Cuaderno de lengua española", "Texto de lectura"],
      "Ciencias de la Naturaleza": ["Cuaderno de ciencias", "Láminas científicas"],
      "Ciencias Sociales": ["Cuaderno de sociales", "Mapas e imágenes históricas"],
    }[area] || ["Cuaderno de clase", "Material de apoyo del área"];
    base.forEach((r) => did.add(r));
  }
  did.add("Cuaderno de clase");

  return {
    humanos: "Docente y estudiantes",
    didacticos: [...did].slice(0, 5).join(", "),
    tecnologicos: [...tec].slice(0, 4).join(", ") || "No requerido para esta actividad",
  };
};

// ─── Posibles dificultades del área por fase ──────────────────────────────────

const POSIBLES_DIFICULTADES = {
  "Inglés": [
    "Timidez al hablar: usar Think-Pair-Share antes de exposición al grupo. Vocabulario escaso: proveer Word Wall y tarjetas individuales. Uso del español: señal visual 'English Zone' y reformular en inglés sin penalizar.",
    "Dificultades gramaticales: inducción antes de dar la regla. Bloqueo en la lectura: estrategia de lectura para la idea general en primera pasada. Pronunciación: modelar, repetir en coro, no corregir en público.",
    "Bloqueo al escribir: usar organizadores gráficos. Miedo al error oral: normalizar el error. Ritmos distintos: actividad de extensión para quienes terminan antes.",
    "Ansiedad ante la evaluación final: repasar criterios con anticipación y practicar la exposición en parejas. Presentación incompleta: permitir apoyo visual (poster, tarjetas) durante la exposición.",
  ],
  "Francés": [
    "Timidez al hablar: usar Think-Pair-Share. Vocabulario escaso: proveer banco de palabras visual. Interferencia del español: reformular en francés sin penalizar.",
    "Dificultades gramaticales: inducción antes de dar la regla. Bloqueo en la lectura: estrategia de lectura global antes del detalle.",
    "Bloqueo al escribir: usar organizadores. Miedo al error: normalizar el error como aprendizaje.",
    "Ansiedad ante la evaluación: repasar criterios con anticipación. Permitir apoyo visual durante la exposición.",
  ],
  "Matemática": [
    "Ansiedad matemática: comenzar con situaciones concretas, normalizar el error. Vacíos previos: diagnóstico e intervención inmediata. Lectura del enunciado: modelar comprensión del problema antes del cálculo.",
    "Errores de procedimiento: exigir mostrar el proceso completo. Abstracción prematura: usar material concreto antes de lo algebraico. Copia sin comprensión: implementar 'piensa primero, luego verifica'.",
    "Dificultad para elegir estrategia: protocolo ¿Qué me piden? / ¿Qué datos tengo? / ¿Qué estrategia conozco? Respuestas sin justificación: modelar el lenguaje matemático argumentativo.",
    "Presentación incompleta: revisar con lista de cotejo antes de la entrega. Errores no detectados: revisión por pares usando los criterios de la rúbrica.",
  ],
  "Ciencias de la Naturaleza": [
    "Vocabulario científico desconocido: construir glosario desde la primera clase. Dificultad para formular hipótesis: modelar 'Si... entonces... porque...'. Creencias previas incorrectas: validar sin ridiculizar, guiar hacia la evidencia.",
    "Procedimiento experimental: practicar en grupo antes individualmente. Registro incompleto: usar plantilla estructurada. Conexión teoría-práctica: señalar explícitamente en qué momento del experimento se ve el concepto.",
    "Explicaciones no científicas: usar protocolo CER (Afirmación-Evidencia-Razonamiento). Vocabulario impreciso: retroalimentar inmediatamente con el término correcto.",
    "Timidez en presentación: practicar en grupos pequeños antes del grupo completo. Informe incompleto: revisar con rúbrica antes de la entrega.",
  ],
  "Lengua Española": [
    "Dificultad para expresarse oralmente: vocabulario previo a la actividad oral. Lectura superficial: modelar estrategias de lectura activa. Resistencia a escribir: comenzar con producciones muy breves y andamiadas.",
    "Errores ortográficos: implementar 'revisar antes de entregar'. Textos sin cohesión: modelar conectores. Vocabulario limitado: banco de palabras del área y diccionario disponible.",
    "Pérdida del hilo temático: organizador gráfico previo a la escritura. Oral con muletillas: practicar en parejas antes del grupo. Resistencia a la revisión: co-revisión como práctica positiva.",
    "Ansiedad ante la producción final: repasar criterios y permitir borradores previos. Presentación oral insegura: permitir apoyo escrito visible durante la exposición.",
  ],
  "Ciencias Sociales": [
    "Confusión de fechas y nombres: usar líneas de tiempo y mapas visuales. Fuentes primarias/secundarias: modelar con ejemplos del contexto dominicano. Presentismo: contextualizar históricamente antes del análisis.",
    "Argumentos sin evidencia: modelar afirmación+evidencia+razonamiento. Confusión causa/consecuencia: usar flujogramas de causalidad. Dificultad con fuentes críticas: protocolo HAPP.",
    "Ensayo sin posición propia: modelar diferencia entre describir y argumentar. Fuentes digitales no confiables: enseñar criterios de evaluación de fuentes. Dificultad para conectar historia con presente: preguntas puente.",
    "Proyecto incompleto: revisar con rúbrica antes de la presentación. Exposición sin fundamentos: practicar responder preguntas del auditorio en simulacro previo.",
  ],
};

const ETAPAS_POR_FASE = [
  ["Diagnóstico", "Activación", "Exploración"],
  ["Construcción", "Práctica guiada", "Consolidación"],
  ["Aplicación", "Producción"],
  ["Integración", "Evaluación", "Metacognición"],
];

const getEtapaProgresion = (faseIdx, numDia, totalDias) => {
  const etapas = ETAPAS_POR_FASE[faseIdx] || ETAPAS_POR_FASE[1];
  const pos = Math.min(
    Math.floor(((numDia - 1) / Math.max(totalDias, 1)) * etapas.length),
    etapas.length - 1
  );
  return etapas[pos];
};

// ─── Títulos e intenciones pedagógicas por fase ───────────────────────────────

const generarDia = (numDia, area, tema, faseIdx, totalDiasFase, _productoFinal = "", _mc = {}, durMin = 45) => {
  // ESQUELETO PURO: el código aporta SOLO forma — momentos, tiempos y
  // evaluación determinística (TABLA_EVALUACION). TODO el contenido semántico
  // (título, intención, actividades, evidencias, metacognición, recursos)
  // llega del contrato validado de la IA en el merge; si falta, R3 DETIENE.
  const esValoracionFinalProducto = faseIdx === 3 && numDia === totalDiasFase;

  // R7: tiempos proporcionales a la duración real de clase
  // 45 min → 10/30/5 · 60 min → 10/40/10 · 90 min → 15/65/10
  const tInicio     = durMin <= 50 ? 10 : 15;
  const tCierre     = durMin <= 50 ? 5  : 10;
  const tDesarrollo = durMin - tInicio - tCierre;

  const mkMomento = (nombre, tiempo) => ({
    nombre,
    tiempo,
    actividades: [],      // ← contrato IA (merge)
    evidencias: "",       // ← contrato IA (merge)
    evaluacion: getEvaluacion(nombre, esValoracionFinalProducto), // determinística (política aprobada)
    recursos: { humanos: "Docente y estudiantes", didacticos: "", tecnologicos: "" }, // ← contrato IA
    metacognicion: [],    // ← contrato IA (merge)
  });

  return {
    numero: numDia,
    titulo: "",              // ← contrato IA (merge)
    etapaProgresion: getEtapaProgresion(faseIdx, numDia, totalDiasFase),
    criteriosExito: [],      // ← derivados de las evidencias reales de la IA
    intencionPedagogica: "", // ← contrato IA (merge)
    momentos: [
      mkMomento("Inicio",     `${tInicio} min`),
      mkMomento("Desarrollo", `${tDesarrollo} min`),
      mkMomento("Cierre",     `${tCierre} min`),
    ],
    adaptacionesNEAE: {
      acceso: "Ubicar a los estudiantes con NEAE cerca del docente y la pizarra. Proveer materiales con letra ampliada si aplica.",
      metodologicas: "Simplificar instrucciones, permitir tiempo adicional y ofrecer materiales concretos y visuales como apoyo.",
      evaluacion: "Evaluar los mismos criterios adaptando el nivel de complejidad y el tipo de respuesta esperado.",
    },
    // Derivado de TABLA_EVALUACION (misma fuente que la columna Evaluación de
    // cada momento) — documento y resumen siempre consistentes.
    resumenEvaluacion: (() => {
      const evaluaciones = ["Inicio", "Desarrollo", "Cierre"]
        .map((mom) => getEvaluacion(mom, esValoracionFinalProducto));
      return {
        tecnicas: [...new Set(evaluaciones.map((e) => e.tecnica))],
        instrumentos: [...new Set(evaluaciones.map((e) => e.instrumento))],
        criterioPuntuacion: "El docente selecciona los instrumentos que aplicará ese día y define la puntuación según la complejidad del tema.",
        observaciones: esValoracionFinalProducto
          ? "Registrar los logros del producto final, el nivel de participación en la exposición y el desempeño en la auto y coevaluación."
          : "Registrar el desempeño general del grupo e identificar estudiantes que requieren atención diferenciada o refuerzo.",
      };
    })(),
  };
};

const DIAS_ORDEN = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes"];
const DIAS_FECHA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

/**
 * validarFechaInicioHorario — comprueba si la fecha de inicio coincide con un día
 * de clase. YA NO BLOQUEA: planificar es planificar, el docente puede elegir
 * cualquier fecha de inicio (incluso fin de semana o un día fuera del horario);
 * la secuencia se arma por días de clase, no por la fecha exacta. Devuelve
 * { valida, diaFecha, coincide } por si la UI quiere mostrar una nota suave, pero
 * nunca lanza error salvo que la fecha sea sintácticamente inválida.
 */
export const validarFechaInicioHorario = (fechaInicio = "", diasClase = []) => {
  if (!String(fechaInicio || "").trim()) return { valida: true, coincide: true, diaFecha: "" };
  const fecha = new Date(`${fechaInicio}T12:00:00Z`);
  if (Number.isNaN(fecha.getTime())) throw new Error(`Fecha de inicio inválida: ${fechaInicio}`);
  const diaFecha = DIAS_FECHA[fecha.getUTCDay()];
  const coincide = (diasClase || []).includes(diaFecha);
  return { valida: true, coincide, diaFecha };
};

const PESOS_FASE = {
  baja:    { f2: 0.38, f3: 0.22, f4: 0.40 },
  media:   { f2: 0.44, f3: 0.26, f4: 0.30 },
  alta:    { f2: 0.46, f3: 0.30, f4: 0.24 },
  muyAlta: { f2: 0.46, f3: 0.34, f4: 0.20 },
};

const calcularDistribucion = (total, productoFinal = "", nivelComplejidad = "media") => {
  const tieneProductoComplejo = /exposici[oó]n|proyecto|portafolio|presentaci[oó]n|obra|debate|experimento|mural|informe|podcast|video\b/i.test(productoFinal);

  // ── Techo duro: la suma de las fases NUNCA puede exceder el total real de
  // horas de la unidad (numSemanas × horas/semana). El bug histórico: con 4
  // fases de mínimo 2h el piso sumaba 8h aunque el docente pidiera 6h (3 sem ×
  // 2h) → se generaba una SEMANA de más. La distribución se adapta al total.
  //
  // Cuando el total es corto no caben 4 fases con 2h cada una. Se decide el
  // número de fases por el presupuesto real y se reparte SIN pasarse:
  //   total ≤ 3  → 1 fase   (unidad mínima)
  //   total ≤ 5  → 2 fases  (activación + desarrollo/cierre)
  //   total ≤ 7  → 3 fases  (activación + desarrollo + integración)
  //   total ≥ 8  → 4 fases  (el diseño completo por pesos)
  const t = Math.max(1, Math.round(total));

  if (t <= 3) return [t];
  if (t <= 5) {
    // 2 fases: f1 corta (1), el resto al desarrollo
    const f1 = 1;
    return [f1, t - f1];
  }
  if (t <= 7) {
    // 3 fases sin exceder el total: f1=2, y reparte el resto entre f2 y f3
    const f1 = 2;
    const rem = t - f1;
    const f3 = Math.max(2, Math.round(rem * 0.45)); // integración/producto
    const f2 = Math.max(2, rem - f3);
    // Ajuste final para cuadrar EXACTO con el total
    const suma = f1 + f2 + f3;
    const diff = t - suma;
    return [f1, f2 + Math.max(0, diff), Math.max(1, f3 + Math.min(0, diff))];
  }

  // total ≥ 8 → diseño completo de 4 fases por pesos (comportamiento original)
  const f1 = 2;
  const rem = t - f1;
  const peso = PESOS_FASE[nivelComplejidad] || PESOS_FASE.media;
  const f4Bonus = tieneProductoComplejo ? 0.06 : 0;

  let f2 = Math.max(2, Math.round(rem * peso.f2));
  let f4 = Math.max(2, Math.round(rem * (peso.f4 + f4Bonus)));
  let f3 = Math.max(2, rem - f2 - f4);

  // Corregir desbordamiento
  const suma = f2 + f3 + f4;
  if (suma > rem) f2 -= (suma - rem);
  if (suma < rem) f4 += (rem - suma);

  // Si hay producto complejo, f4 debe ser ≥ f3
  if (tieneProductoComplejo && f4 < f3) {
    const mueve = Math.ceil((f3 - f4) / 2);
    if (f3 - mueve >= 2) { f3 -= mueve; f4 += mueve; }
  }

  return [Math.max(1, f1), Math.max(2, f2), Math.max(2, f3), Math.max(2, f4)];
};

const generarFases = (numSemanas, schedule, area, tema, estrategia, productoFinal = "", contexto = {}, mallaContenidos = {}) => {
  const { diasClase, horasPorDia, duracionHoraClase } = schedule;
  const horasSemanales = diasClase.length * horasPorDia;
  const totalHorasClase = numSemanas * horasSemanales;

  // Calcular complejidad del tema para distribuir las fases de forma pedagógicamente apropiada
  const compx = analizarComplejidad({
    area,
    titulo: tema,
    productoFinal,
    grado: contexto.grado || "",
    nivel: contexto.nivel || "Secundaria",
  });
  const distribucion = calcularDistribucion(totalHorasClase, productoFinal, compx.nivelClave);

  // Nombres de fase adaptados al número real de fases: la PRIMERA siempre es
  // presentación/apropiación y la ÚLTIMA siempre integración/producto final,
  // sin importar cuántas fases haya (1 a 4). Con 4 se usan los 4 nombres
  // canónicos; con menos se colapsa manteniendo apertura y cierre coherentes.
  // R11 — Si llegó una estrategia oficial con sus 4 fases, se usan esos nombres
  // (reflejan la estrategia E-A elegida por la situación). Si no, nombres
  // genéricos canónicos (comportamiento legacy). `fasesEstrategia` viaja en
  // `contexto` y SIEMPRE tiene 4 entradas (tabla FASES_POR_ESTRATEGIA).
  const fasesEstr = Array.isArray(contexto?.fasesEstrategia) && contexto.fasesEstrategia.length === 4
    ? contexto.fasesEstrategia
    : null;
  const nombreFase = (faseIdx, totalFases) => {
    const banco = fasesEstr || NOMBRES_FASES;
    if (totalFases === 1) return banco[0];
    if (faseIdx === 0) return banco[0];
    if (faseIdx === totalFases - 1) return banco[3]; // integración/cierre/presentación
    if (totalFases === 4) return banco[faseIdx];
    return banco[faseIdx === 1 ? 1 : 2]; // intermedias
  };

  const fases = distribucion.map((numHoras, faseIdx) => ({
    numero: faseIdx + 1,
    nombre: nombreFase(faseIdx, distribucion.length),
    estrategia,
    indicadoresAvance: [], // derivados de los indicadores trabajados reales en el merge
    dias: Array.from({ length: numHoras }, (_, d) =>
      generarDia(d + 1, area, tema, faseIdx, numHoras, productoFinal, mallaContenidos, duracionHoraClase)
    ),
  }));

  // Generar ranuras de calendario: semana → día → hora
  const slots = [];
  for (let sem = 1; sem <= numSemanas; sem++) {
    for (const diaCalendario of diasClase) {
      for (let hora = 1; hora <= horasPorDia; hora++) {
        slots.push({ semana: sem, diaCalendario, hora });
      }
    }
  }

  // Asignar ranura y número global de clase a cada día. Las FASES conservan
  // su tamaño pedagógico (una fase puede abarcar varias semanas); lo que se
  // etiqueta por calendario es el "Día N" DENTRO de su semana real, para que
  // ninguna banda diga "SEMANA X (8 días)" cuando el horario es de 4.
  let slotIdx = 0;
  let claseGlobal = 0;
  const clasesPorSemanaCal = {};
  fases.forEach((fase) => {
    fase.dias.forEach((dia) => {
      dia.numeroGlobal = ++claseGlobal;
      if (slotIdx < slots.length) {
        const s = slots[slotIdx++];
        dia.semana = s.semana;
        dia.diaCalendario = s.diaCalendario;
        dia.hora = s.hora;
        dia.mostrarHora = horasPorDia > 1;
        dia.duracionMin = duracionHoraClase;
        clasesPorSemanaCal[s.semana] = (clasesPorSemanaCal[s.semana] || 0) + 1;
        dia.numeroEnSemana = clasesPorSemanaCal[s.semana];
      }
    });
  });

  return fases;
};

// Etapa 5 — fases del PLAN MAESTRO (vista previa): las fases literales de la
// estrategia con sus sesiones, en el mismo calendario semana → día → hora que
// generarFases. El esqueleto del día (generarDia) usa la etapa equivalente:
// apertura → 0, cierre de la unidad → 3, el resto → 1-2.
const ETAPA_POR_ROL = { apertura: 0, conocimiento: 1, modelado: 1, aplicacion: 2, evaluacion: 3, socializacion: 3 };
const generarFasesPlanMaestro = (plan, schedule, numSemanas, area, tema, estrategia) => {
  const { diasClase, horasPorDia, duracionHoraClase } = schedule;
  const slots = [];
  for (let sem = 1; sem <= numSemanas; sem++) {
    for (const diaCalendario of diasClase) {
      for (let hora = 1; hora <= horasPorDia; hora++) slots.push({ semana: sem, diaCalendario, hora });
    }
  }
  const total = plan.fases.reduce((s, f) => s + f.sesiones, 0);
  if (total !== slots.length) {
    throw new Error(`Plan maestro: las fases suman ${total} sesiones y el horario da ${slots.length}. Revisa la vista previa del plan maestro.`);
  }
  let slotIdx = 0;
  const clasesPorSemanaCal = {};
  return plan.fases.map((f, faseIdx) => {
    const ultimaFase = faseIdx === plan.fases.length - 1;
    const etapa = ultimaFase ? 3 : Math.min(ETAPA_POR_ROL[f.roles[f.roles.length - 1]] ?? 1, 2);
    return {
      numero: faseIdx + 1,
      nombre: f.nombre,
      estrategia,
      fasesGuia: [...(f.fasesGuia || [])],
      entrega: { ...f.entrega, secciones: [...f.entrega.secciones] },
      indicadoresAvance: [],
      dias: Array.from({ length: f.sesiones }, (_, d) => {
        const dia = generarDia(d + 1, area, tema, etapa, f.sesiones, "", {}, duracionHoraClase);
        const s = slots[slotIdx++];
        dia.numeroGlobal = slotIdx;
        dia.semana = s.semana;
        dia.diaCalendario = s.diaCalendario;
        dia.hora = s.hora;
        dia.mostrarHora = horasPorDia > 1;
        dia.duracionMin = duracionHoraClase;
        clasesPorSemanaCal[s.semana] = (clasesPorSemanaCal[s.semana] || 0) + 1;
        dia.numeroEnSemana = clasesPorSemanaCal[s.semana];
        return dia;
      }),
    };
  });
};

// ─── Análisis de complejidad curricular ──────────────────────────────────────

const _justificaciones = {
  baja: (tema) =>
    `El tema "${tema}" se centra en vocabulario y conceptos básicos que pueden desarrollarse en pocas sesiones con práctica repetida y contextos cotidianos. Los indicadores de logro pueden alcanzarse sin extender la unidad más allá de lo necesario, evitando redundancias pedagógicas.`,
  media: (tema) =>
    `El tema "${tema}" requiere trabajar vocabulario específico, estructuras procedimentales y producción oral/escrita. La complejidad curricular permite desarrollar las competencias e indicadores en un rango intermedio de encuentros sin generar actividades repetitivas.`,
  alta: (tema) =>
    `El tema "${tema}" integra múltiples habilidades (comprensión, producción, análisis crítico) y requiere un proceso progresivo para alcanzar los indicadores de logro. Un mayor número de encuentros garantiza una progresión sólida sin apresurar el proceso de aprendizaje.`,
  muyAlta: (tema) =>
    `El tema "${tema}" integra lectura, escritura, producción oral, investigación, pensamiento crítico, vocabulario especializado y presentación de productos complejos. Requiere una unidad extensa para garantizar el dominio real de las competencias sin sacrificar la calidad de los aprendizajes.`,
};

// R11 antes de generar (decisión de César, 2026-11-02): el producto del docente
// se revisaba al FINAL, con todas las llamadas ya pagadas, y una lista de
// formatos que se quede corta tiraba la unidad entera. Ahora se revisa antes
// (formulario y arranque de la generación) y, como el docente ya lo aprobó,
// se AVISA en vez de detener.
const MOTIVOS_PRODUCTO_DOCENTE = [
  [/sin formato auténtico/, "DocenteOS no reconoce el formato del producto (por ejemplo: guía, folleto, afiche, podcast, revista, presentación)"],
  [/sin audiencia/, "no queda claro a quién va dirigido (por ejemplo: estudiantes, familias, comunidad, visitantes)"],
  [/sin propósito/, "falta el propósito del producto («para …»)"],
  [/estructurado incompleto/, "le falta una parte (formato, propósito, audiencia o socialización)"],
  [/genérico o excesivo/, "el producto es demasiado genérico o demasiado largo"],
  [/desconectado del tema/, "el producto no parece relacionado con el tema de la unidad"],
  [/falta producto final/, "falta el producto final"],
];

export const motivoProductoFinal = (producto = "", tema = "") => {
  try {
    validarProductoFinalAutentico(producto, tema);
    return "";
  } catch (err) {
    const msg = String(err?.message || "");
    const motivo = MOTIVOS_PRODUCTO_DOCENTE.find(([re]) => re.test(msg));
    return motivo ? motivo[1] : msg.replace(/^R11:\s*/, "");
  }
};

// El mismo texto de producto que armará generarUnidadAprendizaje con los datos del formulario.
export const productoFinalDeDatos = ({
  titulo = "", area = "", asignatura = "", temasSeleccionados = [],
  productoFinalTexto = "", productoFinalFormato = "", productoFinalProposito = "",
  productoFinalAudiencia = "", productoFinalSocializacion = "",
} = {}) => formatearProductoFinal(construirProductoEstructurado(
  temasSeleccionados.length ? temasSeleccionados : [titulo],
  {
    area: resolverClave(asignatura, area, ESTRATEGIAS_POR_AREA),
    asignatura: asignatura || area,
    nombre: productoFinalTexto,
    formato: productoFinalFormato,
    proposito: productoFinalProposito,
    audiencia: productoFinalAudiencia,
    socializacion: productoFinalSocializacion,
  },
));

export const analizarComplejidad = ({ area = "", grado = "", nivel = "", titulo = "", productoFinal = "" }) => {
  const tema = titulo.trim();
  const txt = `${tema} ${productoFinal}`.toLowerCase();
  let score = 0;

  // ── Palabras clave del tema ──
  const temaSimple = /^(colors?|numbers?|greetings?|body parts?|parts of the house|classroom|family|pets|clothes|food|days|months|seasons|shapes|toys|weather|animals|colores?|números?|saludos?|partes del cuerpo|partes de la casa|familia|animales|ropa|comidas?|d[ií]as|meses|estaciones|figuras|juguetes|tiempo)\b/i.test(tema);
  const temaMuyComplejo = /proyecto integrador|investigaci[oó]n cient[ií]fica|producci[oó]n multimedia|portafolio integrado|integrated project|science.*technology|technology.*communication|ciencia.*tecnolog|tecnolog.*comunicaci[oó]n/i.test(txt);
  const temaComplejo = /tecnolog[ií]a|comunicaci[oó]n|ciencia|sociedad|cultura|historia|econom[ií]a|medio ambiente|salud|derechos|investigaci[oó]n|technology|communication|science|society|culture|history|economy|environment|health|rights|diversity|sustainability|globalizaci[oó]n|globalization/i.test(txt);

  if (temaMuyComplejo) score += 70;
  else if (temaComplejo) score += 45;
  else if (temaSimple) score += 8;
  else score += 22;

  // ── Longitud del título ──
  const palabras = tema.split(/\s+/).length;
  if (palabras >= 5) score += 18;
  else if (palabras >= 3) score += 10;
  else if (palabras >= 2) score += 5;

  // ── Grado / nivel ──
  if (/secundaria|secondary/i.test(nivel) || /[5-6]to|[5-6]th/i.test(grado)) score += 15;
  else if (/[3-4]ro|[3-4]th/i.test(grado)) score += 8;
  else if (/[1-2]ro|[1-2]st|[1-2]nd/i.test(grado)) score += 3;

  // ── Producto final ──
  if (/exposici[oó]n|proyecto|portafolio|investigaci[oó]n|obra|debate|experimento|mural|informe|podcast|video|book report|science fair|presentaci[oó]n (oral|final)/i.test(productoFinal)) score += 20;
  else if (/lista|tarjeta|ficha|oraci[oó]n|dibujo|p[aá]rrafo breve|cuadro sencillo/i.test(productoFinal)) score -= 8;
  else if (productoFinal) score += 8;

  // ── Área ──
  if (/ciencias sociales|historia|educaci[oó]n f[ií]sica/i.test(area)) score += 5;
  if (/ciencias de la naturaleza|matem[aá]tica/i.test(area)) score += 8;

  score = Math.max(0, Math.min(100, score));

  const CFG = {
    baja:    { emoji: "🟢", etiqueta: "Baja",     semanasMin: 1, semanasMax: 2, semanas: 2, encuentros: "4 – 8"   },
    media:   { emoji: "🟡", etiqueta: "Media",    semanasMin: 3, semanasMax: 4, semanas: 4, encuentros: "12 – 16" },
    alta:    { emoji: "🟠", etiqueta: "Alta",     semanasMin: 5, semanasMax: 6, semanas: 5, encuentros: "20 – 24" },
    muyAlta: { emoji: "🔴", etiqueta: "Muy alta", semanasMin: 7, semanasMax: 8, semanas: 7, encuentros: "28 – 32" },
  };

  const nivelClave = score < 26 ? "baja" : score < 56 ? "media" : score < 76 ? "alta" : "muyAlta";
  const cfg = CFG[nivelClave];

  return {
    nivelClave,
    emoji:             cfg.emoji,
    etiqueta:          cfg.etiqueta,
    semanasMin:        cfg.semanasMin,
    semanasMax:        cfg.semanasMax,
    semanasRecomendadas: cfg.semanas,
    encuentrosRango:   cfg.encuentros,
    justificacion:     _justificaciones[nivelClave](tema || "el tema seleccionado"),
    score,
  };
};

// ─── Motor Especializado v1 — Helpers curriculares ───────────────────────────

// Corpus: payload.temas es array de strings; también acepta array de objetos con .titulo/.nombre
const _resolverTemaMalla = (tituloDocente, temas) => {
  if (!Array.isArray(temas) || !temas.length) return null;
  const getText = (t) => (typeof t === 'string' ? t : (t.titulo || t.nombre || t.topico || ''));
  const lower   = _normTexto(tituloDocente);
  const sugerido = sugerirTemaOficial(tituloDocente, temas);
  if (sugerido?.tema) return sugerido.tema;
  let match = temas.find(t => _normTexto(getText(t)) === lower);
  if (!match) {
    match = temas.find(t => lower.includes(_normTexto(getText(t))) && getText(t))
         || temas.find(t => _normTexto(getText(t)).includes(lower) && lower.length > 3);
  }
  if (!match) {
    const words = lower.split(/\s+/).filter(w => w.length > 3);
    let bestScore = 0;
    for (const t of temas) {
      const score = words.filter(w => _normTexto(getText(t)).includes(w)).length;
      if (score > bestScore) { bestScore = score; match = t; }
    }
    if (bestScore === 0) match = null;
  }
  // Siempre devuelve el texto del tema (string), no el objeto
  return match ? getText(match) : null;
};

// Filtra ítems del corpus por tema (campo tema/topico) cuando el corpus
// segmenta; si ninguno coincide o no hay segmentación, devuelve todos.
// Filtra items por tema (tolerante: nunca deja vacío). Si los items llevan
// etiqueta de tema, devuelve los del tema; si no la llevan o ninguno casa,
// devuelve todos. La pertenencia real al tema se resuelve en la capa de marcado
// (negrita = del tema, tachado = ya trabajado), no descartando contenido aquí:
// el modelo LLAMA TODO el contenido del grado, como los 21 indicadores.
const _filtrarPorTema = (items, temaFiltro) => {
  if (!Array.isArray(items) || !items.length || !temaFiltro) return items || [];
  const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const objetivo = norm(temaFiltro);
  const conTema = items.filter((it) => it && typeof it === 'object' && (it.tema || it.topico));
  if (!conTema.length) return items;
  const delTema = conTema.filter((it) => {
    const t = norm(it.tema || it.topico);
    return t === objetivo || t.includes(objetivo) || objetivo.includes(t);
  });
  return delTema.length ? delTema : items;
};

const _resolverContenidoPorTema = (contenidosPorTema = [], temaFiltro = '') => {
  if (!Array.isArray(contenidosPorTema) || !contenidosPorTema.length || !temaFiltro) return null;
  const objetivo = _normTexto(temaFiltro);
  const directo = contenidosPorTema.find((bloque) => {
    const tema = _normTexto(bloque?.tema || bloque?.conceptos?.temas?.[0]);
    return tema && (tema === objetivo || tema.includes(objetivo) || objetivo.includes(tema));
  });
  if (directo) return directo;

  const nombresBloques = contenidosPorTema
    .map((bloque) => bloque?.tema || bloque?.conceptos?.temas?.[0])
    .filter(Boolean);
  const sugerido = sugerirTemaOficial(temaFiltro, nombresBloques);
  if (sugerido?.tema) {
    const temaSugerido = _normTexto(sugerido.tema);
    return contenidosPorTema.find((bloque) => {
      const tema = _normTexto(bloque?.tema || bloque?.conceptos?.temas?.[0]);
      return tema && tema === temaSugerido;
    }) || null;
  }
  return null;
};

// ─── Capa 2 opcional: enriquecimiento_tema (tema oficial → subconjunto) ──────
// Resuelve la entrada del tema en el doc de enriquecimiento (payload.temas[]
// con temaOficial). Exportada pura para tests. null = sin Capa 2 → el flujo
// sigue con el comportamiento actual (nivel-grado completo). Nunca bloquea.

const _normTexto = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// Palabras significativas (≥4 letras, sin vacías) de un texto — para medir la
// pertinencia de un contenido del grado respecto al tema y sus funciones. Se usa
// en la cascada de contenidos: un ítem del grado es pertinente si comparte una de
// estas palabras con la señal (tema + funciones comunicativas del tema).
const _STOP_PERTINENCIA = new Set([
  'para', 'como', 'donde', 'desde', 'entre', 'sobre', 'mediante', 'utilizando',
  'sencillas', 'sencillos', 'breves', 'forma', 'oral', 'escrita', 'idioma',
  'informacion', 'personas', 'cotidianas', 'situaciones', 'temas', 'ingles',
]);
const normPertinencia = (texto = '') => _normTexto(texto)
  .replace(/[^a-z0-9\s]/g, ' ')
  .split(/\s+/)
  .filter((w) => w.length >= 4 && !_STOP_PERTINENCIA.has(w));

// Relaciones EXPLÍCITAS y revisables función comunicativa → pistas de la estructura
// que suele requerir. Es una AYUDA de selección (no una correspondencia curricular
// oficial): cuando la gramática del tema está vacía, se buscan en la GRAMÁTICA REAL
// del grado las estructuras cuyas pistas casen con las funciones del tema. Nunca se
// inventa una estructura que no exista en la fuente; solo se prioriza lo pertinente.
// Cada pista se compara por raíz contra las estructuras de la malla del grado.
const RELACIONES_FUNCION_ESTRUCTURA = [
  { funcion: /solicitar|ofrecer|informacion personal|presentar/, pistas: ['presente simple', 'pronombres interrogativos', 'question tags', 'articulos definidos'] },
  { funcion: /describir.*persona|apariencia|forma de ser|caracter/, pistas: ['presente simple', 'adjetivos calificativos', 'adjetivos posesivos', 'pronombres posesivos', 'grados comparativo', 'there + be'] },
  { funcion: /gustos|preferencias|opinion/, pistas: ['verbos like', 'presente simple'] },
  { funcion: /rutina|actividad|cotidian|frecuencia/, pistas: ['presente simple', 'adverbios de frecuencia', 'expresiones de tiempo'] },
  { funcion: /experiencia|pasado|narrar/, pistas: ['pasado simple', 'presente perfecto'] },
  { funcion: /plan|futuro|invitar|sugerir|consejo/, pistas: ['will y be going', 'would para', 'should', 'modo imperativo'] },
  { funcion: /instruccion|indicacion|orden/, pistas: ['modo imperativo'] },
  { funcion: /lugar|ubicar|describir lugares/, pistas: ['there + be', 'preposiciones de'] },
];

// "OJO DOCENTE" para la Guía del Maestro: errores típicos que comete el
// estudiante con cada estructura y cómo corregirlos en el momento. Es el saber
// de aula que un profe con experiencia tiene en la cabeza y que ningún documento
// oficial da masticado. Se empareja por el nombre corto de la estructura del día.
const ERRORES_COMUNES_ESTRUCTURA = [
  {
    clave: /presente simple|present simple/,
    errores: [
      'Olvidan la -s en 3ra persona → "She go to school". Corrige en el acto: "She GOES". Ponlo grande en la pizarra.',
      'Meten el verbo to be de más → "I am wake up". Recuérdales: con una ACCIÓN no va am/is/are.',
      'En preguntas olvidan do/does → "What you do?". Modela: "What DO you do?".',
    ],
  },
  {
    clave: /there \+ be|there is|there are/,
    errores: [
      'Confunden singular/plural → "There is three schools". Corrige: "There ARE three schools".',
      'Olvidan "there" y dicen solo "is a park". Insiste en la fórmula completa: There + is/are.',
    ],
  },
  {
    clave: /adjetivos calificativos|adjetivo calificativo/,
    errores: [
      'Ponen el adjetivo después del sustantivo (calco del español) → "a girl tall". Corrige: "a TALL girl".',
      'Pluralizan el adjetivo → "tolls boys". El adjetivo en inglés NO cambia: "tall boys".',
    ],
  },
  {
    clave: /comparativ|superlativ|grados/,
    errores: [
      'Usan "more" con adjetivos cortos → "more tall". Corrige: "taller". "more" solo con largos (more beautiful).',
      'Olvidan "than" en la comparación → "Maria is taller Ana". Corrige: "taller THAN Ana".',
      'Olvidan "the" en el superlativo → "she is tallest". Corrige: "THE tallest".',
    ],
  },
  {
    clave: /adjetivos posesivos|adjetivo posesivo/,
    errores: [
      'Confunden his/her por el género de quien habla, no del dueño → "My mother and HIS car". Corrige: "HER car".',
      'Usan "your" para "su/sus" de tercera persona. "your" es solo de "tú/usted".',
    ],
  },
  {
    clave: /pronombres posesivos|pronombre posesivo/,
    errores: [
      'Mezclan adjetivo y pronombre → "It is my" o "This book is my". Corrige: "It is MINE".',
      'Ponen sustantivo después del pronombre → "mine book". El pronombre va SOLO: "It is mine".',
    ],
  },
  {
    clave: /interrogativ|wh|question/,
    errores: [
      'Invierten el orden → "Where she is from?". Corrige: "Where IS she from?".',
      'Mezclan la Wh- con do/does incorrectamente. Modela la pregunta completa en la pizarra.',
    ],
  },
  {
    clave: /pasado simple|past simple/,
    errores: [
      'Regularizan verbos irregulares → "I goed". Corrige: "I WENT". Ten a mano la lista de irregulares.',
      'Dejan la -ed en preguntas/negaciones → "Did you played?". Corrige: "Did you PLAY?".',
    ],
  },
  {
    clave: /presente perfecto|present perfect/,
    errores: [
      'Usan pasado simple en vez del participio → "I have went". Corrige: "I have GONE".',
      'Confunden have/has con el sujeto → "She have". Corrige: "She HAS".',
    ],
  },
];

// Errores de la estructura del día; si no hay coincidencia, tips genéricos útiles.
// Reservado como fallback determinístico para el Banco de Guías (increment 2):
// cuando una ficha cosechada no traiga errores propios, se completan por estructura.
// eslint-disable-next-line no-unused-vars
const erroresComunesDeEstructura = (estructuraTexto = "") => {
  const t = _normTexto(estructuraTexto);
  const hit = ERRORES_COMUNES_ESTRUCTURA.find((e) => e.clave.test(t));
  if (hit) return hit.errores;
  return [
    'Verifica que produzcan oraciones COMPLETAS, no palabras sueltas.',
    'Corrige en el momento el error que más se repita; anótalo en la pizarra para todos.',
  ];
};

export const resolverTemaEnriquecido = (enriquecimientoDoc, temaOficial) => {
  const temas = enriquecimientoDoc?.payload?.temas || enriquecimientoDoc?.temas;
  if (!Array.isArray(temas) || !temas.length || !temaOficial) return null;
  const objetivo = _normTexto(temaOficial);
  return temas.find((t) => {
    const nombre = _normTexto(t?.temaOficial || t?.tema);
    return nombre && (nombre === objetivo || nombre.includes(objetivo) || objetivo.includes(nombre));
  }) || null;
};

// Filtro por pertenencia de 'categoria' a las categorías del tema enriquecido.
// null = no aplicable (sin categorías, corpus sin campo categoria o cero
// coincidencias) → el caller cae al comportamiento actual.
const _filtrarPorCategoria = (items, categorias) => {
  if (!Array.isArray(items) || !items.length || !categorias?.length) return null;
  const cats = new Set(categorias.map(_normTexto));
  const conCategoria = items.filter((it) => it && typeof it === 'object' && (it.categoria || it.nombre));
  if (!conCategoria.length) return null;
  const delTema = conCategoria.filter((it) => cats.has(_normTexto(it.categoria || it.nombre)));
  return delTema.length ? delTema : null;
};

// Filtro de gramática por IGUALDAD EXACTA de 'estructura' (el enriquecimiento
// se valida contra el corpus por cadena exacta). null = no aplicable.
const _filtrarPorEstructura = (items, estructuras) => {
  if (!Array.isArray(items) || !items.length || !estructuras?.length) return null;
  const set = new Set(estructuras.map((e) => String(e).trim()));
  const delTema = items.filter((g) => set.has(String(g?.estructura || g || '').trim()));
  return delTema.length ? delTema : null;
};

// Lee del payload de nivel-grado del corpus: contenidos.conceptos + contenidos.procedimientos
// (exportada para tests)
export const _extraerContenidosMallaCorpus = (mallaPayload, temaFiltro = '', temaEnriquecido = null, { productoFinal = '' } = {}) => {
  const bloqueTema = _resolverContenidoPorTema(mallaPayload?.contenidosPorTema, temaFiltro);
  if (bloqueTema) {
    const conceptos = bloqueTema.conceptos || {};
    const procedimientos = bloqueTema.procedimientos || {};
    const vocabulario = textosUnicos(extraerEjemplos(conceptos.vocabulario || []));
    // Detalle con ejemplos oficiales: el documento modelo imprime cada
    // estructura con sus ejemplos en cursiva ("Presente simple... (I wake up
    // at 6:00 a.m.)"). El corpus los trae en g.ejemplos y antes se descartaban.
    const gramaticaDetalle = toArray(conceptos.gramatica || conceptos.gramática)
      .map((g) => (g && typeof g === "object"
        ? { estructura: String(g.estructura || "").trim(), ejemplos: textosUnicos(toArray(g.ejemplos).map(String)) }
        : { estructura: String(g || "").trim(), ejemplos: [] }))
      .filter((g) => g.estructura);
    const gramatica = textosUnicos(gramaticaDetalle.map((g) => g.estructura));
    const expresiones = textosUnicos([
      ...extraerEjemplos(conceptos.frases || []),
      ...extraerEjemplos(conceptos.expresiones || []),
      ...(conceptos.sociolinguisticos || []),
      ...(procedimientos.sociolinguisticosYSocioculturales || []),
    ]);
    // Procedimentales del modelo MINERD: subdivididos en FUNCIONALES (lo que el
    // estudiante hace comunicativamente) y DISCURSIVOS (comprensión y producción
    // de textos). Se etiquetan por tipo para que el render los muestre separados
    // como las págs. 5-7 del modelo, en vez de una lista plana mezclada.
    const _func = textosUnicos(procedimientos.funcionales || []);
    const _disc = textosUnicos([
      ...(procedimientos.discursivos || []),
      ...(procedimientos.comprensionOralEscrita || []),
      ...(procedimientos.produccionOral || []),
      ...(procedimientos.produccionEscrita || []),
      ...textosDeObjetoListas(procedimientos.estrategicos || {}),
    ]);
    const _otros = textosUnicos(procedimientos.items || []);
    const funcionales = textosUnicos([
      ..._func.map((f) => etiquetarContenido("Funcional", f)),
      ..._disc.map((d) => etiquetarContenido("Discursivo", d)),
      ..._otros,
    ]);
    const actitudinales = textosUnicos([
      ...(bloqueTema.actitudinales || []),
      ...(bloqueTema.actitudesValores || []),
    ]);
    // Evidencias de aprendizaje del tema (4ta columna del documento modelo)
    const evidenciasAprendizaje = textosUnicos([
      ...toArray(bloqueTema.evidencias).map(String),
      ...toArray(bloqueTema.evidenciasAprendizaje).map(String),
      ...toArray(bloqueTema.evidenciasEsperadas).map(String),
    ].map((t) => t.trim()).filter(Boolean));
    // CASCADA DE CONTENIDOS por PERTINENCIA (Regla 1): un tema puede traer
    // funcionales pero vocabulario/gramática vacíos. Se completa con el contenido
    // del GRADO **pertinente** a lo que el estudiante necesita para la tarea (tema
    // + funciones comunicativas), NO volcando todo el grado. Si no se identifica
    // contenido pertinente, se conserva lo verificado y se marca revisión interna
    // (sin regla absoluta "nunca vacío"). La procedencia (tema/grado) es interna.
    const gradoConceptos = mallaPayload?.contenidos?.conceptos || {};
    // Señal de pertinencia: tema + funciones comunicativas + PRODUCTO FINAL dan las
    // palabras clave de lo que hay que comunicar (Regla 1 / tarea 1). Un contenido
    // del grado es pertinente si comparte una raíz léxica con esa señal.
    // Raíz = prefijo de 5 ("alimentacion"/"alimentos" comparten "alime"), para casar
    // familias léxicas sin traer contenido ajeno ("deportes").
    const raiz = (w) => w.slice(0, 5);
    const raicesSeñal = new Set(
      normPertinencia([temaFiltro, ...funcionales, productoFinal].join(" ")).map(raiz)
    );
    const esPertinente = (texto) => {
      const palabras = normPertinencia(texto);
      return palabras.some((w) => raicesSeñal.has(raiz(w)));
    };
    // AYUDA para GRAMÁTICA (tarea 2): además de la raíz léxica, usa relaciones
    // explícitas función→estructura. Una estructura del grado es pertinente si sus
    // pistas casan (por raíz) con las de alguna función del tema. Consulta la
    // gramática REAL del grado; no inventa estructuras.
    // Pistas función→estructura como FRASES completas (no raíces sueltas): "presente
    // simple" debe casar "presente simple" pero NO "presente perfecto"/"presente
    // continuo". Se comparan como substring sobre el texto normalizado de la estructura.
    const pistasFuncionales = (() => {
      const funcTxt = normPertinencia(funcionales.join(" ")).join(" ");
      const frases = new Set();
      for (const rel of RELACIONES_FUNCION_ESTRUCTURA) {
        if (rel.funcion.test(funcTxt) || rel.funcion.test(_normTexto(temaFiltro))) {
          rel.pistas.forEach((p) => frases.add(_normTexto(p)));
        }
      }
      return [...frases];
    })();
    // La gramática se selecciona SOLO por las pistas función→estructura (precisas):
    // el texto de la estructura debe contener una frase-pista completa. La raíz
    // léxica es ruidosa aquí (casi toda estructura menciona "personal"), por eso no
    // se usa. Sin pistas conocidas → no se completa y se marca revisión.
    const esGramaticaPertinente = (texto) => {
      if (!pistasFuncionales.length) return false;
      const t = _normTexto(texto);
      return pistasFuncionales.some((frase) => t.includes(frase));
    };
    // Completa una columna vacía SOLO con lo pertinente del grado. Nunca vuelca el
    // grado entero; si no hay match, devuelve [] y marca revisión. Para gramática se
    // usa el criterio ampliado (raíz léxica + relaciones función→estructura).
    const completarPertinente = (delTema, campoGrado, filtro = esPertinente) => {
      if (delTema.length) return { items: delTema.map((t) => ({ texto: t, _procedencia: "tema" })), revisar: false };
      const globalTxt = textosUnicos(extraerEjemplos(gradoConceptos[campoGrado] || []));
      const pertinentes = globalTxt.filter(filtro);
      if (pertinentes.length) {
        return { items: pertinentes.map((t) => ({ texto: t, _procedencia: "grado" })), revisar: false };
      }
      // Sin contenido pertinente identificable: conservar lo verificado (nada) y
      // registrar la necesidad de revisión — no rellenar con contenido ajeno.
      return { items: [], revisar: true };
    };
    const vocabRes = completarPertinente(vocabulario, "vocabulario");
    const gramRes = gramatica.length
      ? { items: gramatica.map((t) => ({ texto: t, _procedencia: "tema" })), revisar: false }
      : completarPertinente([], "gramatica", esGramaticaPertinente);
    const vocabularioFinal = textosUnicos(vocabRes.items.map((x) => x.texto));
    const gramaticaFinal = textosUnicos(gramRes.items.map((x) => x.texto));
    // gramaticaDetalle: del tema con ejemplos; si se completó del grado, se
    // reconstruye desde las estructuras pertinentes (con ejemplos si la malla los trae).
    const gramaticaDetalleFinal = gramatica.length
      ? gramaticaDetalle
      : toArray(gradoConceptos.gramatica)
          .map((g) => (g && typeof g === "object"
            ? { estructura: String(g.estructura || "").trim(), ejemplos: textosUnicos(toArray(g.ejemplos).map(String)) }
            : { estructura: String(g || "").trim(), ejemplos: [] }))
          .filter((g) => g.estructura && gramaticaFinal.includes(g.estructura));
    const conceptuales = textosUnicos([
      ...vocabularioFinal,
      ...gramaticaFinal,
      ...expresiones,
    ]);
    return {
      vocabulario: vocabularioFinal,
      gramatica: gramaticaFinal,
      gramaticaDetalle: gramaticaDetalleFinal.length ? gramaticaDetalleFinal : gramaticaFinal.map((g) => ({ estructura: g, ejemplos: [] })),
      expresiones,
      funcionales,
      actitudinales,
      evidenciasAprendizaje,
      conceptuales,
      procedimentales: funcionales,
      // Procedencia interna (Regla 1): trazable, no se imprime en el documento.
      _procedenciaVocabulario: vocabRes.items,
      _procedenciaGramatica: gramRes.items,
      // Marca de revisión interna cuando no se halló contenido pertinente (Regla 1:
      // "conserva lo verificado y registra internamente la necesidad de revisión").
      _revisarPertinencia: [vocabRes.revisar && "vocabulario", gramRes.revisar && "gramatica"].filter(Boolean),
      fuenteContenido: "contenidosPorTema",
      temaContenido: bloqueTema.tema || temaFiltro,
    };
  }

  const c = mallaPayload?.contenidos?.conceptos    || {};
  const p = mallaPayload?.contenidos?.procedimientos || {};

  // Subconjunto del tema: primero la Capa 2 (enriquecimiento_tema: categorías
  // de vocabulario + estructuras exactas); si no aplica, la segmentación por
  // campo tema/topico; si tampoco, nivel-grado completo (siempre malla
  // oficial, nunca plantilla)
  // Se llama TODO el contenido del grado (como el modelo llama los 21
  // indicadores): el generador luego marca cuál pertenece a ESTE tema (negrita)
  // y el histórico marca lo ya trabajado (tachado). Por eso el filtro es
  // TOLERANTE: nunca deja vacío; la pertenencia al tema se resuelve en la capa
  // de marcado, no descartando contenido aquí.
  const vocabRaw = _filtrarPorCategoria(c.vocabulario, temaEnriquecido?.vocabularioCategorias)
    ?? _filtrarPorTema(Array.isArray(c.vocabulario) ? c.vocabulario : [], temaFiltro);
  let vocabulario = vocabRaw.flatMap(v =>
    Array.isArray(v.ejemplos) ? v.ejemplos : (typeof v === 'string' ? [v] : [])
  );
  const gramRaw = _filtrarPorEstructura(c.gramatica, temaEnriquecido?.gramaticaEstructuras)
    ?? _filtrarPorTema(Array.isArray(c.gramatica) ? c.gramatica : [], temaFiltro);
  let gramatica = gramRaw.map(g => g.estructura || (typeof g === 'string' ? g : '')).filter(Boolean);
  const exprRaw = _filtrarPorCategoria(c.expresiones, temaEnriquecido?.expresiones)
    ?? _filtrarPorTema(Array.isArray(c.expresiones) ? c.expresiones : [], temaFiltro);
  let expresiones = exprRaw.flatMap(e =>
    Array.isArray(e.ejemplos) ? e.ejemplos : (typeof e === 'string' ? [e] : [])
  );
  expresiones = textosUnicos([
    ...expresiones,
    ...(Array.isArray(p.sociolinguisticosYSocioculturales) ? p.sociolinguisticosYSocioculturales : []),
  ]);
  // Expresiones/funcionales del tema enriquecido pasan directo (etiquetas
  // oficiales de la malla) cuando el corpus no permite filtrar por categoría
  if (!expresiones.length && temaEnriquecido?.expresiones?.length) {
    expresiones = temaEnriquecido.expresiones.map(String);
  }
  let funcionales = temaEnriquecido?.funcionales?.length
    ? temaEnriquecido.funcionales.map(String)
    : _filtrarPorTema(Array.isArray(p.funcionales) ? p.funcionales : [], temaFiltro)
        .map((f) => (typeof f === 'string' ? f : (f.descripcion || f.texto || f.funcion || '')))
        .filter(Boolean);
  funcionales = textosUnicos([
    ...funcionales.map((item) => etiquetarContenido("Funcional", item)),
    ...textosDeObjetoListas(p.estrategicos || {}).map((item) => etiquetarContenido("Discursivo", item)),
  ]);

  // v1.1 fallback: per-tema arrays (vocabulario/gramatica/funcionales at temas[i]
  // level). Prefiere el bloque del tema que CORRESPONDE al temaFiltro; si no lo
  // encuentra, cae al primer tema (legado) — se llama todo el contenido y la
  // pertenencia se resuelve en la capa de marcado (negrita/tachado).
  if (!vocabulario.length && Array.isArray(mallaPayload.temas)) {
    const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    const objetivo = norm(temaFiltro);
    const delTema = objetivo && mallaPayload.temas.find((t) => {
      if (!t || typeof t !== 'object') return false;
      const nombre = norm(t.tema || t.temaOficial || t.topico);
      return nombre === objetivo || nombre.includes(objetivo) || objetivo.includes(nombre);
    });
    const temaObj = delTema || mallaPayload.temas.find((t) => typeof t === 'object' && t !== null);
    if (temaObj) {
      vocabulario = Array.isArray(temaObj.vocabulario) ? temaObj.vocabulario : [];
      if (!gramatica.length) gramatica = Array.isArray(temaObj.gramatica) ? temaObj.gramatica : [];
      if (!funcionales.length) funcionales = Array.isArray(temaObj.funcionales) ? temaObj.funcionales : [];
    }
  }

  const conceptuales    = [...vocabulario.slice(0, 6), ...gramatica.slice(0, 3)].filter(Boolean);
  const procedimentales = funcionales.slice(0, 6).filter(Boolean);

  return { vocabulario, gramatica, expresiones, funcionales, conceptuales, procedimentales };
};

const _unirContenidosTema = (contenidos = []) => {
  const unir = (campo) => textosUnicos(contenidos.flatMap((c) => c?.[campo] || []));
  const temas = textosUnicos(contenidos.map((c) => c?.temaContenido).filter(Boolean));
  return {
    vocabulario: unir("vocabulario"),
    gramatica: unir("gramatica"),
    expresiones: unir("expresiones"),
    funcionales: unir("funcionales"),
    actitudinales: unir("actitudinales"),
    conceptuales: unir("conceptuales"),
    procedimentales: unir("procedimentales"),
    fuenteContenido: contenidos.every((c) => c?.fuenteContenido === "contenidosPorTema")
      ? "contenidosPorTema"
      : "contenidosPorTema_multiple",
    temaContenido: temas.join(" · "),
    temasContenido: temas,
    contenidosPorTemaResueltos: contenidos,
  };
};

const _resolverTemaOficialSeguro = (tema, temasOficiales = []) =>
  _resolverTemaMalla(tema, temasOficiales) || String(tema || "").trim();

const construirRutaCurricularUnidad = ({
  titulo,
  temaBase,
  temasSeleccionados = [],
  temasOficiales = [],
  numSemanas = 1,
}) => {
  const base = _resolverTemaOficialSeguro(temaBase || titulo, temasOficiales);
  const seleccion = Array.isArray(temasSeleccionados) && temasSeleccionados.length
    ? temasSeleccionados
    : [base];
  const temas = textosUnicos(
    seleccion
      .map((tema) => _resolverTemaOficialSeguro(tema, temasOficiales))
      .filter(Boolean)
  );
  const temasFinales = temas.length ? temas : [base].filter(Boolean);
  const distribucion = distribuirTemasEnSemanas(temasFinales, Math.max(1, Number(numSemanas) || 1))
    .map((bloque, index) => ({
      ...bloque,
      orden: index + 1,
      proposito: index === 0
        ? "Apropiación, exploración inicial y vocabulario/conceptos base"
        : index === temasFinales.length - 1
          ? "Integración, aplicación y aporte al producto final"
          : "Desarrollo y profundización del tema curricular asignado",
    }));
  return {
    version: 1,
    temaBase: base,
    temas: temasFinales,
    esCombinada: temasFinales.length > 1,
    distribucion,
  };
};

const _temasDeSemanas = (rutaCurricular, semanas = []) => {
  const set = new Set();
  semanas.forEach((semana) => {
    const tema = obtenerTemaSemana(Number(semana), rutaCurricular?.distribucion);
    if (tema) set.add(tema);
  });
  return [...set];
};

/**
 * validarCoherenciaProducto — control de pertinencia del producto final.
 *
 * Verifica (de forma determinista, sin IA) que la secuencia construya el
 * producto final de forma coherente, no que derive hacia un tema paralelo.
 * Nace de secuencias reales donde "Escuela y educación" terminaba trabajando
 * "rutinas/hábitos" (Habit Tracker) en las fases finales, desconectadas del
 * producto "School Survival Guide".
 *
 * NO modifica la unidad ni la distribución de temas: solo emite ADVERTENCIAS
 * visibles para que el docente revise (como "⚠ Requiere revisión docente").
 *
 * @param {object} args
 * @param {string} args.producto   - Producto final de la unidad.
 * @param {string} args.temaCentral- Tema central (título/tema oficial).
 * @param {Array}  args.aportesProducto - [{ semana, texto }] piezas por semana.
 * @param {number} args.numSemanas - Total de semanas de la unidad.
 * @param {string[]} args.corpusDocumento - R3: textos del documento completo
 *   (nombres de fase, intenciones, títulos de día, evidencias) para detectar
 *   PRODUCTOS-FANTASMA (un 2º producto con nombre propio distinto del declarado,
 *   p. ej. "Daily Routine Script", "Routine Guide for New Students"). Opcional.
 * @returns {string[]} advertencias (vacío si todo coherente).
 */
export const validarCoherenciaProducto = ({
  producto = "",
  temaCentral = "",
  aportesProducto = [],
  numSemanas = 0,
  corpusDocumento = [],
  indicadoresRubrica = [],
  indicadoresPorFase = [],
  asignaturasVinculadas = [],
  textoSituacion = "",
  seccionesProducto = [],
} = {}) => {
  const avisos = [];

  // R7 — Honestidad de la transversalidad (Referente págs. 30-31, niveles Tobón:
  // preformal/receptivo/autónomo/estratégico). Una unidad de UNA sola área NO es
  // interdisciplinaria: trabaja ejes transversales (Salud, Ciudadanía…) pero eso
  // es nivel RECEPTIVO, no integración de áreas. Si el documento (situación/ejes)
  // PRETENDE interdisciplina ("varias áreas", "interdisciplinar", "integración de
  // áreas") sin declarar asignaturas vinculadas, es una exageración que la norma
  // desaconseja ("no fingir interdisciplina"). ADVERTENCIA no bloqueante; no
  // altera la unidad ni la plantilla. Compat.: sin textoSituacion, no corre.
  const areasVinc = (Array.isArray(asignaturasVinculadas) ? asignaturasVinculadas : [])
    .map((s) => String(s || "").trim()).filter(Boolean);
  const situacionTxt = String(textoSituacion || "");
  if (situacionTxt && !areasVinc.length) {
    const RE_INTERDISCIPLINA = /\b(interdisciplinari[ao]s?|interdisciplina|integraci[oó]n de (?:las )?[aá]reas|varias [aá]reas|m[uú]ltiples [aá]reas|distintas [aá]reas|diferentes [aá]reas|entre [aá]reas)\b/i;
    if (RE_INTERDISCIPLINA.test(situacionTxt)) {
      avisos.push(
        `⚠ Transversalidad declarada sin áreas vinculadas: el documento sugiere integración de varias áreas, ` +
        `pero no hay asignaturas vinculadas declaradas, por lo que la unidad es mono-área (nivel receptivo de ` +
        `transversalidad, Referente págs. 30-31). Según la norma no se debe fingir interdisciplina: trabaje los ` +
        `ejes transversales (Salud, Ciudadanía…) sin presentarlos como integración de áreas, o declare las ` +
        `asignaturas realmente vinculadas.`
      );
    }
  }

  // R5 — Enseñado ↔ evaluado (Referente pág. 52). Cada fase de la unidad debe
  // trabajar al menos UN indicador de los que mide la rúbrica final; una fase
  // cuyos indicadores de avance no intersectan con la rúbrica es una "fase
  // huérfana" (se enseña algo que no se evalúa, o se evalúa algo que no se
  // enseña esa fase). Se compara por CÓDIGO (IL-…), no por texto, tolerando
  // mayúsculas, espacios y corchetes. Es ADVERTENCIA (patrón del validador: no
  // bloquea ni altera la unidad). Compat. hacia atrás: sin estos datos, no corre.
  const codigoDeIndicador = (s = "") => String(s || "")
    .split("—")[0]
    .replace(/[[\]]/g, "")
    .replace(/\s/g, "")
    .toUpperCase()
    .trim();
  const rubricaCodigos = new Set(
    (Array.isArray(indicadoresRubrica) ? indicadoresRubrica : [])
      .map(codigoDeIndicador).filter(Boolean)
  );
  const fases = Array.isArray(indicadoresPorFase) ? indicadoresPorFase : [];
  if (rubricaCodigos.size && fases.length) {
    const huerfanas = [];
    for (const fase of fases) {
      const cods = (Array.isArray(fase?.indicadores) ? fase.indicadores : [])
        .map(codigoDeIndicador).filter(Boolean);
      // Fase sin indicadores reportados: no se juzga (ya la cubre otra validación).
      if (!cods.length) continue;
      if (!cods.some((c) => rubricaCodigos.has(c))) {
        huerfanas.push(fase?.numero ?? fase?.nombre ?? "?");
      }
    }
    if (huerfanas.length) {
      avisos.push(
        `⚠ Enseñado ≠ evaluado: la(s) fase(s) ${huerfanas.map((h) => `"${h}"`).join(", ")} ` +
        `no trabaja(n) ningún indicador de la rúbrica final. Según la norma MINERD (Referente pág. 52) ` +
        `lo que se enseña cada fase debe aportar a lo que se evalúa en el producto. Revise que cada fase ` +
        `trabaje al menos un indicador de la rúbrica, o ajuste la rúbrica para incluir lo que esa fase enseña.`
      );
    }
  }

  // R3 — Detector de PRODUCTO-FANTASMA sobre todo el documento. Referente pág. 39:
  // hay UN producto que responde a UNA situación. Si el documento acuña un 2º
  // nombre-producto distinto del declarado, es la señal más fuerte de tema
  // paralelo (una miniunidad que se fabricó su propio entregable). Patrón:
  // "<Nombre Propio> (Guide|Script|Tracker|Diary|Journal|Guía|Guion)".
  const corpus = (Array.isArray(corpusDocumento) ? corpusDocumento : []).filter(Boolean).map(String);
  if (corpus.length) {
    const tokensProd = new Set(tokensTrazaAula(producto));
    // Nombres-producto con mayúscula inicial (inglés y español) + sustantivo de
    // entregable + sufijo opcional ("for New Students", "de la comunidad", etc.).
    const RE_FANTASMA = /\b([A-Z][\wáéíóúñ]+(?:\s+[A-Z][\wáéíóúñ]+){0,4})\s+(Guide|Script|Tracker|Diary|Journal|Gu[ií]a|Guion)((?:\s+(?:for|de|del|para)\s+[\wáéíóúñ]+(?:\s+[\wáéíóúñ]+){0,3})?)/g;
    const fantasmas = new Set();
    for (const texto of corpus) {
      let m;
      RE_FANTASMA.lastIndex = 0;
      while ((m = RE_FANTASMA.exec(texto)) !== null) {
        // Un título que empieza con gerundio («Ajustando Our School Survival Guide») no es parte del nombre.
        const nombre = m[0].trim().replace(/^[A-Za-záéíóúñ]+(?:ando|iendo|endo)\s+(?=[A-Z])/i, "");
        // No es fantasma si sus tokens coinciden con el producto declarado.
        const toks = tokensTrazaAula(nombre);
        const esElProducto = toks.length && toks.every((t) => tokensProd.has(t));
        if (!esElProducto) fantasmas.add(nombre);
      }
    }
    if (fantasmas.size) {
      avisos.push(
        `⚠ Producto-fantasma: el documento nombra ${fantasmas.size} entregable(s) con nombre propio ` +
        `distinto(s) del producto final declarado (${[...fantasmas].slice(0, 3).map((f) => `"${f}"`).join(", ")}). ` +
        `Según la norma MINERD hay UN solo producto que responde a la situación; renómbralo(s) como SECCIÓN ` +
        `del producto final "${String(producto).split(/\s*[—–:(]/)[0].trim()}" (p. ej. "sección de rutinas de ${String(producto).split(/\s*[—–:(]/)[0].trim()}").`
      );
    }
  }

  const aportes = (Array.isArray(aportesProducto) ? aportesProducto : [])
    .filter((a) => a && a.texto);
  if (!aportes.length) return avisos;

  // Vocabulario del producto + tema central: contra esto medimos pertinencia.
  // Con plan maestro cada pieza se nombra por su SECCIÓN (regla 4.7): sin los
  // nombres de las secciones, «Our Local Food» contaba como ajena al producto
  // (prueba «Alimentación», 2026-11-03: falsa alarma en 5 de 9 piezas).
  const tokensProducto = new Set([
    ...tokensTrazaAula(temaCentral),
    ...tokensTrazaAula(producto),
    ...(Array.isArray(seccionesProducto) ? seccionesProducto : []).flatMap((sec) => tokensTrazaAula(sec)),
  ]);

  // Palabras de "relleno" que delatan derivas típicas hacia temas paralelos
  // (rutinas personales/hábitos del hogar) desconectados del producto escolar.
  // Incluye los nombres de pieza genéricos que la IA suele producir en la Fase 3
  // cuando el tema "Actividades de la vida diaria" se queda en descripción de
  // rutina, en vez de reorientarse al propósito del producto (ver auditoría v7/v8).
  const RELLENO = /habit tracker|routine snapshot|rutina diaria|daily routine|routine guide|lista (personal )?de h[aá]bitos|h[aá]bitos? diarios?|h[aá]bitos? saludables|diario personal|mapa de gustos|daily routine card|descripci[oó]n de (una )?rutina/i;

  // PASO 6/8 — pertinencia de cada pieza: ¿comparte vocabulario con el producto?
  const piezasSinVinculo = [];
  for (const a of aportes) {
    const toks = tokensTrazaAula(a.texto);
    const comparte = toks.some((t) => tokensProducto.has(t));
    const esRelleno = RELLENO.test(a.texto);
    if (esRelleno || (toks.length && !comparte)) {
      piezasSinVinculo.push(a.texto);
    }
  }
  if (piezasSinVinculo.length) {
    const ratio = piezasSinVinculo.length / aportes.length;
    const hayRutinaGenerica = piezasSinVinculo.some((p) => RELLENO.test(p));
    // Umbral del prompt: >30% de piezas desalineadas → alerta de coherencia.
    if (ratio > 0.3 || hayRutinaGenerica) {
      // Pista accionable: cuando el relleno es una rutina genérica, sugerir la
      // reorientación concreta que un buen docente aplicaría (antes/durante/
      // después), en vez de solo "revise la pertinencia". No reescribe la
      // planificación — es una recomendación para que el docente la ajuste.
      const sugerencia = hayRutinaGenerica
        ? ` Sugerencia: reoriente las rutinas hacia el PROPÓSITO del producto — p. ej. una "rutina para tener éxito en la escuela" estructurada en ANTES (preparar la mochila, revisar el horario), DURANTE (pedir ayuda, seguir las normas) y DESPUÉS (repasar, preparar el día siguiente), en vez de describir la rutina personal en general.`
        : ` Revise la pertinencia curricular.`;
      avisos.push(
        `⚠ Posible desalineación temática: ${piezasSinVinculo.length} de ${aportes.length} piezas del producto ` +
        `no se vinculan claramente con "${temaCentral || producto}" (p. ej.: ${piezasSinVinculo.slice(0, 2).map((p) => `"${String(p).slice(0, 60)}"`).join(", ")}).` +
        sugerencia
      );
    }
  }

  // PASO 5 — el producto debe estar ~terminado antes de la semana final:
  // la última semana integra/ensaya/presenta, no construye piezas nuevas.
  if (numSemanas >= 2) {
    const piezasUltimaSemana = aportes.filter((a) => Number(a.semana) === Number(numSemanas)).length;
    const piezasPrevias = aportes.filter((a) => Number(a.semana) < Number(numSemanas)).length;
    if (piezasPrevias > 0) {
      const ratioPrevio = piezasPrevias / aportes.length;
      if (ratioPrevio < 0.8 && piezasUltimaSemana > piezasPrevias) {
        avisos.push(
          `⚠ Progresión del producto: la última semana concentra demasiadas piezas nuevas ` +
          `(${piezasUltimaSemana} en la semana ${numSemanas} vs. ${piezasPrevias} antes). ` +
          `El producto debería estar ~80% construido antes de la semana final (que es para integrar, ensayar y presentar).`
        );
      }
    }
  }

  return avisos;
};

const _esLenguasExtranjeras = (mallaPayload = {}) => {
  const texto = _normTexto([
    mallaPayload.area,
    mallaPayload.subject,
    mallaPayload.asignatura,
    mallaPayload.metadata?.area,
    mallaPayload.metadata?.asignatura,
  ].filter(Boolean).join(" "));
  return /lenguas extranjeras|ingles|frances|ingl[eé]s|franc[eé]s/.test(texto);
};

const _textoContenidoParaAfinidad = (contenido = {}) =>
  textosUnicos([
    ...(contenido.vocabulario || []),
    ...(contenido.gramatica || []),
    ...(contenido.expresiones || []),
    ...(contenido.funcionales || []),
    ...(contenido.conceptuales || []),
  ]).join(" ");

const _temaContenidoCoincide = (contenido = {}, tema = "") => {
  const actual = _normTexto(contenido.temaContenido || contenido.temaOficial || "");
  const esperado = _normTexto(tema);
  return Boolean(actual && esperado && (actual === esperado || actual.includes(esperado) || esperado.includes(actual)));
};

const _validarAfinidadContenidoTema = ({ mallaPayload, tema, contenido }) => {
  // Guard estructural para Lenguas Extranjeras: el currículo oficial puede
  // trabajar un tema con gramática, funciones y expresión sociocultural aunque
  // no traiga vocabulario explícito. Por eso primero validamos que el bloque
  // contenidosPorTema corresponda al tema oficial y que tenga contenido real.
  // Solo usamos el asesor léxico como respaldo cuando no hay correspondencia
  // estructural clara.
  if (!_esLenguasExtranjeras(mallaPayload)) return;
  const textoContenido = _textoContenidoParaAfinidad(contenido);
  if (textoContenido.length < 20) return;
  if (contenido?.fuenteContenido === "contenidosPorTema" && _temaContenidoCoincide(contenido, tema)) return;
  const senal = sugerirTemaOficial(textoContenido, [tema]);
  if (senal?.tema && _normTexto(senal.tema) === _normTexto(tema)) return;
  const muestras = textosUnicos([
    ...(contenido.vocabulario || []),
    ...(contenido.gramatica || []),
    ...(contenido.expresiones || []),
    ...(contenido.funcionales || []),
    ...(contenido.conceptuales || []),
  ]).slice(0, 6).join(", ");
  throw new Error(
    `El bloque contenidosPorTema de "${tema}" existe, pero sus contenidos no parecen pertenecer a ese tema. ` +
    `Ejemplos detectados: ${muestras || "sin contenido curricular claro"}. ` +
    `DocenteOS canceló la generación para evitar una planificación contaminada. Corrige ese bloque en Potente IA/Banco de Conocimiento.`
  );
};

const _resolverContenidoTemaEstricto = ({ mallaPayload, curricularDoc, tema, productoFinal = "" }) => {
  const temaEnriquecido = resolverTemaEnriquecido(curricularDoc?.enriquecimientoTema, tema);
  const contenido = _extraerContenidosMallaCorpus(mallaPayload, tema, temaEnriquecido, { productoFinal });
  if (!temaEnriquecido && contenido.fuenteContenido !== "contenidosPorTema") {
    // Diagnóstico fail-loud: decir QUÉ trae la malla para no adivinar la causa
    // (malla vieja sin el campo, campo vacío, o tema que no casa por su nombre).
    const bloques = Array.isArray(mallaPayload?.contenidosPorTema) ? mallaPayload.contenidosPorTema : null;
    const temasDisponibles = bloques ? bloques.map((b) => b?.tema || b?.conceptos?.temas?.[0]).filter(Boolean) : [];
    const detalle = bloques === null
      ? "la malla NO trae el campo contenidosPorTema (probablemente se guardó con una versión anterior — reimpórtala y guárdala)"
      : bloques.length === 0
        ? "el campo contenidosPorTema existe pero está VACÍO"
        : `contenidosPorTema trae ${bloques.length} tema(s) [${temasDisponibles.join(" · ")}], pero ninguno casa con "${tema}"`;
    throw new Error(
      `La malla no tiene contenidosPorTema confiables para "${tema}". ` +
      `Diagnóstico: ${detalle}. ` +
      `Corrige el JSON en Administración → Potente IA/Banco de Conocimiento.`
    );
  }
  _validarAfinidadContenidoTema({ mallaPayload, tema, contenido });
  return {
    ...contenido,
    temaContenido: contenido.temaContenido || tema,
    temaOficial: tema,
    enriquecido: Boolean(temaEnriquecido),
  };
};

const _construirContenidosPorRuta = ({ mallaPayload, curricularDoc, rutaCurricular, productoFinal = "" }) => {
  const porTema = new Map();
  for (const tema of rutaCurricular?.temas || []) {
    porTema.set(tema, _resolverContenidoTemaEstricto({ mallaPayload, curricularDoc, tema, productoFinal }));
  }
  const todos = [...porTema.values()];
  return {
    porTema,
    union: _unirContenidosTema(todos),
  };
};

// ─── Tabla curricular por competencia (códigos CE/IL del corpus) ─────────────
// Soporta AMBOS formatos del corpus: indicadores ANIDADOS en cada competencia
// (v1.3: comp.indicadoresLogro[]) e indicadores PLANOS con vínculo por
// competenciaId (v1.2: payload.indicadoresLogro[] con ind.competenciaId).
// Exportada pura para tests.

export const construirCompetenciasDetalle = (allComps = [], allInds = [], compFundEf = [], criteriosRaiz = []) => {
  // Tolerante a AMBAS formas: objeto {id, descripcion|texto} y string plano
  // ("Responde de forma adecuada...") — corpus antiguos guardan strings
  const aIndicador = (ind) => {
    if (typeof ind === "string") {
      return { codigo: "", descripcion: ind.trim() };
    }
    return {
      codigo: ind?.id || ind?.codigo || "",
      descripcion: ind?.descripcion || ind?.texto || "",
    };
  };
  const normFund = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

  // Las conversiones a veces meten una competencia basura/vacía (ej. 8 filas
  // cuando la Adecuación tiene 7). Se filtran ANTES de repartir: los bloques
  // se calculan sobre las competencias VÁLIDAS (21/7 = 3 ✓, no 21/8 ✗).
  const compsConTexto = allComps.filter(
    (c) => String(c?.especificaGrado || c?.especifica || c?.descripcion || "").trim()
  );

  const indsPlanos = Array.isArray(allInds) ? allInds : [];
  const hayVinculo = indsPlanos.some((ind) => String(ind?.competenciaId || ind?.competencia || "").trim());

  // Si no hay competenciaId, solo repartimos por bloques cuando la división
  // es exacta. Si una conversión duplicó una Competencia Fundamental, se
  // elimina solo cuando eso hace exacta la división; no se inventan vínculos.
  let compsValidas = compsConTexto;
  if (!hayVinculo && indsPlanos.length && compsConTexto.length && indsPlanos.length % compsConTexto.length !== 0) {
    const vistas = new Set();
    const dedupePorFundamental = compsConTexto.filter((comp) => {
      const key = normFund(comp?.competenciaFundamental || comp?.fundamental || comp?.descripcion);
      if (!key) return true;
      if (vistas.has(key)) return false;
      vistas.add(key);
      return true;
    });
    if (dedupePorFundamental.length && indsPlanos.length % dedupePorFundamental.length === 0) {
      compsValidas = dedupePorFundamental;
    }
  }

  // Fallback 4: asociación por nombre de Competencia Fundamental cuando los
  // indicadores planos la traen (cada CF aparece una sola vez en la Adecuación)
  const hayFundEnInds = indsPlanos.some((ind) => normFund(ind?.competenciaFundamental));
  // Fallback 5 (bloques secuenciales): los corpus oficiales listan los
  // indicadores en el orden de sus competencias (I01-I03 → C01...). Solo si
  // la división sobre las competencias VÁLIDAS es exacta.
  const tamanoBloque = !hayVinculo && compsValidas.length && indsPlanos.length
    && indsPlanos.length % compsValidas.length === 0
    ? indsPlanos.length / compsValidas.length
    : 0;

  // Numeración GLOBAL corrida (IL-1…IL-21) — el registro OFICIAL del MINERD
  // numera los indicadores de forma consecutiva a lo largo de TODAS las
  // competencias, sin reiniciar en cada una (Comunicativa: IL-1/2/3,
  // Pensamiento: IL-4/5/6…). La malla NO es la fuente de esta numeración: aunque
  // traiga IL-1/2/3 REPETIDO por competencia (error común de conversión), aquí
  // se RENUMERA SIEMPRE corrido por posición global. El código propio de la
  // malla que se conserva es SOLO el de indicadores no-IL genuinamente únicos
  // (ver más abajo): un "IL-N" repetido se descarta y se reemplaza por el
  // corrido, para coincidir con el registro oficial.
  let contadorGlobal = 0;
  // Detecta si los códigos son del tipo "IL-N" (registro), que deben renumerarse
  // corridos, vs. códigos oficiales únicos de otra naturaleza que se respetan.
  const esCodigoRegistroIL = (cod) => /^il[-\s]?\d+$/i.test(String(cod || "").trim());
  // Criterios de evaluación (paso 7 de la unidad, Adecuación p. 39): texto
  // literal de la malla. Primero los de cada competencia; si ninguna los trae,
  // la lista raíz se reparte en bloques solo si la división es exacta (misma
  // regla que los indicadores). Si no cuadra, quedan vacíos: no se inventan.
  const aTextoCriterio = (c) => String(typeof c === "string" ? c : c?.texto || c?.descripcion || "").trim();
  const criteriosDe = (comp) => (Array.isArray(comp?.criteriosEvaluacion) ? comp.criteriosEvaluacion : [])
    .map(aTextoCriterio).filter(Boolean);
  const raiz = (Array.isArray(criteriosRaiz) ? criteriosRaiz : []).map(aTextoCriterio).filter(Boolean);
  const hayCriteriosPorComp = compsValidas.some((comp) => criteriosDe(comp).length);
  const bloqueCriterios = !hayCriteriosPorComp && compsValidas.length && raiz.length
    && raiz.length % compsValidas.length === 0
    ? raiz.length / compsValidas.length
    : 0;
  return compsValidas.map((comp, i) => {
    const anidados = Array.isArray(comp.indicadoresLogro) && comp.indicadoresLogro.length
      ? comp.indicadoresLogro
      : Array.isArray(comp.indicadores) && comp.indicadores.length
        ? comp.indicadores
        : [];
    const compId = String(comp.id || comp.codigo || "").trim();
    // Fallback v1.2: índice plano vinculado por competenciaId/competencia
    const vinculados = !anidados.length && compId
      ? indsPlanos.filter((ind) =>
          String(ind?.competenciaId || ind?.competencia || "").trim() === compId)
      : [];
    const compFund = comp.competenciaFundamental || comp.fundamental || "";
    const porFundamental = !anidados.length && !vinculados.length && hayFundEnInds && normFund(compFund)
      ? indsPlanos.filter((ind) => normFund(ind?.competenciaFundamental) === normFund(compFund))
      : [];
    const porBloque = !anidados.length && !vinculados.length && !porFundamental.length && tamanoBloque
      ? indsPlanos.slice(i * tamanoBloque, (i + 1) * tamanoBloque)
      : [];
    const fuente = anidados.length
      ? anidados
      : vinculados.length
        ? vinculados
        : porFundamental.length ? porFundamental : porBloque;
    const indicadores = fuente.map(aIndicador).filter((ind) => ind.descripcion)
      .map((ind) => {
        contadorGlobal += 1;
        // Si el código es un "IL-N" del registro (repetido por competencia) o no
        // hay código, se RENUMERA corrido con el contador global. Solo se respeta
        // un código propio de otra naturaleza (único, no del patrón IL-N).
        const codigoCorrido = `IL-${contadorGlobal}`;
        const conservarCodigo = ind.codigo && !esCodigoRegistroIL(ind.codigo);
        return { ...ind, codigo: conservarCodigo ? ind.codigo : codigoCorrido };
      });
    return {
      // Código oficial de la competencia específica (ej. CE-LEI-1 / ING-1-C01)
      codigo: compId,
      competenciaFundamental: compFund || compFundEf[i] || compFundEf[i % compFundEf.length] || "",
      especifica: comp.especificaGrado || comp.especifica || comp.descripcion || "",
      // El formatter acepta también strings (unidades guardadas antes)
      indicadores,
      criterios: hayCriteriosPorComp
        ? criteriosDe(comp)
        : raiz.slice(i * bloqueCriterios, (i + 1) * bloqueCriterios),
    };
  });
};

const normalizarCodigoIndicador = (codigo) =>
  String(codigo || "").replaceAll("[", "").replaceAll("]", "").replace(/\s/g, "").toUpperCase().trim();

const codigosIndicadoresTrabajados = (fasesSemanales = []) => {
  const codigos = new Set();
  for (const fase of fasesSemanales || []) {
    for (const dia of fase.dias || []) {
      for (const codigo of dia.indicadoresTrabajados || []) {
        const norm = normalizarCodigoIndicador(codigo);
        if (norm) codigos.add(norm);
      }
    }
  }
  return codigos;
};

const enriquecerIndicadoresCurriculares = (detalle = [], codigosActuales = new Set(), codigosPrevios = new Set()) =>
  (detalle || []).map((comp) => ({
    ...comp,
    indicadores: (comp.indicadores || []).map((ind) => {
      const item = typeof ind === "string"
        ? { codigo: "", descripcion: ind }
        : { ...ind };
      const codigoNorm = normalizarCodigoIndicador(item.codigo || item.id || item.codigoOficial);
      return {
        ...item,
        codigo: item.codigo || item.id || item.codigoOficial || "",
        descripcion: item.descripcion || item.texto || "",
        aplicaTemaActual: codigoNorm ? codigosActuales.has(codigoNorm) : false,
        trabajadoAntes: codigoNorm ? codigosPrevios.has(codigoNorm) : false,
      };
    }),
  }));

// Etapa 6 (regla 4.3): con plan maestro, lo elegido por el docente manda. Cada
// indicador elegido guarda sus trozos (indicador COMPLETO con los aspectos
// elegidos marcados, para la plantilla) y su recorte (para el registro). Las
// competencias llevan `elegidaPlan`. Sin plan, el detalle queda igual.
const marcarIndicadoresPlan = (detalle = [], rutaPlanMaestro = null) => {
  if (!rutaPlanMaestro?.plan) return detalle;
  const { plan, estructura } = rutaPlanMaestro;
  const elegidos = new Map(plan.fases.flatMap((f) => f.indicadores || []).map((ind) => [ind.id, ind.aspectosElegidos || []]));
  const compsElegidas = new Set((plan.competencias || []).filter((c) => c.elegida).map((c) => c.id));
  const porId = new Map((estructura?.indicadores || []).map((ind) => [ind.id, ind]));
  return detalle.map((comp) => ({
    ...comp,
    elegidaPlan: compsElegidas.has(comp.codigo),
    indicadores: (comp.indicadores || []).map((ind) => {
      if (typeof ind === "string") return ind;
      const elegido = elegidos.has(ind.codigo);
      const base = porId.get(ind.codigo);
      if (!elegido || !base) return { ...ind, aplicaTemaActual: elegido };
      const aspectos = elegidos.get(ind.codigo);
      return {
        ...ind,
        aplicaTemaActual: true,
        segmentos: segmentarIndicador(base, aspectos),
        recorte: recortarIndicador(base, aspectos),
      };
    }),
  }));
};

// ─── Inicio canónico del formato MINERD (5 posiciones fijas) ─────────────────
// El esqueleto lo pone el código; el contenido lo aporta el contrato de la IA
// (saludoInicial, retroalimentacionPrevia, saberesPrevios, actividadEnganche).
// La retroalimentación de la clase anterior vive AQUÍ (posición 2), no en el
// Cierre. Posición 5 fija del formato oficial.

// «Borrador de X (avance 2 de 2)» es el rótulo interno de la entrega de la fase;
// la IA lo copiaba en la evidencia y en «Hoy tendrás éxito si…» (prueba
// «Alimentación», 2026-11-03).
export const sinRotuloAvance = (texto) => String(texto ?? "").replace(/\s*\(avance \d+ de \d+\)/gi, "").trim();

export const construirInicioCanonico = (clase = {}) => {
  const saludo = String(clase.saludoInicial || "").trim().replace(/^\(+|\)+$/g, "");
  return [
    `Responden al saludo e indicaciones iniciales. (${saludo})`,
    String(clase.retroalimentacionPrevia || "").trim(),
    String(clase.saberesPrevios || "").trim(),
    String(clase.actividadEnganche || "").trim(),
    "Escuchan la intención pedagógica y el propósito de la clase.",
  ];
};

// ─── Phase A: genera fases con IA y reemplaza momentos JS ────────────────────
//
// Llama generarFases() para obtener estructura + calendario, luego intenta
// enriquecer cada bloque con IA. Si el proveedor falla, se entrega una base
// curricular determinística construida desde la malla oficial; no es plantilla
// genérica ni inventa contenidos fuera del banco.

const _generarFasesConIA = async (
  numSemanas, schedule, area, tema, estrategia, productoFinal,
  contexto, mallaContenidos,
  mallaPayload, allInds, allComps, durMin, grado,
  rutaCurricular = null,
  contenidosRuta = null,
  onProgress = null,
) => {
  // Etapa 5: con plan maestro (vista previa), las fases son las de la
  // estrategia elegida y la IA redacta cada una con su contrato.
  const rutaPlanMaestro = contexto.planMaestro || null;
  const fases = rutaPlanMaestro
    ? generarFasesPlanMaestro(rutaPlanMaestro.plan, schedule, numSemanas, area, tema, estrategia)
    : generarFases(numSemanas, schedule, area, tema, estrategia, productoFinal, contexto, mallaContenidos);

  const specBase = buildEspecificacionCurricular({
    mallaPayload, titulo: tema, allInds, allComps, mallaContenidos, area, grado,
    producto: productoFinal,
    contextoComunitario: contexto.contextoComunitario || "",
  });
  specBase.rutaCurricular = rutaCurricular || null;
  specBase.temasActivos = rutaCurricular?.temas || [tema].filter(Boolean);
  // Producto escrito por el docente = nombre fijado; la IA no propone otro
  if (contexto.productoPropio) specBase.productoFinalNombre = contexto.productoPropio;

  const memoriaAcumulada = [];
  const aportesProductoUsados = new Set();
  let modoContingenciaSinIA = false;
  const advertenciasIA = [];
  // Desarrollo y Cierre aceptados con aviso (plan maestro): solo los ve el admin.
  const avisosRedaccionIA = [];
  // A5: fases que la IA no completó y se armaron desde la malla (para marcarlas en la vista).
  const fasesBaseCurricular = [];
  const totalClases = fases.reduce((sum, f) => sum + f.dias.length, 0);
  let globalOffset = 0;
  let productoFinalNombreActual = specBase.productoFinalNombre || "";

  // Naturaleza del área (documento oficial MINERD, págs. 9-10): solo Lenguas
  // Extranjeras progresa por estructura gramatical y usa el molde comunicativo
  // (Listen and X, Speaking Circle…). Las demás áreas construyen sus actividades
  // desde SU secuencia disciplinar (PERFIL_AREA): Matemática=problema→procedimiento
  // →verificación, Ciencias=observación→hipótesis→experimento, etc.
  const esIdiomaArea = ES_IDIOMA(area) || Boolean(specBase.esIdioma);
  const perfilAreaUnidad = obtenerPerfilPedagogicoArea(area, contexto.asignatura || area);

  // ─── Banco Pedagógico: actividades con mecánica real (Frequency Walk,
  // Interview Stations, Gallery Walk…) validadas por el dueño contra su modelo.
  // Se lee UNA sola vez por unidad (cero créditos de IA) y se indexa en memoria
  // para que construirActividadesDia lo consulte sincrónicamente antes de caer
  // al molde determinista. Si el banco está vacío o falla, la unidad se genera
  // igual con el molde — el banco solo eleva la calidad, nunca la bloquea.
  let bancoActividadesArea = [];
  try {
    const [oficiales, aprobadas] = await Promise.all([
      getActividades({ area, estado: "official", momento: "Desarrollo" }),
      getActividades({ area, estado: "approved", momento: "Desarrollo" }),
    ]);
    // Prioriza official; completa con approved. Solo actividades con
    // instrucciones reales (mecánica), no fichas vacías.
    bancoActividadesArea = [...oficiales, ...aprobadas].filter(
      (a) => Array.isArray(a?.instrucciones) && a.instrucciones.filter((x) => String(x || "").trim()).length > 0
    );
  } catch {
    bancoActividadesArea = [];
  }

  // Acumulador de actividades que el COMBINADOR crea sin IA (mecánica probada +
  // estructura del día). Se recogen aquí para cosecharlas como `cosechada` tras
  // generar la unidad — el banco crece con su propio material (visión del dueño).
  // Dedup por título dentro de la unidad: una misma combinación no se repite.
  const combinacionesCreadas = [];
  const _combinadasVistas = new Set();

  fases.forEach((fase) => {
    fase.dias.forEach((dia) => {
      const temaSemana = obtenerTemaSemana(Number(dia.semana || 1), rutaCurricular?.distribucion);
      if (temaSemana) dia.temaCurricular = temaSemana;
    });
  });

  const tomarVentana = (items = [], indice = 0, cantidad = 2) => {
    const lista = (items || []).map((x) => String(x || "").trim()).filter(Boolean);
    if (!lista.length) return [];
    const start = (Math.max(indice, 0) * cantidad) % lista.length;
    return Array.from({ length: Math.min(cantidad, lista.length) }, (_, i) => lista[(start + i) % lista.length]);
  };

  // Recorte HONESTO: corta en límite de palabra y sin separadores colgando.
  // El corte a media palabra ("eva…", "Presen…") delataba texto de máquina
  // en títulos e intenciones del documento del docente (Roadmap 6 · G1).
  const recortar = (texto = "", max = 82) => {
    const limpio = String(texto || "").replace(/\s+/g, " ").trim();
    if (limpio.length <= max) return limpio;
    const corte = limpio.slice(0, max - 1);
    const espacio = corte.lastIndexOf(" ");
    const base = espacio > max * 0.6 ? corte.slice(0, espacio) : corte;
    return `${base.replace(/[\s·:;,.\-–—(]+$/, "")}…`;
  };

  // Los contenidos de la malla llegan con su etiqueta de columna
  // ("Gramática: X", "Funcional: Y"); al citarlos en prosa la etiqueta sobra.
  const limpiarEtiquetaContenido = (texto = "") =>
    String(texto || "").replace(/^\s*(gram[aá]tica|funcional|discursivo|expresi[oó]n|conceptual|procedimental|actitudinal)\s*:\s*/i, "").trim();

  const normalizarClaveDidactica = (texto = "") =>
    String(texto || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const esFocoInternoUnidad = (texto = "") =>
    /apropiacion de la unidad|situacion de aprendizaje|producto|evaluacion|criterios/.test(normalizarClaveDidactica(texto));

  // ─── G3b/G3c — motor de progresión y catálogo de actividades del modelo ────
  // El documento de referencia del dueño ("My Life and Daily Routines") avanza
  // UNA estructura protagonista por día, con una actividad nombrada distinta
  // cada clase (Listen and X + misión + producción + socialización) y una
  // pieza del producto ÚNICA derivada de esa estructura. Nada de rotar las
  // mismas 4 piezas ni repetir el mismo bloque gramatical 4 días seguidos.

  const resolverProtagonistaDia = ({ specActual = specBase, fase, indiceEnFase = 0, indiceGlobal = 0 }) => {
    const limpiar = (t) => limpiarEtiquetaContenido(String(t || "").trim());
    const gramaticaAll = textosUnicos((specActual.contenidosClaves?.gramatica || []).map(limpiar)).filter(Boolean);
    const expresionesAll = textosUnicos((specActual.contenidosClaves?.expresiones || []).map(limpiar)).filter(Boolean);
    const faseNum = fase?.numero || 1;
    const diasFase1 = fases?.[0]?.dias?.length || 0;

    // ÁREAS NO-IDIOMA: el protagonista del día es un PROCEDIMIENTO o CONCEPTO del
    // área (documento oficial pág. 21), no una estructura gramatical ni una
    // "expresión" de idioma. Avanza uno por día global sobre los contenidos.
    if (!esIdiomaArea) {
      const procedimientos = textosUnicos((specActual.contenidosClaves?.funcionales || []).map(limpiar)).filter(Boolean);
      const conceptos = textosUnicos((specActual.contenidosClaves?.vocabulario || []).map(limpiar)).filter(Boolean);
      const banco = procedimientos.length ? procedimientos : conceptos;
      if (banco.length) {
        const idx = faseNum === 1 ? indiceEnFase : Math.max(indiceGlobal - diasFase1, 0);
        const nuevo = idx < banco.length;
        return {
          texto: banco[idx % banco.length],
          etiqueta: procedimientos.length ? "Procedimiento" : "Concepto clave",
          tipo: faseNum === 1 ? "apropiacion" : (faseNum >= 4 ? "integracion" : (nuevo ? "contenido" : "reaplicacion")),
          esNueva: faseNum >= 2 && faseNum < 4 && nuevo,
        };
      }
      // FASE 6 · P1 — sin procedimientos ni conceptos: nombra el tema concreto, no
      // el placeholder genérico "el contenido central del tema".
      const temaConcreto = String(specActual.temaTrabajoSemana || specActual.temaOficial || tema || "").split(" · ")[0].trim();
      return { texto: temaConcreto || "el contenido central del área", etiqueta: "Foco", tipo: "contenido", esNueva: faseNum >= 2 };
    }

    if (faseNum === 1) {
      // Semana de apropiación: sin estructura nueva (como el modelo) — el foco
      // son las expresiones sociales de arranque y la comprensión de la unidad.
      const expresion = expresionesAll.length ? expresionesAll[indiceEnFase % expresionesAll.length] : "";
      return {
        texto: expresion || "presentación de la unidad y saberes previos",
        etiqueta: "Expresión",
        tipo: "apropiacion",
        esNueva: false,
      };
    }

    if (!gramaticaAll.length) {
      // FASE 6 · P1 — sin gramática: el foco del día NUNCA debe ser el placeholder
      // genérico "el contenido central del tema" (plagaba el documento). Se usa, en
      // orden de preferencia, una EXPRESIÓN, un VOCABULARIO o un FUNCIONAL reales de
      // la malla (todos sirven como foco comunicativo del día); solo si no hay NADA
      // se nombra el tema concreto, nunca la etiqueta abstracta.
      const vocabAll = textosUnicos((specActual.contenidosClaves?.vocabulario || []).map(limpiar)).filter(Boolean);
      const funcAll = textosUnicos((specActual.contenidosClaves?.funcionales || []).map(limpiar)).filter(Boolean);
      const banco = [...expresionesAll, ...vocabAll, ...funcAll];
      const temaConcreto = String(specActual.temaTrabajoSemana || specActual.temaOficial || tema || "").split(" · ")[0].trim();
      const foco = banco.length ? banco[indiceGlobal % banco.length] : (temaConcreto || "el vocabulario y las expresiones del tema");
      return { texto: foco, etiqueta: "Foco", tipo: "contenido", esNueva: true };
    }

    const indiceContenido = Math.max(indiceGlobal - diasFase1, 0);
    if (faseNum >= 4) {
      // Fase final: integración de estructuras ya vistas rumbo al producto.
      const a = gramaticaAll[indiceContenido % gramaticaAll.length];
      const b = gramaticaAll[(indiceContenido + 1) % gramaticaAll.length];
      return {
        texto: b && b !== a ? `${a} · ${b}` : a,
        etiqueta: "Integración",
        tipo: "integracion",
        esNueva: false,
      };
    }
    if (indiceContenido < gramaticaAll.length) {
      // Progresión: a cada día de contenido le toca UNA estructura nueva.
      return { texto: gramaticaAll[indiceContenido], etiqueta: "Estructura gramatical", tipo: "estructura", esNueva: true };
    }
    // Más días que estructuras: se reaplica una estructura vista a vocabulario
    // nuevo (el modelo hace esto en sus últimas semanas) — nunca se estanca.
    return {
      texto: gramaticaAll[indiceContenido % gramaticaAll.length],
      etiqueta: "Estructura gramatical",
      tipo: "reaplicacion",
      esNueva: false,
    };
  };

  // Pieza del producto derivada de la estructura del día — la agenda nace del
  // día de horas, el párrafo del día de conectores, la entrevista del día de
  // preguntas… (Anexo H del modelo: cada semana aporta piezas distintas).
  const piezaDelDia = ({ protagonista, perfilDia, temaCorto, esUltimoDeSemana = false, faseNum = 2, indiceEnFase = 0, producto = "", temaCentral = "" }) => {
    if (faseNum === 1) {
      return perfilDia.posicion === "inicio" || perfilDia.posicion === "unico"
        ? "mapa inicial de ideas sobre la unidad"
        : "plan inicial del producto (Entrada 0 del portafolio)";
    }
    if (faseNum >= 4) {
      if (perfilDia.posicion === "inicio") return "plan de organización de las evidencias del producto";
      if (perfilDia.posicion === "cierre") return "presentación final del producto y ficha de autoevaluación";
      // Días intermedios de la fase final: piezas DISTINTAS por día para no
      // duplicar filas en el Anexo H (el ensayo del producto tiene etapas: se
      // redacta primero, se ensaya con retroalimentación después).
      return indiceEnFase <= 1
        ? "guion de presentación redactado del producto"
        : "guion de presentación ensayado con retroalimentación";
    }
    if (esUltimoDeSemana) return `avance integrado del producto con las piezas de la semana sobre ${temaCorto}`;

    // ÁREAS NO-IDIOMA: la pieza del día es propia de la naturaleza del área,
    // no un diálogo/entrevista de idioma. Rota por indiceEnFase para no repetir.
    if (!esIdiomaArea) {
      const naturaleza = clasificarNaturalezaArea();
      const piezasPorArea = {
        matematica: [`procedimiento resuelto y verificado sobre ${temaCorto}`, `situación-problema resuelta con su representación sobre ${temaCorto}`, `comparación de estrategias de solución sobre ${temaCorto}`],
        ciencias_naturales: [`registro de observación y datos sobre ${temaCorto}`, `explicación con evidencias sobre ${temaCorto}`, `informe breve de indagación sobre ${temaCorto}`],
        ciencias_sociales: [`análisis de fuentes sobre ${temaCorto}`, `organizador de causas y consecuencias sobre ${temaCorto}`, `argumento ciudadano fundamentado sobre ${temaCorto}`],
        lengua_espanola: [`borrador revisado de texto sobre ${temaCorto}`, `análisis del texto modelo sobre ${temaCorto}`, `producción textual mejorada sobre ${temaCorto}`],
        artistica: [`pieza en proceso sobre ${temaCorto}`, `bitácora creativa sobre ${temaCorto}`, `producción artística sobre ${temaCorto}`],
        educacion_fisica: [`registro de ejecución motriz sobre ${temaCorto}`, `reto motor cooperativo sobre ${temaCorto}`, `reflexión de salud y desempeño sobre ${temaCorto}`],
        formacion_humana: [`reflexión escrita sobre ${temaCorto}`, `diálogo argumentado sobre ${temaCorto}`, `compromiso personal o comunitario sobre ${temaCorto}`],
        generica: [`producción del proceso sobre ${temaCorto}`, `evidencia de aplicación sobre ${temaCorto}`, `avance del producto sobre ${temaCorto}`],
      };
      const lista = piezasPorArea[naturaleza] || piezasPorArea.generica;
      return lista[Math.max(indiceEnFase, 0) % lista.length];
    }

    const t = normalizarClaveDidactica(protagonista?.texto || "");
    // Foco de la pieza: cuando el tema de la semana es LATERAL (distinto del tema
    // central), la pieza se enmarca HACIA el producto en vez de quedarse en el
    // tema lateral. Así "presente simple + frecuencia" en una semana de "actividades
    // de la vida diaria", dentro de un producto "School Survival Guide", produce
    // una pieza sobre "la rutina para el éxito escolar" (sección del producto), no
    // una "lista de hábitos" suelta. Si el tema NO es lateral, enfoca el tema corto.
    const lateral = Boolean(producto) && esTemaLateral(temaCorto, temaCentral);
    const prodCorto = lateral ? nombreCortoProducto(producto) : "";
    const destino = lateral ? `${temaCentral} (aporte a ${prodCorto})` : temaCorto;
    if (/conector|secuencia|first|then|finally/.test(t)) return `párrafo secuenciado sobre ${destino}`;
    // Adverbios de TIEMPO (now, in the past, yet, already, still) ≠ adverbios de
    // FRECUENCIA (always, usually, never). Van ANTES para que "adverbio" no caiga
    // por error en la rama de frecuencia y el producto contradiga la estructura.
    if (/tiempo|now|in the past|\byet\b|already|still|adverbio de tiempo|time adverb/.test(t)) return `oraciones con adverbios de tiempo sobre ${destino}`;
    // Frecuencia en tema lateral → NO "lista de hábitos" genérica: la rutina se
    // ORIENTA a la función del producto, no al tema en abstracto. Regla general
    // (cualquier área): rutinas + guía escolar → rutina para tener éxito en la
    // escuela; rutinas + producto de salud → rutina saludable; etc. La pieza base
    // nombra la orientación; la IA le da el contenido concreto según el producto.
    if (/frecuencia|frequency|always|usually|often|sometimes|never/.test(t)) {
      return lateral
        ? `rutina (antes/durante/después) orientada a ${prodCorto}, con adverbios de frecuencia`
        : `lista de hábitos con adverbios de frecuencia sobre ${temaCorto}`;
    }
    if (/wh|question|pregunta|interrogativ/.test(t)) return `entrevista escrita con preguntas y respuestas sobre ${destino}`;
    if (/hora|time|horario|reloj|fecha/.test(t)) return `agenda personal con horas sobre ${destino}`;
    if (/tercera persona|posesiv|his|her|mine|yours/.test(t)) return `descripción de otra persona sobre ${destino}`;
    if (/should|sugerencia|consejo|imperativ|recomendaci|why don/.test(t)) return `lista de recomendaciones sobre ${destino}`;
    if (/pasado|was|were|narrar|experiencia/.test(t)) return `narración breve de una experiencia sobre ${destino}`;
    if (/comparaci|contraste|but/.test(t)) return `cuadro comparativo sobre ${destino}`;
    if (/want|hope|wish|deseo|interes/.test(t)) return `lista de deseos y planes sobre ${destino}`;
    if (/cortesia|saludo|greeting|atencion|disculp|interrump|palabra|repitan/.test(t)) return `mini diálogo con expresiones de cortesía sobre ${destino}`;
    if (/\bcan\b|\bmay\b|\bcould\b|permiso|permission|modal/.test(t)) return `diálogo de peticiones y permisos sobre ${destino}`;
    if (/pronombre objeto|object pronoun|\bme\b|\bhim\b|\bthem\b/.test(t)) return `diálogo con pronombres objeto sobre ${destino}`;
    if (/presente simple|conversacion|sostener/.test(t)) return `oraciones propias en contexto sobre ${destino}`;
    // Fallback nombrado por estructura: días que reaplican estructuras distintas
    // producen piezas distintas (evita filas idénticas en el Anexo H).
    const estructuraCorta = String(protagonista?.texto || "").split(/[·(]/)[0].trim();
    return estructuraCorta
      ? `producción escrita con ${estructuraCorta} sobre ${destino}`
      : `ficha aplicada sobre ${destino}`;
  };

  // Catálogo de "Listening con propósito" — la variante cambia cada día.
  const LISTENING_VARIANTES = [
    { nombre: "Listen and Act", consigna: "representan con mímica o gestos lo que reconocen al escuchar" },
    { nombre: "Listen and Decide", consigna: "deciden si las oraciones son verdaderas o falsas según lo escuchado" },
    { nombre: "Listen and Solve", consigna: "resuelven una ficha-problema con la información escuchada" },
    { nombre: "Listen and Compare", consigna: "comparan lo escuchado con su propia experiencia marcando semejanzas y diferencias" },
    { nombre: "Listen and Organize", consigna: "ordenan tarjetas o imágenes según la secuencia que escuchan" },
    { nombre: "Listen and Complete", consigna: "completan un texto-hueco con las palabras y estructuras que faltan" },
    { nombre: "Listen and Choose", consigna: "eligen la opción que corresponde a cada situación escuchada" },
  ];

  // Catálogo de interacción comunicativa — rota para que cada clase tenga una
  // mecánica distinta (juego de roles, entrevista, information gap, estaciones…).
  // Todas inician con VERBO en tercera plural (regla de voz R1); el nombre de
  // la técnica va entre paréntesis, como el documento modelo.
  const INTERACCION_VARIANTES = [
    ({ funcion }) => `Representan en parejas (juego de roles) una situación real para ${funcion}, alternando los roles.`,
    ({ estructura }) => `Entrevistan a un compañero preguntando y respondiendo con ${estructura}, y registran dos respuestas completas.`,
    ({ temaSemana }) => `Completan una actividad de información incompleta (Information Gap): cada estudiante tiene la mitad de la información sobre ${temaSemana} y la obtiene preguntando, sin mostrar su hoja.`,
    ({ estructura }) => `Rotan por estaciones de trabajo en pequeños grupos, practicando ${estructura} con una tarea corta distinta en cada estación.`,
    ({ temaSemana }) => `Participan en un Speaking Circle: en círculo, cada estudiante aporta una oración sobre ${temaSemana} sin repetir la del compañero anterior.`,
    ({ funcion }) => `Preparan en equipos (misión colaborativa) un intercambio breve para ${funcion}, con un papel para cada miembro, y lo presentan al grupo.`,
  ];

  // MECÁNICA LIGADA A LA ESTRUCTURA (lógica de DocenteOS, no datos a mano):
  // cada estructura gramatical tiene una actividad comunicativa NATURAL. En vez
  // de rotar a ciegas (indiceGlobal % N), se elige por la estructura del día —
  // igual que piezaDelDia deriva el PRODUCTO. Así la mecánica prepara el
  // producto y no sale genérica ("estaciones" para WH-questions). Sirve para
  // CUALQUIER tema, porque depende de la estructura, no del tema. Si la
  // estructura no matchea aquí, cae a INTERACCION_VARIANTES (nunca peor que hoy).
  // ORDEN IMPORTA: las reglas específicas van ANTES que las amplias. Ej. "Why
  // don't/Why not" contiene "wh" y matchearía WH-questions; por eso sugerencias
  // va primero. Igual adverbios de tiempo antes que frecuencia (ambos "adverbio").
  const MECANICA_POR_ESTRUCTURA = [
    { re: /why don|why not|sugerencia|consejo|should|recomendaci/, fn: () => `En parejas intercambian consejos (Advice Swap): uno plantea una dificultad y el otro sugiere una solución; anotan las mejores sugerencias.` },
    { re: /\bcan\b|\bmay\b|\bcould\b|permiso|permission|modal/, fn: () => `Representan en parejas un juego de roles de peticiones y permisos, uno pide y el otro concede o niega con cortesía, alternando los roles.` },
    { re: /conector|causalidad|because|so\b|then|secuencia|first|finally/, fn: ({ estructura }) => `Explican en cadena, por turnos: cada estudiante conecta su idea con la del compañero anterior usando ${estructura} (causa y consecuencia).` },
    { re: /adverbio de tiempo|now|in the past|\byet\b|already|still/, fn: ({ estructura }) => `Comparan "antes y ahora" en parejas: se preguntan qué hacían antes y qué hacen ahora usando ${estructura}, y marcan las diferencias.` },
    { re: /frecuencia|frequency|always|usually|often|sometimes|never/, fn: () => `Recorren el aula (Find Someone Who): buscan compañeros que hagan ciertas acciones y anotan con qué frecuencia las realizan.` },
    { re: /comparaci|contraste|but\b|however/, fn: ({ temaSemana }) => `En parejas comparan sus experiencias sobre ${temaSemana} y completan un cuadro de semejanzas y diferencias.` },
    { re: /pasado|was|were|narrar|experiencia/, fn: () => `Narran por turnos una experiencia breve al compañero, que hace dos preguntas de seguimiento antes de intercambiar roles.` },
    { re: /interrogativ|question|\bwhat\b|\bwho\b|\bhow\b|\bwhen\b|\bwhere\b/, fn: ({ estructura }) => `Realizan una entrevista en parejas: uno pregunta con ${estructura} sobre el tema y registra las respuestas del otro; luego intercambian los roles.` },
    { re: /presente simple|conversacion|sostener/, fn: ({ temaSemana }) => `Completan una actividad de información incompleta (Information Gap): cada estudiante tiene la mitad de la información sobre ${temaSemana} y la obtiene preguntando, sin mostrar su hoja.` },
  ];
  const resolverMecanica = ({ estructura, funcion, temaSemana, indiceGlobal }) => {
    const clave = normalizarClaveDidactica(estructura || "");
    const match = MECANICA_POR_ESTRUCTURA.find((m) => m.re.test(clave));
    if (match) return match.fn({ estructura, funcion, temaSemana });
    // Fallback: rotación genérica (comportamiento previo, nunca peor).
    return INTERACCION_VARIANTES[indiceGlobal % INTERACCION_VARIANTES.length]({ funcion, estructura, temaSemana });
  };

  // ── Actividades para ÁREAS NO-IDIOMA ──────────────────────────────────────
  // Cada área construye el Desarrollo según SU naturaleza disciplinar (documento
  // oficial págs. 9-10). Los verbos y mecánicas son propios del área: Matemática
  // razona y verifica, Ciencias indaga y experimenta, Sociales analiza fuentes y
  // argumenta, etc. Nada de "Listen and X" ni "pronunciación". La MISMA brújula
  // orienta el camino LLM (data/naturalezaAreasMINERD.js → phaseAService); aquí
  // se materializa en el fallback determinístico con actividades ya redactadas.
  const clasificarNaturalezaArea = () => {
    const a = normalizarClaveDidactica(`${area} ${contexto.asignatura || ""}`);
    if (/matematica|matematicas/.test(a)) return "matematica";
    if (/naturaleza|biolog|quimic|fisica|ciencias de la/.test(a)) return "ciencias_naturales";
    if (/sociales|historia|geograf|ciudadan/.test(a)) return "ciencias_sociales";
    if (/lengua espanola|espanol|lengua materna/.test(a)) return "lengua_espanola";
    if (/artistica|arte|musica|plastica|teatro|danza/.test(a)) return "artistica";
    if (/fisica.*educacion|educacion fisica|deporte/.test(a)) return "educacion_fisica";
    if (/religiosa|humana|integral|valores|etica/.test(a)) return "formacion_humana";
    return "generica";
  };

  // Banco de "mecánicas de exploración/construcción" por naturaleza. Rota por
  // indiceGlobal para que cada día tenga una mecánica distinta.
  const MECANICAS_AREA = {
    matematica: [
      ({ foco, tema }) => `Analizan una situación-problema del contexto sobre ${tema} y explican qué datos conocen y qué deben hallar aplicando ${foco}.`,
      ({ foco }) => `Representan el problema con material concreto, gráficos o tablas antes de formalizar el procedimiento de ${foco}.`,
      ({ foco }) => `Resuelven en parejas un problema aplicando ${foco} y argumentan cada paso ante otra pareja (defensa del procedimiento).`,
      ({ tema }) => `Comparan dos estrategias de solución para un mismo problema sobre ${tema} y deciden cuál es más eficiente y por qué.`,
      ({ foco }) => `Verifican sus resultados con una estimación o un método alternativo y detectan posibles errores usando ${foco}.`,
    ],
    ciencias_naturales: [
      ({ tema }) => `Observan un fenómeno, imagen o material del entorno relacionado con ${tema} y registran lo que perciben.`,
      ({ foco }) => `Formulan una pregunta investigable y una hipótesis sobre ${foco}, anticipando qué esperan encontrar.`,
      ({ foco }) => `Realizan una exploración o experimento guiado sobre ${foco} y registran los datos en una tabla de observación.`,
      ({ tema }) => `Analizan los datos obtenidos sobre ${tema}, identifican patrones y contrastan con su hipótesis inicial.`,
      ({ foco }) => `Elaboran una explicación con evidencias sobre ${foco} y la comunican al grupo con un esquema o modelo.`,
    ],
    ciencias_sociales: [
      ({ tema }) => `Analizan un problema o situación social del contexto vinculado con ${tema} y expresan qué saben y qué les preocupa.`,
      ({ foco }) => `Leen y contrastan fuentes (texto, mapa, imagen o dato) sobre ${foco}, distinguiendo hechos de opiniones.`,
      ({ foco }) => `Establecen relaciones de causa y consecuencia sobre ${foco} en un organizador gráfico y las socializan.`,
      ({ tema }) => `Debaten posturas fundamentadas sobre ${tema}, escuchando y respondiendo con argumentos y evidencias.`,
      ({ tema }) => `Proponen una acción ciudadana concreta frente a ${tema} y explican a quién beneficia.`,
    ],
    lengua_espanola: [
      ({ tema }) => `Leen un texto modelo relacionado con ${tema} e identifican su propósito, estructura y rasgos del género.`,
      ({ foco }) => `Analizan cómo funciona ${foco} dentro del texto y anotan ejemplos que podrán reutilizar.`,
      ({ foco }) => `Planifican y redactan un borrador propio aplicando ${foco}, atendiendo al destinatario y al propósito.`,
      ({ tema }) => `Revisan en parejas su producción sobre ${tema} con una pauta y aplican al menos una mejora concreta.`,
      ({ tema }) => `Editan y publican su texto sobre ${tema} para un lector real y comparten la versión final.`,
    ],
    artistica: [
      ({ tema }) => `Aprecian una obra o referente relacionado con ${tema} y comentan qué recursos expresivos reconocen.`,
      ({ foco }) => `Exploran la técnica de ${foco} con ejercicios breves antes de la creación.`,
      ({ foco }) => `Crean de forma guiada una pieza propia aplicando ${foco} y registran sus decisiones en la bitácora.`,
      ({ tema }) => `Revisan su producción sobre ${tema} con criterios estéticos y aplican una mejora.`,
      ({ tema }) => `Exhiben o interpretan su obra sobre ${tema} y explican su intención al grupo.`,
    ],
    educacion_fisica: [
      ({ tema }) => `Realizan una activación corporal segura conectada con ${tema}.`,
      ({ foco }) => `Observan la demostración técnica de ${foco} e identifican sus puntos clave.`,
      ({ foco }) => `Practican ${foco} de forma guiada en parejas o tríos, corrigiéndose con una pauta simple.`,
      ({ tema }) => `Aplican lo practicado en un juego o reto motor cooperativo sobre ${tema}.`,
      ({ foco }) => `Reflexionan sobre el esfuerzo, la salud y el juego limpio al practicar ${foco}.`,
    ],
    formacion_humana: [
      ({ tema }) => `Comparten una experiencia humana cercana relacionada con ${tema} en un clima de respeto.`,
      ({ foco }) => `Dialogan de forma reflexiva sobre ${foco} a partir de un caso o texto de valor.`,
      ({ foco }) => `Analizan los valores en juego en la situación de ${foco} y contrastan puntos de vista.`,
      ({ tema }) => `Discierne en grupo qué actitud es más coherente frente a ${tema} y por qué.`,
      ({ foco }) => `Asumen un compromiso personal o comunitario concreto vinculado con ${foco}.`,
    ],
    generica: [
      ({ tema }) => `Exploran una situación del contexto relacionada con ${tema} y activan sus saberes previos.`,
      ({ foco }) => `Construyen de forma guiada el aprendizaje central sobre ${foco} con apoyo de ejemplos.`,
      ({ foco }) => `Aplican ${foco} en una tarea colaborativa y registran su proceso.`,
      ({ tema }) => `Revisan su avance sobre ${tema} con criterios compartidos y aplican una mejora.`,
      ({ tema }) => `Socializan su producción sobre ${tema} y reciben retroalimentación de sus pares.`,
    ],
  };

  const construirActividadesAreaNoIdioma = ({
    perfilDia, temaSemana, productoNombre, foco, vocabTxt,
    piezaProducto, faseNum, esUltimoDeSemana, indiceGlobal = 0,
  }) => {
    const tema = String(temaSemana).split(" · ")[0].trim();
    const banco = MECANICAS_AREA[clasificarNaturalezaArea()] || MECANICAS_AREA.generica;
    const mecanica = (offset = 0) => banco[(indiceGlobal + offset) % banco.length]({ foco, tema });

    if (faseNum === 1) {
      const esPrimerDia = perfilDia.posicion === "inicio" || perfilDia.posicion === "unico";
      if (esPrimerDia) {
        return [
          `Escuchan la presentación de la unidad: la situación de aprendizaje, los contenidos que trabajarán y el producto final que construirán (${productoNombre}).`,
          `Observan una situación o ejemplo del contexto relacionado con ${tema} y expresan qué reconocen de su propia experiencia.`,
          `Registran en el cuaderno los conceptos o términos clave que ya conocen sobre el tema (${vocabTxt}).`,
          `Elaboran ${piezaProducto} con las ideas que consideran más importantes y socializan por qué.`,
          `Participan en un diagnóstico breve respondiendo preguntas sencillas sobre el tema.`,
        ];
      }
      return [
        `Observan un ejemplo del producto final y analizan la rúbrica de ${productoNombre}, identificando los criterios con los que serán evaluados.`,
        `Revisan y organizan los conceptos o términos clave del tema (${vocabTxt}) en un organizador gráfico.`,
        `Elaboran ${piezaProducto} imaginando cómo será su producto terminado.`,
        `Acuerdan las normas de trabajo de la unidad y el plan de la semana.`,
      ];
    }

    if (faseNum >= 4) {
      if (perfilDia.posicion === "inicio") {
        return [
          `Revisan las piezas del portafolio elaboradas en la unidad y deciden cuáles integran a ${productoNombre}.`,
          `Arman en equipos ${piezaProducto}, decidiendo qué evidencia, dato o representación va en cada sección.`,
          `Comparten su plan con otro equipo y reciben una sugerencia concreta de mejora.`,
        ];
      }
      if (perfilDia.posicion === "cierre") {
        return [
          `Presentan ${productoNombre} ante el grupo en turnos breves y cronometrados.`,
          `Coevalúan a sus compañeros con la rúbrica y anotan una pregunta real para cada presentación.`,
          `Responden una pregunta del público al cierre de su presentación, fundamentando con lo aprendido.`,
          `Completan la ficha de autoevaluación de la unidad y registran una meta personal para la siguiente.`,
          `Exhiben los productos terminados en el aula como cierre de la unidad.`,
        ];
      }
      return [
        `Analizan un producto modelo y evalúan con una rúbrica sencilla qué lo hace claro y completo.`,
        `Preparan su presentación con introducción, desarrollo de las evidencias y un cierre con conclusión.`,
        `Ensayan en parejas: uno presenta y el otro completa una ficha "dos estrellas y un deseo".`,
        `Ajustan ${piezaProducto} con la retroalimentación recibida antes de la presentación final.`,
      ];
    }

    if (esUltimoDeSemana) {
      return [
        `Revisan las piezas elaboradas durante la semana e identifican conceptos y procedimientos que pueden integrar.`,
        `Organizan sus ideas y construyen ${piezaProducto}, conectando lo aprendido con ${productoNombre}.`,
        `Intercambian en grupos sugerencias sobre el avance de los compañeros y aplican una mejora concreta.`,
        `Preparan en pequeños grupos cómo presentarán su avance.`,
        `Completan una coevaluación breve destacando una fortaleza del trabajo de un compañero.`,
      ];
    }

    // Fases de construcción/aplicación: el Desarrollo sigue la secuencia
    // disciplinar del área (3 mecánicas distintas rotadas) + producción + cierre.
    return [
      mecanica(0),
      mecanica(2),
      mecanica(4),
      `Elaboran ${piezaProducto}, aplicando ${foco} y al menos tres conceptos o términos del tema (${vocabTxt}). (Aporte a ${productoNombre}.)`,
      `Socializan su producción con un compañero y aplican una mejora concreta ("una estrella y un deseo") antes de guardarla en el portafolio.`,
    ];
  };

  // ─── Selector del Banco Pedagógico ──────────────────────────────────────────
  // Elige del banco la actividad de mayor afinidad con el día (tema + estructura
  // + grado) para el momento Desarrollo. Determinista: mismo día → misma
  // elección. Evita repetir la misma actividad en días consecutivos con un
  // registro de usos por unidad. Si nada supera el umbral de afinidad, devuelve
  // null y el molde toma el control. NO parafrasea: sirve las instrucciones
  // VERBATIM del banco (validadas por el dueño), solo interpola el aporte al
  // producto al final para mantener el hilo del portafolio.
  const _bancoUsadas = new Set();
  const _tok = (s) => String(s || "")
    .toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/).filter((w) => w.length > 3);
  const elegirActividadBanco = ({ temaSemana, estructura, foco, indiceGlobal }) => {
    if (!bancoActividadesArea.length) return null;
    const señales = new Set([
      ..._tok(temaSemana), ..._tok(estructura), ..._tok(foco),
    ]);
    if (!señales.size) return null;
    const puntuar = (act) => {
      const campoActividad = [
        ...String(act.titulo || "").split(" "),
        ...(Array.isArray(act.temas) ? act.temas : []),
        ...(Array.isArray(act.habilidades) ? act.habilidades : []),
        String(act.estrategia || ""),
        String(act.competencia || ""),
      ].join(" ");
      const tokensAct = new Set(_tok(campoActividad));
      let score = 0;
      señales.forEach((s) => { if (tokensAct.has(s)) score += 1; });
      // Bono por valoración/uso previo (calidad probada), penaliza si ya se usó.
      score += Math.min(Number(act.valoracion || 0), 3) * 0.25;
      if (_bancoUsadas.has(act.id)) score -= 2;
      return score;
    };
    const ranking = bancoActividadesArea
      .map((act) => ({ act, score: puntuar(act) }))
      .filter((r) => r.score >= 2) // umbral: al menos 2 señales en común
      .sort((a, b) => b.score - a.score);
    if (!ranking.length) return null;
    // Desempate estable por indiceGlobal para variar entre días igualmente afines.
    const top = ranking.filter((r) => r.score === ranking[0].score);
    const elegida = top[indiceGlobal % top.length].act;
    _bancoUsadas.add(elegida.id);
    return elegida;
  };

  const construirActividadesDia = ({
    protagonista,
    perfilDia,
    temaSemana,
    productoNombre,
    vocabulario = [],
    funcionales = [],
    piezaProducto,
    indiceGlobal = 0,
    faseNum = 2,
    esUltimoDeSemana = false,
    temaCentral = "",
    producto = "",
  }) => {
    const vocabTxt = vocabulario.length ? vocabulario.join(", ") : "palabras clave del tema";
    const estructura = nombreCortoEstructuraLocal(protagonista?.texto) || "la estructura comunicativa trabajada";
    const funcion = (funcionales[0] || "comunicarse en una situación cotidiana")
      .replace(/^(Funcional|Discursivo):\s*/i, "").toLowerCase();
    const lv = LISTENING_VARIANTES[indiceGlobal % LISTENING_VARIANTES.length];
    const interaccion = resolverMecanica({ estructura, funcion, temaSemana, indiceGlobal });

    // R2 — Foco temático de las actividades. Si el tema de la semana es LATERAL
    // (distinto del tema central de la unidad), el FOCO se reorienta hacia el
    // producto para que las actividades NO se queden en el tema suelto (p. ej.
    // "rutinas" → "la rutina para el éxito escolar, aporte a la guía"). Si NO es
    // lateral, el foco es el propio tema de la semana. temaCorto es el tema de la
    // semana limpio. NO cambia la mecánica ni la plantilla: solo el SUJETO del que
    // tratan las actividades de foco en fases de desarrollo (2-3).
    const temaCortoFoco = String(temaSemana).split(" · ")[0].trim();
    const focoLateral = Boolean(producto) && temaCentral && esTemaLateral(temaCortoFoco, temaCentral);
    const temaFoco = focoLateral
      ? `${temaCentral} (aporte a ${nombreCortoProducto(producto)})`
      : temaCortoFoco;

    // ÁREAS NO-IDIOMA: las actividades nacen de la SECUENCIA DISCIPLINAR del
    // área (documento oficial, págs. 9-10), no del molde comunicativo de
    // Lenguas Extranjeras. Nada de "Listen and X", "Speaking Circle" ni
    // "pronunciación" en Matemática, Ciencias, Sociales, etc.
    if (!esIdiomaArea) {
      return construirActividadesAreaNoIdioma({
        perfilDia, temaSemana, productoNombre, foco: estructura,
        vocabTxt, piezaProducto, faseNum, esUltimoDeSemana, indiceGlobal,
      });
    }

    if (faseNum === 1) {
      const esPrimerDia = perfilDia.posicion === "inicio" || perfilDia.posicion === "unico";
      if (esPrimerDia) {
        return [
          `Escuchan la presentación de la unidad: la situación de aprendizaje, los temas que trabajarán y el producto final que construirán (${productoNombre}).`,
          `Observan imágenes o ejemplos relacionados con ${temaSemana} y expresan oralmente qué reconocen de su propia experiencia.`,
          `Identifican y registran en el cuaderno palabras que ya conocen sobre el tema (${vocabTxt}).`,
          `Elaboran ${piezaProducto} con las actividades o ideas que consideran más importantes y socializan por qué.`,
          `Participan en un diagnóstico oral breve respondiendo preguntas sencillas sobre el tema.`,
        ];
      }
      return [
        `Observan ejemplos del producto final y analizan la rúbrica de ${productoNombre}, identificando los criterios con los que serán evaluados.`,
        `Escuchan y practican la pronunciación guiada del vocabulario inicial del tema (${vocabTxt}).`,
        `Organizan el vocabulario por categorías en sus cuadernos y elaboran de tres a cinco oraciones sencillas sobre ${temaSemana}.`,
        `Guardan su producción diagnóstica y elaboran ${piezaProducto} imaginando cómo será su producto terminado.`,
        `Socializan sus planes iniciales y acuerdan las normas de trabajo de la unidad.`,
      ];
    }

    if (faseNum >= 4) {
      if (perfilDia.posicion === "inicio") {
        return [
          `Escuchan con propósito (Listen and Organize) la descripción de un producto modelo y ordenan las secciones del suyo en el orden correcto.`,
          `Revisan las piezas del portafolio elaboradas en la unidad y deciden cuáles integran a ${productoNombre}.`,
          `Arman en equipos (misión colaborativa) ${piezaProducto}, decidiendo qué evidencia, texto o imagen va en cada sección.`,
          `Comparten su plan con otro equipo y reciben una sugerencia concreta de mejora.`,
        ];
      }
      if (perfilDia.posicion === "cierre") {
        return [
          `Organizan una galería por estaciones con ${productoNombre}: distribuyen los productos y asignan en cada equipo los roles de presentador, visitante y responsable de tiempo.`,
          `Realizan una primera ronda simultánea de presentaciones breves. Los visitantes escuchan, completan la rúbrica de coevaluación y formulan una pregunta auténtica al equipo presentador.`,
          `Cambian los roles y realizan una segunda ronda para que todos puedan presentar y responder preguntas utilizando las estructuras trabajadas en la unidad.`,
          `Revisan la coevaluación recibida, aplican una mejora final posible y completan la ficha de autoevaluación con una meta personal.`,
          `Cierran la galería con un recorrido breve por los productos terminados y seleccionan una recomendación útil para estudiantes nuevos de la comunidad escolar.`,
        ];
      }
      // Días de DESARROLLO de la fase final: en vez de repetir el mismo ensayo,
      // progresan hacia el producto según su orden. inicio=índice 0, así que el
      // 1er día de desarrollo es índice 1 → paso 0; el 2do → paso 1; etc.
      const pasoIntegracion = INTEGRACION_DESARROLLO_PASOS[
        Math.max(0, (perfilDia.indiceEnFase || 1) - 1) % INTEGRACION_DESARROLLO_PASOS.length
      ];
      return pasoIntegracion.actividades({ productoNombre, piezaProducto });
    }

    if (esUltimoDeSemana) {
      return [
        `Revisan las piezas elaboradas durante la semana e identifican vocabulario, estructuras y ejemplos que pueden integrar.`,
        `Organizan sus ideas y construyen ${piezaProducto}, conectando lo aprendido con ${productoNombre}.`,
        `Intercambian en grupos (Listen and Create) sugerencias sobre el avance de los compañeros y aplican una mejora concreta.`,
        `Practican en pequeños grupos cómo presentarán su avance, usando las estructuras de la semana.`,
        `Completan una coevaluación breve destacando una fortaleza del trabajo de un compañero.`,
      ];
    }

    // BANCO Y COMBINADOR: solo de Fase 2 en adelante. La Fase 1 es APROPIACIÓN de
    // la unidad (presentar situación, producto, rúbrica, acuerdos, diagnóstico) y
    // sus actividades genéricas SON las correctas — no llevan mecánica de práctica
    // de estructura. La Fase 1 ya retornó su molde arriba (faseNum===1); este
    // guard es un cinturón de seguridad por si algún cambio futuro la dejara
    // caer hasta aquí. Ídem faseNum>=4 (integración/producto ya retornaron).
    const puedeUsarBanco = faseNum >= 2 && faseNum < 4;

    // BANCO PEDAGÓGICO primero: si hay una actividad validada afín al día, se
    // usa su mecánica real (verbatim) en lugar del molde genérico. Se conserva
    // el andamiaje de escucha con propósito al inicio y el aporte al producto al
    // final, para no romper el hilo del portafolio ni la progresión de la unidad.
    const actBanco = puedeUsarBanco ? elegirActividadBanco({ temaSemana, estructura, foco: estructura, indiceGlobal }) : null;
    if (actBanco) {
      const pasos = actBanco.instrucciones
        .map((x) => String(x || "").trim())
        .filter(Boolean);
      return [
        `Escuchan con propósito (${lv.nombre}) un texto breve sobre ${temaFoco} y ${lv.consigna}.`,
        ...pasos,
        `Elaboran ${piezaProducto}, incorporando ${estructura} y al menos tres palabras del vocabulario trabajado. (Aporte a ${productoNombre}.)`,
        `Socializan su producción con un compañero y aplican una mejora concreta ("una estrella y un deseo") antes de guardarla en el portafolio.`,
      ];
    }

    // COMBINADOR (cascada: banco directo → COMBINADOR → molde): si no hubo match
    // directo pero el banco tiene ≥3 piezas afines por tema con mecánicas
    // distintas, se crea una actividad NUEVA sin IA recombinando una mecánica
    // probada con la estructura del día. Se acumula para cosecharla y validarla.
    const actCombinada = puedeUsarBanco ? combinarActividad(bancoActividadesArea, {
      estructura, temaSemana, funcion: (typeof funcion === "string" ? funcion : ""), area, grado,
    }) : null;
    if (actCombinada) {
      const claveComb = String(actCombinada.titulo || "").toLowerCase();
      if (!_combinadasVistas.has(claveComb)) {
        _combinadasVistas.add(claveComb);
        combinacionesCreadas.push(actCombinada);
      }
      const pasos = actCombinada.instrucciones.map((x) => String(x || "").trim()).filter(Boolean);
      return [
        `Escuchan con propósito (${lv.nombre}) un texto breve sobre ${temaFoco} y ${lv.consigna}.`,
        ...pasos.slice(1), // el paso 0 del combinado es andamiaje; ya lo pusimos con la variante del día
      ];
    }

    // GRAMÁTICA FUNCIONAL (aprender haciendo): en vez de un molde fijo, se toma
    // una de varias secuencias que rotan por día y se adapta a si la estructura
    // es NUEVA (descubrimiento + explicación breve) o una REAPLICACIÓN (recuperar
    // y transferir, sin re-explicar la regla). Así cada clase de práctica pasa
    // por modelo → observación → explicación breve cuando hace falta → tarea
    // comunicativa → retroalimentación y mejora, sin repetir el mismo texto.
    const secuencia = SECUENCIAS_GRAMATICA_FUNCIONAL[indiceGlobal % SECUENCIAS_GRAMATICA_FUNCIONAL.length];
    const construirPasos = protagonista?.esNueva ? secuencia.nueva : secuencia.reaplicacion;
    return construirPasos({
      // R2 — se pasa temaFoco como `temaSemana` para que el molde genérico también
      // reoriente el foco al producto en semanas laterales (sin cambiar su firma).
      estructura, funcion, vocabTxt, temaSemana: temaFoco, interaccion,
      piezaProducto, productoNombre, listening: lv,
    });
  };

  // G3d — metacognición VARIADA por día (banco rotativo; en el idioma meta
  // para Lenguas Extranjeras, como el documento modelo).
  const METACOG_BANK = specBase.esIdioma
    ? {
        inicio: [
          ["What do I already know about today's topic?", "What words do I need to review before practicing?"],
          ["What did I remember from the last class?", "What do I want to learn today?"],
          ["Which words were easy to recognize and which were harder?", "Why?"],
          ["What time of my day connects with today's topic?", "Why is this topic useful for me?"],
        ],
        desarrollo: [
          ["Which strategy helped me most during the practice?", "How do I know my work connects with the final product?"],
          ["What did I discover about using this structure?", "Which activity helped me understand it better?"],
          ["Was the listening activity easy or hard? Why?", "What helped me complete the mission?"],
          ["Which part of the activity did I enjoy most?", "How can I describe this better in English?"],
        ],
        cierre: [
          ["What new sentence can I say today that I could not say before?", "How can I use it outside the classroom?"],
          ["What did I learn today and what do I need to improve?", "How does this class help my final product?"],
          ["What was easy and what was difficult today?", "What will I practice at home?"],
          ["What did I learn from my classmates today?", "How will I use this in my real life?"],
        ],
      }
    : {
        inicio: [
          ["¿Qué recordé que me ayuda a comprender el tema de hoy?", "¿Qué necesito aclarar antes de pasar a la práctica?"],
          ["¿Qué sé ya sobre el tema de hoy?", "¿Qué me gustaría aprender en esta clase?"],
          ["¿Qué de la clase anterior me sirve hoy?", "¿Qué duda quiero resolver?"],
        ],
        desarrollo: [
          ["¿Qué estrategia me ayudó más durante la práctica?", "¿Cómo sé que mi avance responde al producto esperado?"],
          ["¿Qué descubrí al usar el contenido de hoy?", "¿Qué actividad me ayudó a comprenderlo mejor?"],
          ["¿Qué parte fue fácil y cuál difícil? ¿Por qué?", "¿Qué me ayudó a completar la misión?"],
        ],
        cierre: [
          ["¿Qué logré hoy y qué debo mejorar?", "¿Cómo aporta esta clase al producto final de la unidad?"],
          ["¿Qué puedo hacer hoy que no podía hacer antes?", "¿Cómo lo usaré fuera del aula?"],
          ["¿Qué aprendí de mis compañeros hoy?", "¿Qué voy a practicar en casa?"],
        ],
      };
  const metacogDia = (momento, indiceGlobal = 0) => {
    const banco = METACOG_BANK[momento] || METACOG_BANK.cierre;
    return banco[indiceGlobal % banco.length];
  };

  const resolverTopicoDia = (dia, indiceEnFase, specActual = specBase, protagonista = null) => {
    const indiceGlobal = Math.max((dia?.numeroGlobal || (globalOffset + indiceEnFase + 1)) - 1, 0);
    const semanaReal = Math.max(1, Math.min(numSemanas, dia?.semana || 1));
    const etapa = String(dia?.etapaProgresion || "").trim();

    // FUENTE ÚNICA DE VERDAD (fix título↔estructura): cuando el día tiene una
    // estructura gramatical protagonista, el foco del TÍTULO es ESA MISMA
    // estructura — la misma que alimenta focoLinguistico y piezaProducto.
    // Antes el título salía de resolverFocosCurriculares (reparto por bloque de
    // semana) y focoLinguistico de resolverProtagonistaDia (una por día global);
    // los dos repartos divergían y el título contradecía la estructura del día.
    if (protagonista?.texto
      && (protagonista.tipo === "estructura"
        || protagonista.tipo === "reaplicacion"
        || protagonista.tipo === "integracion")) {
      const estructura = nombreCortoEstructuraLocal(limpiarEtiquetaContenido(protagonista.texto));
      const vocabProt = tomarVentana(specActual.contenidosClaves?.vocabulario, indiceGlobal, 2)
        .map(limpiarEtiquetaContenido).filter(Boolean);
      return recortar(
        vocabProt.length ? `${estructura} · vocabulario: ${vocabProt.slice(0, 2).join(", ")}` : estructura,
        90
      );
    }

    const focoCurricular = resolverFocosCurriculares({
      arquitectura: specActual.arquitecturaCurricular,
      contenidosClaves: specActual.contenidosClaves,
      semanaNum: semanaReal,
      diaGlobal: indiceGlobal + 1,
      numSemanas,
    });
    // G1 — el foco es SIEMPRE contenido curricular legible: sin etiquetas de
    // etapa interna ("Diagnóstico:", "Construcción:") ni claves del andamio
    // ("Apropiacion de la unidad / situacion de aprendizaje / …"). La etapa
    // del día ya la comunica el título del perfil didáctico.
    const focoPrincipal = limpiarEtiquetaContenido(focoCurricular?.principal || "");
    const detalleUnico = (focoCurricular?.detalles || [])
      .map((d) => limpiarEtiquetaContenido(d))
      .filter((d) => d
        && !esFocoInternoUnidad(d)
        && normalizarClaveDidactica(d) !== normalizarClaveDidactica(focoPrincipal))
      .slice(0, 1)
      .join("");
    if (focoPrincipal && !esFocoInternoUnidad(focoPrincipal)) {
      return recortar(detalleUnico ? `${focoPrincipal} · ${detalleUnico}` : focoPrincipal, 90);
    }
    const gramaticaSemana = getFocoGramatical(specActual.contenidosClaves?.gramatica, semanaReal, numSemanas)
      .map(limpiarEtiquetaContenido).filter(Boolean);
    const vocab = tomarVentana(specActual.contenidosClaves?.vocabulario, indiceGlobal, 3).map(limpiarEtiquetaContenido);
    const expresiones = tomarVentana(specActual.contenidosClaves?.expresiones, indiceGlobal, 1).map(limpiarEtiquetaContenido);
    const funcionales = tomarVentana(specActual.contenidosClaves?.funcionales, indiceGlobal, 1).map(limpiarEtiquetaContenido);
    const temaDia = String(dia?.temaCurricular || specActual.temaOficial || tema || "el tema de la unidad").trim();

    if (etapa && /presentaci[oó]n|exploraci[oó]n|diagn[oó]stico/i.test(etapa)) {
      return recortar(temaDia, 90);
    }

    if (gramaticaSemana.length) {
      return recortar(`${gramaticaSemana[0]}${vocab.length ? ` · vocabulario: ${vocab.slice(0, 2).join(", ")}` : ""}`, 90);
    }

    if (funcionales.length) {
      return recortar(`${funcionales[0]}${expresiones.length ? ` · ${expresiones[0]}` : ""}`, 90);
    }

    if (expresiones.length) {
      return recortar(`expresiones del tema (${expresiones[0]})`, 90);
    }

    if (vocab.length) {
      return recortar(`vocabulario del tema: ${vocab.join(", ")}`, 90);
    }

    return recortar(temaDia, 90);
  };

  const normCodigo = (c) => String(c || "").replaceAll("[", "").replaceAll("]", "").replace(/\s/g, "").toUpperCase();

  // G2 — indicadores del día: SOLO códigos reales de la malla (nada de
  // inventar "IL-n": un código falso envenena el resumen semanal, el semáforo
  // de Registro→Indicadores y las evidencias por indicador). Los indicadores
  // (REFORZAR) —trabajados antes pero no logrados— van primero en la rotación.
  const tomarIndicadoresBase = (specActual = specBase, indice = 0) => {
    // SOLO los indicadores seleccionados por afinidad al TEMA de la unidad
    // (indicadoresTrabajo, tope MAX_INDICADORES_TRABAJO_UNIDAD). NO se suman los
    // 21 de la malla completa (specActual.indicadores) — eso hacía que a lo largo
    // de las 16 clases se tocaran TODOS los indicadores y salieran todos en
    // negrita. La malla completa queda como fallback solo si el tema no precargó
    // ninguno, para no dejar la unidad sin indicadores.
    const trabajo = Array.isArray(specActual.indicadoresTrabajo) ? specActual.indicadoresTrabajo : [];
    const base = trabajo.length
      ? trabajo
      : (Array.isArray(specActual.indicadores) ? specActual.indicadores : []);
    const unicos = [];
    const vistos = new Set();
    for (const ind of base) {
      const codigo = String(ind?.codigoOficial || ind?.id || ind?.codigo || "").trim();
      const descripcion = String(ind?.descripcion || ind?.texto || "").trim();
      if (!codigo) continue; // sin código oficial no hay vínculo al hilo pedagógico
      const clave = normCodigo(codigo);
      if (!clave || vistos.has(clave)) continue;
      vistos.add(clave);
      unicos.push({ codigo, descripcion });
    }
    if (!unicos.length) return [];
    const debiles = new Set(
      (Array.isArray(specActual.indicadoresDebiles) ? specActual.indicadoresDebiles : [])
        .map((c) => normCodigo(typeof c === "string" ? c : c?.codigo || c?.id || ""))
        .filter(Boolean)
    );
    if (debiles.size) {
      unicos.sort((a, b) =>
        (debiles.has(normCodigo(b.codigo)) ? 1 : 0) - (debiles.has(normCodigo(a.codigo)) ? 1 : 0));
    }
    // tomarVentana opera sobre STRINGS (hace String(x)); pasarle objetos los
    // convertía en "[object Object]" y el resumen semanal quedaba en "—".
    // Rotamos sobre los códigos y reconstruimos el objeto con su descripción.
    const porCodigo = new Map(unicos.map((u) => [u.codigo, u]));
    return tomarVentana(unicos.map((u) => u.codigo), indice, Math.min(2, unicos.length))
      .map((codigo) => porCodigo.get(codigo))
      .filter(Boolean);
  };

  // G1 — evidencias con contenido REAL del día (tema y estructura), no el
  // texto del foco repetido en las tres celdas de la tabla.
  const construirEvidenciasBase = ({ foco, producto, momento = "Desarrollo", piezaProducto = "", temaCorto = "", estructura = "" }) => {
    const pieza = piezaProducto || "un avance de aprendizaje";
    const temaTxt = temaCorto || foco || "el tema del día";
    const productoTxt = producto || "el producto final";
    const nombre = String(momento || "").toLowerCase();
    // Las evidencias son texto de celda de párrafo (como el documento modelo del
    // dueño): se entregan COMPLETAS, sin truncar. Truncarlas producía cortes a
    // media palabra ("People Around Me: Social…") en el PDF del docente.
    if (nombre.includes("inicio")) {
      return {
        conocimientos: [
          `Reconoce ideas y vocabulario clave sobre ${temaTxt}.`,
        ],
        desempeno: [],
        producto: [],
      };
    }
    if (nombre.includes("cierre")) {
      return {
        conocimientos: [],
        desempeno: [],
        producto: [
          `Guarda o socializa ${pieza} como evidencia para ${productoTxt}.`,
        ],
      };
    }
    return {
      conocimientos: [],
      desempeno: [
        estructura
          ? `Aplica ${estructura} al comunicarse sobre ${temaTxt}.`
          : `Aplica el contenido del día en la práctica guiada sobre ${temaTxt}.`,
      ],
      producto: [
        `Entrega ${pieza} como avance para ${productoTxt}.`,
      ],
    };
  };

  const obtenerPerfilDidacticoDia = ({ fase, indiceEnFase, totalDias = 1, temaSemana, productoNombre }) => {
    const pos = totalDias <= 1 ? "unico" : indiceEnFase === 0 ? "inicio" : indiceEnFase === totalDias - 1 ? "cierre" : "desarrollo";
    const perfiles = [
      {
        etapa: "vision_compartida",
        tituloSemana: "Visión compartida de la unidad y apropiación del producto",
        proposito: "Sensibilizar frente a la situación de aprendizaje, acordar el producto final y activar saberes previos.",
        evidenciaCentral: "Diagnóstico inicial, acuerdos de trabajo y primera entrada del portafolio.",
        instrumentoSugerido: "Lista de cotejo diagnóstica",
        porPos: {
          inicio: "Bienvenida al tema y lectura de la realidad",
          desarrollo: "Comprensión de la unidad, criterios y portafolio",
          cierre: "Acuerdos de trabajo y diagnóstico inicial",
          unico: "Presentación de la situación, producto y criterios",
        },
        mision: "Mapa inicial de la unidad",
      },
      {
        etapa: "construccion_guiada",
        tituloSemana: "Construcción guiada de los aprendizajes",
        proposito: "Gestionar y construir los conocimientos necesarios para comprender el tema y avanzar hacia el producto.",
        evidenciaCentral: "Organizadores, prácticas guiadas y producciones parciales revisadas.",
        instrumentoSugerido: "Lista de cotejo formativa",
        porPos: {
          inicio: "Activación del contenido central",
          desarrollo: "Práctica guiada con ejemplos del contexto",
          cierre: "Consolidación del contenido trabajado",
          unico: "Construcción guiada del aprendizaje clave",
        },
        mision: "Taller de construcción del saber",
      },
      {
        etapa: "aplicacion_produccion",
        tituloSemana: "Aplicación, producción y comparación de aprendizajes",
        proposito: "Aplicar los aprendizajes en tareas reales o simuladas, producir piezas del producto y revisarlas con pares.",
        evidenciaCentral: "Producto parcial aplicado, coevaluación y mejora documentada.",
        instrumentoSugerido: "Rúbrica analítica",
        porPos: {
          inicio: "Aplicación del aprendizaje en una tarea comunicativa",
          desarrollo: "Producción colaborativa y revisión entre pares",
          cierre: "Mejora del producto con criterios compartidos",
          unico: "Aplicación del aprendizaje al producto",
        },
        mision: "Laboratorio de aplicación",
      },
      {
        etapa: "integracion_socializacion",
        tituloSemana: "Integración, socialización y producto final",
        proposito: "Integrar evidencias, mejorar el producto final, socializar aprendizajes y cerrar con metacognición.",
        evidenciaCentral: "Producto final socializado, reflexión metacognitiva y evidencias finales.",
        instrumentoSugerido: "Rúbrica sumativa y escala de valoración",
        porPos: {
          inicio: "Organización de evidencias del producto",
          desarrollo: "Ensayo, retroalimentación y mejora final",
          cierre: "Presentación, reflexión y cierre de la unidad",
          unico: "Integración y socialización del producto",
        },
        mision: "Galería del producto final",
      },
    ];
    const perfil = perfiles[Math.min(Math.max((fase?.numero || 1) - 1, 0), perfiles.length - 1)];
    const tituloDia = perfil.porPos[pos] || perfil.porPos.desarrollo;
    const pieza = pos === "cierre"
      ? `la versión revisada de ${productoNombre}`
      : pos === "inicio"
        ? `un borrador inicial sobre ${temaSemana}`
        : `una pieza de trabajo sobre ${temaSemana}`;
    return {
      tituloSemana: perfil.tituloSemana,
      tituloDia,
      mision: perfil.mision,
      pieza,
      etapa: perfil.etapa,
      posicion: pos,
      // Orden del día DENTRO de la fase: distingue el 1er del 2do día de
      // "desarrollo" para que la fase de integración progrese en vez de clonar.
      indiceEnFase,
      totalDias,
      proposito: perfil.proposito,
      evidenciaCentral: perfil.evidenciaCentral,
      instrumentoSugerido: perfil.instrumentoSugerido,
      cierre: pos === "cierre"
        ? `Guardan ${pieza} como evidencia final en el portafolio.`
        : `Guardan ${pieza} en el portafolio para retomarla en la próxima clase.`,
    };
  };

  const construirClaseBaseCurricular = ({ dia, fase, indiceEnFase, specActual, semanaGeneracion }) => {
    const indiceGlobal = Math.max((dia?.numeroGlobal || (globalOffset + indiceEnFase + 1)) - 1, 0);
    // G3b — estructura protagonista del día (avanza clase a clase). Se resuelve
    // ANTES que el foco del título para que ambos usen la MISMA estructura.
    const protagonista = resolverProtagonistaDia({ specActual, fase, indiceEnFase, indiceGlobal });
    const foco = resolverTopicoDia(dia, indiceEnFase, specActual, protagonista);
    const temaSemana = dia?.temaCurricular
      || specActual.temaTrabajoSemana
      || (specActual.temasSemana || []).filter(Boolean)[0]
      || specActual.temaOficial
      || tema;
    const vocabulario = tomarVentana(specActual.contenidosClaves?.vocabulario, indiceGlobal, 3);
    const funcionales = tomarVentana(specActual.contenidosClaves?.funcionales, indiceGlobal, 2);
    const indicadores = tomarIndicadoresBase(specActual, indiceGlobal);
    const codigosIndicadores = indicadores.map((ind) => ind.codigo).filter(Boolean);
    // Nombre CORTO en las actividades/intención/evidencias del día; el nombre
    // completo del producto se conserva en Datos Generales, Situación y Rúbrica.
    const productoNombre = nombreCortoProducto(
      specActual.productoFinalNombre || productoFinal
    ) || "el producto final";
    const faseNum = fase?.numero || 1;
    const perfilDia = obtenerPerfilDidacticoDia({
      fase,
      indiceEnFase,
      totalDias: fase?.dias?.length || 1,
      temaSemana,
      productoNombre,
    });

    const protagonistaPrevio = indiceEnFase > 0
      ? resolverProtagonistaDia({ specActual, fase, indiceEnFase: indiceEnFase - 1, indiceGlobal: indiceGlobal - 1 })
      : null;

    // G3d — arco semanal: el último día de cada semana calendario (en fases de
    // contenido, con semana de 3+ días en esta fase) INTEGRA en vez de sumar
    // contenido nuevo.
    const diasMismaSemana = (fase?.dias || []).filter((d) => d?.semana === dia?.semana).length;
    const esUltimoDeSemana = faseNum >= 2 && faseNum <= 3
      && diasMismaSemana >= 3
      && (indiceEnFase === (fase?.dias?.length || 1) - 1 || fase?.dias?.[indiceEnFase + 1]?.semana !== dia?.semana);

    const temaCorto = String(temaSemana).split(" · ")[0].trim();
    // Nombre CORTO para título, intención, evidencias y recursos: sin el bloque
    // largo de ejemplos que hacía ilegibles las fases 3-4.
    const estructuraDia = nombreCortoEstructuraLocal(protagonista.texto) || protagonista.texto;
    const piezaProducto = piezaDelDia({
      protagonista, perfilDia, temaCorto, esUltimoDeSemana, faseNum, indiceEnFase,
      producto: productoNombre,
      temaCentral: String(specActual.temaOficial || "").split(" · ")[0].trim(),
    });
    const recursosBase = [
      "Pizarra y marcadores",
      area === "Inglés" ? "Tarjetas de vocabulario" : "Cuaderno del estudiante",
      vocabulario.length ? `Banco de palabras: ${vocabulario.join(", ")}` : "",
      protagonista.tipo === "estructura" || protagonista.tipo === "reaplicacion"
        ? `Ejemplos modelo: ${estructuraDia}` : "",
    ].filter(Boolean);
    // R2 (cierre) — sujeto de las evidencias de conocimiento/desempeño. Cuando el
    // tema de la semana es LATERAL (distinto del tema central), la evidencia se
    // enmarca HACIA el producto, igual que ya hacen la pieza y las actividades;
    // así "Reconoce ideas sobre X" / "Aplica Y sobre X" no se quedan en el tema
    // suelto. Si NO es lateral, es el tema corto de siempre. No cambia la pieza
    // del producto (piezaProducto ya viene reorientado) ni la plantilla.
    const temaCentralEvid = String(specActual.temaOficial || "").split(" · ")[0].trim();
    const evidLateral = Boolean(productoNombre) && temaCentralEvid && esTemaLateral(temaCorto, temaCentralEvid);
    const temaEvidencia = evidLateral
      ? `${temaCentralEvid} (aporte a ${nombreCortoProducto(productoNombre)})`
      : temaCorto;
    const evidenciaInicio = construirEvidenciasBase({ foco, producto: productoNombre, momento: "Inicio", piezaProducto, temaCorto: temaEvidencia, estructura: estructuraDia });
    const evidenciaDesarrollo = construirEvidenciasBase({ foco, producto: productoNombre, momento: "Desarrollo", piezaProducto, temaCorto: temaEvidencia, estructura: estructuraDia });
    const evidenciaCierre = construirEvidenciasBase({ foco, producto: productoNombre, momento: "Cierre", piezaProducto, temaCorto: temaEvidencia, estructura: estructuraDia });

    const actividadesDesarrollo = estructurarActividadesVivas({
      actividades: construirActividadesDia({
      protagonista,
      perfilDia,
      temaSemana,
      productoNombre,
      vocabulario,
      funcionales,
      piezaProducto,
      indiceGlobal,
      faseNum,
      esUltimoDeSemana,
      // R2 — para reorientar el foco de las actividades al producto cuando el
      // tema de la semana es LATERAL (distinto del tema central de la unidad).
      temaCentral: String(specActual.temaOficial || "").split(" · ")[0].trim(),
      producto: productoNombre,
      }),
      momento: "Desarrollo",
      tema: temaCorto,
      foco: estructuraDia,
      producto: productoNombre,
      aporte: piezaProducto,
    });

    return {
      // Día GLOBAL (numeroGlobal) para que coincida con el "dia" que el prompt
      // pasa a la IA (startDia + i) y con el matching de fase en el validador.
      dia: dia?.numeroGlobal || dia?.dia || (globalOffset + indiceEnFase + 1),
      fase: fase?.numero || null,
      nombreFase: fase?.nombre || "",
      secuenciaPedagogica: {
        tipo: "unidad_aprendizaje",
        faseNumero: fase?.numero || null,
        faseNombre: fase?.nombre || "",
        etapa: perfilDia.etapa,
        posicionEnFase: perfilDia.posicion,
        proposito: perfilDia.proposito,
        productoParcial: piezaProducto,
        evidenciaCentral: perfilDia.evidenciaCentral,
        instrumentoSugerido: perfilDia.instrumentoSugerido,
      },
      // El título de semana es SOLO la frase descriptiva ("Exploración y
      // descripción de..."). El número de semana lo pone la banda calendario
      // (SEMANA N) al renderizar; incluirlo aquí producía "SEMANA 2: 'Semana 1:
      // …'" — número duplicado y, peor, desincronizado (dia.semana era relativo
      // a la fase y arrancaba en 1, contradiciendo la banda calendario).
      tituloSemana: recortar(perfilDia.tituloSemana, 70),
      // El título va en encabezado de tabla estrecho: se ABREVIA de forma limpia
      // (no con "…"). En días de integración el foco combina dos estructuras
      // (A · B · vocabulario…); se muestra solo la primera + "(integración)" para
      // que quepa sin cortar a media palabra como pasaba en Semana 4.
      titulo: (() => {
        const focoCorto = String(foco).split(" · ")[0].trim();
        // Fase final: los días de DESARROLLO progresan con su micro-momento (no
        // se clonan); el cierre y el último día de semana conservan el título de
        // integración/socialización, que ya es distinto por sí mismo.
        if (faseNum >= 4 && perfilDia.posicion === "desarrollo") {
          const paso = INTEGRACION_DESARROLLO_PASOS[
            Math.max(0, (perfilDia.indiceEnFase || 1) - 1) % INTEGRACION_DESARROLLO_PASOS.length
          ];
          return paso.rotulo;
        }
        if (esUltimoDeSemana || faseNum >= 4) {
          return `Integración de la semana: ${focoCorto} (integración)`;
        }
        const completo = `${perfilDia.tituloDia}: ${focoCorto}`;
        return completo.length <= 96 ? completo : `${perfilDia.tituloDia}: ${focoCorto}`;
      })(),
      // G3b — el encabezado del día muestra SU protagonista con la etiqueta
      // correcta (Estructura gramatical / Expresión / Integración), no la
      // primera estructura de la semana repetida en bloque.
      focoLinguistico: recortar(
        protagonista.etiqueta === "Estructura gramatical"
          ? estructuraDia
          : `${protagonista.etiqueta}: ${estructuraDia}`,
        140
      ),
      estrategiasDia: [estrategia, "práctica guiada", "socialización"].filter(Boolean).join(" · "),
      // La intención pedagógica es la banda de párrafo del día (documento modelo
      // del dueño): completa, sin truncar. El corte a 230 producía "…" en el PDF.
      intencionPedagogica: (faseNum >= 4 && perfilDia.posicion === "desarrollo")
        ? INTEGRACION_DESARROLLO_PASOS[
            Math.max(0, (perfilDia.indiceEnFase || 1) - 1) % INTEGRACION_DESARROLLO_PASOS.length
          ].intencion({ productoNombre, piezaProducto })
        : esUltimoDeSemana
          ? `Desde el inicio hasta el final de la clase, los estudiantes integran lo trabajado en la semana sobre ${temaCorto} y construyen ${piezaProducto} para ${productoNombre}.`
          : `Desde el inicio hasta el final de la clase, los estudiantes trabajan ${estructuraDia} aplicado a ${temaCorto}, con práctica guiada y producción propia, aportando ${piezaProducto} a ${productoNombre}.`,
      saludoInicial: area === "Inglés"
        ? "Good morning. Today we will use English to connect the class topic with our final product."
        : "Buenos días. Hoy conectaremos el tema de la clase con el producto final de la unidad.",
      // Retroalimentación ESPECÍFICA: nombra lo que se trabajó la clase
      // anterior (documento modelo: "What adverbs of frequency do you remember?")
      // Retroalimentación y enganche son texto de párrafo de celda (como en el
      // documento modelo): completos, sin truncar. El corte producía "…con
      // ejemplos…" y "…Presente simple para… y…" en las semanas de integración.
      retroalimentacionPrevia: protagonistaPrevio?.texto
        ? `Retroalimentación de la clase anterior: recuerdan ${nombreCortoEstructuraLocal(protagonistaPrevio.texto)} con ejemplos propios antes de avanzar.`
        : "Recuperan brevemente lo trabajado en la clase anterior y aclaran una duda frecuente antes de avanzar.",
      saberesPrevios: `Recuperación de saberes previos sobre ${temaSemana} mediante preguntas orales y ejemplos cercanos.`,
      actividadEnganche: `Observan una situación breve, imagen o ejemplo relacionado con ${foco} y predicen qué aprenderán.`,
      aporteProducto: recortar(
        piezaProducto.toLowerCase().includes(String(productoNombre).toLowerCase())
          ? piezaProducto
          : `${piezaProducto} para ${productoNombre}`,
        120
      ),
      actividadCLT: {
        nombre: recortar(`${perfilDia.mision}: ${piezaProducto}`, 70),
        mecanica: recortar(`Trabajo en parejas o equipos: comprenden el foco, elaboran ${piezaProducto}, la revisan con criterios y la socializan.`, 170),
      },
      indicadoresTrabajados: codigosIndicadores,
      momentos: [
        {
          nombre: "Inicio",
          tiempo: dia?.momentos?.[0]?.tiempo || "10 min",
          actividades: [],
          evidencias: evidenciaInicio,
          recursos: recursosBase,
          metacognicion: metacogDia("inicio", indiceGlobal),
        },
        {
          nombre: "Desarrollo",
          tiempo: dia?.momentos?.[1]?.tiempo || "30 min",
          actividades: actividadesDesarrollo,
          evidencias: evidenciaDesarrollo,
          recursos: [...recursosBase, "Guía breve de trabajo", "Instrumento de observación"],
          metacognicion: metacogDia("desarrollo", indiceGlobal),
        },
        {
          nombre: "Cierre",
          tiempo: dia?.momentos?.[2]?.tiempo || "5 min",
          actividades: estructurarActividadesVivas({
            actividades: [
            `Comparten una evidencia o aprendizaje logrado sobre ${estructuraDia}.`,
            `Registran una mejora concreta para la próxima clase o para ${productoNombre}.`,
            `Guardan ${piezaProducto} en el portafolio para retomarla o mejorarla en la próxima clase.`,
            "Completan un ticket de salida con una idea aprendida y una pregunta pendiente.",
            ],
            momento: "Cierre",
            tema: temaCorto,
            foco: estructuraDia,
            producto: productoNombre,
            aporte: piezaProducto,
          }),
          evidencias: evidenciaCierre,
          recursos: [...recursosBase, "Ticket de salida"],
          metacognicion: metacogDia("cierre", indiceGlobal),
        },
      ],
      _origenComposicion: "base_curricular",
    };
  };

  const construirWeekPlanBaseCurricular = ({ fase, specActual, semanaGeneracion, motivo }) => {
    const motivoLimpio = String(motivo || "").replace(/\s+/g, " ").trim();
    advertenciasIA.push(
      `Semana ${semanaGeneracion}, fase ${fase.numero}: la IA no completó esta parte; DocenteOS entregó una base curricular editable desde la malla oficial. ${motivoLimpio ? `Detalle: ${motivoLimpio.slice(0, 180)}` : ""}`.trim()
    );
    fasesBaseCurricular.push({
      semana: semanaGeneracion,
      fase: fase.numero,
      nombre: fase.nombre || "",
      motivo: motivoLimpio.slice(0, 300),
      contingenciaSinIA: modoContingenciaSinIA,
    });
    // A5: registro propio de la caída (no bloquea la generación).
    void logCaidaBaseCurricular({
      semana: semanaGeneracion,
      fase: fase.numero,
      motivo: motivoLimpio,
      contingenciaSinIA: modoContingenciaSinIA,
      cupo: contexto.cupoGeneracion,
    });
    const clasesBase = fase.dias.map((dia, i) => construirClaseBaseCurricular({
      dia,
      fase,
      indiceEnFase: i,
      specActual,
      semanaGeneracion,
    }));
    return {
      outputSchemaVersion: "1.3",
      semana: semanaGeneracion,
      clases: clasesBase,
      adaptacionesSemana: {
        acceso: "Presentar instrucciones por escrito y de forma oral, con apoyos visuales y ejemplos modelo disponibles durante la actividad.",
        metodologicas: "Dividir la tarea en pasos breves, verificar comprensión antes del trabajo autónomo y permitir apoyo de pares.",
        evaluacion: "Valorar el mismo indicador con evidencias orales, escritas o visuales según la necesidad del estudiante.",
      },
      observacionesSemana: "Observar si los estudiantes aplican correctamente las estructuras y el vocabulario trabajados durante las interacciones; anotar qué elementos necesitan refuerzo en la próxima sesión.",
      productoFinalNombre: specActual.productoFinalNombre || productoFinal || "",
      _origenComposicion: "base_curricular",
    };
  };

  const modelosUnidad = [];
  for (const fase of fases) {
    const numClases = fase.dias.length;
    const semanasFase = [...new Set(fase.dias.map((d) => d.semana).filter(Boolean))];
    const temasFase = _temasDeSemanas(rutaCurricular, semanasFase);
    const semanaGeneracion = rutaPlanMaestro ? fase.numero : (semanasFase[0] || fase.numero);
    // «Regenerar esta fase»: las demás se copian de la unidad guardada (sin IA) y alimentan
    // la memoria, para que la fase regenerada no repita lo que ya hacen las otras.
    if (contexto.regeneracion && String(fase.numero) !== String(contexto.regeneracion.soloFase)) {
      const previa = (contexto.regeneracion.fasesPrevias || []).find((f) => String(f?.numero) === String(fase.numero));
      if (!previa || (previa.dias || []).length !== numClases) {
        throw new Error(`No se puede regenerar: la fase ${fase.numero} guardada no coincide con la estructura de la unidad.`);
      }
      const diasNuevos = fase.dias.map((d, i) => ({ ...d, ...previa.dias[i] }));
      Object.assign(fase, previa, { dias: diasNuevos });
      memoriaAcumulada.push(...diasNuevos.map((d, i) => ({
        semana: semanaGeneracion,
        dia: d.numeroGlobal || i + 1,
        aporteProducto: d.aporteProducto || "",
        actividadCLT: d.actividadCLT || null,
        momentos: d.momentos || [],
      })));
      globalOffset += numClases;
      continue;
    }
    const temaTrabajoSemana = obtenerTemaSemana(Number(semanaGeneracion || 1), rutaCurricular?.distribucion)
      || temasFase[0]
      || tema;
    const contenidosFase = temaTrabajoSemana && contenidosRuta?.porTema?.get(temaTrabajoSemana)
      ? contenidosRuta.porTema.get(temaTrabajoSemana)
      : temasFase.length && contenidosRuta?.porTema
        ? _unirContenidosTema(temasFase.map((t) => contenidosRuta.porTema.get(t)).filter(Boolean))
        : mallaContenidos;
    const tituloFaseCurricular = temaTrabajoSemana || (temasFase.length ? temasFase.join(" · ") : tema);
    const temasTrabajoFase = temaTrabajoSemana
      ? [temaTrabajoSemana]
      : temasFase;
    const specFase = buildEspecificacionCurricular({
      mallaPayload,
      titulo: tituloFaseCurricular,
      allInds,
      allComps,
      mallaContenidos: contenidosFase,
      area,
      grado,
      producto: productoFinal,
      contextoComunitario: contexto.contextoComunitario || "",
    });
    specFase.rutaCurricular = rutaCurricular;
    specFase.cupoGeneracion = contexto.cupoGeneracion || null;
    specFase.temaTrabajoSemana = temaTrabajoSemana;
    specFase.temasSemana = temasTrabajoFase;
    specFase.temasActivos = rutaCurricular?.temas || temasFase;
    specFase.productoFinalNombre = productoFinalNombreActual;
    if (contexto.productoPropio) specFase.productoFinalNombre = contexto.productoPropio;
    specFase.indicadoresTrabajadosAntes = Array.isArray(contexto.indicadoresTrabajadosAntes) ? contexto.indicadoresTrabajadosAntes : [];
    specFase.indicadoresDebiles = Array.isArray(contexto.indicadoresDebiles) ? contexto.indicadoresDebiles : [];
    const contratoFase = rutaPlanMaestro?.contratos?.[fase.numero - 1] || null;
    if (contratoFase) {
      // Contrato de la fase: la IA solo puede usar los indicadores de la fase
      // y no hay secuencia base de plantilla que enriquecer.
      const permitidos = new Set(contratoFase.indicadores.map((ind) => ind.id));
      // Estructuras gramaticales de la malla del grado: la ampliación de
      // DocenteOS no puede traer otras (auditoría 2026-11-02).
      const gramaticaGrado = [
        ...(mallaPayload?.contenidosPorTema || []).flatMap((t) => t?.conceptos?.gramatica || t?.conceptos?.["gramática"] || t?.gramatica || []),
        ...(Array.isArray(mallaPayload?.gramatica) ? mallaPayload.gramatica : []),
      ];
      // Modelos de las fases anteriores: ninguno se repite (revisor de g49).
      specFase.contratoFase = { ...contratoFase, estructurasGrado: estructurasDeMalla(gramaticaGrado), modelosPrevios: modelosUnidad.slice() };
      specFase.situacionTexto = rutaPlanMaestro.situacionTexto;
      specFase.temaTrabajoSemana = "";
      specFase.indicadoresTrabajo = (allInds || []).filter((ind) => permitidos.has(ind.id || ind.codigoOficial));
      specFase.indicadoresTrabajadosAntes = [];
      specFase.indicadoresDebiles = [];
      specFase.secuenciaBase = [];
    } else {
      specFase.secuenciaBase = fase.dias.map((dia, i) => construirClaseBaseCurricular({
        dia,
        fase,
        indiceEnFase: i,
        specActual: specFase,
        semanaGeneracion,
      }));
    }

    // Progreso narrado para el docente: fase pedagógica, semana calendario y
    // tópico real por día según la malla/contenidos oficiales ya seleccionados.
    const progressWrapper = onProgress && contratoFase
      ? (startDia, endDia) => {
          const globalStart = globalOffset + startDia;
          const globalEnd   = globalOffset + endDia;
          const rango = globalStart === globalEnd ? `la clase ${globalStart}` : `las clases ${globalStart} a ${globalEnd}`;
          onProgress(
            `✍️ Fase ${fase.numero} de ${fases.length}: ${fase.nombre} — escribiendo ${rango} de ${totalClases} · entrega: ${contratoFase.entrega.texto}`
          );
        }
      : onProgress
      ? (startDia, endDia) => {
          const globalStart = globalOffset + startDia;
          const globalEnd   = globalOffset + endDia;
          const rango = globalStart === globalEnd
            ? `la clase ${globalStart}`
            : `las clases ${globalStart} y ${globalEnd}`;
          const diasLote = fase.dias.slice(startDia - 1, endDia);
          const semanasLote = [...new Set(diasLote.map((d) => d.semana).filter(Boolean))];
          const semanaTxt = semanasLote.length === 1
            ? `Semana ${semanasLote[0]} de ${numSemanas}`
            : `Semanas ${semanasLote.join(" y ")} de ${numSemanas}`;
          const topicos = diasLote.map((dia, idx) => {
            const idxEnFase = startDia - 1 + idx;
            const idxGlobal = Math.max((dia?.numeroGlobal || (globalOffset + idxEnFase + 1)) - 1, 0);
            const prot = resolverProtagonistaDia({ specActual: specFase, fase, indiceEnFase: idxEnFase, indiceGlobal: idxGlobal });
            const etiquetaDia = [
              `Día ${dia.numeroGlobal || globalStart + idx}`,
              dia.diaCalendario ? dia.diaCalendario : "",
            ].filter(Boolean).join(" · ");
            return `${etiquetaDia}: ${resolverTopicoDia(dia, idxEnFase, specFase, prot)}`;
          });
          onProgress(
            `✍️ ${semanaTxt} · Fase ${fase.numero}: ${fase.nombre} — escribiendo ${rango} de ${totalClases} · ${topicos.join(" | ")}`
          );
        }
      : null;

    let weekPlan;
    if (contratoFase) {
      // Reintento POR FASE: los lotes ya aceptados quedan en caché, así que el
      // segundo intento solo rehace el lote rechazado, con el motivo a la vista.
      // Si la fase no sale, se detiene con error visible y registro en aiLogs:
      // nunca base curricular ni plantilla en esta ruta.
      const INTENTOS_POR_FASE = 2;
      const memoriaAntesDeFase = memoriaAcumulada.length;
      for (let intento = 1; !weekPlan; intento++) {
        // Al reintentar, las clases del intento fallido se recuperan de caché: si siguieran
        // en la memoria, cada una se compararía consigo misma y parecería repetida.
        memoriaAcumulada.length = memoriaAntesDeFase;
        try {
          weekPlan = await generateWeekPlan(
            specFase, semanaGeneracion, durMin, numClases, fases.length,
            memoriaAcumulada, progressWrapper,
          );
        } catch (err) {
          // Etapa E: sin cupo válido no se genera (error visible, sin plantilla)
          if (err?.cupoInvalido) throw err;
          const motivo = err?.message || String(err || "");
          const creditos = esErrorCreditosAgotados(err);
          if (!creditos && intento < INTENTOS_POR_FASE) {
            specFase.correccionPrevia = motivo;
            onProgress?.(`🔁 Fase ${fase.numero} (${fase.nombre}): el validador rechazó un lote; DocenteOS lo reintenta con la corrección.`);
            continue;
          }
          await logFaseRedaccionFallida({ fase: fase.numero, nombre: fase.nombre, motivo, creditosAgotados: creditos, cupo: contexto.cupoGeneracion });
          const errorFase = new Error(
            `La IA no pudo redactar la fase ${fase.numero} «${fase.nombre}» (${intento} intento${intento > 1 ? "s" : ""}). ` +
            `DocenteOS no la rellena con plantilla. Las fases ya redactadas quedan guardadas en este navegador: vuelve a generar para reintentar solo lo que falta. ` +
            `Detalle: ${motivo.slice(0, 300)}`,
            { cause: err },
          );
          // La reanudación automática (reanudacionGeneracion.js) solo reintenta
          // fallos que pueden ser pasajeros; con créditos agotados no sirve.
          errorFase.reanudable = !creditos;
          errorFase.faseFallida = fase.numero;
          throw errorFase;
        }
      }
    } else if (modoContingenciaSinIA) {
      onProgress?.(
        `🧩 Semana ${semanaGeneracion}: modo curricular sin IA activo; construyendo la fase desde la malla oficial sin consumir créditos.`
      );
      weekPlan = construirWeekPlanBaseCurricular({
        fase,
        specActual: specFase,
        semanaGeneracion,
        motivo: "Modo curricular sin IA activado después de detectar créditos agotados.",
      });
    } else {
      try {
        weekPlan = await generateWeekPlan(
          specFase, semanaGeneracion, durMin, numClases, numSemanas,
          memoriaAcumulada, progressWrapper,
        );
      } catch (err) {
        if (err?.cupoInvalido) throw err;
        if (esErrorCreditosAgotados(err)) modoContingenciaSinIA = true;
        console.warn(`[UnidadIA] Fase ${fase.numero} semana ${semanaGeneracion}: usando base curricular por fallo IA.`, err);
        onProgress?.(
          modoContingenciaSinIA
            ? `🧩 Semana ${semanaGeneracion}: créditos agotados; DocenteOS continúa desde la malla oficial y no hará más llamadas de IA en esta unidad.`
            : `🧩 Semana ${semanaGeneracion}: la IA no completó esta fase; DocenteOS arma una base curricular desde la malla oficial para no dejarte sin planificación.`
        );
        weekPlan = construirWeekPlanBaseCurricular({
          fase,
          specActual: specFase,
          semanaGeneracion,
          motivo: err?.message || String(err || ""),
        });
      }
    }
    productoFinalNombreActual = specFase.productoFinalNombre || weekPlan.productoFinalNombre || productoFinalNombreActual;

    // Origen de la fase y de sus clases, GUARDADO en la unidad (antes solo vivía en
    // _origenComposicion, que se perdía al guardar): la vista y Modo Aula lo muestran.
    const origenTipo = weekPlan._origenComposicion === "base_curricular" ? "base_curricular" : "ia";
    const entradaBase = origenTipo === "base_curricular"
      ? fasesBaseCurricular.find((b) => String(b.fase) === String(fase.numero) && String(b.semana) === String(semanaGeneracion))
      : null;
    fase.origen = {
      tipo: origenTipo,
      generadaEn: new Date().toISOString(),
      ...(entradaBase ? { motivo: entradaBase.motivo || "" } : {}),
    };

    weekPlan.clases.slice(0, numClases).forEach((aiClase, i) => {
      const dia = fase.dias[i];
      dia.origen = origenTipo;
      if (!dia) {
        throw new Error(`R3: clase IA ${i + 1} de la semana ${fase.numero} sin día calendario correspondiente`);
      }
      // Los motivos nombran la clase por su posición en el lote; aquí se
      // nombra por su número en la unidad.
      (Array.isArray(aiClase.avisosRedaccion) ? aiClase.avisosRedaccion : []).forEach((motivo) => {
        avisosRedaccionIA.push(`Clase ${dia.numeroGlobal || i + 1}: ${String(motivo).replace(/\bclase \d+\s*(—\s*)?/i, "")}`);
      });
      const anclaSecuencia = specFase.secuenciaBase?.[i] || null;

      // Título e intención pedagógica: SOLO del contrato validado de la IA
      fase.tituloSemana = fase.tituloSemana || String(aiClase.tituloSemana || "").trim();
      dia.titulo = String(aiClase.titulo || "").trim();
      dia.tituloIA = dia.titulo;
      dia.tituloSemana = String(aiClase.tituloSemana || fase.tituloSemana || "").trim();
      dia.focoLinguistico = String(aiClase.focoLinguistico || "").trim();
      dia.estrategiasDia = String(aiClase.estrategiasDia || "").trim();
      dia.intencionPedagogica = String(aiClase.intencionPedagogica || "").trim();
      // 3A/3B — aporte concreto al producto y técnica metodológica del día
      const aporteResuelto = asegurarAporteProductoUnico({
        aporte: aiClase.aporteProducto,
        faseNumero: fase.numero,
        foco: aiClase.focoLinguistico,
        claseNumero: dia.numeroGlobal || i + 1,
        usados: aportesProductoUsados,
      });
      dia.aporteProducto = aporteResuelto.texto;
      if (aporteResuelto.ajustado) {
        advertenciasIA.push(
          `Clase ${dia.numeroGlobal || i + 1}: se diferenció una etapa repetida del producto como “${aporteResuelto.texto}”.`
        );
      }
      dia.actividadCLT = aiClase.actividadCLT
        ? {
            nombre: String(aiClase.actividadCLT.nombre || "").trim(),
            mecanica: String(aiClase.actividadCLT.mecanica || "").trim(),
          }
        : null;
      // Fase 1 (textos modelo): mini-diálogo/texto modelo real que la IA escribe
      // por clase (solo idiomas). Se sanea a {tipo, titulo, lineas[]}.
      dia.textoModelo = sanearTextoModelo(aiClase.textoModelo);
      if (contratoFase) {
        // Etapa 5 — lo que la clase declara ante el contrato de su fase. La
        // ampliación es de DocenteOS (capa separada; nunca va a curricularContent).
        const textos = (v) => (Array.isArray(v) ? v.map((x) => String(x || "").trim()).filter(Boolean) : []);
        fase.tituloSemana = fase.nombre;
        dia.tituloSemana = fase.nombre;
        dia.seccionesProducto = seccionesDeClase(aiClase.seccionesProducto, contratoFase.secciones);
        dia.semillaUsada = textos(aiClase.semillaUsada);
        dia.ampliacion = (Array.isArray(aiClase.ampliacion) ? aiClase.ampliacion : [])
          .map((a) => ({
            texto: String(a?.texto || "").trim(),
            tipo: String(a?.tipo || "").trim(),
            seccion: String(a?.seccion || "").trim(),
            origen: "DocenteOS",
          }))
          .filter((a) => a.texto);
        dia.entregaFase = String(aiClase.entregaFase || "").trim();
        const filaMapa = contratoFase.mapaClases?.[i];
        if (filaMapa) {
          dia.tareasMapa = filaMapa.tareas.map((t) => ({ clave: t.clave, minutos: t.minutos, secciones: t.secciones || [] }));
          dia.focoLinguistico = focoDeFila(filaMapa, contratoFase.filasUnidad || []) || dia.focoLinguistico;
          // La bienvenida fuera de la clase 1 y de su sección la quita el código si quedan al menos 2 líneas (revisor de g49).
          const bienvenida = bienvenidaFueraDeLugar(dia, filaMapa);
          const sinBienvenida = bienvenida ? (dia.textoModelo?.lineas || []).filter((l) => !/\bwelcome to\b/i.test(String(l))) : null;
          if (sinBienvenida && sinBienvenida.length >= 2) {
            dia.textoModelo = { ...dia.textoModelo, lineas: sinBienvenida };
            if (/\bwelcome to\b/i.test(String(dia.textoModelo.titulo || ""))) dia.textoModelo.titulo = tituloSinBienvenida(dia.textoModelo.titulo);
            avisosRedaccionIA.push(`Clase ${filaMapa.clase}: ℹ código: se quitó la bienvenida del texto modelo («${String(bienvenida).slice(0, 50)}»)`);
          }
          // Las líneas que repiten el modelo de otra clase las quita el código si quedan al menos 2 (revisor de g56b: C11 = C9).
          for (let vuelta = 0; vuelta < 6 && dia.textoModelo?.lineas?.length; vuelta += 1) {
            const repetido = modeloRepetido(dia, modelosUnidad);
            if (!repetido) break;
            const restantes = dia.textoModelo.lineas.filter((l) => !String(l).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").includes(repetido.linea));
            if (restantes.length < 2 || restantes.length === dia.textoModelo.lineas.length) break;
            dia.textoModelo = { ...dia.textoModelo, lineas: restantes };
            avisosRedaccionIA.push(`Clase ${filaMapa.clase}: ℹ código: se quitó del texto modelo una línea que repetía la clase ${repetido.clase} («${repetido.linea.slice(0, 50)}»)`);
          }
          modelosUnidad.push({ clase: filaMapa.clase, lineas: dia.textoModelo?.lineas || [] });
          dia.tareaIdsDesarrollo = Array.isArray(aiClase.tareaIdsDesarrollo) ? aiClase.tareaIdsDesarrollo : [];
          dia.seccionPrincipalMapa = seccionPrincipal(filaMapa);
          // Las secundarias las escribe el código, dentro de su fase (revisor de g57); la IA solo redactó la principal.
          if (!aiClase.secuenciaAplicada) {
            const anadidas = conSecundariasDelCodigo(dia, filaMapa, contratoFase.secciones || []);
            if (!Array.isArray(dia.tareaIdsDesarrollo)) dia.tareaIdsDesarrollo = [];
            if (anadidas.length) avisosRedaccionIA.push(`Clase ${filaMapa.clase}: ℹ código: actividades de las secciones secundarias: ${anadidas.map((x) => `«${x}»`).join(", ")}`);
          }
          dia.minutosSecuencia = Array.isArray(aiClase.minutosSecuencia) ? aiClase.minutosSecuencia : null;
          dia.fasesPorActividad = fasesDeActividades(filaMapa, dia.tareaIdsDesarrollo);
          // Lo fijo de la evaluación y los recursos humanos sale de la fila, no de la IA.
          // Se aplica al final: la fusión con la respuesta de la IA escribe los recursos después.
          const alcance = alcanceDeSituacion(contexto.planMaestro?.situacion) || null;
          if (necesitaLugares(filaMapa)) dia.ampliacion = ampliacionSinLugares(dia.ampliacion);
          dia.fijoDelMapa = { nombreModelo: alcance?.nombreModelo || NOMBRE_MODELO_POR_SEMILLA[semillaVigente(contexto.planMaestro?.situacion)] || NOMBRE_MODELO_GENERAL, segundaClase: filaMapa.clase === 2, reemplazos: alcance?.reemplazos || [], tituloTarea: tituloDeClase(filaMapa, rutaPlanMaestro?.plan?.producto || ""), titulosTareas: titulosDeTareas(filaMapa, rutaPlanMaestro?.plan?.producto || ""), modeloFicticio: necesitaLugares(filaMapa), evaluacion: evaluacionDeFila(filaMapa), humanos: humanosDeFila(filaMapa, alcance, muestraDeAudiencia(contexto.planMaestro?.situacion?.audiencia), contexto.planMaestro?.situacion?.audiencia), didacticos: didacticosDeFila(filaMapa), primeraClase: filaMapa.clase === 1 };
        }
      }
      dia.secuenciaPedagogica = anclaSecuencia?.secuenciaPedagogica || {
        tipo: "unidad_aprendizaje",
        faseNumero: fase.numero,
        faseNombre: fase.nombre,
      };
      dia.productoParcial = dia.secuenciaPedagogica.productoParcial || dia.aporteProducto;
      dia.evidenciaCentral = dia.secuenciaPedagogica.evidenciaCentral || "";
      dia.instrumentoSugeridoSecuencia = dia.secuenciaPedagogica.instrumentoSugerido || "";
      dia.indicadoresTrabajados = Array.isArray(aiClase.indicadoresTrabajados)
        ? aiClase.indicadoresTrabajados
        : [];
      const codigosDia = new Set(dia.indicadoresTrabajados.map((indicador) =>
        String(indicador?.codigoOficial || indicador?.codigo || indicador?.id || indicador || "").trim()
      ).filter(Boolean));
      const relacionesDia = (
        specFase.arquitecturaCurricular?.evaluacion?.relacionesMalla
        || specFase.arquitecturaCurricular?.evaluacion?.relacionesCriterioIndicador || []
      ).filter((relacion) => codigosDia.has(String(relacion?.indicadorId || "").trim()));

      // MERGE: la estructura base (generarDia) aporta SOLO forma (momentos,
      // tiempos, calendario). TODO el contenido semántico del momento viene
      // del contrato de la IA: actividades, evidencias, metacognición y
      // recursos didácticos. La evaluación es determinística (TABLA_EVALUACION)
      // y no se toca. Si falta cualquier campo del contrato, se DETIENE:
      // dejar contenido de plantilla sería degradar a genérico en silencio.
      aiClase.momentos.slice(0, 3).forEach((aiMom, mi) => {
        const orig = dia.momentos?.[mi];
        if (!orig) {
          throw new Error(`R3: semana ${fase.numero}, clase ${dia.dia || i + 1} — momento ${mi + 1} inexistente en la estructura base`);
        }
        const esInicio = mi === 0;
        const etiqueta = `semana ${fase.numero}, clase ${dia.dia || i + 1}, "${orig.nombre || `momento ${mi + 1}`}"`;
        const listaOk = (v) => Array.isArray(v) && v.filter((x) => String(x || "").trim()).length > 0;
        // Evidencias DESAGREGADAS {conocimientos/desempeno/producto} — al
        // menos una clave con contenido (contrato v1.3)
        const evidenciasOk = (ev) => ev && typeof ev === "object" && !Array.isArray(ev)
          && ["conocimientos", "desempeno", "producto"].some((k) => listaOk(ev[k]));
        if (!esInicio && !listaOk(aiMom.actividades)) throw new Error(`R3: ${etiqueta} — la IA no aportó actividades (plantillas vetadas como respaldo)`);
        if (!evidenciasOk(aiMom.evidencias)) throw new Error(`R3: ${etiqueta} — la IA no aportó evidencias desagregadas (plantillas vetadas como respaldo)`);
        if (!listaOk(aiMom.metacognicion)) throw new Error(`R3: ${etiqueta} — la IA no aportó metacognición (plantillas vetadas como respaldo)`);
        if (!listaOk(aiMom.recursos)) throw new Error(`R3: ${etiqueta} — la IA no aportó recursos (plantillas vetadas como respaldo)`);

        // Inicio canónico: 5 posiciones fijas armadas en código con el
        // contenido del contrato (saludo, retroalimentación de la clase
        // anterior, saberes previos, enganche, intención pedagógica).
        orig.actividades = esInicio ? construirInicioCanonico(aiClase) : aiMom.actividades;
        const prefijoMomento = idSeguroTraza(
          `S${fase.numero}`,
          `C${dia.numeroGlobal || dia.numero || i + 1}`,
          `M${mi + 1}`,
        );
        orig.actividadesDetalle = orig.actividades.map((actividad, ai) => ({
          id: idSeguroTraza(prefijoMomento, `A${ai + 1}`),
          texto: String(actividad || "").trim(),
          tipo: "actividad",
        }));
        if (aiMom.tiempo) orig.tiempo = aiMom.tiempo;
        // Clave de comparación laxa (sin acentos/signos/mayúsculas) para detectar
        // cuándo un "producto" repite textualmente un "desempeño".
        const _clave = (t) => String(t).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
        const _desempeno = (aiMom.evidencias?.desempeno || []).map(sinRotuloAvance).filter(Boolean);
        const _clavesDesempeno = new Set(_desempeno.map(_clave));
        // Producto = SOLO entregables tangibles: se eliminan los ítems que
        // repiten un desempeño (p. ej. "Participación en la discusión" colada
        // como producto). El desempeño observable va solo en su columna; si no
        // hay producto real, la lista queda vacía (válido). Se calcula ANTES del
        // render para que el de-dup afecte TAMBIÉN al texto del PDF, no solo la
        // trazabilidad interna.
        // Sin repetidas por texto normalizado, dentro de cada lista y entre listas (revisión g44: C4, C8, C10).
        const _vistas = new Set();
        const _unicas = (lista) => lista.filter((e) => { const k = _clave(e); if (!k || _vistas.has(k)) return false; _vistas.add(k); return true; });
        const evidenciasPorTipo = {
          conocimientos: (aiMom.evidencias?.conocimientos || []).map(sinRotuloAvance).filter(Boolean),
          desempeno: _desempeno,
          producto: (aiMom.evidencias?.producto || []).map(sinRotuloAvance).filter(Boolean)
            .filter((e) => !_clavesDesempeno.has(_clave(e))),
        };
        ["conocimientos", "desempeno", "producto"].forEach((k) => { evidenciasPorTipo[k] = _unicas(evidenciasPorTipo[k]); });
        // R4 — 2º EJE de las evidencias: la FUNCIÓN evaluativa (de proceso / de
        // componente / final), ortogonal a su NATURALEZA (conocimiento/desempeño/
        // producto). Guía Paso 2.1.4 + Referente págs. 14-15. Se DERIVA del momento
        // y la fase (no se inventa): Inicio = evidencia de PROCESO (diagnóstico/
        // activación formativa); Desarrollo = evidencia de COMPONENTE (pieza que
        // aporta una sección del producto); Cierre de la fase FINAL = evidencia
        // FINAL (valoración del producto terminado); cualquier otro cierre = de
        // PROCESO (reflexión formativa intermedia). Coincide con la lógica ya
        // existente (resolverEvaluacionMomento: diagnóstica→formativa→sumativa).
        // Se imprime como etiqueta sutil DENTRO de la misma celda, igual que las
        // etiquetas de naturaleza: NO añade columnas ni toca la plantilla.
        // «final» va donde está la valoración SUMATIVA del producto (el
        // Desarrollo de la clase de valoración, TABLA_EVALUACION). Antes iba en
        // el Cierre de toda la última fase, que es formativo (prueba
        // «Alimentación», 2026-11-03, aprobado por César).
        const esCierre = mi === 2;
        const esValoracionFinal = !esInicio && !esCierre && orig.evaluacion?.tipo === "Sumativa";
        const funcionEvidencia = esInicio || esCierre
          ? "de proceso"
          : esValoracionFinal ? "final" : "de componente";
        // Render desagregado DENTRO de la celda Evidencias existente
        // (contenido, no columnas nuevas): **Conocimientos:** / **Desempeño:**
        // / **Producto:** con numeración — como el documento modelo. Usa las
        // listas YA de-duplicadas (evidenciasPorTipo), no las crudas de la IA.
        // La etiqueta de FUNCIÓN (R4) acompaña a la de naturaleza en la misma línea.
        orig.evidencias = [
          ["conocimientos", "Conocimientos"],
          ["desempeno", "Desempeño"],
          ["producto", "Producto"],
        ].map(([clave, etiquetaEv]) => {
          const items = evidenciasPorTipo[clave] || [];
          return items.length
            ? `**${etiquetaEv}** (${funcionEvidencia}):\n${items.map((e, n) => `${n + 1}. ${e}`).join("\n")}`
            : "";
        }).filter(Boolean).join("\n");
        const evidenciasConId = Object.entries(evidenciasPorTipo).flatMap(([tipo, evidencias]) =>
          evidencias.map((texto, ei) => ({
            id: idSeguroTraza(prefijoMomento, `E-${tipo}-${ei + 1}`),
            tipo,
            texto,
          }))
        );
        const trazabilidad = evidenciasConId.map((evidencia) => {
          const actividad = seleccionarActividadParaEvidencia(evidencia.texto, orig.actividadesDetalle);
          const relacion = seleccionarRelacionParaEvidencia({
            texto: [
              actividad?.texto,
              evidencia.texto,
              dia.aporteProducto,
            ].filter(Boolean).join(" "),
            relaciones: relacionesDia,
            dimension: dimensionDeActividad(actividad?.texto),
          });
          const relacionado = Boolean(
            relacion
            && actividad
            && relacion.confianza !== "requiere_revision"
          );
          return {
            evidenciaId: evidencia.id,
            evidenciaTipo: evidencia.tipo,
            evidenciaTexto: evidencia.texto,
            actividadId: actividad?.id || "",
            actividadTexto: actividad?.texto || "",
            criterioId: relacion?.criterioId || "",
            criterioTexto: relacion?.criterioTexto || "",
            indicadorId: relacion?.indicadorId || "",
            indicadorDescripcion: relacion?.indicadorDescripcion || "",
            aporteProducto: dia.aporteProducto,
            tipoRelacion: relacion?.tipoRelacion || "sin_correspondencia_suficiente",
            confianza: relacion?.confianza || "requiere_revision",
            estado: relacionado ? "relacionado" : "requiere_revision",
            justificacion: relacionado
              ? relacion.justificacion
              : "No se forzó el vínculo: falta correspondencia semántica suficiente entre criterio, indicador, actividad y evidencia.",
          };
        });
        const referenciasContexto = [
          ...orig.actividadesDetalle.map((actividad) => ({ id: actividad.id, tipo: "actividad" })),
          ...evidenciasConId.map((evidencia) => ({ id: evidencia.id, tipo: "evidencia" })),
        ];
        const contextoAplicado = detectarContextoAplicado({
          contexto: contexto.contextoComunitario,
          textos: [
            ...orig.actividadesDetalle.map((actividad) => actividad.texto),
            ...evidenciasConId.map((evidencia) => evidencia.texto),
          ],
          referencias: referenciasContexto,
        });
        orig.evidenciasDetalle = {
          conocimientos: evidenciasPorTipo.conocimientos,
          conocimiento: evidenciasPorTipo.conocimientos,
          desempeno: evidenciasPorTipo.desempeno,
          producto: evidenciasPorTipo.producto,
          items: evidenciasConId,
          indicadores: [...dia.indicadoresTrabajados],
          aporteProducto: dia.aporteProducto,
          trazabilidad,
          contextoAplicado,
        };
        orig.metacognicion = aiMom.metacognicion;
        orig.recursos = {
          humanos: "Docente y estudiantes",
          didacticos: aiMom.recursos.map((r) => String(r).trim()).filter(Boolean).join(", "),
          // Tecnológicos: derivación determinística desde las actividades reales
          // y los recursos didácticos de la IA (si piden proyector u ordenadores,
          // los tecnológicos no pueden decir «No requerido»).
          tecnologicos: derivarRecursos([...orig.actividades, ...aiMom.recursos.map(String)], area, fase.numero).tecnologicos,
        };
      });

      // "Hoy tendrás éxito si…": derivado de las evidencias de DESEMPEÑO y
      // PRODUCTO reales de la clase (Desarrollo + Cierre), no de un checklist
      // fijo idéntico entre clases.
      const evDesempenoProducto = (ev) => [
        ...(ev?.desempeno || []),
        ...(ev?.producto || []),
      ];
      const evidenciasClase = [
        ...evDesempenoProducto(aiClase.momentos[1]?.evidencias).slice(0, 3),
        ...evDesempenoProducto(aiClase.momentos[2]?.evidencias).slice(0, 1),
      ].map(sinRotuloAvance).filter(Boolean);
      // Sin repetir: Desarrollo y Cierre a veces traen la misma evidencia.
      const criteriosUnicos = [...new Map(evidenciasClase.map((e) => [_normTexto(e).replace(/\.$/, ""), e])).values()];
      if (criteriosUnicos.length) {
        dia.criteriosExito = criteriosUnicos.map((e) => `☐ ${e.replace(/\.$/, "")}.`);
      }

      // R3: contrato — todos los campos del render deben estar presentes post-merge
      for (const mom of dia.momentos || []) {
        if (!mom.evaluacion?.tipo)
          throw new Error(`R3: "${mom.nombre}" falta evaluacion.tipo — revisar TABLA_EVALUACION`);
        if (!mom.evidencias)
          throw new Error(`R3: "${mom.nombre}" falta evidencias — revisar contrato de phaseA`);
        if (!mom.recursos?.didacticos)
          throw new Error(`R3: "${mom.nombre}" falta recursos — revisar contrato de phaseA`);
        if (!Array.isArray(mom.metacognicion) || !mom.metacognicion.length)
          throw new Error(`R3: "${mom.nombre}" falta metacognicion — revisar contrato de phaseA`);
      }
    });

    // Indicadores de avance de la fase: derivados de los indicadores que las
    // clases de la fase REALMENTE trabajaron (códigos reportados por la IA),
    // resueltos contra la especificación oficial. Fallback: los indicadores
    // oficiales de la malla (nunca checklist de plantilla).
    const codigosTrabajados = new Set(
      weekPlan.clases.flatMap((c) => (Array.isArray(c.indicadoresTrabajados) ? c.indicadoresTrabajados : []))
        .map(normCodigo).filter(Boolean)
    );
    // Cada indicador de la spec con su código IL-N corrido (posición global +1),
    // para que "Indicadores de avance" los muestre con código, como el registro.
    const conCodigoGlobal = (specFase.indicadores || []).map((ind, gi) => {
      const cod = String(ind.codigoOficial || ind.id || "").trim() || `IL-${gi + 1}`;
      return { cod, descripcion: ind.descripcion, codigoOficial: ind.codigoOficial, id: ind.id };
    });
    const indicadoresFase = conCodigoGlobal
      .filter((ind) => codigosTrabajados.has(normCodigo(ind.codigoOficial || ind.id)))
      .map((ind) => `${ind.cod} — ${ind.descripcion}`)
      .filter((s) => s.includes(" — ") && s.split(" — ")[1]);
    fase.indicadoresAvance = indicadoresFase.length
      ? indicadoresFase
      : conCodigoGlobal.slice(0, 4).map((ind) => `${ind.cod} — ${ind.descripcion}`).filter((s) => s.split(" — ")[1]);

    // 4 — NEAE y observaciones del bloque LIGADAS AL FOCO (contrato R14):
    // sustituyen el bloque genérico repetido de la plantilla
    if (weekPlan.adaptacionesSemana) {
      fase.adaptacionesNEAE = {
        acceso: String(weekPlan.adaptacionesSemana.acceso || "").trim(),
        metodologicas: String(weekPlan.adaptacionesSemana.metodologicas || "").trim(),
        evaluacion: String(weekPlan.adaptacionesSemana.evaluacion || "").trim(),
      };
    }
    if (weekPlan.observacionesSemana) {
      const observaciones = sinHechosInventados(weekPlan.observacionesSemana);
      fase.observacionesSemana = observaciones.texto;
      if (observaciones.quitadas) avisosRedaccionIA.push(`Fase ${fase.numero}: se quitó de las observaciones lo que narraba hechos que aún no han ocurrido`);
    }

    // Indicadores que la IA puso fuera de los precargados de la unidad: el validador
    // los quitó de la clase (validateBatch); la fase lo avisa al docente.
    const quitadosFase = [...new Set(weekPlan.clases.slice(0, numClases)
      .flatMap((c) => (Array.isArray(c?.indicadoresQuitados) ? c.indicadoresQuitados : [])))];
    if (quitadosFase.length) {
      fase.avisoIndicadores = `Se ${quitadosFase.length === 1 ? "quitó 1 indicador" : `quitaron ${quitadosFase.length} indicadores`} fuera de la unidad (${quitadosFase.join(", ")}).`;
      advertenciasIA.push(`Fase ${fase.numero}: ${fase.avisoIndicadores}`);
    }

    // generateWeekPlan actualiza esta memoria internamente. El respaldo no,
    // por eso solo incorporamos aquí sus clases determinísticas.
    if (weekPlan._origenComposicion === "base_curricular") {
      memoriaAcumulada.push(...weekPlan.clases.map((clase, index) => ({
        semana: semanaGeneracion,
        dia: fase.dias[index]?.numeroGlobal || clase.dia || index + 1,
        aporteProducto: fase.dias[index]?.aporteProducto || clase.aporteProducto || "",
        actividadCLT: clase.actividadCLT || null,
        momentos: clase.momentos || [],
      })));
    }
    globalOffset += numClases;
  }

  return { fases, productoFinalNombre: productoFinalNombreActual || "", advertenciasIA, avisosRedaccionIA, fasesBaseCurricular, combinacionesCreadas };
};

// ─── Exportación principal ────────────────────────────────────────────────────

// Mapa de clases (Etapa 2 del esqueleto, César, 2026-11-04): solo Inglés y detrás de
// una condición. Apagado por defecto: sin él, todo se genera como antes. Si el docente
// ajustó fases o sesiones a mano, su decisión manda y no se usa el mapa.
export const debeUsarMapaClases = ({ datos = {}, asignatura = "" } = {}) => {
  const activo = datos.usarMapaClases === true || import.meta.env?.VITE_MAPA_CLASES === "1";
  if (!activo || !/^ingl/i.test(String(asignatura).trim())) return false;
  const pm = datos.planMaestro || {};
  return !(pm.unir?.length || Object.keys(pm.subdividir || {}).length || pm.sesionesPorFase);
};

export const prepararMapaClases = ({ datos, mallaPayload, asignatura, numSemanas, diasClase, horasPorDia, duracionMin }) => {
  if (!debeUsarMapaClases({ datos, asignatura })) return null;
  const { entrada } = armarEntradaPlanMaestro({ datos: { ...datos, numSemanas, diasClase, horasPorDia }, mallaPayload });
  const mapa = armarMapaClases({ ...entrada, textoSituacion: JSON.stringify(datos.planMaestro?.situacion || {}), duracionMin, modalidadVisita: datos.planMaestro?.modalidadVisita || "" });
  // Fallo del mapa: se detiene aquí, sin pagar ninguna llamada a la IA.
  const fallos = fallosQueDetienen(mapa);
  if (fallos.length) throw new Error(`Mapa de clases: la unidad no se puede armar: ${fallos.join("; ")}.`);
  const r = planDesdeMapa(entrada, mapa);
  if (!r) return { avisos: [`ℹ️ La estrategia tiene fases con partes: esta unidad no usa el mapa de clases.`] };
  // Sin clases de encuesta, los textos de la semilla no la piden (revisor g33).
  sinEncuestaSiNoHay(r.plan, mapa);
  const situacion = datos.planMaestro?.situacion || {};
  const alcanceSemilla = alcanceDeSituacion(situacion);
  const invitado = alcanceSemilla?.invitado;
  ponerSecuencias(mapa, {
    producto: r.plan.producto,
    tema: datos.titulo || "",
    asunto: asuntoDeLectura(situacion, r.plan.producto),
    fuente: FUENTE_POR_SEMILLA[semillaVigente(situacion)] || "",
    // Audiencia que no cabe en el aula: la sumativa nombra la muestra invitada; la configuración no cambia.
    audiencia: muestraDeAudiencia(situacion.audiencia) || situacion.audiencia || "",
    invitado: alcanceSemilla?.invitadoConArticulo || invitado || "",
    entrega: alcanceSemilla?.entrega || "",
    semilla: [datos.titulo, datos.centro, datos.grado, datos.seccion].join("|"),
  });
  return { ...r, mapa, avisos: mapa.avisos, modalidad: mapa.filas.find((f) => f.modalidad)?.modalidad || "" };
};

/** Datos del formulario que permiten volver a generar una fase (sin funciones ni cupo). PURO. */
export const datosGeneracionParaGuardar = (datos = {}) => {
  // eslint-disable-next-line no-unused-vars
  const { onProgress, cupoGeneracion, regeneracion, ...resto } = datos || {};
  try {
    return JSON.stringify(resto, (_k, v) => (typeof v === "function" ? undefined : v));
  } catch {
    return "";
  }
};

/** Datos de generación de una unidad guardada, o null si se generó antes de guardarlos. PURO. */
export const datosGeneracionDe = (unidad = {}) => {
  try {
    const d = JSON.parse(String(unidad?.datosGeneracionJSON || ""));
    return d && typeof d === "object" ? d : null;
  } catch {
    return null;
  }
};

/**
 * La unidad con UNA fase sustituida por la regenerada. De la fase nueva se toma el
 * contenido; de la guardada, la identidad de cada clase (número, semana, día y hora del
 * calendario). La fase sale de fasesBaseCurricular si ahora la redactó la IA, y queda
 * anotada en fasesRegeneradas. PURO.
 */
export const sustituirFaseRegenerada = (unidad = {}, faseNueva = {}, numeroFase, ahora = new Date().toISOString()) => {
  const n = String(numeroFase);
  const guardada = (unidad.fasesSemanales || []).find((f) => String(f?.numero) === n);
  if (!guardada) throw new Error(`La unidad no tiene la fase ${n}.`);
  if ((faseNueva.dias || []).length !== (guardada.dias || []).length) {
    throw new Error(`La fase ${n} regenerada no tiene las mismas clases que la guardada.`);
  }
  const IDENTIDAD = ["numero", "numeroGlobal", "numeroEnSemana", "semana", "diaCalendario", "hora", "mostrarHora"];
  const fase = {
    ...faseNueva,
    numero: guardada.numero,
    dias: faseNueva.dias.map((d, i) => {
      const previo = guardada.dias[i] || {};
      const identidad = Object.fromEntries(IDENTIDAD.filter((k) => previo[k] !== undefined).map((k) => [k, previo[k]]));
      return { ...d, ...identidad };
    }),
  };
  const sigueDeBase = fase.origen?.tipo === "base_curricular";
  const motivoAnterior = guardada.origen?.motivo
    || (unidad.fasesBaseCurricular || []).find((b) => String(b?.fase) === n)?.motivo || "";
  return {
    ...unidad,
    fasesSemanales: (unidad.fasesSemanales || []).map((f) => (String(f?.numero) === n ? fase : f)),
    fasesBaseCurricular: sigueDeBase
      ? (unidad.fasesBaseCurricular || [])
      : (unidad.fasesBaseCurricular || []).filter((b) => String(b?.fase) !== n),
    fasesRegeneradas: [...(unidad.fasesRegeneradas || []), {
      fase: guardada.numero, fecha: ahora, resultado: sigueDeBase ? "base_curricular" : "ia", motivoAnterior: String(motivoAnterior).slice(0, 300),
    }],
  };
};

/**
 * «Regenerar esta fase»: vuelve a generar la unidad con los MISMOS datos, pero la IA solo
 * redacta esa fase (las demás se copian de la guardada). Devuelve la unidad con la fase
 * sustituida. Error si la unidad se generó antes de guardar sus datos de generación.
 */
export const regenerarFaseUnidad = async ({ unidad, numeroFase, cupoGeneracion = null, onProgress = null } = {}) => {
  const datos = datosGeneracionDe(unidad);
  if (!datos) {
    throw new Error("Esta unidad se generó antes de que DocenteOS guardara sus datos de generación: no se puede regenerar una fase. Revísala a mano o genera la unidad de nuevo.");
  }
  const nueva = await generarUnidadAprendizaje({
    ...datos,
    cupoGeneracion,
    onProgress,
    regeneracion: { soloFase: numeroFase, fasesPrevias: unidad.fasesSemanales || [] },
  });
  const faseNueva = (nueva.fasesSemanales || []).find((f) => String(f?.numero) === String(numeroFase));
  if (!faseNueva) throw new Error(`La regeneración no devolvió la fase ${numeroFase}.`);
  return sustituirFaseRegenerada(unidad, faseNueva, numeroFase);
};

export const generarUnidadAprendizaje = async (datosFormulario) => {
  // Mapa de clases: una sola ficha de modalidad y alcance para cabecera, clases y anexos.
  const datos = debeUsarMapaClases({ datos: datosFormulario, asignatura: datosFormulario?.asignatura })
    ? conFichaDeUnidad(datosFormulario)
    : datosFormulario;
  const {
    grado = "", seccion = "", area = "", asignatura = "",
    titulo = "", numSemanas = 4,
    diasClase = [], horasPorDia = 1, duracionHoraClase = 45,
    estrategiaTexto = "", situacionTexto = "", productoFinalTexto = "",
    productoFinalFormato = "", productoFinalProposito = "",
    productoFinalAudiencia = "", productoFinalSocializacion = "",
    nombreDocente = "", cedula = "", regional = "", distrito = "",
    centro = "", codigoCentro = "", nivel = "Secundaria", ciclo = "Primer Ciclo",
    modalidad = "Académica", periodo = "", fechaInicio = "",
    asignaturasVinculadasTexto = "",
    contextoComunitario = "",
    zonaEscolar = "",
    jornada = "Extendida",
    competenciasFundamentalesSeleccionadas = [],
    temasSeleccionados = [],
    indicadoresTrabajadosAntes = [],
    // Punto de partida del grupo: texto opcional del docente y las dos fuentes
    // de indicadores débiles: diagnóstico [{codigo, descripcion}] y evaluaciones
    // (códigos). avisosDatosGrupo = lo que falte, solo para el administrador.
    puntoPartidaTexto = "",
    indicadoresDebilesDiagnostico = [],
    indicadoresDebilesEvaluaciones = [],
    avisosDatosGrupo = [],
    // Rótulo del documento: "Unidad de Aprendizaje" o "Secuencia Didáctica"
    // (mismo esquema MINERD; solo cambia la etiqueta)
    tipoPlanificacion = "Unidad de Aprendizaje",
    // Etapa E: { planId, clave } del cupo reservado; viaja a cada lote del gateway
    cupoGeneracion = null,
    onProgress = null,
    // «Regenerar esta fase»: { soloFase, fasesPrevias } — las demás fases se toman de
    // la unidad guardada, sin IA (regenerarFaseUnidad)
    regeneracion = null,
  } = datos;

  // Normalizar horario
  const diasClaseEf = DIAS_ORDEN.filter((d) => (diasClase || []).includes(d));
  const diasClaseFinal = diasClaseEf.length > 0 ? diasClaseEf : ["Lunes", "Martes", "Miércoles"];
  const horasPorDiaEf = Math.max(1, horasPorDia || 1);
  const durMinEf = (nivel === "Primaria" || nivel === "Inicial") ? 45 : (duracionHoraClase || 45);
  const horasSemanales = diasClaseFinal.length * horasPorDiaEf;
  const schedule = { diasClase: diasClaseFinal, horasPorDia: horasPorDiaEf, duracionHoraClase: durMinEf };
  // Fecha de inicio informativa: NO bloquea aunque caiga fuera del horario (p. ej.
  // un fin de semana). La secuencia se arma por días de clase, no por la fecha.
  validarFechaInicioHorario(fechaInicio, diasClaseFinal);

  // Usa la asignatura si tiene entrada en los diccionarios; si no, usa el área como fallback
  const claveContenido = resolverClave(asignatura, area, ESTRATEGIAS_POR_AREA);
  const asignaturaEf = asignatura || area;
  const ambiente = getAmbiente(claveContenido);
  const temasProducto = temasSeleccionados.length ? temasSeleccionados : [titulo];
  // Con plan maestro, descripción y audiencia salen de la situación de aprendizaje
  // (la portada no puede nombrar otra audiencia que la situación). Sin ella, del
  // catálogo por tema, como antes.
  const situacionPlan = datos.planMaestro?.situacion?.productoDescripcion && datos.planMaestro?.situacion?.audiencia
    ? datos.planMaestro.situacion
    : null;
  const audienciasPlan = audienciasDeSituacion(situacionPlan);
  const camposProducto = {
    area: claveContenido,
    asignatura: asignaturaEf,
    formato: productoFinalFormato || situacionPlan?.productoDescripcion || "",
    proposito: productoFinalProposito || situacionPlan?.problema || "",
    audiencia: productoFinalAudiencia || audienciasPlan.frase,
    socializacion: productoFinalSocializacion || (situacionPlan ? `presentación y entrega a ${audienciasPlan.principal}` : ""),
  };
  const productoDetalleBase = construirProductoEstructurado(temasProducto, { ...camposProducto, nombre: productoFinalTexto });
  const producto = situacionPlan
    ? `${productoDetalleBase.nombre} — ${productoDetalleBase.formato}, dirigida a ${productoDetalleBase.audiencia}.`.replace(/\ba el\b/g, "al").replace(/^(.* — (?:un|el) .*?, )dirigida\b/, "$1dirigido")
    : formatearProductoFinal(productoDetalleBase);

  const ejes = getEjesTematicos(claveContenido);
  const compFundBase = COMPETENCIAS_FUND_POR_AREA[claveContenido] || ["Comunicativa", "Pensamiento Lógico, Creativo y Crítico"];
  const compFundEf = competenciasFundamentalesSeleccionadas.length > 0
    ? competenciasFundamentalesSeleccionadas
    : compFundBase;

  // Motor Especializado v1: bloquear generación sin malla curricular oficial
  // Caso (a) doc no existe → null → error "No hay malla"
  // Caso (b) permission-denied → getCurricularContentForUnit lanza → re-throw aquí
  // Caso (c) payload incompleto → error "Malla incompleta"
  onProgress?.("🔍 Verificando la malla curricular oficial (MINERD) de tu grado...");
  let curricularDoc;
  try {
    // Clave estricta: (level, grade, subject, contentType) — primaria no hereda secundaria
    curricularDoc = await getCurricularContentForUnit(claveContenido, grado, nivel);
  } catch (permErr) {
    throw new Error(`Sin acceso al contenido curricular — ${permErr.message}`, { cause: permErr });
  }
  if (!curricularDoc) {
    throw new Error(
      `No hay malla curricular cargada para ${claveContenido} — ${String(grado).split(" ")[0] || grado} de ${nivel}. ` +
      `Ve a Administración → Banco de Conocimiento y sube el JSON de la malla de ese nivel.`
    );
  }
  const mallaPayload    = curricularDoc.payload || {};

  // Trazabilidad: qué doc de malla se cargó realmente (para triaje en consola)
  const versionMalla = curricularDoc.schemaVersion || mallaPayload.schemaVersion || "desconocida";
  console.info(
    `[Unidad] Malla cargada: id=${curricularDoc.id || "?"} · contentId=${curricularDoc.contentId || mallaPayload.contentId || "—"} ` +
    `· schemaVersion=${versionMalla} · level=${curricularDoc.level || "?"} · grade=${curricularDoc.grade || "?"} ` +
    `· temas=${temasOficialesDeMalla(mallaPayload).length} · enriquecimientoTema=${curricularDoc.enriquecimientoTema ? "sí" : "no"}`
  );

  // Índices planos del corpus (payload level) — deben existir antes de chequeo (c)
  const allComps = Array.isArray(mallaPayload.competencias) ? mallaPayload.competencias : [];
  // v1.2 los trae PLANOS en payload.indicadoresLogro; v1.3 los trae ANIDADOS en
  // competencias[].indicadoresLogro. Sin este aplanado, el spec viaja sin
  // indicadores y la base curricular no puede asignar códigos por día (el
  // resumen semanal quedaba en "—" aunque el componente curricular sí los
  // mostraba, porque competenciasDetalle lee los anidados por su propia vía).
  const allIndsPlanos = Array.isArray(mallaPayload.indicadoresLogro) && mallaPayload.indicadoresLogro.length
    ? mallaPayload.indicadoresLogro
    : Array.isArray(mallaPayload.indicadores) && mallaPayload.indicadores.length
      ? mallaPayload.indicadores
      : [];
  const allInds = allIndsPlanos.length
    ? allIndsPlanos
    : allComps.flatMap((comp) =>
        (Array.isArray(comp.indicadoresLogro) ? comp.indicadoresLogro : (comp.indicadores || []))
          .map((ind) => (typeof ind === "string"
            ? { descripcion: ind, competenciaId: comp.id || comp.codigo || "" }
            : { ...ind, competenciaId: ind.competenciaId || comp.id || comp.codigo || "" })));

  if (!allComps.length && !allInds.length) {
    throw new Error(
      `Malla curricular incompleta o versión antigua (schemaVersion ${versionMalla}) para ${claveContenido} — ${grado}: ` +
      `falta competencias e indicadoresLogro en el payload. ` +
      `Recarga la versión vigente del JSON en el Banco de Conocimiento.`
    );
  }

  // Caso (c) ampliado: sin contenidos estructurados NO se rellena nada —
  // el fallback correcto es DETENER, nunca inventar contenido
  if (!mallaPayload.contenidos && !mallaPayload.contenidosGenerales) {
    throw new Error(
      `Malla incompleta o versión antigua (schemaVersion ${versionMalla}) para ${claveContenido} — ${grado}: ` +
      `el doc "${curricularDoc.id || "?"}" no trae payload.contenidos. ` +
      `Recarga la versión vigente del JSON en el Banco de Conocimiento.`
    );
  }

  // Candado temprano de asociación: si la tabla curricular va a quedar sin
  // indicadores, DETENER AQUÍ con diagnóstico completo — antes de gastar una
  // sola llamada de IA (el validador final quedaría como última defensa).
  const detalleTemprano = construirCompetenciasDetalle(allComps, allInds, compFundEf, mallaPayload.criteriosEvaluacion);
  if (detalleTemprano.length && !detalleTemprano.some((c) => c.indicadores.length)) {
    const conVinculo = allInds.filter((i) => String(i?.competenciaId || i?.competencia || "").trim()).length;
    const anidados = allComps.filter((c) => (c?.indicadoresLogro || c?.indicadores || []).length).length;
    const divisionExacta = allComps.length && allInds.length && allInds.length % allComps.length === 0;
    const listaComps = allComps.map((c, idx) =>
      `${idx + 1}:${String(c?.id || c?.codigo || "s/id")}·${String(c?.competenciaFundamental || c?.fundamental || "sin CF").slice(0, 26)}${String(c?.especificaGrado || c?.especifica || c?.descripcion || "").trim() ? "" : "·SIN ESPECÍFICA"}`
    ).join(" | ");
    throw new Error(
      `Malla sin indicadores asociables a sus competencias (schemaVersion ${versionMalla}, doc "${curricularDoc.id || "?"}"): ` +
      `${allComps.length} competencias (${anidados} con indicadores anidados), ${allInds.length} indicadores planos ` +
      `(${conVinculo} con competenciaId, división ${allInds.length}/${allComps.length} ${divisionExacta ? "exacta" : "INEXACTA"}). ` +
      `Competencias: [${listaComps}]. ` +
      `Corrige el JSON en Administración → Potente IA (sección indicadoresLogro) o recarga la versión vigente (v1.2+).`
    );
  }

  // FUENTE ÚNICA: mismos temas oficiales que consume el selector del Asesor
  const temasOficiales = temasOficialesDeMalla(mallaPayload);
  // Resuelve el título del docente contra los temas oficiales → devuelve string.
  // Los NÚCLEOS COMBINADOS del Asesor ("Identidad y convivencia") son etiquetas
  // llamativas vinculadas a temas oficiales, que llegan en temasSeleccionados. Si
  // el título llamativo no casa como tema literal, se resuelve contra esos temas
  // oficiales vinculados (el título llamativo se conserva como nombre visible).
  let temaMallaStr = _resolverTemaMalla(titulo, temasOficiales);
  if (!temaMallaStr && Array.isArray(temasSeleccionados) && temasSeleccionados.length) {
    for (const miembro of temasSeleccionados) {
      const resuelto = _resolverTemaMalla(miembro, temasOficiales);
      if (resuelto) { temaMallaStr = resuelto; break; }
    }
  }
  if (temasOficiales.length && !temaMallaStr) {
    throw new Error(
      `El tema "${titulo}" no coincide con un tema oficial de la malla de ${claveContenido} — ${grado}. ` +
      `DocenteOS canceló la generación para evitar mezclar contenidos de otro tema. ` +
      `Selecciona un tema oficial desde el Asesor Pedagógico o corrige los temas de la malla en el Banco de Conocimiento.`
    );
  }

  onProgress?.(`📚 Malla oficial verificada — preparando los contenidos de "${temaMallaStr || titulo}"...`);

  // Etapa 5 — PLAN MAESTRO: donde existe la vista previa (indicadores
  // estructurados) es obligatoria y manda: situación, estrategia, secciones y
  // fases salen de datos.planMaestro; ya no se usan seleccionarEstrategiaPorSituacion
  // ni construirSituacionNarrativa. En las demás asignaturas se genera como antes.
  const avisosPlanMaestro = [];
  const prepPlanMaestro = prepararPlanMaestroGeneracion({
    datos,
    mallaPayload,
    horario: { semanas: numSemanas, diasClase: diasClaseFinal, horasPorDia: horasPorDiaEf },
  });
  let estrategiaSel;
  let estrategiaEf;
  let situacion;
  let rutaPlanMaestro = null;
  if (prepPlanMaestro.aplica) {
    // Situación más larga que las 8 líneas de la Guía: pasa, y el administrador lo ve (César, 2026-11-11).
    (prepPlanMaestro.avisosSituacion || []).forEach((a) => avisosPlanMaestro.push(`⚠ Situación de aprendizaje: ${a}`));
    estrategiaEf = prepPlanMaestro.plan.estrategia.nombre;
    situacion = prepPlanMaestro.situacionTexto;
    const conMapa = prepararMapaClases({
      datos, mallaPayload, asignatura: datos.asignatura || claveContenido, numSemanas,
      diasClase: diasClaseFinal, horasPorDia: horasPorDiaEf, duracionMin: duracionHoraClase,
    });
    // Plan maestro sin mapa de clases: también es el motor anterior para las clases; el administrador ve por qué.
    if (!conMapa?.mapa) {
      const motivo = !debeUsarMapaClases({ datos: { ...datos, usarMapaClases: true }, asignatura: datos.asignatura || claveContenido })
        ? (/^ingl/i.test(String(datos.asignatura || claveContenido)) ? "el docente ajustó a mano las fases o las sesiones" : "la asignatura no es Inglés")
        : (conMapa ? "la estrategia tiene fases con partes" : "el mapa de clases está apagado (VITE_MAPA_CLASES)");
      avisosPlanMaestro.push(`${PREFIJO_MOTOR_ANTERIOR} las clases se redactan por fases, sin mapa de clases. Motivo: ${motivo}.`);
    }
    // Un contenido sin lugar no es un fallo: queda sin marcar en la tabla (César, 2026-11-06).
    if (conMapa?.avisos?.length) avisosPlanMaestro.push(...conMapa.avisos.filter((a) => !/sin marcar/.test(a)));
    const planFinal = conMapa?.plan || prepPlanMaestro.plan;
    rutaPlanMaestro = {
      mapa: conMapa?.mapa || null,
      semillaId: datos.planMaestro?.situacion?.semillaId || "",
      situacion: datos.planMaestro?.situacion || null,
      plan: planFinal,
      situacionTexto: prepPlanMaestro.situacionTexto,
      estructura: prepPlanMaestro.estructura,
      contratos: planFinal.fases.map((_, indice) => construirContratoFase({
        plan: planFinal, indice, estructura: prepPlanMaestro.estructura,
        audiencia: datos.planMaestro?.situacion?.audiencia || "",
        modalidadVisita: conMapa?.modalidad || datos.planMaestro?.modalidadVisita || "",
        // Con fases «con partes» el mapa no se usa y conMapa trae solo avisos: sin filasPorFase.
        filasMapa: conMapa?.filasPorFase?.[indice] || null,
        filasUnidad: conMapa?.mapa?.filas || null,
      })),
    };
  } else {
    // Motor anterior: el administrador ve el motivo y la condición (revisor, 2026-11-11); el docente solo ve el resultado.
    const aviso = `${PREFIJO_MOTOR_ANTERIOR} ${claveContenido} — ${grado} se generó con el motor anterior (por semanas). Motivo: la malla no tiene indicadores estructurados. Condición: el plan maestro y el mapa de clases solo funcionan con Inglés (cualquier grado).`;
    onProgress?.(`ℹ️ ${claveContenido} — ${grado}: la unidad se genera por semanas.`);
    avisosPlanMaestro.push(aviso);
    // R10 — La estrategia E-A se deriva de la NATURALEZA de la situación (Guía Paso
    // 1.2.4), NO del área. Prioridad: (1) texto del docente > (2) estrategia por
    // situación (una de las 8 oficiales con fases) > (3) fallback por área.
    // estrategiaClave = id de FASES_POR_ESTRATEGIA (null si el docente forzó texto
    // libre que no mapea a una oficial → las fases caen al comportamiento genérico).
    // La estrategia que eligió el docente (plan maestro o texto) nunca se cambia en silencio (revisor, 2026-11-11):
    // si es una de las oficiales, se usan sus fases; si no se reconoce, se avisa.
    const elegida = claveEstrategiaElegida(datos.planMaestro?.estrategia, estrategiaTexto);
    const estrategiaClave = elegida || seleccionarEstrategiaPorSituacion({
      situacion: situacionTexto || "", tema: titulo, producto, area: claveContenido,
    });
    if (!elegida && (datos.planMaestro?.estrategia || String(estrategiaTexto || "").trim())) {
      avisosPlanMaestro.push(`⚠️ La estrategia elegida («${datos.planMaestro?.estrategia || estrategiaTexto}») no es una de las estrategias oficiales que conoce el motor anterior: las fases salen de «${FASES_POR_ESTRATEGIA[estrategiaClave]?.nombre || estrategiaClave}».`);
    }
    estrategiaSel = FASES_POR_ESTRATEGIA[estrategiaClave]; // {nombre, fases[]} o undefined
    estrategiaEf = estrategiaTexto
      || (estrategiaSel ? estrategiaSel.nombre : getEstrategia(claveContenido));

    // Situación de aprendizaje narrativa (estilo del documento modelo): contexto
    // del centro → realidad observada → necesidad auténtica → estrategia →
    // producto final progresivo. El texto del docente siempre tiene prioridad.
    situacion = situacionTexto || construirSituacionNarrativa({
      area: claveContenido, tema: titulo, grado, ciclo, nivel, centro,
      estrategia: estrategiaEf, producto, contextoComunitario,
    });
  }

  // Estrategia y ejes: OFICIALES de la malla cuando existen (el texto del
  // docente siempre manda; la etiqueta de área queda como último recurso)
  const estrategiaOficial = Array.isArray(mallaPayload.estrategiasSugeridas) && mallaPayload.estrategiasSugeridas.length
    ? String(mallaPayload.estrategiasSugeridas[0]?.nombre || mallaPayload.estrategiasSugeridas[0] || "").trim()
    : "";
  // La estrategia elegida por el docente manda sobre la sugerida por la malla (nunca se cambia en silencio).
  const estrategiaFinal = rutaPlanMaestro ? estrategiaEf
    : (estrategiaTexto || (claveEstrategiaElegida(datos.planMaestro?.estrategia) ? estrategiaEf : "") || estrategiaOficial || estrategiaEf);
  const ejesOficiales = Array.isArray(mallaPayload.ejesTransversales)
    ? mallaPayload.ejesTransversales
        .map((e) => String(e?.eje || e?.nombre || e?.titulo || (typeof e === "string" ? e : "")).trim())
        .filter(Boolean)
    : [];
  const ejesFinal = ejesOficiales.length ? ejesOficiales : ejes;

  const rutaCurricular = construirRutaCurricularUnidad({
    titulo,
    temaBase: temaMallaStr || titulo,
    temasSeleccionados,
    temasOficiales,
    numSemanas,
  });
  const contenidosRuta = _construirContenidosPorRuta({
    mallaPayload,
    curricularDoc,
    rutaCurricular,
    productoFinal: producto,
  });
  const mallaContenidos = contenidosRuta.union;
  const advertencias = [...avisosPlanMaestro];
  // Audiencia de más de un curso: el docente decide; la unidad no cambia.
  const avisoAudiencia = avisoAudienciaMultiple(datos.planMaestro?.situacion?.audiencia, duracionHoraClase);
  if (avisoAudiencia) advertencias.push(avisoAudiencia);

  // GUARDA DE TRAZABILIDAD (no bloquea): la malla ya está resuelta para esta
  // unidad. Si NO trae criterios de evaluación, los anexos del PDF saldrán con
  // "Indicador: —" porque no hay criterio↔indicador que emparejar. Que la
  // consecuencia sea visible ANTES de generar, no después en el PDF.
  const criteriosMalla = extraerCriteriosEvaluacionCanonicos(mallaPayload, {
    nivel, grado, area: claveContenido,
  });
  if (!criteriosMalla.length) {
    const avisoTrazabilidad =
      `⚠️ La malla de ${claveContenido} — ${grado} no tiene criterios de evaluación. ` +
      `La planificación se generará igual, pero la trazabilidad de los anexos (rúbricas y ` +
      `listas de cotejo) saldrá SIN indicadores ("Indicador: —"). Para corregirlo, recarga ` +
      `la malla con sus criterios de evaluación en Administración → Banco de Conocimiento.`;
    console.warn(`[Unidad] ${avisoTrazabilidad}`);
    onProgress?.(avisoTrazabilidad);
    advertencias.push(avisoTrazabilidad);
  } else if (!detalleTemprano.some((comp) => comp.criterios?.length)) {
    // Hay criterios, pero ni por competencia ni en un número que se reparta
    // exacto: la columna de criterios de la tabla curricular saldrá vacía.
    const avisoCriterios =
      `⚠️ La malla de ${claveContenido} — ${grado} trae ${criteriosMalla.length} criterios de evaluación, ` +
      `pero no se pueden asociar a sus competencias. La columna "Criterios de evaluación" saldrá vacía. ` +
      `Para corregirlo, recarga la malla con los criterios dentro de cada competencia.`;
    console.warn(`[Unidad] ${avisoCriterios}`);
    onProgress?.(avisoCriterios);
    advertencias.push(avisoCriterios);
  }

  // R11 — el producto del docente se revisa ANTES de pagar la generación; si no
  // pasa, se avisa (ya lo aprobó) en lugar de tirar la unidad al final.
  const motivoProductoDocente = productoFinalTexto ? motivoProductoFinal(producto, titulo) : "";
  if (motivoProductoDocente) {
    const avisoProducto =
      `⚠️ Producto final: ${motivoProductoDocente}. La unidad se generó con el producto ` +
      `tal como lo escribiste; revísalo si quieres ajustarlo.`;
    console.warn(`[Unidad] ${avisoProducto}`);
    onProgress?.(avisoProducto);
    advertencias.push(avisoProducto);
  }

  const modeloCurricularSuperior = construirModeloCurricularSuperior({
    payload: mallaPayload,
    titulo: temaMallaStr || titulo,
    area: claveContenido,
    estrategia: estrategiaFinal,
    producto,
    ejes: ejesFinal,
    allComps,
    allInds,
  });

  // CONTENIDOS del documento: subconjunto del corpus resuelto para el tema
  // (vocabulario con palabras reales, gramática con ejemplos oficiales,
  // funcionales y actitudes de la malla). Fallback: síntesis nivel-grado del
  // mismo corpus — nunca strings de plantilla.
  const contenidos = (() => {
    const sintesis = modeloCurricularSuperior.contenidosSintesis || {};
    // La malla es la fuente oficial, pero el documento imprimible muestra SOLO
    // los contenidos activos de la ruta curricular seleccionada. Si se combinan
    // temas, la union de esos temas es la seleccion activa; el resto de la malla
    // queda como trazabilidad en matrizCurricularInterna.contenidosMalla.
    const vocab = textosUnicos(mallaContenidos.vocabulario || []);
    const gram  = textosUnicos(mallaContenidos.gramatica || []);
    const expr  = textosUnicos(mallaContenidos.expresiones || []);
    const conceptualesTema = textosUnicos([
      ...vocab.map((v) => `Vocabulario: ${v}`),
      ...gram.map((g) => `Gramática: ${g}`),
      ...expr.map((e) => `Expresión: ${e}`),
    ]);
    const procedimentalesTema = textosUnicos(mallaContenidos.funcionales || []);
    const actitudinalesTema = textosUnicos(mallaContenidos.actitudinales || []);
    const conceptuales = conceptualesTema.length ? conceptualesTema : textosUnicos(sintesis.conceptuales);
    const procedimentales = procedimentalesTema.length ? procedimentalesTema : textosUnicos(sintesis.procedimentales);
    const actitudinales = actitudinalesTema.length ? actitudinalesTema : textosUnicos(sintesis.actitudinales);
    // LA MALLA ES LA ÚNICA FUENTE: columna vacía = malla incompleta = DETENER
    // (nunca rellenar con texto genérico inventado)
    const faltantes = [
      !conceptuales.length && "conceptuales",
      !procedimentales.length && "procedimentales",
      !actitudinales.length && "actitudinales",
    ].filter(Boolean);
    if (faltantes.length) {
      throw new Error(
        `Malla incompleta (schemaVersion ${versionMalla}, doc "${curricularDoc.id || "?"}"): ` +
        `sin contenidos ${faltantes.join(", ")} para el tema. ` +
        `Corrige el JSON en Administración → Potente IA o recarga la versión vigente.`
      );
    }
    // G3a — agrupación POR TEMA como el documento modelo (págs. 5-8): cada
    // tema con su Vocabulario, Gramática (ejemplos en cursiva), Funcionales,
    // Discursivos, Actitudes y Evidencias de aprendizaje. Las listas planas de
    // arriba se conservan para compatibilidad (validador y unidades guardadas).
    const porTema = (mallaContenidos.contenidosPorTemaResueltos || [])
      .filter((c) => c && (c.vocabulario?.length || c.gramatica?.length || c.funcionales?.length))
      .map((c) => ({
        tema: c.temaContenido || c.temaOficial || "",
        vocabulario: textosUnicos(c.vocabulario || []),
        gramaticaDetalle: Array.isArray(c.gramaticaDetalle) && c.gramaticaDetalle.length
          ? c.gramaticaDetalle
          : textosUnicos(c.gramatica || []).map((g) => ({ estructura: g, ejemplos: [] })),
        expresiones: textosUnicos(c.expresiones || []),
        funcionales: textosUnicos(c.funcionales || []),
        actitudinales: textosUnicos(c.actitudinales || []),
        evidenciasAprendizaje: textosUnicos(c.evidenciasAprendizaje || []),
      }));
    return {
      conceptuales,
      procedimentales,
      actitudinales,
      porTema,
      _seleccionPDF: true,
      _fuente: mallaContenidos.fuenteContenido || "contenidosPorTema",
      _temasActivos: textosUnicos(rutaCurricular.temas || mallaContenidos.temasContenido || []),
    };
  })();
  const contenidosMallaEstado = crearEstadoContenidosMalla({
    mallaPayload,
    contenidosActivos: {
      ...mallaContenidos,
      conceptuales: contenidos.conceptuales,
      procedimentales: contenidos.procedimentales,
      actitudinales: contenidos.actitudinales,
    },
    temasActivos: rutaCurricular.temas,
  });

  // ZONA (urbana/periurbana/rural): se fusiona al contexto que viaja a la IA
  // como una frase explícita, para que adapte ejemplos, situaciones y Plan B.
  // No inventa datos locales: solo orienta el tipo de referentes cotidianos.
  const contextoConZona = [describirZonaEscolar(zonaEscolar), contextoComunitario]
    .filter(Boolean)
    .join(" ")
    .trim();

  // R11 — Fases de la estrategia elegida para las bandas de fase de la unidad.
  // Solo se aplican si la estrategia FINAL (tras prioridad docente/malla) es la
  // que seleccionamos por situación; si el docente o la malla impusieron otra
  // estrategia (texto libre que no mapea), se cae al comportamiento genérico
  // (NOMBRES_FASES) para no desalinear nombre↔fases. No cambia cantidad de
  // fases (siempre 4) ni plantilla: solo el TEXTO de fase.nombre.
  const fasesEstrategia = (estrategiaSel && estrategiaFinal === estrategiaSel.nombre)
    ? estrategiaSel.fases
    : null;

  // Diagnóstico del grupo: el prompt solo recibe códigos que existen en esta malla.
  const debilesDiagnostico = resolverDebilesContraMalla(indicadoresDebilesDiagnostico, allInds);
  const { fases: fasesSemanalesGeneradas, productoFinalNombre, advertenciasIA = [], avisosRedaccionIA = [], fasesBaseCurricular = [], combinacionesCreadas = [] } = await _generarFasesConIA(
    numSemanas, schedule, claveContenido, titulo, estrategiaFinal, producto,
    {
      grado, nivel,
      contextoComunitario: contextoConZona,
      zonaEscolar,
      fasesEstrategia, // R11 — nombres de fase oficiales (o null → genéricos)
      // Etapa 5 — plan maestro con un contrato por fase (null → motor anterior)
      planMaestro: rutaPlanMaestro,
      regeneracion,
      // Si el docente escribió su propio producto, ese nombre MANDA y la IA
      // no propone otro; el nombre generado solo sustituye el genérico.
      productoPropio: productoFinalTexto ? producto : "",
      // Indicadores de unidades anteriores: alimentan el marcado ~~tachado~~
      // del prompt y la lista de permitidos del validador (R1)
      indicadoresTrabajadosAntes,
      // Fase 9 — logro real bajo el umbral: marcado (REFORZAR) en el prompt.
      // Solo códigos de esta malla; el diagnóstico primero.
      indicadoresDebiles: mezclarIndicadoresDebiles(debilesDiagnostico.codigos, indicadoresDebilesEvaluaciones),
      cupoGeneracion,
    },
    mallaContenidos,
    mallaPayload, allInds, allComps, durMinEf, grado,
    rutaCurricular,
    contenidosRuta,
    onProgress,
  );

  // 3A — producto final NOMBRADO: sustituye el rótulo genérico en todo el
  // documento (datos generales, situación, nota institucional y anexos)
  const productoNombrado = String(productoFinalNombre || "").trim() || producto;
  // El producto del docente ya se revisó antes de generar (aviso, no bloqueo);
  // solo el que propuso la IA puede detener aquí.
  if (!productoFinalTexto) validarProductoFinalAutentico(productoNombrado, titulo);
  const productoFinalDetalle = productoFinalNombre && productoFinalNombre !== producto
    ? {
        ...construirProductoEstructurado(temasProducto, { ...camposProducto, nombre: productoNombrado }),
        texto: productoNombrado,
        generadoPorIA: true,
      }
    : { ...productoDetalleBase, texto: productoNombrado, generadoPorIA: false };
  const situacionFinal = productoNombrado !== producto
    ? String(situacion).split(producto).join(productoNombrado)
    : situacion;

  const indicadoresActuales = codigosIndicadoresTrabajados(fasesSemanalesGeneradas);
  const indicadoresPrevios = new Set(
    (Array.isArray(indicadoresTrabajadosAntes) ? indicadoresTrabajadosAntes : [])
      .map(normalizarCodigoIndicador)
      .filter(Boolean)
  );
  const competenciasDetalleEnriquecidas = marcarIndicadoresPlan(enriquecerIndicadoresCurriculares(
    detalleTemprano,
    indicadoresActuales,
    indicadoresPrevios,
  ), rutaPlanMaestro);
  const indicadoresDetalle = competenciasDetalleEnriquecidas.flatMap((c) => c.indicadores || [])
    .filter((i) => typeof i === "object");
  const codigosDiagnosticoNorm = new Set(debilesDiagnostico.codigos.map(normalizarCodigoIndicador));
  const codigosEvaluacionSinTexto = [];
  const debilesEvaluacionesConTexto = (Array.isArray(indicadoresDebilesEvaluaciones) ? indicadoresDebilesEvaluaciones : [])
    .filter((codigo) => !codigosDiagnosticoNorm.has(normalizarCodigoIndicador(codigo)))
    .map((codigo) => {
      const ind = indicadoresDetalle.find((i) => normalizarCodigoIndicador(i.codigo) === normalizarCodigoIndicador(codigo));
      if (!ind?.descripcion) codigosEvaluacionSinTexto.push(codigo);
      return ind?.descripcion ? `${ind.codigo} — ${ind.descripcion}` : "";
    })
    .filter(Boolean);
  const especificacionCurricularUnidad = buildEspecificacionCurricular({
    mallaPayload, titulo: rutaCurricular.temas.join(" · ") || titulo, allInds, allComps, mallaContenidos, area: claveContenido, grado,
  });
  if (rutaPlanMaestro) {
    // Registro de calificaciones (4.3): solo los indicadores elegidos en el
    // plan, con el indicador RECORTADO como "Aspecto".
    const recortes = new Map(competenciasDetalleEnriquecidas
      .flatMap((comp) => comp.indicadores || [])
      .filter((ind) => ind?.recorte)
      .map((ind) => [ind.codigo, ind.recorte]));
    especificacionCurricularUnidad.indicadores = (especificacionCurricularUnidad.indicadores || [])
      .map((ind) => (recortes.has(ind.id) ? { ...ind, aspecto: recortes.get(ind.id), elegidoPlan: true } : ind));
  }

  const unidadResult = {
    tipoPlanificacion,
    curricularContentId: curricularDoc?.id || null,
    // IDs de todos los indicadores de la malla (base curricular de la unidad)
    curricularRefs: allInds.map(i => i.id).filter(Boolean),
    metadatos: {
      // Versión del código que generó la unidad: el pie del administrador la muestra (revisor, 2026-11-11).
      versionGenerador: versionDeBuild(),
      // Reglas del texto modelo vigentes al generar: 1 = Modelo-sección (g48b); 2 = sección principal, estructura, sin repetidos ni digital (g49); 3 = cobertura de secciones y secundarias con actividad (g50).
      reglasModelo: 3,
      titulo, grado, seccion, area, asignatura: asignaturaEf,
      nivel, ciclo, modalidad, jornada,
      duracion: `${numSemanas} semanas / ${numSemanas * horasSemanales} horas clase (${durMinEf} min c/u)`,
      horario: `${diasClaseFinal.join(", ")} · ${horasPorDiaEf} hora${horasPorDiaEf > 1 ? "s" : ""}/día · ${horasSemanales} horas/semana`,
      periodo, fechaInicio, nombreDocente, cedula, regional, distrito,
      centro, codigoCentro,
      asignaturasVinculadas: asignaturasVinculadasTexto
        ? asignaturasVinculadasTexto.split(",").map((s) => s.trim()).filter(Boolean)
        : [],
      productoFinal: productoNombrado,
      productoFinalDetalle,
      situacionPersonalizada: rutaPlanMaestro
        ? datos.planMaestro?.situacion?.origen === "real"
        : Boolean(situacionTexto),
      // Temas curriculares que el docente eligió integrar en la unidad
      // (vacío = trabaja solo el tema del título)
      temasIntegrados: rutaCurricular.temas,
      rutaCurricular,
    },
    ejesTematicos: ejesFinal,
    situacionAprendizaje: situacionFinal,
    ambienteAprendizaje: rutaPlanMaestro?.mapa ? ambienteDeMapa(rutaPlanMaestro.mapa) : ambiente,
    puntoPartida: construirPuntoPartida({
      textoDocente: puntoPartidaTexto,
      debilesDiagnostico: debilesDiagnostico.descripciones,
      // Las evaluaciones devuelven CÓDIGOS (IL-n): se muestran con su texto. Un
      // código sin texto en la malla no se le enseña al docente (lo ve el admin).
      debilesEvaluaciones: debilesEvaluacionesConTexto,
    }),
    modeloCurricularSuperior,
    competencias: (() => {
      // ÚNICA FUENTE: malla oficial en curricularContent (ya garantizada arriba).
      // fundamentales: nombres de CFs del área — COMPETENCIAS_FUND_POR_AREA siempre tiene valores
      // específica: especificaGrado (v1.3) o especifica (v1.1) de cada competencia del corpus
      // indicadores: indicadoresLogro[].descripcion (v1.3) o indicadores[].texto (v1.1)
      const fundamentales = compFundEf; // ya garantizado no vacío por COMPETENCIAS_FUND_POR_AREA
      const especificas = allComps
        .map(c => c.especificaGrado || c.especifica || c.descripcion || '')
        .filter(Boolean);
      const indicadores = allInds
        .slice(0, 9)
        .map(i => i.descripcion || i.texto || '')
        .filter(Boolean);
      return {
        fundamentales,
        especifica: especificas.slice(0, 2).join(' | ') || '',
        nivelMCERL: mallaPayload.nivelMCERL || null,
        indicadores,
      };
    })(),
    // Componente curricular POR COMPETENCIA (estructura oficial de la
    // Adecuación, como el documento modelo): cada Competencia Fundamental con
    // su Competencia Específica del ciclo y SUS indicadores, sin aplanar.
    // El campo `competencias` de arriba se conserva por compatibilidad con
    // unidades ya guardadas y otros consumidores.
    competenciasDetalle: competenciasDetalleEnriquecidas,
    matrizCurricularInterna: {
      visibleParaDocente: false,
      temaOficial: temaMallaStr || titulo,
      rutaCurricular,
      indicadoresTrabajadosUnidad: Array.from(indicadoresActuales),
      indicadoresTrabajadosAntes: Array.from(indicadoresPrevios),
      indicadoresPrecargadosTema: (especificacionCurricularUnidad.indicadoresTrabajo || []).map((ind) => ind.codigoOficial || ind.id || ind.codigo).filter(Boolean),
      fuenteIndicadoresPrecargados: especificacionCurricularUnidad.indicadoresTrabajoFuente || '',
      competencias: competenciasDetalleEnriquecidas,
      contenidosMalla: contenidosMallaEstado,
      contenidosSeleccionadosPDF: {
        conceptuales: contenidos.conceptuales,
        procedimentales: contenidos.procedimentales,
        actitudinales: contenidos.actitudinales,
      },
      progresionCurricular: modeloCurricularSuperior.progresion || [],
      arquitecturaCurricular: especificacionCurricularUnidad.arquitecturaCurricular || null,
    },
    contenidos,
    fasesSemanales: fasesSemanalesGeneradas,
    // Actividades que el COMBINADOR creó sin IA (mecánica probada + estructura
    // del día). Se cosechan como `cosechada` al guardar con opt-in, para que el
    // dueño las valide y el banco crezca con su propio material.
    combinacionesCreadas,
    especificacionCurricular: especificacionCurricularUnidad,
    // Trazabilidad: la malla EXACTA que produjo esta unidad. Ancla obligatoria
    // para la cosecha del Banco de Aprendizaje (verificarRefsContraMalla exige
    // igualdad de id/contentId contra la malla activa al servir).
    mallaRef: {
      id: curricularDoc.id || "",
      contentId: curricularDoc.contentId || mallaPayload.contentId || "",
      schemaVersion: versionMalla,
    },
    // Avisos de cobertura (ej. tema sin Capa 2) y de composición IA. Si un
    // proveedor falla, la unidad sigue entregándose con base curricular.
    advertencias: [...advertencias, ...advertenciasIA],
    fasesBaseCurricular,
    // Lo que pidió el docente, para «Regenerar esta fase» (texto JSON: el plan maestro
    // trae listas anidadas, que Firestore no admite)
    datosGeneracionJSON: datosGeneracionParaGuardar(datos),
    // Etapa 5 — copia compacta del plan maestro con el que se redactó la unidad
    // (fases, entregas, secciones, indicadores y semilla) y la ampliación de
    // DocenteOS, separada del contenido oficial (regla 4.6).
    ...(rutaPlanMaestro ? {
      planMaestro: {
        ...planMaestroParaGuardar(rutaPlanMaestro.plan),
        situacion: datos.planMaestro?.situacion || null,
      },
      ampliacionDocenteOS: ampliacionUsadaEnClases(recogerAmpliacion(fasesSemanalesGeneradas), fasesSemanalesGeneradas),
    } : {}),
  };

  // ── Secciones del documento modelo (2026-07-04) ────────────────────────────
  // Ejes contextualizados, nota institucional, checkpoint de mitad de unidad y
  // anexos A-L. Se añaden como campos nuevos: las unidades ya guardadas sin
  // estos campos siguen renderizando igual (el formateador los trata como
  // opcionales).
  onProgress?.("🎨 Armando tu documento MINERD (componente curricular, fases y anexos)...");

  unidadResult.ejesTematicosDetalle = construirEjesContextualizados(ejesFinal, {
    area: claveContenido, tema: titulo,
  });
  // 3A/6 — aportes REALES al producto (contrato de la IA) mapeados por semana
  // calendario: alimentan el checkpoint y el Anexo H, nunca plantilla
  // Viabilidad del tiempo: con plan maestro, los minutos del Desarrollo se
  // calculan por actividad; lo que no cabe se avisa, nunca se estira la clase.
  const avisosTiempo = [];
  const avisosClaseFinal = [];
  // Contenidos de la malla que no encajan en las clases: no se fuerzan; quedan para otras unidades (revisor g39,
  // aprobado por César el 2026-11-11). Una unidad no tiene que cubrir toda la malla del año.
  const paraOtras = rutaPlanMaestro?.mapa?.contenidosSinLugar || [];
  if (paraOtras.length) {
    const muestra = paraOtras.slice(0, 6).map((c) => `«${String(c).replace(/^[a-z]+:/, "").replace(/^Funcional:\s*/i, "").slice(0, 60)}»`).join(", ");
    avisosClaseFinal.push(`contenidos para otras unidades: ${paraOtras.length} de la malla no encajan en estas clases y no se fuerzan: ${muestra}${paraOtras.length > 6 ? ` y ${paraOtras.length - 6} más` : ""}.`);
  }
  const titulosVistos = new Set();
  if (rutaPlanMaestro) {
    // Con mapa de clases, cada clase ya trae sus indicadores: este ajuste los pisaba.
    if (!rutaPlanMaestro.contratos?.some((c) => c.mapaClases)) ajustarIndicadoresPorActividad(fasesSemanalesGeneradas, {
      plan: rutaPlanMaestro.plan,
      relaciones: especificacionCurricularUnidad.arquitecturaCurricular?.evaluacion?.relacionesMalla || [],
      elegidos: competenciasDetalleEnriquecidas.flatMap((c) => c.indicadores || [])
        .filter((i) => i?.aplicaTemaActual).map((i) => i.codigo || i.id),
    });
    (fasesSemanalesGeneradas || []).flatMap((f) => f.dias || []).flatMap((d) => d.momentos || []).forEach((m) => {
      // Si una actividad cuenta con un invitado, también es un recurso de la clase.
      if (m?.recursos && (m.actividades || []).some((a) => /invitad/i.test(String(a)))) {
        m.recursos.humanos = "Docente, estudiantes e invitado";
      }
    });
    (fasesSemanalesGeneradas || []).flatMap((f) => f.dias || []).forEach((d, i) => {
      const desarrollo = (d.momentos || []).find((m) => m?.nombre === "Desarrollo");
      if (d.fijoDelMapa && desarrollo) {
        desarrollo.evaluacion = { ...desarrollo.evaluacion, ...d.fijoDelMapa.evaluacion };
        // Cierre con mapa: autoevaluación y coevaluación con criterios de proceso (I-20).
        const cierreMapa = (d.momentos || []).find((m) => m?.nombre === "Cierre");
        if (cierreMapa) cierreMapa.evaluacion = { ...cierreMapa.evaluacion, ...EVALUACION_CIERRE_MAPA };
        // Inicio con mapa: observación directa sin instrumento formal; Registro anecdótico (Anexo C) solo si se anota algo.
        const inicioMapa = (d.momentos || []).find((m) => m?.nombre === "Inicio");
        if (inicioMapa) inicioMapa.evaluacion = { ...inicioMapa.evaluacion, ...EVALUACION_INICIO_MAPA };
        desarrollo.recursos = { ...desarrollo.recursos, humanos: d.fijoDelMapa.humanos, didacticos: d.fijoDelMapa.didacticos, tecnologicos: "No requerido para esta actividad" };
        // Los pasos del banco ya traen sus firmas.
        if (!d.minutosSecuencia?.length) desarrollo.actividades = conFirmas(desarrollo.actividades || [], d.tareasMapa, d.tareaIdsDesarrollo);
        const inicio = (d.momentos || []).find((m) => m?.nombre === "Inicio");
        // Se sustituye y no se quita: el Inicio tiene 5 posiciones fijas.
        if (d.fijoDelMapa.primeraClase && inicio) {
          inicio.actividades = inicioPresentacion(inicio.actividades || [], {
            producto: rutaPlanMaestro.plan?.producto,
            secciones: rutaPlanMaestro.mapa?.secciones || [],
            semillaId: semillaVigente(datos.planMaestro?.situacion),
          });
          const minutosInicio = minutosInicioPresentacion(Number.parseInt(String(inicio.tiempo || ""), 10) || 0);
          if (minutosInicio) inicio.minutosActividad = minutosInicio;
        }
        // La clase 2 retoma el acuerdo: la IA le atribuía a la clase 1 lo que no hizo.
        if (d.fijoDelMapa.segundaClase && inicio?.actividades?.length > 1) {
          inicio.actividades[1] = RETROALIMENTACION_SEGUNDA_CLASE;
          if (inicio.actividadesDetalle?.[1]?.texto) inicio.actividadesDetalle[1].texto = RETROALIMENTACION_SEGUNDA_CLASE;
        }
        sinGrabado(d.momentos);
        const corregidos = [];
        conTitulosCorregidos(d, { modeloFicticio: d.fijoDelMapa.modeloFicticio, nombreModelo: d.fijoDelMapa.nombreModelo, tituloTarea: d.fijoDelMapa.tituloTarea, corregidos });
        conReemplazos(d, d.fijoDelMapa.reemplazos);
        corregidos.forEach((t) => avisosClaseFinal.push(`clase ${i + 1}: ℹ código: ${t}`));
        if (d.fijoDelMapa.modeloFicticio) {
          const quitados = [];
          sinLugaresEnClase(d, quitados).forEach((t) => avisosClaseFinal.push(`clase ${i + 1}: nombra un lugar que no consta en la tabla común: «${t}»`));
          [...new Set(quitados)].forEach((t) => avisosClaseFinal.push(`clase ${i + 1}: ℹ código: se quitó un lugar que no consta en la tabla común: «${t}»`));
        }
        sinEquipos(d.momentos, d.fijoDelMapa.didacticos).forEach((m) => avisosClaseFinal.push(`clase ${i + 1}: usa un equipo que el mapa no prevé: «${m}»`));
        // El texto modelo tampoco puede suponer tecnología.
        const enModelo = sinEquiposEnModelo(d);
        if (enModelo.cambios) avisosClaseFinal.push(`clase ${i + 1}: ℹ código: el texto modelo nombraba un equipo que el mapa no prevé (${enModelo.cambios} línea${enModelo.cambios > 1 ? "s" : ""})`);
        enModelo.restantes.forEach((m) => avisosClaseFinal.push(`clase ${i + 1}: el texto modelo usa un equipo que el mapa no prevé: «${m}»`));
        // El título nunca es el nombre interno de la tarea («Corregir, probar y verificar datos»): lo escribe el código.
        const nombreInterno = String(d.tareasMapa?.[0]?.nombre || "").trim().toLowerCase();
        const tituloActual = String(d.titulo || "").trim().toLowerCase();
        if (nombreInterno && d.fijoDelMapa.tituloTarea && (tituloActual === nombreInterno || tituloActual.startsWith(`${nombreInterno}:`))) {
          avisosClaseFinal.push(`clase ${i + 1}: ℹ código: título con el nombre de la tarea «${d.titulo}»`);
          d.titulo = d.fijoDelMapa.tituloTarea;
        }
        if (typeof d.titulo === "string") d.titulo = conConcordanciaEnTitulo(d.titulo);
        // El título refleja la función de la clase: «Explorando…» no titula comentar ni comprar.
        if (tituloConLaFuncion(d, d.fijoDelMapa.tituloTarea)) avisosClaseFinal.push(`clase ${i + 1}: ℹ código: el título no correspondía a la función de la clase`);
        // Un título no pasa de 10 palabras.
        if (typeof d.titulo === "string") {
          const corto = tituloCorto(d.titulo, d.fijoDelMapa.tituloTarea);
          if (corto !== d.titulo) { avisosClaseFinal.push(`clase ${i + 1}: ℹ código: título largo «${d.titulo}»`); d.titulo = corto; }
        }
        // El título lo escribe el código desde la función y la sección de la clase (revisor de g42a); el de la IA queda en tituloIA.
        if (d.fijoDelMapa.tituloTarea) d.titulo = d.fijoDelMapa.tituloTarea;
        // La sección del título es la principal que fija el mapa (revisor de g49): no se cambia por lo que la IA redactó.
        // Dos clases no se llaman igual: la repetida toma el nombre de su tarea, y si ese también está, lleva su número.
        const claveTitulo = String(d.titulo || "").trim().toLowerCase();
        // También los casi iguales («Explorando frases útiles para el aula» / «…en el Aula»): la IA los repite con otra preposición o mayúsculas.
        const seParece = (t) => [...titulosVistos].some((v) => titulosSimilares(v, t, 0.6, rutaPlanMaestro?.plan?.producto || ""));
        if (claveTitulo && seParece(claveTitulo)) {
          const anterior = d.titulo;
          const propio = d.fijoDelMapa.tituloTarea;
          // Si el de la primera tarea también se parece («Analizando un modelo» tras «Analizando una pieza modelo»), el de otra tarea de la clase.
          const otro = (d.fijoDelMapa.titulosTareas || []).find((x) => !seParece(String(x).trim().toLowerCase()));
          if (otro) {
            d.titulo = otro;
            avisosClaseFinal.push(`clase ${i + 1}: ℹ código: título repetido «${anterior}»`);
          } else if (propio) {
            d.titulo = `${propio} (clase ${i + 1})`;
            avisosClaseFinal.push(`clase ${i + 1}: ℹ código: título repetido «${anterior}», lleva el número de la clase`);
          } else avisosClaseFinal.push(`clase ${i + 1}: título repetido: «${anterior}»`);
        }
        titulosVistos.add(String(d.titulo || "").trim().toLowerCase());
        motivosClaseFinal(d).forEach((m) => avisosClaseFinal.push(`clase ${i + 1}: ${m}`));
        delete d.fijoDelMapa;
      }
      if (!desarrollo?.actividades?.length) return;
      const total = Number.parseInt(String(desarrollo.tiempo || ""), 10) || 0;
      // Con mapa, el Desarrollo tiene al menos 3 actividades (revisor de g49): si la IA dejó 2 tras su reintento, el código
      // añade la comprobación con los criterios de éxito, que vale para cualquier tarea, y los minutos se reparten con tope.
      if (d.tareasMapa?.length && desarrollo.actividades.length < 3) {
        const comprobar = "Comprueban (en parejas) lo hecho con los criterios de éxito de la clase y anotan una mejora para la próxima versión.";
        desarrollo.actividades = [...desarrollo.actividades, typeof desarrollo.actividades[0] === "string" ? comprobar : { ...desarrollo.actividades[0], texto: comprobar }];
        if (Array.isArray(d.tareaIdsDesarrollo) && d.tareaIdsDesarrollo.length) d.tareaIdsDesarrollo = [...d.tareaIdsDesarrollo, d.tareaIdsDesarrollo[d.tareaIdsDesarrollo.length - 1]];
        if (Array.isArray(d.minutosSecuencia)) d.minutosSecuencia = null;
        avisosClaseFinal.push(`clase ${i + 1}: ℹ código: el Desarrollo tenía menos de 3 actividades; se añadió la comprobación con los criterios de éxito`);
      }
      // Con mapa y una actividad por tarea, los minutos son los de la fila.
      const soloAcuerdo = d.tareasMapa?.length === 1 && d.tareasMapa[0].clave === "acordar";
      const tareaIds = d.tareaIdsDesarrollo?.length === desarrollo.actividades.length ? d.tareaIdsDesarrollo : [];
      const delMapa = (d.minutosSecuencia?.length === desarrollo.actividades.length && [...d.minutosSecuencia])
        || (soloAcuerdo && minutosConDiagnostico(desarrollo.actividades, total))
        || (d.tareasMapa?.length ? minutosPorTarea(d.tareasMapa, tareaIds) : null)
        || (d.tareasMapa?.length === desarrollo.actividades.length ? d.tareasMapa.map((t) => t.minutos) : null);
      delete d.tareaIdsDesarrollo;
      delete d.minutosSecuencia;
      // La diferencia con el total va en proporción y ninguna actividad pasa de 12 min, salvo producción extensa o la prueba con la audiencia.
      const { minutos, necesarios } = delMapa
        ? { minutos: minutosConTope(delMapa, desarrollo.actividades, total), necesarios: 0 }
        : minutosPorDemanda({ totalMinutos: total, actividades: desarrollo.actividades });
      desarrollo.minutosActividad = minutos;
      // Presupuesto del Desarrollo (revisor de g57): cada secundaria que escribió el código entre 5 y 8 min y todas juntas
      // como máximo la mitad; la principal el resto. Ninguna actividad baja de 4 min: si no alcanza, se fusionan las de la IA.
      const textoAct = (a) => String(typeof a === "string" ? a : a?.texto || "");
      const delCodigo = (a) => /(, sección «[^»]+»[^:]*|por estaciones\).*): [^;]+; queda en la carpeta\.$/.test(textoAct(a));
      const fasesDesarrollo = Array.isArray(d.fasesPorActividad?.Desarrollo) ? d.fasesPorActividad.Desarrollo : null;
      const fusionarDos = (j) => {
        const unir = (x, y) => `${textoAct(x).replace(/[.\s]+$/, "")}, y ${textoAct(y).charAt(0).toLowerCase()}${textoAct(y).slice(1)}`;
        const a0 = desarrollo.actividades[j]; const a1 = desarrollo.actividades[j + 1];
        desarrollo.actividades.splice(j, 2, typeof a0 === "string" ? unir(a0, a1) : { ...a0, texto: unir(a0, a1) });
        minutos.splice(j, 2, (minutos[j] || 0) + (minutos[j + 1] || 0));
        if (fasesDesarrollo) fasesDesarrollo.splice(j + 1, 1);
      };
      for (let vuelta = 0; vuelta < 6; vuelta += 1) {
        const secundarias = desarrollo.actividades.map((a, k) => k).filter((k) => d.seccionPrincipalMapa && delCodigo(desarrollo.actividades[k]));
        const deIA = desarrollo.actividades.map((a, k) => k).filter((k) => !secundarias.includes(k));
        const { secundaria, principal } = presupuestoDesarrollo(total || minutos.reduce((x, y) => x + y, 0), secundarias.length);
        const reparto = repartoConMinimo(deIA.map((k) => minutos[k]), principal);
        if (reparto.fusionar && deIA.length > 1) {
          // Las dos de la IA seguidas (y de la misma fase) con menos minutos juntas.
          const pares = deIA.slice(0, -1).map((k, x) => [k, deIA[x + 1]]).filter(([p, q]) => q === p + 1 && (!fasesDesarrollo || fasesDesarrollo[p] === fasesDesarrollo[q]));
          const par = pares.sort((x, y) => (minutos[x[0]] + minutos[x[1]]) - (minutos[y[0]] + minutos[y[1]]))[0];
          if (!par) break;
          fusionarDos(par[0]);
          avisosClaseFinal.push(`clase ${i + 1}: ℹ código: se unieron dos actividades del Desarrollo para que ninguna baje de 4 min`);
          continue;
        }
        secundarias.forEach((k) => { minutos[k] = secundaria; });
        deIA.forEach((k, x) => { if (reparto.minutos[x] != null) minutos[k] = reparto.minutos[x]; });
        break;
      }
      desarrollo.minutosActividad = minutos;
      delete d.seccionPrincipalMapa;
      if (necesarios > total) avisosTiempo.push(`clase ${i + 1}: el Desarrollo necesita unos ${necesarios} min y tiene ${total}`);
    });
  }
  const aportesProducto = (fasesSemanalesGeneradas || [])
    .flatMap((f) => f.dias || [])
    .filter((d) => d.aporteProducto)
    .map(aporteDeClase);

  // R3 — corpus del documento completo para detectar productos-fantasma:
  // nombres de fase, intenciones pedagógicas, títulos de día y evidencias (es
  // donde la IA suele acuñar un 2º producto tipo "Daily Routine Script").
  const corpusDocumento = (fasesSemanalesGeneradas || []).flatMap((f) => [
    f.nombre,
    ...(f.dias || []).flatMap((d) => [
      d.titulo,
      d.intencionPedagogica,
      ...(d.momentos || []).map((mom) => mom.evidencias),
    ]),
  ]).filter(Boolean);

  unidadResult.notaInstitucional = notaSinPlanBSiNoHayTecnologia(construirNotaInstitucional({
    clasesPorSemana: diasClaseFinal.length,
    durMin: durMinEf,
    producto: productoNombrado,
    nivel,
  }), unidadResult.ambienteAprendizaje);
  unidadResult.checkpointFormativo = construirCheckpointFormativo({
    tema: titulo, producto: productoNombrado, numSemanas,
    aportesHastaMitad: aportesProducto
      .filter((a) => a.semana <= Math.ceil(numSemanas / 2))
      .map((a) => a.texto),
  });
  // El Anexo J diagnostica lo que la clase 1 hace de verdad (con mapa de clases); sin mapa, su plantilla.
  const diagnosticoClase1 = diagnosticoDeFases(fasesSemanalesGeneradas, Boolean(rutaPlanMaestro?.mapa));
  const anexosBase = construirAnexosUnidad({
    diagnosticoClase1,
    area: claveContenido,
    tema: titulo,
    producto: productoNombrado,
    // 6 — glosario con el vocabulario REAL de TODOS los temas trabajados en la
    // unidad (no solo el primero): se recoge de contenidos.porTema, que ya trae
    // los términos limpios por tema. Fallback a la unión cruda de la malla.
    vocabulario: textosUnicos(
      (contenidos.porTema || []).flatMap((t) => t.vocabulario || [])
    ).length
      ? textosUnicos((contenidos.porTema || []).flatMap((t) => t.vocabulario || [])).slice(0, 24)
      : (mallaContenidos.vocabulario || []).slice(0, 20),
    fases: unidadResult.fasesSemanales || [],
    numSemanas,
    aportesProducto,
    indicadoresPriorizados: competenciasDetalleEnriquecidas
      .flatMap((comp) => comp.indicadores || [])
      .filter((ind) => ind.aplicaTemaActual),
    relacionesCriterioIndicador:
      especificacionCurricularUnidad.arquitecturaCurricular?.evaluacion?.relacionesMalla
      || especificacionCurricularUnidad.arquitecturaCurricular?.evaluacion?.relacionesCriterioIndicador || [],
    ampliacion: unidadResult.ampliacionDocenteOS || [],
    terminosSecciones: unidadResult.planMaestro?.terminosSecciones || {},
    audienciaPrincipal: audienciasPlan.principal,
    audienciaCompleta: situacionPlan?.audiencia || "",
    secciones: unidadResult.planMaestro?.secciones || [],
    fasesPlan: unidadResult.planMaestro?.fases || [],
    recursosTecnologicos: (unidadResult.fasesSemanales || [])
      .flatMap((fase) => fase.dias || [])
      .flatMap((dia) => dia.momentos || [])
      .map((momento) => momento.recursos?.tecnologicos || "")
      .filter(Boolean),
  });
  // Mapa de clases: Anexos H e I se calculan de las clases, sección por sección; nada se graba.
  unidadResult.anexos = rutaPlanMaestro?.mapa
    ? JSON.parse(JSON.stringify({
      ...anexosBase,
      organizadorProducto: organizadorDesdeMapa(rutaPlanMaestro.mapa, {
        producto: productoNombrado,
        piezas: unidadResult.planMaestro?.piezasSecciones,
        propositos: unidadResult.planMaestro?.propositosSecciones,
      }),
      checklistProducto: checklistDesdeMapa(rutaPlanMaestro.mapa, productoNombrado),
      neaePorPerfil: (anexosBase.neaePorPerfil || []).map(adaptacionSinTecnologia),
    }).replaceAll("observado o grabado", "observado"))
    : anexosBase;
  // Todo el texto generado, sin video ni proyector: también el detalle de evidencias, las adaptaciones NEAE y las observaciones (g24).
  if (rutaPlanMaestro?.mapa) {
    // Observaciones de la fase: las escribe el código; la IA inventaba resultados de clases que aún no se dan (g27).
    conObservacionesFijas(unidadResult.fasesSemanales);
    sinEstrategiasAjenas(unidadResult.fasesSemanales, estrategiaFinal);
    // Recursos sin restos truncados de la IA («Tex... `, Gráf...», revisor g35): lo dañado se quita o se repone de la fila.
    {
      const diasTodos = (unidadResult.fasesSemanales || []).flatMap((f) => f?.dias || []);
      recursosSinTruncar(diasTodos, diasTodos.map((d) => d?.fijoDelMapa?.didacticos || ""));
      // A1: si la IA omitió la comprobación del nivel satisfactorio en todos sus intentos, la escribe el código.
      const conNivel = conNivelSatisfactorio(diasTodos);
      if (conNivel.length) {
        const resueltas = new Set(conNivel.map(String));
        const sigue = (a) => !(/nadie comprueba el nivel satisfactorio/.test(a) && resueltas.has((String(a).match(/^Clase (\d+):/) || [])[1]));
        avisosRedaccionIA.splice(0, avisosRedaccionIA.length, ...avisosRedaccionIA.filter(sigue));
        avisosRedaccionIA.push(`ℹ código: clase ${conNivel.join(", ")} sin comprobación del nivel satisfactorio; se añadió la actividad fija`);
      }
    }
    // Adaptaciones NEAE de cada fase: las escribe el código desde un menú fijo de adaptaciones físicas (revisor,
    // 2026-11-11). El aula del mapa no declara tecnología («ninguna clase depende de electricidad o internet»).
    const enNea = adaptacionesNEAEDelMenu(unidadResult.fasesSemanales, { conTecnologia: false });
    const limpieza = [sinEquiposEnTodo(unidadResult.fasesSemanales), sinEquiposEnTodo(unidadResult.anexos)];
    const cambiados = limpieza.reduce((n, l) => n + l.cambios, 0) + enNea;
    const sinResolver = [...new Set(limpieza.flatMap((l) => l.restantes))].slice(0, 6);
    unidadResult.avisosRedaccion = [
      ...(unidadResult.avisosRedaccion || []),
      ...(cambiados ? [`ℹ código: ${cambiados} texto(s) nombraban video o proyector; se cambiaron por «ejemplo» y «pizarra»`] : []),
      ...sinResolver.map((t) => `nombra un equipo que el mapa no prevé: «${t}»`),
    ];
  }
  // Con mapa, cada clase dice qué criterios de sus instrumentos evalúa (I-20).
  if (rutaPlanMaestro?.mapa) vincularInstrumentosConClases((unidadResult.fasesSemanales || []).flatMap((fase) => fase.dias || []), unidadResult.anexos, dimensionesDeClase);
  if (rutaPlanMaestro) {
    // Con plan maestro el Anexo A sigue la plantilla de la Guía 2025.
    unidadResult.anexos.rubricaPlan = construirRubricaPlan({
      competenciasDetalle: competenciasDetalleEnriquecidas,
      estructuraIndicadores: rutaPlanMaestro.estructura?.indicadores || [],
    });
  }

  // Control de pertinencia del producto final (determinista, no bloqueante):
  // alerta si la secuencia deriva hacia un tema paralelo, si el producto no
  // progresa (última semana desde cero), si aparece un producto-fantasma (R3) o
  // si una fase enseña algo que la rúbrica final no evalúa (R5). Corre DESPUÉS de
  // construir los anexos para poder leer la rúbrica (anexos.indicadoresRubrica) y
  // los indicadores que cada fase trabajó. Se añade a las advertencias que ya ve
  // el docente; NO altera la unidad ni la distribución.
  unidadResult.advertencias = [
    ...(unidadResult.advertencias || []),
    ...validarCoherenciaProducto({
      producto: productoNombrado,
      temaCentral: temaMallaStr || titulo,
      seccionesProducto: unidadResult.planMaestro?.secciones || [],
      aportesProducto,
      numSemanas,
      corpusDocumento,
      indicadoresRubrica: unidadResult.anexos?.indicadoresRubrica || [],
      indicadoresPorFase: (unidadResult.fasesSemanales || []).map((fase) => ({
        numero: fase.numero,
        nombre: fase.nombre,
        indicadores: fase.indicadoresAvance || [],
      })),
      asignaturasVinculadas: unidadResult.metadatos?.asignaturasVinculadas || [],
      textoSituacion: [
        unidadResult.situacionAprendizaje || "",
        ...(Array.isArray(unidadResult.ejesTematicos) ? unidadResult.ejesTematicos : []),
      ].filter(Boolean).join(" · "),
    }),
  ];

  // Validador global del plan maestro (capa 5, Etapa 6): indicador sin
  // actividad o fase sin entrega detiene la entrega; las repeticiones de tema o
  // producto entre actividades, la síntesis, la progresión de verbos y las
  // expresiones (regla 4.4) se avisan sin bloquear.
  if (unidadResult.planMaestro) {
    const global = validarUnidadPlanMaestro(unidadResult);
    if (global.errores.length) {
      throw new Error(`Validación del plan maestro: ${global.errores.join("; ")}.`);
    }
    if (global.avisos.length) {
      // Ajustes de la generación (regla 4.4) que el docente no puede aplicar:
      // van aparte y solo los ve el administrador (decisión de César, 2026-11-03).
      unidadResult.avisosRedaccion = [...global.avisos];
    }
    // Mapa de clases: lo que solo se ve mirando la unidad entera. Va al administrador.
    if (rutaPlanMaestro?.mapa) {
      const revision = revisarUnidadConMapa(
        (unidadResult.fasesSemanales || []).flatMap((f) => f.dias || []), rutaPlanMaestro.mapa.filas,
      );
      const noVistos = contenidosNoVistosEnUnidad((unidadResult.fasesSemanales || []).flatMap((f) => f.dias || []), rutaPlanMaestro.mapa.filas);
      unidadResult.avisosRedaccion = [...(unidadResult.avisosRedaccion || []), ...revision, ...noVistos];
    }
    // Lo flexible del Desarrollo y del Cierre que la IA no cumplió: se aceptó
    // sin reintento pagado y se avisa al admin (decisión de César, 2026-11-03).
    titulosParecidos((fasesSemanalesGeneradas || []).flatMap((f) => f.dias || []).map((d) => d.titulo))
      .forEach(([a, b]) => avisosClaseFinal.push(`clase ${b}: título casi igual al de la clase ${a}`));
    unidadResult.avisosRedaccion = [...(unidadResult.avisosRedaccion || []), ...avisosRedaccionIA, ...avisosClaseFinal];
  }

  // Datos del grupo que faltan o no encajan: solo los ve el administrador.
  const avisosGrupo = [
    ...(avisosTiempo.length ? [`Tiempo: ${avisosTiempo.join("; ")}.`] : []),
    ...(Array.isArray(avisosDatosGrupo) ? avisosDatosGrupo : []),
    ...(unidadResult.anexos?.avisosSeleccion?.length ? [`Selección curricular por revisar: ${unidadResult.anexos.avisosSeleccion.join("; ")}.`] : []),
    ...(unidadResult.anexos?.avisosEvidencia?.length ? [`Evidencias por planificar: ${unidadResult.anexos.avisosEvidencia.join("; ")}.`] : []),
    ...(seccionesSinFinal(unidadResult.anexos?.organizadorProducto).length ? [`Secciones sin pieza final: ${seccionesSinFinal(unidadResult.anexos.organizadorProducto).join(", ")}.`] : []),
    ...(codigosEvaluacionSinTexto.length ? [`Evaluaciones: códigos fuera de esta malla, omitidos del Punto de partida: ${codigosEvaluacionSinTexto.join(", ")}.`] : []),
  ].filter(Boolean);
  // La concordancia de «guía» también en los anexos (Anexo K de Escuela).
  if (rutaPlanMaestro?.mapa && unidadResult.anexos) conGuiaEnTextos(unidadResult.anexos);
  // El panel del administrador: una línea por aviso, en orden y con tope de tamaño.
  const avisosPanel = avisosParaAdministrador([...(unidadResult.avisosRedaccion || []), ...avisosGrupo]);
  if (avisosPanel.length) unidadResult.avisosRedaccion = avisosPanel;

  // R1 FINAL sobre el DOCUMENTO RENDERIZADO completo (no solo el JSON de la
  // IA): atrapa cualquier placeholder o campo vacío que entre por código
  // residual antes de entregar la unidad al docente.
  onProgress?.("✅ Revisión final: verificando que ninguna sección quede vacía...");
  const htmlRenderizado = formatearUnidadHTML(unidadResult);
  validarUnidadRenderizada(unidadResult, htmlRenderizado);

  return unidadResult;
};

// ─── R1 final: validación del documento renderizado ──────────────────────────
// El esquema MINERD no admite campos vacíos ni placeholders. Esta validación
// recorre la unidad Y el HTML renderizado; cualquier hueco detiene la entrega.
// (La lista de placeholders y el localizador viven en bancoConocimientoService
// — misma higiene en la subida al Banco y en el render.)

export const validarUnidadRenderizada = (unidad, html = "") => {
  const errores = [];
  const vacio = (v) => !String(v ?? "").trim();

  if (vacio(unidad?.situacionAprendizaje)) errores.push("SITUACIÓN DE APRENDIZAJE vacía");
  if (vacio(unidad?.ambienteAprendizaje)) errores.push("AMBIENTE DE APRENDIZAJE vacío");
  if ((unidad?.anexos?.rubricaProducto || []).length > 6) {
    errores.push(`RÚBRICA FINAL excesiva (${unidad.anexos.rubricaProducto.length} criterios; máximo 6)`);
  }
  if (unidad?.anexos?.rubricaTrazable) {
    (unidad.anexos.rubricaProducto || []).forEach((criterio, index) => {
      const ref = `RÚBRICA criterio ${index + 1}`;
      if (
        vacio(criterio.indicadorCodigo)
        && vacio(criterio.indicadorDescripcion)
        && !["requiere_revision", "fuera_de_seleccion"].includes(criterio.estadoTrazabilidad)
      ) {
        errores.push(`${ref} sin indicador curricular vinculado`);
      }
      if (
        criterio.estadoTrazabilidad === "relacionado"
        && (vacio(criterio.criterioOficialId) || vacio(criterio.criterioOficialTexto))
      ) {
        errores.push(`${ref} relacionado sin criterio oficial`);
      }
      if (vacio(criterio.evidencia)) errores.push(`${ref} sin evidencia observable`);
      if (vacio(criterio.piezaProducto)) errores.push(`${ref} sin pieza del producto vinculada`);
    });
    const recursosPrevistos = unidad.anexos.recursosTecnologicosPrevistos || [];
    const recursosConPlan = new Set((unidad.anexos.planB || []).map((item) => String(item.recurso || "").trim()));
    recursosPrevistos.forEach((recurso) => {
      if (!recursosConPlan.has(String(recurso).trim())) {
        errores.push(`PLAN B sin alternativa para el recurso tecnológico "${recurso}"`);
      }
    });
  }
  if (unidad?.anexos?.instrumentosTrazables) {
    const gruposInstrumentos = [
      ["lista de cotejo", unidad.anexos.listaCotejoOral || []],
      ["autoevaluación", unidad.anexos.autoevaluacion || []],
      ["coevaluación", unidad.anexos.coevaluacion || []],
      ["escala de valoración", unidad.anexos.escalaValoracion || []],
      ["diagnóstica", unidad.anexos.diagnostica || []],
      ["registro anecdótico", unidad.anexos.registroAnecdotico?.trazabilidad
        ? [unidad.anexos.registroAnecdotico.trazabilidad]
        : []],
    ];
    gruposInstrumentos.forEach(([nombre, items]) => {
      if (!items.length) errores.push(`INSTRUMENTO ${nombre} sin ítems trazables`);
      items.forEach((item, index) => {
        const ref = `INSTRUMENTO ${nombre}, ítem ${index + 1}`;
        if (
          vacio(item.indicadorCodigo)
          && vacio(item.indicadorDescripcion)
          && !["requiere_revision", "fuera_de_seleccion"].includes(item.estadoTrazabilidad)
        ) {
          errores.push(`${ref} sin indicador`);
        }
        if (
          item.estadoTrazabilidad === "relacionado"
          && (vacio(item.criterioOficialId) || vacio(item.criterioOficialTexto))
        ) {
          errores.push(`${ref} relacionado sin criterio oficial`);
        }
        for (const campo of ["evidencia", "piezaProducto", "actividadOrigen", "destinoRegistro"]) {
          if (vacio(item[campo])) errores.push(`${ref} sin ${campo}`);
        }
      });
    });
  }

  const aportesVistos = new Map();

  for (const col of ["conceptuales", "procedimentales", "actitudinales"]) {
    if (!unidad?.contenidos?.[col]?.length) errores.push(`CONTENIDOS ${col} vacíos`);
  }

  const detalle = Array.isArray(unidad?.competenciasDetalle) ? unidad.competenciasDetalle : [];
  if (!detalle.length) errores.push("tabla de competencias e indicadores vacía");
  detalle.forEach((c, i) => {
    if (vacio(c.especifica)) errores.push(`competencia ${i + 1} sin específica`);
  });
  // Indicadores: exige que la tabla tenga indicadores EN CONJUNTO. Una
  // competencia puntual sin indicadores en la malla se muestra con la nota
  // honesta del formatter ("Sin indicadores en la malla…"), no bloquea.
  if (detalle.length && !detalle.some((c) => c.indicadores?.length)) {
    errores.push("ninguna competencia tiene indicadores de logro (revisa el corpus del Banco de Conocimiento)");
  }

  (unidad?.fasesSemanales || []).forEach((fase) => {
    if (!fase.indicadoresAvance?.length) errores.push(`fase ${fase.numero} sin indicadores de avance`);
    (fase.dias || []).forEach((dia) => {
      const ref = `fase ${fase.numero}, clase ${dia.numeroGlobal || dia.numero}`;
      const aporte = String(dia.aporteProducto || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (aporte) {
        if (aportesVistos.has(aporte)) errores.push(`${ref}: aporteProducto duplicado con ${aportesVistos.get(aporte)}`);
        else aportesVistos.set(aporte, ref);
      }
      if (vacio(dia.titulo)) errores.push(`${ref}: sin título`);
      if (vacio(dia.intencionPedagogica)) errores.push(`${ref}: sin intención pedagógica`);
      if (!dia.criteriosExito?.length) errores.push(`${ref}: sin criterios de éxito`);
      (dia.momentos || []).forEach((mom) => {
        const mref = `${ref}, ${mom.nombre}`;
        if (!mom.actividades?.filter((a) => !vacio(a)).length) errores.push(`${mref}: sin actividades`);
        if (vacio(mom.evidencias)) errores.push(`${mref}: sin evidencias`);
        if (!mom.metacognicion?.filter((q) => !vacio(q)).length) errores.push(`${mref}: sin metacognición`);
        for (const campo of ["tipo", "agente", "tecnica", "instrumento"]) {
          if (vacio(mom.evaluacion?.[campo])) errores.push(`${mref}: evaluación sin ${campo}`);
        }
        if (vacio(mom.recursos?.humanos)) errores.push(`${mref}: sin recursos humanos`);
        if (vacio(mom.recursos?.didacticos)) errores.push(`${mref}: sin recursos didácticos`);
        if (/pizarr[oó]n|marcadores/i.test(String(mom.recursos?.tecnologicos || ""))) {
          errores.push(`${mref}: pizarrón o marcadores mal clasificados como recursos tecnológicos`);
        }

        // Contrato de estilo MINERD: voz verbo-inicial en toda actividad
        for (const act of mom.actividades || []) {
          const voz = validarVozActividad(act);
          if (!voz.ok) errores.push(`${mref}: voz — ${voz.motivo}`);
        }
      });

      // Inicio canónico del formato oficial: 5 posiciones fijas
      const actsInicio = (dia.momentos || [])[0]?.actividades || [];
      if (actsInicio.length !== 5) {
        errores.push(`${ref}: el Inicio no tiene las 5 posiciones canónicas (tiene ${actsInicio.length})`);
      } else {
        if (!String(actsInicio[0]).startsWith("Responden al saludo")) {
          errores.push(`${ref}: posición 1 del Inicio no es el saludo canónico`);
        }
        if (!String(actsInicio[4]).startsWith("Escuchan la intención pedagógica")) {
          errores.push(`${ref}: posición 5 del Inicio no es la intención pedagógica`);
        }
      }
    });
  });

  // Placeholders legacy: se buscan SOLO en las secciones que se RENDERIZAN y
  // que llena el código o el corpus. Ni el texto de la IA (lenguaje pedagógico
  // normal) ni datos internos no renderizados (contenidosSintesis del modelo
  // superior) pueden bloquear. El hallazgo reporta la RUTA exacta.
  const seccionesRenderizadas = {
    "CONTENIDOS": unidad?.contenidos,
    "situacionAprendizaje": unidad?.situacionAprendizaje,
    "ambienteAprendizaje": unidad?.ambienteAprendizaje,
    "notaInstitucional": unidad?.notaInstitucional,
    "ejesTematicosDetalle": unidad?.ejesTematicosDetalle,
    "anexos": unidad?.anexos,
    "modeloCurricularSuperior.ejes": unidad?.modeloCurricularSuperior?.ejes,
    "modeloCurricularSuperior.progresion": unidad?.modeloCurricularSuperior?.progresion,
    "competenciasDetalle": unidad?.competenciasDetalle,
  };
  for (const [ruta, valor] of Object.entries(seccionesRenderizadas)) {
    for (const hallazgo of localizarPlaceholdersProhibidos(valor, ruta)) {
      errores.push(`placeholder legacy en ${hallazgo.ruta}: "${hallazgo.cadena}" — depura esa línea del JSON en el Banco de Conocimiento`);
    }
  }
  if (/<li>\s*<\/li>/.test(html)) errores.push("ítem de lista vacío en el documento renderizado");
  if (/>\s*undefined\s*</.test(html)) errores.push('texto "undefined" en el documento renderizado');

  if (errores.length) {
    const muestra = errores.slice(0, 8).join("; ");
    const extra = errores.length > 8 ? ` (+${errores.length - 8} más)` : "";
    throw new Error(`R1: documento renderizado incompleto — ${muestra}${extra}`);
  }
  return true;
};

// ─── Formateador HTML para PDF ────────────────────────────────────────────────

export const formatearUnidadHTML = (unidad, logoUrl = "", { pieAdmin = "" } = {}) => {
  if (!unidad) return "";
  // Metadatos escapados una sola vez (nombre docente, centro, título, etc.).
  const m = escProfundo(unidad.metadatos || {});

  const estilos = `
    body { font-family: 'Book Antiqua', Palatino, 'Palatino Linotype', serif; font-size: 12pt; line-height: 1.15; color: #111; margin: 0; }
    p { margin: 0 0 3pt; }
    .page { width: 100%; max-width: 1120px; margin: 0 auto; padding: 20px; box-sizing: border-box; }
    .header-minerd { text-align: center; margin-bottom: 14px; padding-bottom: 14px; border-bottom: 2px solid #1e3a8a; }
    .header-minerd img { display: block; margin: 0 auto 10px; width: 220px; max-width: 65mm; height: auto; }
    h1 { font-size: 16pt; font-weight: bold; text-align: center; color: #1e3a8a; margin: 0 0 3pt; }
    .sub { font-size: 14pt; font-weight: bold; text-align: center; color: #1d4ed8; margin: 0; }
    .datos-table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    .datos-table td { border: 1px solid #93c5fd; padding: 4px 8px; font-size: 12pt; }
    .datos-table .lbl { background: #dbeafe; font-weight: bold; width: 160px; font-size: 11pt; }
    .section-head { background: #1d4ed8; color: white; padding: 5px 10px; font-weight: bold; font-size: 11pt; margin: 10px 0 0; }
    .contenidos { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0; margin-bottom: 12px; }
    .cont-col { border: 1px solid #93c5fd; }
    .cont-head { background: #bfdbfe; padding: 4px 8px; font-weight: bold; font-size: 11pt; }
    .cont-list { padding: 4px 8px 4px 18px; margin: 0; font-size: 12pt; }
    .cont-table td { font-size: 10.5pt; }
    .cont-table .cont-list { font-size: 10.5pt; padding: 2px 4px 4px 16px; }
    .cont-sub { font-weight: bold; margin: 5px 0 1px; font-size: 10.5pt; }
    .cont-tema { margin-bottom: 3px; font-size: 10.5pt; }
    .tema-contenidos { margin: 0 0 6px; padding: 6px 9px; border: 1px solid #60a5fa; border-left: 5px solid #1d4ed8; background: #eff6ff; color: #1e3a8a; font-size: 11pt; }
    .curriculo-meta { font-size: 10.5pt; color: #334155; margin: 3px 0 8px; }
    .modelo-table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    .modelo-table th { background: #1d4ed8; color: white; border: 1px solid #1e40af; padding: 5px 6px; font-size: 10.5pt; text-align: left; }
    .modelo-table td { border: 1px solid #93c5fd; padding: 5px 6px; font-size: 10.5pt; vertical-align: top; }
    .modelo-table ul { margin: 0 0 0 16px; padding: 0; }
    .modelo-table li { margin-bottom: 2pt; }
    .modelo-subhead { background: #dbeafe; color: #1e3a8a; font-weight: bold; padding: 4px 8px; border: 1px solid #93c5fd; font-size: 11pt; }
    .act-fase { font-size: 9pt; color: #1e3a5f; border: 1px solid #93c5fd; border-radius: 3px; padding: 0 3px; }
    .fase-band { background: #1e3a5f; color: white; padding: 6px 10px; font-weight: bold; font-size: 11pt; margin-top: 18px; }
    .est-band { background: #2563eb; color: white; padding: 4px 10px; font-size: 10pt; }
    .semana-band { background: #3b82f6; color: white; padding: 5px 10px; font-weight: bold; font-size: 11pt; margin-top: 12px; }
    .intencion-band { background: #eff6ff; border: 1px solid #93c5fd; padding: 5px 10px; font-size: 12pt; margin-bottom: 6px; }
    .modelo-band { background: #fffbeb; border: 1px solid #fcd34d; border-radius: 4px; padding: 6px 10px; font-size: 11pt; margin-bottom: 8px; }
    .modelo-head { font-weight: 600; color: #92400e; margin-bottom: 4px; font-size: 10pt; }
    .modelo-body { padding-left: 4px; }
    .modelo-linea { margin: 1px 0; }
    .dia-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
    .dia-table th { background: #1d4ed8; color: white; padding: 5px; font-size: 11pt; font-weight: bold; border: 1px solid #1e40af; text-align: left; }
    .dia-table td { border: 1px solid #93c5fd; padding: 4px 6px; font-size: 12pt; vertical-align: top; }
    .checkpoint-table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; }
    .checkpoint-table th { background: #b45309; color: white; padding: 5px; font-size: 11pt; border: 1px solid #92400e; text-align: left; }
    .checkpoint-table td { border: 1px solid #fcd34d; background: #fffbeb; padding: 4px 6px; font-size: 11pt; vertical-align: top; }
    .anexos { break-before: page; page-break-before: always; }
    .anexos h2 { font-size: 15pt; color: #1e3a8a; margin: 14px 0 4pt; }
    .anexos h3 { font-size: 12pt; color: #1d4ed8; margin: 12px 0 4pt; }
    .anexos .nota { font-style: italic; font-size: 10.5pt; color: #334155; margin-bottom: 8px; }
    .rubrica { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    .rubrica th { background: #1d4ed8; color: white; border: 1px solid #1e40af; padding: 4px 5px; font-size: 10pt; text-align: left; }
    .rubrica td { border: 1px solid #94a3b8; padding: 4px 5px; font-size: 10pt; vertical-align: top; }
    .td-momento { background: #f0f9ff; font-weight: bold; text-align: center; width: 65px; }
    .td-tiempo { text-align: center; width: 55px; }
    .td-meta { background: #d1fae5; font-style: italic; }
    .act-time { display:inline-block; margin-right:3px; padding:1px 4px; border-radius:3px; background:#e0f2fe; color:#075985; font-size:9pt; font-weight:700; white-space:nowrap; }
    .meta-lbl { font-weight: bold; font-style: normal; color: #065f46; }
    .neae-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0; margin-bottom: 8px; }
    .neae-col { border: 1px solid #e2e8f0; }
    .neae-head { background: #f1f5f9; padding: 3px 8px; font-weight: bold; font-size: 11pt; }
    .neae-body { padding: 3px 8px; font-size: 10pt; }
    .texto-seccion { border: 1px solid #93c5fd; padding: 8px 10px; font-size: 12pt; font-weight: normal; line-height: 1.3; text-align: justify; height: auto; min-height: 40px; margin-bottom: 8px; }
    @page { size: A4 landscape; margin: 12mm; }
    @media print {
      .page { padding: 0; max-width: 100%; }
      .header-minerd { break-after: avoid; page-break-after: avoid; }
      button { display: none !important; }
      [style*="position:fixed"] { display: none !important; }
      thead { display: table-header-group; }
      thead tr { break-inside: avoid; page-break-inside: avoid; }
      tbody tr { break-inside: auto; page-break-inside: auto; }
      .dia-table { break-inside: auto; page-break-inside: auto; margin-bottom: 6px; }
      /* La clase corre como una secuencia: las filas se parten por donde toque, sin saltar de hoja ni dejar blancos (César, 2026-11-10). */
      .dia-table tbody tr { break-inside: auto; page-break-inside: auto; }
      .semana-band, .est-band { break-after: avoid; page-break-after: avoid; }
      /* La intención es un bloque corto: que NO se parta ella misma, pero SÍ
         pueda separarse de la tabla del día. Con break-after:avoid quedaba
         pegada a la dia-table (grande) y formaba un grupo encabezados+tabla
         indivisible que empujaba páginas enteras, dejando huecos al pie. */
      .intencion-band { break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }
      .modelo-band { break-inside: avoid; page-break-inside: avoid; break-after: avoid; page-break-after: avoid; }
      .fase-band { break-before: auto; page-break-before: auto; break-after: avoid; page-break-after: avoid; }
      .section-head { break-after: avoid; page-break-after: avoid; }
      .neae-grid { break-inside: auto; page-break-inside: auto; }
      .neae-col { break-inside: auto; page-break-inside: auto; }
    }
  `;

  const modeloSuperior = unidad.modeloCurricularSuperior || {};
  const listaHtml = (items = [], max = 0) => {
    const arr = max ? (items || []).slice(0, max) : (items || []);
    return arr.length
      ? `<ul>${arr.map((item) => `<li>${escHtml(item)}</li>`).join("")}</ul>`
      : "<em>No registrado en la malla.</em>";
  };

  const ejesSuperiorHtml = Array.isArray(modeloSuperior.ejes) && modeloSuperior.ejes.length ? `
    <div class="section-head">EJE TEMÁTICO TRANSVERSAL Y CONEXIONES CURRICULARES</div>
    <table class="modelo-table">
      ${modeloSuperior.ejes.map((eje) => `
        <tr>
          <td style="width:24%;background:#f8fafc"><strong>${escHtml(eje.nombre)}</strong></td>
          <td>${escHtml(eje.descripcion)}</td>
        </tr>`).join("")}
    </table>` : "";

  // La progresión curricular queda guardada en matrizCurricularInterna para
  // trazabilidad y auditoría. No se imprime al docente para no cargar el plan
  // con una tabla técnica que pertenece al motor curricular.
  const progresionHtml = "";

  // Estilo oficial: la primera palabra de cada actividad va en negrita
  // ("Responden...", "Retroalimentación...", "Recuperación..."). Es una
  // transformación de render: la IA entrega texto plano y las unidades ya
  // guardadas también se benefician. Si la actividad ya trae su propia
  // negrita inicial (markdown ** legacy), no se duplica.
  const negritaPrimeraPalabra = (texto) => {
    const t = String(texto || "");
    if (!t.trim() || t.trimStart().startsWith("**")) return t;
    return t.replace(/^(\s*)(\S+)/, (_m, esp, palabra) => `${esp}<strong>${palabra}</strong>`);
  };

  // El checkpoint de mitad se imprime UNA sola vez, aunque dos fases compartan
  // la semana de frontera (bug del duplicado del documento generado).
  let checkpointEmitido = false;

  const fasesHtml = (unidad.fasesSemanales || []).map((fase) => {
    // Una FASE puede abarcar varias semanas calendario (su tamaño es decisión
    // pedagógica). Para el documento, sus días se agrupan por la semana REAL
    // del horario: la fase de 8 clases con 4 clases/semana se muestra como
    // SEMANA 2 (4 días) + SEMANA 3 (4 días), nunca "SEMANA 2 (8 días)".
    const gruposSemana = [];
    (fase.dias || []).forEach((dia) => {
      const sem = dia.semana || fase.numero;
      let g = gruposSemana[gruposSemana.length - 1];
      if (!g || g.semana !== sem) {
        g = { semana: sem, dias: [] };
        gruposSemana.push(g);
      }
      g.dias.push(dia);
    });

    const diaHtml = (dia) => {
      const momentosHtml = (dia.momentos || []).map((mom) => {
        const totalMomento = Number.parseInt(String(mom.tiempo || ""), 10) || 0;
        // Unidades nuevas: minutos calculados al generar, según cada actividad.
        // Guardadas o editadas (otro número de actividades): como antes.
        const tiemposActividad = (mom.minutosActividad || []).length === (mom.actividades || []).length
          ? mom.minutosActividad
          : distribuirTiempoActividades({
            totalMinutos: totalMomento,
            cantidad: (mom.actividades || []).length,
            momento: mom.nombre,
          });
        const actsHtml = (mom.actividades || []).map((a, i) => {
          // Escapa el texto ANTES de convertir el markdown (**bold**, _em_) para
          // no romper el formato intencional pero neutralizar HTML inyectado.
          const html = cursivaMarkdownSegura(
            negritaPrimeraPalabra(escHtml(a))
              .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
          );
          // La fase no va dentro del texto de cada actividad (revisor de g55): una sola línea «Fase X:» cuando cambia,
          // y solo si la clase reúne más de una fase en ese momento.
          const fasesMomento = mom.nombre === "Desarrollo" ? dia.fasesPorActividad?.Desarrollo : (mom.nombre === "Inicio" ? dia.fasesPorActividad?.Inicio : null);
          const faseDeActividad = Array.isArray(fasesMomento) ? fasesMomento[i] : "";
          const variasFases = Array.isArray(fasesMomento) && new Set(fasesMomento.filter(Boolean)).size > 1;
          const cambia = variasFases && faseDeActividad && (i === 0 || fasesMomento[i - 1] !== faseDeActividad);
          return `${cambia ? `<p class="act-fase-linea" style="margin:6px 0 2px;font-weight:600">Fase ${escHtml(faseDeActividad)}:</p>` : ""}<p style="margin:3px 0"><strong>${i + 1})</strong> <span class="act-time">⏱ ${tiemposActividad[i]} min</span> ${html}</p>`;
        }).join("");
        const evalHtml = `<strong>Tipo:</strong> ${escHtml(mom.evaluacion?.tipo)}.<br><strong>Agente:</strong> ${escHtml(mom.evaluacion?.agente)}.<br><strong>Técnica:</strong> ${escHtml(mom.evaluacion?.tecnica)}.<br><strong>Instrumento:</strong> ${escHtml(mom.evaluacion?.instrumento)}.${mom.evaluacion?.criterios ? `<br><strong>Criterios:</strong> ${escHtml(mom.evaluacion.criterios)}.` : ""}`;
        const recursos = mom.recursos || {};
        const recursosHtml = `<strong>Humanos:</strong> ${escHtml(recursos.humanos)}<br><strong>Didácticos:</strong> ${escHtml(recursos.didacticos)}<br><strong>Tecnológicos:</strong> ${escHtml(recursos.tecnologicos)}`;
        const metaHtml = (mom.metacognicion || []).map(escHtml).join(" · ");
        return `
          <tr>
            <td class="td-momento" rowspan="2">${escHtml(mom.nombre)}</td>
            <td class="td-tiempo" rowspan="2">${escHtml(mom.tiempo)}</td>
            <td rowspan="2">${actsHtml}</td>
            <td style="white-space:pre-line">${markdownLigeroSeguro(mom.evidencias || "")}</td>
            <td>${evalHtml}</td>
            <td rowspan="2">${recursosHtml}</td>
          </tr>
          <tr>
            <td colspan="2" class="td-meta"><span class="meta-lbl">Metacognición: </span>${metaHtml}</td>
          </tr>`;
      }).join("");

      // El "apartado a trabajar" del día (estructura gramatical / foco lingüístico)
      // se muestra ETIQUETADO y destacado en el encabezado, como el documento
      // modelo: 'Día 4: "School and Family Routines" (Estructura gramatical:
      // WH-questions + tercera persona…)'. En Semana 1 el foco es la apropiación
      // de la unidad, no una estructura; ahí se muestra sin la etiqueta gramatical.
      const foco = dia.focoLinguistico || "";
      const esApropiacion = /apropiaci[oó]n|producto|evaluaci[oó]n/i.test(foco) && !/\(/.test(foco);
      // G4 — etiqueta fiel al protagonista del día: si el foco ya viene
      // etiquetado ("Expresión: Cortesía", "Integración: X · Y"), se usa ESA
      // etiqueta; "Estructura gramatical" solo cuando de verdad es gramática.
      const focoEtiquetado = foco.match(/^(Expresión|Integración|Foco)\s*:\s*(.*)$/s);
      const etiquetaFoco = focoEtiquetado
        ? focoEtiquetado[1]
        : ES_IDIOMA(m.asignatura || m.area) ? "Estructura gramatical" : "Foco curricular";
      const focoTexto = focoEtiquetado ? focoEtiquetado[2] : foco;
      // Texto de la IA: se escapa y luego _x_ pasa a cursiva (como en las actividades).
      const enCursiva = (t) => cursivaMarkdownSegura(escHtml(t));
      const focoHtml = foco
        ? (esApropiacion
          ? ` <span style="font-weight:400">· ${enCursiva(foco)}</span>`
          : ` <span style="font-weight:600;font-size:11pt">(${etiquetaFoco}: ${enCursiva(focoTexto)})</span>`)
        : "";
      const estrategiaDiaHtml = dia.estrategiasDia
        ? `<div class="est-band">Estrategia de enseñanza y aprendizaje: ${escHtml(dia.estrategiasDia)}</div>`
        : "";
      // Fase 1 — texto modelo real (mini-diálogo) que ancla la observación del
      // día. Se muestra como recuadro antes de los momentos, con el estilo del
      // libro oficial (título + líneas de diálogo).
      const tm = dia.textoModelo;
      const textoModeloHtml = tm && Array.isArray(tm.lineas) && tm.lineas.length
        ? `<div class="modelo-band"><div class="modelo-head">Texto modelo${tm.titulo ? `: ${escHtml(tm.titulo)}` : ""}</div><div class="modelo-body">${tm.lineas.map((l) => `<div class="modelo-linea">${enCursiva(l)}</div>`).join("")}</div></div>`
        : "";
      return `
        <div class="semana-band">Día ${dia.numeroEnSemana || dia.dia || dia.numero || dia.numeroGlobal}: "${escHtml(dia.titulo)}"${focoHtml}</div>
        ${estrategiaDiaHtml}
        <div class="intencion-band"><strong>Intención pedagógica del día:</strong> ${enCursiva(dia.intencionPedagogica)}</div>
        ${textoModeloHtml}
        <table class="dia-table">
          <colgroup>
            <col style="width:65px">
            <col style="width:50px">
            <col>
            <col style="width:15%">
            <col style="width:15%">
            <col style="width:13%">
          </colgroup>
          <thead>
            <tr>
              <th>Momento</th>
              <th>Tiempo</th>
              <th>Actividades</th>
              <th>Evidencias</th>
              <th>Evaluación</th>
              <th>Recursos</th>
            </tr>
          </thead>
          <tbody>${momentosHtml}</tbody>
        </table>`;
    };

    // RESUMEN por FASE (no por semana): el cierre de evaluación corresponde a la
    // FASE completa, emitido cuando la fase termina, con TODOS sus días. Una fase
    // puede abarcar parte de una semana y toda la siguiente; cerrar por semana
    // partía el cierre en pedazos y duplicaba el resumen de la semana de frontera.
    const resumenFaseHtml = () => {
      const dias = fase.dias || [];
      const unicos = (arr) => [...new Set(arr.filter(Boolean))];
      const indicadores = unicos(dias.flatMap((d) => d.indicadoresTrabajados || []));
      const tipos = unicos(dias.flatMap((d) => (d.momentos || []).map((mm) => mm.evaluacion?.tipo)));
      const tecnicas = unicos(dias.flatMap((d) => (d.momentos || []).map((mm) => mm.evaluacion?.tecnica)));
      const instrumentos = unicos(dias.flatMap((d) => (d.momentos || []).map((mm) => mm.evaluacion?.instrumento)));
      const aportes = dias.map((d) => String(d.aporteProducto || "").trim()).filter(Boolean);
      if (!tipos.length && !indicadores.length) return ""; // unidad legacy sin datos
      const obs = String(fase.observacionesSemana || dias[0]?.resumenEvaluacion?.observaciones || "").trim();
      return `
      <div class="section-head" style="background:#0e7490">RESUMEN DE EVALUACIÓN — FASE ${fase.numero}</div>
      <table class="checkpoint-table">
        <tr><th style="width:20%">Indicadores trabajados</th><th style="width:16%">Tipos de evaluación</th><th style="width:22%">Técnicas</th><th style="width:18%">Instrumentos</th><th>Aportes al producto final</th></tr>
        <tr>
          <td>${indicadores.join(", ") || "—"}</td>
          <td>${tipos.join(", ") || "—"}</td>
          <td>${tecnicas.join("; ") || "—"}</td>
          <td>${instrumentos.join(", ") || "—"}</td>
          <td>${aportes.map((a) => `• ${escHtml(a)}`).join("<br>") || "—"}</td>
        </tr>
        ${obs ? `<tr><td colspan="5"><strong>Observaciones de la fase:</strong> ${obs}</td></tr>` : ""}
      </table>`;
    };
    const resumenFase = resumenFaseHtml();
    const hayResumenSemanal = Boolean(resumenFase);

    // Banda por semana calendario dentro de la fase (separador visual). El cierre
    // de evaluación ya NO va por semana: se emite una vez por fase (abajo).
    const diasHtml = gruposSemana.map((g) => {
      const tituloSem = String(g.dias[0]?.tituloSemana || fase.tituloSemana || "").trim();
      // R16 — la banda presenta la semana como SECCIÓN del producto (no como
      // bloque de un tema). El tema real de la semana (temaCurricular) sólo se
      // nombra como apoyo cuando es lateral al central. Datos ya existentes; la
      // distribución de temas/fases no cambia (sólo el texto del separador).
      // IMPORTANTE con el escape: `m.*` YA viene escapado por escProfundo; en
      // cambio tituloSemana/temaCurricular del día vienen crudos. Por eso se
      // escapan aquí los campos crudos y `esc` queda en identidad (no doble escape).
      const contenidoBanda = componerBandaSemana({
        semana: g.semana,
        nDias: g.dias.length,
        tituloSem: escHtml(tituloSem),
        temaApoyo: escHtml(String(g.dias[0]?.temaCurricular || "").trim()),
        producto: m.productoFinal,
        temaCentral: m.titulo,
        secciones: g.dias.flatMap((d) => (Array.isArray(d.seccionesProducto) ? d.seccionesProducto : []).map((x) => escHtml(x))),
        estado: escHtml(fase.entrega?.estado || ""),
      });
      const banda = `<div class="semana-band">${contenidoBanda}</div>`;
      return banda + g.dias.map(diaHtml).join("");
    }).join("");

    // ADAPTACIONES NEAE del bloque, LIGADAS AL FOCO (contrato R14). Fallback a
    // las del primer día para unidades guardadas legacy.
    const neae = fase.adaptacionesNEAE || fase.dias[0]?.adaptacionesNEAE;
    const neaeHtml = neae ? `
      <div class="section-head">ADAPTACIONES (NEAE — si aplica)</div>
      <div class="neae-grid">
        <div class="neae-col"><div class="neae-head">De acceso</div><div class="neae-body">${neae.acceso}</div></div>
        <div class="neae-col"><div class="neae-head">Metodológicas</div><div class="neae-body">${neae.metodologicas}</div></div>
        <div class="neae-col"><div class="neae-head">De evaluación</div><div class="neae-body">${neae.evaluacion}</div></div>
      </div>` : "";

    // RESUMEN por fase: SOLO para unidades legacy sin datos por semana (las
    // nuevas emiten la tabla al cierre de cada semana calendario, arriba).
    const resEv = fase.dias[0]?.resumenEvaluacion;
    const obsSemana = String(fase.observacionesSemana || resEv?.observaciones || "").trim();
    const resumenHtml = (!hayResumenSemanal && (resEv || obsSemana)) ? `
      <div class="section-head">RESUMEN DE EVALUACIÓN Y OBSERVACIONES</div>
      <div class="neae-grid">
        <div class="neae-col"><div class="neae-head">Técnicas</div><div class="neae-body">${(resEv?.tecnicas || []).join(", ") || "Observación directa, revisión de producciones y ticket de salida."}</div></div>
        <div class="neae-col"><div class="neae-head">Instrumentos</div><div class="neae-body">${(resEv?.instrumentos || []).join(", ") || "Lista de cotejo, rúbrica analítica, escala de valoración."}</div></div>
        <div class="neae-col"><div class="neae-head">Observaciones</div><div class="neae-body">${escHtml(obsSemana)}</div></div>
      </div>` : "";

    // Checkpoint formativo de mitad de unidad: UNA sola vez. Se emite en la
    // PRIMERA fase cuyo rango calendario contenga la semana señalada (el flag
    // evita el duplicado cuando dos fases comparten esa semana de frontera).
    const cp = unidad.checkpointFormativo;
    const semanasFase = (fase.dias || []).map((d) => d.semana).filter(Boolean);
    const contieneCheckpoint = cp && !checkpointEmitido && semanasFase.length
      && Math.min(...semanasFase) <= cp.semana && cp.semana <= Math.max(...semanasFase);
    if (contieneCheckpoint) checkpointEmitido = true;
    const checkpointHtml = contieneCheckpoint ? `
      <div class="section-head" style="background:#b45309">SEMANA ${cp.semana} — CHECKPOINT FORMATIVO (Mitad de la unidad)</div>
      <table class="checkpoint-table">
        <tr><th style="width:32%">Indicador de avance</th><th style="width:34%">¿Cómo se evidencia?</th><th>Acción de mejora</th></tr>
        <tr><td>${cp.indicador}</td><td>${cp.evidencia}</td><td>${cp.accion}</td></tr>
      </table>` : "";

    return `
      <div class="fase-band">FASE ${fase.numero} — ${escHtml(fase.nombre)}</div>
      <div class="est-band">Estrategia de enseñanza y de aprendizaje: ${escHtml(fase.estrategia)}</div>
      ${fase.entrega?.texto ? `<div class="est-band">Entrega de la fase: ${escHtml(fase.entrega.texto)}${fase.entrega.secciones?.length ? ` · Secciones que avanza: ${escHtml(fase.entrega.secciones.join(" · "))}` : ""}</div>` : ""}
      ${diasHtml}
      ${resumenFase}
      ${neaeHtml}
      ${resumenHtml}
      ${checkpointHtml}`;
  }).join("");

  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><title>${escHtml(unidad.tipoPlanificacion || "Unidad de Aprendizaje")} — ${m.titulo}</title>
<style>${estilos}</style></head>
<body><div class="page">
  <div class="header-minerd">
    ${logoUrl ? `<img src="${logoUrl}" alt="Logo MINERD" onerror="this.style.display='none'">` : ""}
    <h1>MINISTERIO DE EDUCACIÓN DE LA REPÚBLICA DOMINICANA</h1>
    <div class="sub">PLANIFICACIÓN: ${(unidad.tipoPlanificacion || "Unidad de Aprendizaje").toUpperCase()}</div>
  </div>

  <div class="section-head">DATOS GENERALES</div>
  <table class="datos-table">
    <tr><td class="lbl">Nombre del docente</td><td>${m.nombreDocente}</td><td class="lbl">Cédula</td><td>${m.cedula}</td></tr>
    <tr><td class="lbl">Regional</td><td>${m.regional}</td><td class="lbl">Distrito</td><td>${m.distrito}</td></tr>
    <tr><td class="lbl">Centro Educativo</td><td>${m.centro}</td><td class="lbl">Código</td><td>${m.codigoCentro}</td></tr>
    <tr><td class="lbl">Nivel / Ciclo</td><td>${m.nivel} / ${m.ciclo}</td><td class="lbl">Modalidad</td><td>${m.modalidad}</td></tr>
    ${m.jornada ? `<tr><td class="lbl">Jornada</td><td colspan="3">${m.jornada === "Extendida" ? "Jornada Extendida (40h/sem.)" : m.jornada === "Regular" ? "Jornada Regular (30h/sem.)" : "Jornada de Transición (25h/sem.)"}</td></tr>` : ""}
    <tr><td class="lbl">Grado y Sección</td><td>${m.grado} ${m.seccion}</td><td class="lbl">Período</td><td>${m.periodo}</td></tr>
    <tr><td class="lbl">Área</td><td>${m.area}</td><td class="lbl">Asignatura</td><td>${m.asignatura}</td></tr>
    <tr><td class="lbl">Título de la Unidad</td><td colspan="3"><strong>${m.titulo}</strong></td></tr>
    <tr><td class="lbl">Duración</td><td>${m.duracion}</td><td class="lbl">Fecha inicio</td><td>${m.fechaInicio}</td></tr>
    <tr><td class="lbl">Horario</td><td colspan="3">${m.horario || ""}</td></tr>
    <tr><td class="lbl">Asignaturas vinculadas</td><td colspan="3">${(m.asignaturasVinculadas || []).join(", ") || "Sin articulación"}</td></tr>
    <tr><td class="lbl">Producto final</td><td colspan="3">${m.productoFinal}</td></tr>
  </table>

  ${ejesSuperiorHtml}

  <div class="section-head">SITUACIÓN DE APRENDIZAJE</div>
  <div class="texto-seccion">${escHtml(unidad.situacionAprendizaje)}</div>
  ${unidad.puntoPartida ? `
  <div class="section-head">PUNTO DE PARTIDA DEL GRUPO</div>
  <div class="texto-seccion">${String(unidad.puntoPartida).split("\n").map((linea) => `<p style="margin-bottom:6pt">${escHtml(linea)}</p>`).join("")}</div>` : ""}
  <div class="section-head">AMBIENTE DE APRENDIZAJE</div>
  <div class="texto-seccion">${escHtml(unidad.ambienteAprendizaje)}</div>
  ${unidad.notaInstitucional ? `
  <div class="section-head">NOTA INSTITUCIONAL DE ORGANIZACIÓN TEMPORAL</div>
  <div class="texto-seccion">${String(unidad.notaInstitucional).split("\n").map((parrafo) => `<p style="margin-bottom:6pt">${parrafo}</p>`).join("")}</div>` : ""}

  <div class="section-head">COMPONENTE CURRICULAR — Asignatura: ${m.asignatura}</div>
  ${modeloSuperior.fuente || modeloSuperior.versionCurriculo || modeloSuperior.nivelMCERL ? `
    <p class="curriculo-meta">
      Fuente curricular: ${escHtml(modeloSuperior.fuente || "MINERD")}
      ${modeloSuperior.versionCurriculo ? ` · Versión: ${escHtml(modeloSuperior.versionCurriculo)}` : ""}
      ${modeloSuperior.nivelMCERL ? ` · Nivel MCERL: ${escHtml(modeloSuperior.nivelMCERL)}` : ""}
    </p>` : ""}
  ${(() => {
    // Estructura oficial por competencia (documento modelo): CF + específica
    // del ciclo + SUS indicadores. Fallback: formato aplanado legacy.
    const detalle = Array.isArray(unidad.competenciasDetalle) ? unidad.competenciasDetalle : [];
    if (detalle.length) {
      const nivelMCERL = unidad.competencias?.nivelMCERL
        ? `<p style="margin:0 0 6pt"><em>Nivel de dominio MCERL: ${escHtml(unidad.competencias.nivelMCERL)}</em></p>`
        : '';
      // Etapa 6: unidad con plan maestro → indicador completo con los aspectos
      // elegidos resaltados (regla 4.3).
      const conPlan = detalle.some((c) => typeof c.elegidaPlan === 'boolean');
      const estiloAspecto = 'font-weight:700;background:#dbeafe;color:#172554;padding:0 2px';
      const leyendaIndicadores = `
        <div style="margin:0 0 7pt;padding:5pt 7pt;border:1px solid #cbd5e1;background:#f8fafc;font-size:9.5pt">
          <strong>● A trabajar en esta unidad</strong>
          ${conPlan ? `<span style="margin-left:12pt"><span style="${estiloAspecto}">aspecto elegido</span></span>` : ''}
          <span style="margin-left:12pt;text-decoration:line-through;opacity:.72">● Trabajado anteriormente</span>
          <span style="margin-left:12pt">● Pendiente o disponible</span>
        </div>`;
      // Indicador puede ser string (unidades guardadas legacy) u objeto
      // { codigo, descripcion } con el código oficial de la malla (IL-…)
      // Formato por estado del indicador (regla del documento modelo del dueño):
      //  · del TEMA a trabajar → NEGRITA completa (código + descripción)
      //  · YA trabajado antes  → TACHADO (constancia de lo cubierto)
      //  · no aplica           → texto NORMAL (código incluido, sin negrita)
      // La tabla siempre muestra los 21; solo cambia el formato de cada uno.
      const indicadorHtml = (ind) => {
        if (typeof ind === 'string') return escHtml(ind);
        if (Array.isArray(ind?.segmentos) && ind.segmentos.some((t) => t.elegido)) {
          const estiloBloque = [
            'display:block;border-left:4px solid #1d4ed8;padding:4px 6px',
            ind?.trabajadoAntes ? 'text-decoration:line-through;opacity:.72' : '',
          ].filter(Boolean).join(';');
          const texto = ind.segmentos
            .map((t) => (t.elegido ? `<span style="${estiloAspecto}">${escHtml(t.texto)}</span>` : escHtml(t.texto)))
            .join('');
          return `<span style="${estiloBloque}">${ind.codigo ? `<strong>${escHtml(ind.codigo)}</strong> — ` : ''}${texto}</span>`;
        }
        const estilo = [
          ind?.aplicaTemaActual ? 'display:block;font-weight:700;background:#dbeafe;border-left:4px solid #1d4ed8;padding:4px 6px;color:#172554' : '',
          ind?.trabajadoAntes ? 'text-decoration:line-through;opacity:.72' : '',
        ].filter(Boolean).join(';');
        const abrir = estilo ? `<span style="${estilo}">` : '';
        const cerrar = estilo ? '</span>' : '';
        // El código va en <strong> SOLO cuando el indicador es del tema; si no
        // aplica (ni trabaja ahora ni antes) va completamente en texto normal.
        const cod = ind?.codigo
          ? (ind?.aplicaTemaActual ? `<strong>${escHtml(ind.codigo)}</strong> — ` : `${escHtml(ind.codigo)} — `)
          : '';
        return `${abrir}${cod}${escHtml(ind?.descripcion || '')}${cerrar}`;
      };
      // Criterios de evaluación (paso 7): tercera columna solo si la unidad los
      // trae; en negrita los de las competencias que trabaja la unidad.
      const hayCriterios = detalle.some((c) => Array.isArray(c.criterios) && c.criterios.length);
      const anchoComp = hayCriterios ? '26%' : '34%';
      const competenciaElegida = (c) => (typeof c.elegidaPlan === 'boolean'
        ? c.elegidaPlan
        : (c.indicadores || []).some((ind) => ind?.aplicaTemaActual));
      const celdaCriterios = (c) => (!hayCriterios ? '' : `
          <td style="width:30%;vertical-align:top;padding:6px 8px">
            ${c.criterios?.length
              ? `<ul style="margin:0 0 0 16px;padding:0${competenciaElegida(c) ? ';font-weight:700' : ''}">${c.criterios.map((cr) => `<li style="margin-bottom:3pt">${escHtml(cr)}</li>`).join('')}</ul>`
              : '<em>Sin criterios en la malla para esta competencia.</em>'}
          </td>`);
      const filas = detalle.map((c) => `
        <tr>
          <td style="width:${anchoComp};vertical-align:top;padding:6px 8px;background:#f8fafc">
            <strong>${escHtml(c.competenciaFundamental || 'Competencia')}</strong>
            ${c.codigo ? `<br><strong style="font-size:10.5pt;color:#1e3a8a">${escHtml(c.codigo)}</strong>` : ''}
            ${c.especifica ? `<br><em style="font-size:11pt">${escHtml(c.especifica)}</em>` : ''}
          </td>
          <td style="vertical-align:top;padding:6px 8px">
            ${conPlan && !c.elegidaPlan ? '<p style="margin:0 0 3pt;font-size:9.5pt;color:#475569"><em>Competencia no elegida para esta unidad.</em></p>' : ''}
            ${c.indicadores?.length
              ? `<ul style="margin:0 0 0 16px;padding:0">${c.indicadores.map((ind) => `<li style="margin-bottom:3pt">${indicadorHtml(ind)}</li>`).join('')}</ul>`
              : '<em>Sin indicadores en la malla para esta competencia.</em>'}
          </td>${celdaCriterios(c)}
        </tr>`).join('');
      return `${nivelMCERL}${leyendaIndicadores}<table class="datos-table" style="margin-bottom:12px">
        <tr><td class="lbl" style="width:${anchoComp};text-align:center">Competencias</td><td class="lbl" style="text-align:center">Indicadores de Logro</td>${hayCriterios ? '<td class="lbl" style="width:30%;text-align:center">Criterios de evaluación</td>' : ''}</tr>
        ${filas}
      </table>`;
    }
    const comp = unidad.competencias || {};
    const funds = Array.isArray(comp.fundamentales) ? comp.fundamentales : [];
    const especifica = comp.especifica || '';
    const indicadores = Array.isArray(comp.indicadores) ? comp.indicadores : [];
    const nivelMCERL = comp.nivelMCERL ? `<br><em>Nivel MCERL: ${escHtml(comp.nivelMCERL)}</em>` : '';
    if (!funds.length && !especifica) return '';
    const rowspan = funds.length || 1;
    const fundRows = funds.map((f, i) => i === 0
      ? `<tr>
          <td class="lbl" style="vertical-align:middle">${escHtml(f)}</td>
          <td rowspan="${rowspan}" style="padding:6px 10px;vertical-align:top">
            ${especifica ? `<strong>Competencia Específica:</strong> ${escHtml(especifica)}${nivelMCERL}<br><br>` : ''}
            ${indicadores.length ? `<strong>Indicadores de Logro:</strong><ul style="margin:4px 0 0 18px;padding:0">${indicadores.map(ind => `<li style="margin-bottom:3px">${escHtml(ind)}</li>`).join('')}</ul>` : ''}
          </td>
        </tr>`
      : `<tr><td class="lbl" style="vertical-align:middle">${escHtml(f)}</td></tr>`
    ).join('');
    return `<table class="datos-table" style="margin-bottom:12px">${fundRows}</table>`;
  })()}

  <div class="section-head">CONTENIDOS</div>
  <div class="tema-contenidos">
    <strong>Tema${(unidad.contenidos?._temasActivos || []).length > 1 ? "s" : ""} trabajado${(unidad.contenidos?._temasActivos || []).length > 1 ? "s" : ""}:</strong>
    ${(unidad.contenidos?._temasActivos || [m.titulo]).join(" · ")}
  </div>
  ${(() => {
    // G3a — agrupación POR TEMA (documento modelo, págs. 5-8): 4 columnas
    // (Conceptos / Procedimientos / Actitudes y valores / Evidencias de
    // aprendizaje), cada tema como bloque con sus subtítulos y la gramática
    // con ejemplos oficiales en cursiva. Fallback: columnas planas legacy
    // para unidades guardadas sin porTema.
    const grupos = unidad.contenidos?.porTema || [];
    if (!grupos.length) {
      return `<div class="contenidos">
    <div class="cont-col"><div class="cont-head">Conceptuales</div><ul class="cont-list">${(unidad.contenidos?.conceptuales || []).map((c) => {
        const m = String(c).match(/^(Vocabulario|Gramática|Expresión):\s*(.*)$/s);
        return m ? `<li><strong>${m[1]}:</strong> ${escHtml(m[2])}</li>` : `<li>${escHtml(c)}</li>`;
      }).join("")}</ul></div>
    <div class="cont-col"><div class="cont-head">Procedimentales</div><ul class="cont-list">${(unidad.contenidos?.procedimentales || []).map((c) => {
        const m = String(c).match(/^(Funcional|Discursivo):\s*(.*)$/s);
        return m ? `<li><strong>${m[1]}:</strong> ${escHtml(m[2])}</li>` : `<li>${escHtml(c)}</li>`;
      }).join("")}</ul></div>
    <div class="cont-col"><div class="cont-head">Actitudinales</div><ul class="cont-list">${normalizarActitudes(unidad.contenidos?.actitudinales || []).map((c) => `<li>${escHtml(c)}</li>`).join("")}</ul></div>
  </div>`;
    }
    const li = (t) => `<li>${t}</li>`;
    const separarProcedimientos = (funcionales = []) => {
      const func = [], disc = [], otros = [];
      for (const f of funcionales) {
        const m = String(f).match(/^(Funcional|Discursivo):\s*(.*)$/s);
        if (!m) { otros.push(f); continue; }
        (m[1] === "Funcional" ? func : disc).push(m[2]);
      }
      return { func, disc, otros };
    };
    const conceptosTema = (g) => [
      g.vocabulario.length ? `<div class="cont-sub">Vocabulario</div><ul class="cont-list">${g.vocabulario.map(li).join("")}</ul>` : "",
      g.gramaticaDetalle.length ? `<div class="cont-sub">Gramática</div><ul class="cont-list">${g.gramaticaDetalle.map((gd) =>
        `<li>${gd.estructura}${gd.ejemplos.length ? ` <em>(${gd.ejemplos.join(" ")})</em>` : ""}</li>`).join("")}</ul>` : "",
      g.expresiones.length ? `<div class="cont-sub">Sociolingüísticos y socioculturales</div><ul class="cont-list">${g.expresiones.map(li).join("")}</ul>` : "",
    ].filter(Boolean).join("");
    const procedimientosTema = (g) => {
      const { func, disc, otros } = separarProcedimientos(g.funcionales);
      return [
        func.length ? `<div class="cont-sub">Funcionales</div><ul class="cont-list">${func.map(li).join("")}</ul>` : "",
        disc.length ? `<div class="cont-sub">Discursivos</div><ul class="cont-list">${disc.map(li).join("")}</ul>` : "",
        otros.length ? `<ul class="cont-list">${otros.map(li).join("")}</ul>` : "",
      ].filter(Boolean).join("");
    };
    // Evidencias de aprendizaje: por tema si la malla las trae; si no, la
    // lista de actitudes globales de la unidad (como el documento modelo, que
    // las presenta en una sola celda para toda la tabla).
    const evidenciasGlobales = textosUnicos(grupos.flatMap((g) => g.evidenciasAprendizaje || []));
    const evidenciasCol = evidenciasGlobales.length ? evidenciasGlobales : normalizarActitudes(unidad.contenidos?.actitudinales || []);
    const filas = grupos.map((g, i) => `
      <tr>
        <td style="width:27%;vertical-align:top"><div class="cont-tema"><strong>Temas</strong><br><strong>${g.tema}</strong></div>${conceptosTema(g)}</td>
        <td style="width:27%;vertical-align:top"><div class="cont-tema"><strong>${g.tema}</strong></div>${procedimientosTema(g)}</td>
        <td style="width:26%;vertical-align:top"><div class="cont-tema"><strong>${g.tema}</strong></div><ul class="cont-list">${normalizarActitudes(g.actitudinales || []).map(li).join("")}</ul></td>
        ${i === 0 ? `<td style="width:20%;vertical-align:top" rowspan="${grupos.length}"><ul class="cont-list">${evidenciasCol.map(li).join("")}</ul></td>` : ""}
      </tr>`).join("");
    return `<table class="checkpoint-table cont-table">
      <tr><th style="width:27%">Conceptos</th><th style="width:27%">Procedimientos</th><th style="width:26%">Actitudes y valores</th><th>Evidencias de aprendizaje</th></tr>
      ${filas}
    </table>`;
  })()}

  ${(() => {
    // Etapa 6 (regla 4.6): la ampliación de DocenteOS va aparte de los
    // contenidos oficiales. Una fila por término (sin repetir), con dónde se usa.
    const ampliacion = Array.isArray(unidad.ampliacionDocenteOS) ? unidad.ampliacionDocenteOS : [];
    if (!ampliacion.length) return "";
    const TIPOS = { vocabulario: "Vocabulario", gramatica: "Gramática", expresion: "Expresión", funcion: "Función" };
    const porTermino = new Map();
    ampliacion.forEach((a) => {
      const clave = `${a.tipo}|${String(a.texto || "").trim().toLowerCase()}`;
      if (!String(a.texto || "").trim()) return;
      const fila = porTermino.get(clave) || { tipo: a.tipo, texto: String(a.texto).trim(), secciones: new Set(), usos: [] };
      if (a.seccion) fila.secciones.add(a.seccion);
      fila.usos.push(`F${a.fase}${a.clase ? ` · C${a.clase}` : ""}`);
      porTermino.set(clave, fila);
    });
    const filas = [...porTermino.values()].map((f) => `<tr>
        <td>${escHtml(TIPOS[f.tipo] || f.tipo || "")}</td>
        <td><em>${escHtml(f.texto)}</em></td>
        <td>${escHtml([...f.secciones].join(" · "))}</td>
        <td>${escHtml([...new Set(f.usos)].join(", "))}</td>
      </tr>`).join("");
    return `<div class="section-head">AMPLIACIÓN DE DOCENTEOS</div>
    <p class="curriculo-meta">No forma parte del currículo oficial MINERD: DocenteOS la propone a partir de los contenidos de la malla, alrededor del tema y del producto.</p>
    <table class="checkpoint-table">
      <tr><th style="width:16%">Tipo</th><th>Ampliación</th><th style="width:26%">Sección del producto</th><th style="width:18%">Fase · clase</th></tr>
      ${filas}
    </table>`;
  })()}

  ${progresionHtml}

  ${fasesHtml}

  ${(() => {
    // Escape de los anexos una sola vez (escProfundo preserva la estructura):
    // todo el bloque A-L interpola criterios, piezas, evidencias, glosario,
    // Plan B y frases de apoyo que vienen de la IA/currículo. Escapar aquí cubre
    // las decenas de interpolaciones del bloque sin tocar cada ${} (XSS de
    // impresión, consistente con metadatos/contenidos ya escapados).
    const ax = escProfundo(unidad.anexos);
    if (!ax) return "";
    const filaVacia = (n, cols) => Array.from({ length: n }, () => `<tr>${"<td>&nbsp;</td>".repeat(cols)}</tr>`).join("");
    const textoItemInstrumento = (item, campo = "criterio") =>
      typeof item === "string" ? item : (item?.[campo] || item?.item || "");
    const trazaInstrumentoHtml = (item) => item && typeof item === "object" && (
      item.indicadorCodigo || item.indicadorDescripcion || item.evidencia
      || item.piezaProducto || item.estadoTrazabilidad
    ) ? `<div style="margin-top:3px;font-size:8.5pt;color:#475569">
      ${item.estadoTrazabilidad === "requiere_revision"
        ? `<strong style="color:#b45309">⚠ Requiere revisión docente:</strong> ${item.justificacionRelacion || "No se encontró correspondencia suficiente."}<br>`
        : item.confianzaRelacion === "general"
          ? `<em style="color:#64748b">Vínculo general con el indicador priorizado de la unidad; ajústelo si otro encaja mejor.</em><br>`
          : item.estadoTrazabilidad === "fuera_de_seleccion"
            ? `<em style="color:#64748b">Valoración formativa: los indicadores elegidos para esta unidad no cubren este aspecto.</em><br>`
            : ""}
      ${item.criterioOficialId || item.criterioOficialTexto
        ? `<strong>Criterio oficial:</strong> ${[item.criterioOficialId, item.criterioOficialTexto].filter(Boolean).join(" — ")}<br>`
        : ""}
      <strong>Indicador:</strong> ${[item.indicadorCodigo, item.indicadorDescripcion].filter(Boolean).join(" — ") || "—"}<br>
      <strong>Evidencia:</strong> ${item.evidencia || "—"}<br>
      <strong>Pieza:</strong> ${item.piezaProducto || "—"}<br>
      <strong>Registro:</strong> ${item.destinoRegistro || "—"}
    </div>` : "";
    return `
  <section class="anexos">
    <h2>ANEXOS</h2>
    <p class="nota">Instrumentos de evaluación y apoyos para el aprendizaje de la unidad ${m.titulo}.</p>

  <h3>ANEXO A — Rúbrica analítica del producto final</h3>
  ${(ax.rubricaPlan || []).length ? `
  <p class="nota">Plantilla de la Guía de planificación integral 2025: niveles de la taxonomía socioformativa con su porcentaje. La ponderación de los indicadores suma 100.</p>
  <table class="rubrica">
      <tr><th>Competencia</th><th>Indicador o criterio de evaluación</th>${NIVELES_RUBRICA_GUIA.map((n) => `<th>${n.nombre} — ${n.porcentaje} %</th>`).join("")}<th>Ponderación</th></tr>
      ${ax.rubricaPlan.map((r) => `<tr><td>
        <strong>${escHtml(r.competencia)}</strong>${r.competenciaCodigo ? `<br><small>${escHtml(r.competenciaCodigo)}</small>` : ""}
      </td><td>
        <strong>${escHtml(r.indicadorCodigo)}</strong> — ${escHtml(r.indicador)}
        ${r.criterioReferencia ? `<br><small><strong>Criterio de referencia:</strong> ${escHtml(r.criterioReferencia)}</small>` : ""}
      </td>${r.niveles.map((n) => `<td>${escHtml(n.descriptor)}</td>`).join("")}<td>${r.ponderacion}</td></tr>`).join("")}
    </table>` : `
  ${(ax.indicadoresRubrica || []).length
    ? `<p><strong>Indicadores priorizados vinculados:</strong> ${ax.indicadoresRubrica.join(", ")}</p>`
    : ""}
  <table class="rubrica">
      <tr><th>Criterio y trazabilidad</th><th>Nivel 4 — Excelente</th><th>Nivel 3 — Satisfactorio</th><th>Nivel 2 — En proceso</th><th>Nivel 1 — Inicial</th></tr>
      ${(ax.rubricaProducto || []).map((r) => `<tr><td>
        <strong>${r.criterio}</strong>
        ${r.estadoTrazabilidad === "requiere_revision" ? `<br><small style="color:#b45309"><strong>⚠ Requiere revisión docente:</strong> ${r.justificacionRelacion || "sin correspondencia suficiente"}</small>` : ""}
        ${r.criterioOficialId || r.criterioOficialTexto ? `<br><small><strong>Criterio oficial:</strong> ${[r.criterioOficialId, r.criterioOficialTexto].filter(Boolean).join(" — ")}</small>` : ""}
        ${r.indicadorCodigo || r.indicadorDescripcion ? `<br><small><strong>Indicador:</strong> ${[r.indicadorCodigo, r.indicadorDescripcion].filter(Boolean).join(" — ")}</small>` : ""}
        ${r.evidencia ? `<br><small><strong>Evidencia:</strong> ${r.evidencia}</small>` : ""}
        ${r.piezaProducto ? `<br><small><strong>Pieza:</strong> ${r.piezaProducto}</small>` : ""}
      </td><td>${r.n4}</td><td>${r.n3}</td><td>${r.n2}</td><td>${r.n1}</td></tr>`).join("")}
    </table>`}

    <h3>ANEXO B — Lista de cotejo para la producción oral</h3>
    <table class="rubrica">
      <tr><th>Indicador observable</th><th style="width:12%">Sí</th><th style="width:14%">En proceso</th><th style="width:12%">No</th></tr>
      ${(ax.listaCotejoOral || []).map((i) => `<tr><td>${textoItemInstrumento(i)}${trazaInstrumentoHtml(i)}</td><td></td><td></td><td></td></tr>`).join("")}
    </table>

    <h3>ANEXO C — Registro anecdótico</h3>
    ${ax.registroAnecdotico?.trazabilidad ? `<p class="nota">${trazaInstrumentoHtml(ax.registroAnecdotico.trazabilidad)}</p>` : ""}
    <table class="rubrica">
      <tr>${(ax.registroAnecdotico?.columnas || []).map((c) => `<th>${c}</th>`).join("")}</tr>
      ${ax.registroAnecdotico?.ejemplo ? `<tr>${ax.registroAnecdotico.ejemplo.map((c) => `<td style="font-style:italic">${c}</td>`).join("")}</tr>` : ""}
      ${filaVacia(3, (ax.registroAnecdotico?.columnas || []).length || 4)}
    </table>

    <h3>ANEXO D — Ficha de coevaluación: Two Stars and a Wish</h3>
    <table class="rubrica">
      <tr><td style="width:55%">Evalúo a mi compañero/a:</td><td>____________________</td></tr>
      ${(ax.coevaluacion || [
        "⭐ Star 1 — Algo que hizo muy bien:",
        "⭐ Star 2 — Otra cosa que hizo muy bien:",
        "🌠 A Wish — Algo que puede mejorar:",
      ]).map((item, index) => `<tr><td>${["⭐", "⭐", "🌠"][index] || "•"} ${textoItemInstrumento(item)}${trazaInstrumentoHtml(item)}</td><td>____________________</td></tr>`).join("")}
    </table>

    <h3>ANEXO E — Ficha de autoevaluación: My Learning Journey</h3>
    <table class="rubrica">
      <tr><th>Now I can...</th><th style="width:10%">Yes</th><th style="width:10%">Almost</th><th style="width:10%">Not yet</th></tr>
      ${(ax.autoevaluacion || []).map((i) => `<tr><td>${textoItemInstrumento(i)}${trazaInstrumentoHtml(i)}</td><td></td><td></td><td></td></tr>`).join("")}
      <tr><td><strong>My personal goal for next time:</strong></td><td colspan="3"></td></tr>
    </table>

    <h3>ANEXO E.2 — Escala de valoración del proceso y el producto</h3>
    <table class="rubrica">
      <tr><th>Criterio trazable</th><th style="width:12%">Logrado</th><th style="width:14%">En proceso</th><th style="width:14%">Requiere apoyo</th></tr>
      ${(ax.escalaValoracion || []).map((i) => `<tr><td>${textoItemInstrumento(i)}${trazaInstrumentoHtml(i)}</td><td></td><td></td><td></td></tr>`).join("")}
    </table>

    ${ax.glosario?.length ? (() => {
      const tablaGlosario = (lista) => `<table class="rubrica">
      <tr><th>Término</th><th>Español</th><th>Término</th><th>Español</th></tr>
      ${Array.from({ length: Math.ceil(lista.length / 2) }, (_, i) => {
        const a = lista[i * 2];
        const b = lista[i * 2 + 1];
        return `<tr><td>${a?.termino || ""}</td><td>${a?.traduccion || ""}</td><td>${b?.termino || ""}</td><td>${b?.traduccion || ""}</td></tr>`;
      }).join("")}
    </table>`;
      const proyecto = ax.glosario.filter((g) => g.origen === "DocenteOS");
      const curriculo = ax.glosario.filter((g) => g.origen !== "DocenteOS");
      return `
    <h3>ANEXO F — Glosario de la unidad</h3>
    <p class="nota">La columna Español se completa con los estudiantes durante la unidad.</p>
    ${proyecto.length ? `<h4>Vocabulario clave del proyecto</h4>
    <p class="nota">Ampliación de DocenteOS para el producto; no es contenido oficial de la malla.</p>
    ${tablaGlosario(proyecto)}
    ${curriculo.length ? `<h4>Otros términos del currículo asociados</h4>
    ${tablaGlosario(curriculo)}` : ""}` : tablaGlosario(curriculo)}`;
    })() : ""}

    <h3>ANEXO G — Frases de apoyo (Sentence starters)</h3>
    <table class="rubrica">
      <tr><th style="width:35%">Función comunicativa</th><th>Frase de apoyo</th></tr>
      ${(ax.sentenceStarters || []).map((s) => `<tr><td>${s.funcion}</td><td>${s.starter}</td></tr>`).join("")}
    </table>

    <h3>ANEXO H — Checklist de progreso del producto final</h3>
    <table class="rubrica">
      ${(ax.checklistProducto || []).some((c) => c.recibe)
        ? `<tr><th>Paso del producto final (lo que entrega)</th><th style="width:32%">Recibe</th><th style="width:12%">Semana</th><th style="width:6%">✔</th></tr>
      ${(ax.checklistProducto || []).map((c) => `<tr><td>${c.paso}</td><td>${escHtml(c.recibe || "")}</td><td>${c.semana}</td><td></td></tr>`).join("")}`
        : `<tr><th>Paso del producto final</th><th style="width:20%">Semana</th><th style="width:8%">✔</th></tr>
      ${(ax.checklistProducto || []).map((c) => `<tr><td>${c.paso}</td><td>${c.semana}</td><td></td></tr>`).join("")}`}
    </table>

    <h3>ANEXO I — Organizador gráfico del producto final</h3>
    <table class="rubrica">
      ${(ax.organizadorProducto || []).some((o) => o.fases !== undefined)
        ? `<tr><th style="width:16%">Sección</th><th style="width:20%">Proceso de la sección</th><th style="width:18%">Evidencia principal</th><th style="width:26%">¿Qué incluyo aquí?</th><th>Mis oraciones / notas</th></tr>
      ${(ax.organizadorProducto || []).map((o) => `<tr><td>${o.seccion}</td><td>${(o.operaciones || []).length ? `${o.operaciones.map(escHtml).join(" → ")}${o.fases ? `<br><small>Estados: ${o.fases}</small>` : ""}` : (o.fases || "")}</td><td>${o.evidencia || ""}</td><td>${o.incluye}</td><td></td></tr>`).join("")}`
        : `<tr><th style="width:28%">Sección</th><th style="width:42%">¿Qué incluyo aquí?</th><th>Mis oraciones / notas</th></tr>
      ${(ax.organizadorProducto || []).map((o) => `<tr><td>${o.seccion}</td><td>${o.incluye}</td><td></td></tr>`).join("")}`}
    </table>

    <h3>ANEXO J — Evaluación diagnóstica inicial</h3>
    <p class="nota">Aplicar al inicio de la unidad. No lleva calificación; orienta la planificación y las adaptaciones.</p>
    <table class="rubrica">
      <tr><th style="width:22%">Habilidad</th><th>Tarea</th><th>Criterio de interpretación</th></tr>
      ${(ax.diagnostica || []).map((d) => `<tr><td><strong>${d.habilidad}</strong>${trazaInstrumentoHtml(d)}</td><td>${d.tarea}</td><td>${d.criterio}</td></tr>`).join("")}
    </table>

    <h3>ANEXO K — Adaptaciones para estudiantes con NEAE, por perfil</h3>
    <table class="rubrica">
      <tr><th style="width:25%">Perfil del estudiante</th><th>Adaptaciones de acceso y metodológicas</th><th>Adaptaciones de evaluación</th></tr>
      ${(ax.neaePorPerfil || []).map((p) => `<tr><td><strong>${p.perfil}</strong></td><td>${p.acceso}</td><td>${p.evaluacion}</td></tr>`).join("")}
    </table>

    <h3>ANEXO L — Plan B tecnológico (continuidad sin recursos digitales)</h3>
    <p class="nota">Cuando falle la electricidad, el internet o el equipo, la clase continúa con estas alternativas físicas. Ninguna actividad depende exclusivamente de la tecnología.</p>
    <table class="rubrica">
      <tr><th style="width:45%">Recurso tecnológico previsto</th><th>Alternativa física (Plan B)</th></tr>
      ${(ax.planB || []).map((p) => `<tr><td>${p.recurso}</td><td>${p.alternativa}</td></tr>`).join("")}
    </table>
  </section>`;
  })()}
</div>
${pieAdmin ? `<div style="margin:16px 0 0;padding:6px 0;border-top:1px solid #cbd5e1;font-size:9px;color:#64748b;text-align:right">${String(pieAdmin).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))}</div>` : ""}
<div style="position:fixed;bottom:20px;right:20px;z-index:999;display:flex;gap:8px">
  <button onclick="window.print()" style="background:#1d4ed8;color:white;border:none;padding:10px 20px;border-radius:6px;font-size:13px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)">🖨️ Guardar como PDF</button>
  <button onclick="window.close()" style="background:#64748b;color:white;border:none;padding:10px 16px;border-radius:6px;font-size:13px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)">✕ Cerrar</button>
</div>
</body></html>`;
};

// ─── Guía del Maestro ─────────────────────────────────────────────────────────
// Renderiza la GUÍA GENERADA (objeto { metadatos, fichas } de guiaMaestroService)
// en un documento de aula listo para dar clase: por cada clase, una ficha con
// propósito, materiales reproducibles, los 3 momentos paso por paso (qué dice /
// qué hace / qué hacen los estudiantes / respuesta esperada), el recurso de
// destreza completo (lectura/guion de escucha/diálogo + respuestas), gramática
// funcional, apoyos, errores, alternativa sin luz y evaluación.
// `guia` puede traer `metadatos` y `fichas`. Si se le pasa por error una unidad
// sin fichas, devuelve un documento con aviso en vez de romper.
export const formatearGuiaMaestroHTML = (guia, logoUrl = "") => {
  if (!guia) return "";
  const m = guia.metadatos || {};
  const esc = escHtml; // escape centralizado (incluye comillas, seguro en atributos)
  const arr = (v) => (Array.isArray(v) ? v : []);
  const productoCorto = nombreCortoProducto(m.productoFinal) || "el producto final";
  const fichas = arr(guia.fichas);

  const bloqueLineas = (titulo, lineas, clase) =>
    lineas.length
      ? `<div class="gm-recurso ${clase || ""}">
           ${titulo ? `<div class="gm-recurso-head">${esc(titulo)}</div>` : ""}
           <div class="gm-recurso-body">${lineas.map((l) => `<div>${esc(l)}</div>`).join("")}</div>
         </div>`
      : "";

  const bloqueTabla = (titulo, tabla) => {
    const filas = arr(tabla).filter((f) => Array.isArray(f) && f.length);
    if (!filas.length) return "";
    const filasHtml = filas.map((fila, i) =>
      `<tr>${fila.map((c) => (i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`
    ).join("");
    return `<div class="gm-recurso">
        ${titulo ? `<div class="gm-recurso-head">${esc(titulo)}</div>` : ""}
        <table class="gm-tabla">${filasHtml}</table>
      </div>`;
  };

  const ICONO_RECURSO = { lista_cotejo: "☑️", rubrica: "📊", autoevaluacion: "🪞", tarjetas: "🃏", plantilla: "🧩", texto: "📄", ficha: "📄", tabla: "📋" };
  const recursoHtml = (r = {}) => {
    const criterios = arr(r.criterios);
    const niveles = arr(r.niveles);
    // Instrumentos de evaluación: criterios (+ niveles para rúbrica).
    if (criterios.length || niveles.length) {
      const icono = ICONO_RECURSO[r.tipo] || "📋";
      const esCotejo = r.tipo === "lista_cotejo";
      const critHtml = criterios.length
        ? (esCotejo
            ? `<table class="gm-tabla"><tr><th>Criterio</th><th>Sí</th><th>Todavía no</th></tr>${criterios.map((c) => `<tr><td>${esc(c)}</td><td>☐</td><td>☐</td></tr>`).join("")}</table>`
            : `<ul class="gm-crit">${criterios.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>`)
        : "";
      const nivHtml = niveles.length
        ? `<div class="gm-recurso-sub"><strong>Niveles de desempeño:</strong></div><ul class="gm-crit">${niveles.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`
        : "";
      return `<div class="gm-recurso gm-instrumento">
          <div class="gm-recurso-head">${icono} ${esc(r.titulo || "Instrumento de evaluación")}</div>
          ${critHtml}${nivHtml}
          ${arr(r.lineas).length ? `<div class="gm-recurso-body">${arr(r.lineas).map((l) => `<div>${esc(l)}</div>`).join("")}</div>` : ""}
        </div>`;
    }
    if (arr(r.tabla).length) return bloqueTabla(r.titulo, r.tabla);
    const icono = ICONO_RECURSO[r.tipo] || "📄";
    return bloqueLineas(r.titulo ? `${icono} ${r.titulo}` : `${icono} Recurso`, arr(r.lineas));
  };

  const pasoHtml = (p = {}, idx = 0) => {
    const min = Number.parseInt(p.minutos, 10);
    const org = esc(p.organizacion || "");
    const dice = esc(p.docenteDice || "");
    const aclara = esc(p.aclaracionEs || "");
    const partes = [
      esc(p.docenteHace || ""),
      dice ? `<span class="gm-dice">“${dice}”</span>` : "",
      aclara ? `<span class="gm-aclara">(${aclara})</span>` : "",
      p.muestra ? `<em>Muestra: ${esc(p.muestra)}.</em>` : "",
      p.estudiantesHacen ? `<span class="gm-estud">Estudiantes: ${esc(p.estudiantesHacen)}.</span>` : "",
      p.resultadoEsperado ? `<span class="gm-esp">Se espera: ${esc(p.resultadoEsperado)}.</span>` : "",
      p.comoRevisa ? `<span class="gm-rev">Revisa: ${esc(p.comoRevisa)}.</span>` : "",
    ].filter(Boolean).join(" ");
    return `<li>
        <span class="gm-min">${Number.isFinite(min) ? `${min}′` : (idx + 1)}</span>
        ${org ? `<span class="gm-org">${org}</span> ` : ""}${partes}
      </li>`;
  };

  const momentoHtml = (mom = {}) => {
    const icono = mom.nombre === "Inicio" ? "⏱" : mom.nombre === "Cierre" ? "🏁" : "▶";
    const pasos = arr(mom.pasos).map(pasoHtml).join("");
    const total = Number.parseInt(mom.minutos, 10);
    return `<div class="gm-momento">
        <div class="gm-momento-head">${icono} ${esc(mom.nombre)}${Number.isFinite(total) ? ` — ${total} min` : ""}</div>
        <ol class="gm-pasos">${pasos}</ol>
      </div>`;
  };

  const ETIQUETA_DESTREZA = { reading: "📖 Reading (lectura)", listening: "🎧 Listening (escucha)", speaking: "🗣️ Speaking (habla)", writing: "✍️ Writing (escritura)" };
  const destrezaHtml = (d = {}) => {
    const tipo = String(d.tipo || "").toLowerCase();
    if (!tipo || tipo === "ninguna") return "";
    const guion = arr(d.guion);
    const esEscucha = tipo === "listening";
    const avisoAudio = esEscucha
      ? `<div class="gm-recurso-tip">🔊 <strong>No hay audio grabado:</strong> lee tú este guion en voz alta, con ritmo claro.</div>`
      : "";
    const propositos = arr(d.propositoEscuchas).length
      ? `<div class="gm-recurso-tip"><strong>Propósito de cada escucha:</strong> ${arr(d.propositoEscuchas).map(esc).join(" → ")}.</div>`
      : "";
    const items = arr(d.ejercicio?.items);
    const respuestas = arr(d.respuestasEsperadas);
    const ejercicio = (d.ejercicio?.enunciado || items.length)
      ? `<div class="gm-recurso-sub"><strong>Ejercicio:</strong> ${esc(d.ejercicio?.enunciado || "")}</div>
         ${items.length ? `<div class="gm-recurso-body">${items.map((i) => `<div>${esc(i)}</div>`).join("")}</div>` : ""}`
      : "";
    const respHtml = respuestas.length
      ? `<div class="gm-respuestas"><strong>Respuestas esperadas:</strong> ${respuestas.map(esc).join(" · ")}</div>`
      : "";
    // Reading: tareas antes / comprensión global / después (hacia la producción).
    const antes = d.antesDeLeer ? `<div class="gm-recurso-sub"><strong>Antes de leer:</strong> ${esc(d.antesDeLeer)}</div>` : "";
    const global = d.comprensionGlobal ? `<div class="gm-recurso-sub"><strong>Comprensión global:</strong> ${esc(d.comprensionGlobal)}</div>` : "";
    const despues = d.despuesDeLeer ? `<div class="gm-recurso-sub"><strong>Después de leer (producción):</strong> ${esc(d.despuesDeLeer)}</div>` : "";
    return `<div class="gm-destreza">
        <div class="gm-destreza-head">${ETIQUETA_DESTREZA[tipo] || esc(tipo)}${d.titulo ? ` — ${esc(d.titulo)}` : ""}</div>
        ${antes}
        ${guion.length ? `<div class="gm-recurso-body gm-guion-texto">${guion.map((l) => `<div>${esc(l)}</div>`).join("")}</div>` : ""}
        ${d.instruccionesDocente ? `<div class="gm-recurso-tip"><strong>Cómo usarlo:</strong> ${esc(d.instruccionesDocente)}</div>` : ""}
        ${avisoAudio}${propositos}${global}${ejercicio}${respHtml}${despues}
      </div>`;
  };

  const gramaticaHtml = (g) => {
    if (!g || typeof g !== "object") return "";
    const partes = [
      g.forma ? `<strong>Forma:</strong> ${esc(g.forma)}` : "",
      g.observacion ? `<strong>Observar:</strong> ${esc(g.observacion)}` : "",
      g.explicacionBreve ? `<strong>Explicación breve:</strong> ${esc(g.explicacionBreve)}` : "",
      g.practicaAplicada ? `<strong>Práctica:</strong> ${esc(g.practicaAplicada)}` : "",
    ].filter(Boolean);
    if (!partes.length) return "";
    return `<div class="gm-gramatica"><div class="gm-gramatica-head">🔤 Gramática funcional</div>${partes.map((p) => `<div>${p}</div>`).join("")}</div>`;
  };

  const listaBloque = (titulo, items, clase, render) => {
    const xs = arr(items);
    if (!xs.length) return "";
    return `<div class="${clase}"><div class="gm-sub-head">${titulo}</div><ul>${xs.map(render).join("")}</ul></div>`;
  };

  const fichaHtml = (f = {}) => {
    const prepara = arr(f.prepara);
    const recursos = arr(f.recursos).map(recursoHtml).join("");
    const momentos = arr(f.momentos).map(momentoHtml).join("");
    const apoyos = listaBloque("♿ Apoyos para quien lo necesite", f.apoyos, "gm-apoyos", (a) => `<li>${esc(a)}</li>`);
    const errores = listaBloque("👁 Errores previsibles y cómo atenderlos", f.errores, "gm-ojo",
      (e) => `<li><strong>${esc(e.error || "")}</strong> → ${esc(e.correccion || "")}</li>`);
    const ev = f.evaluacion || {};
    const evalHtml = (ev.evidencia || ev.instrumento || ev.comprobacion)
      ? `<div class="gm-eval"><div class="gm-sub-head">✅ Comprobar el aprendizaje</div>
           ${ev.comprobacion ? `<div><strong>Logro:</strong> ${esc(ev.comprobacion)}</div>` : ""}
           ${ev.evidencia ? `<div><strong>Evidencia:</strong> ${esc(ev.evidencia)}</div>` : ""}
           ${ev.instrumento ? `<div><strong>Instrumento:</strong> ${esc(ev.instrumento)}</div>` : ""}
         </div>`
      : "";
    const sinLuz = f.sinLuz && String(f.sinLuz).toLowerCase() !== "null"
      ? `<div class="gm-pie"><span>🔌 <strong>Sin luz/internet:</strong> ${esc(f.sinLuz)}</span></div>` : "";

    return `<section class="gm-ficha">
        <div class="gm-ficha-head">
          <div class="gm-clase">CLASE ${esc(f.numeroClase ?? "")}</div>
          <div class="gm-titulo">${esc(f.titulo || "")}</div>
          ${f.aporteProducto ? `<div class="gm-meta">Aporte: ${esc(f.aporteProducto)}</div>` : ""}
        </div>
        ${f.proposito ? `<div class="gm-logro">🎯 <strong>Propósito:</strong> ${esc(f.proposito)}</div>` : ""}
        ${prepara.length ? `<div class="gm-prepara"><strong>Prepara:</strong> ${prepara.map(esc).join(" · ")}</div>` : ""}
        ${recursos}
        ${destrezaHtml(f.destreza)}
        ${gramaticaHtml(f.gramatica)}
        <div class="gm-guion">${momentos}</div>
        ${apoyos}
        ${errores}
        ${evalHtml}
        ${sinLuz}
      </section>`;
  };

  const fichasHtml = fichas.length
    ? fichas.map(fichaHtml).join("")
    : `<div class="gm-intro">Esta guía aún no tiene clases generadas. Genera la Guía del Maestro desde el resultado de la unidad.</div>`;

  const estilos = `
    body { font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 12pt; line-height: 1.35; color: #1e293b; margin: 0; background: #f8fafc; }
    .gm-page { max-width: 960px; margin: 0 auto; padding: 24px; }
    .gm-header { text-align: center; border-bottom: 3px solid #1d4ed8; padding-bottom: 14px; margin-bottom: 18px; }
    .gm-header img { width: 180px; max-width: 55mm; height: auto; display: block; margin: 0 auto 8px; }
    .gm-header h1 { color: #1e3a8a; font-size: 18pt; margin: 4px 0; }
    .gm-header .gm-sub { color: #475569; font-size: 12pt; }
    .gm-intro { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px 14px; margin-bottom: 18px; font-size: 11pt; color: #1e40af; }
    .gm-ficha { background: white; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px 18px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(0,0,0,.06); page-break-inside: avoid; }
    .gm-ficha-head { border-bottom: 2px solid #1d4ed8; padding-bottom: 8px; margin-bottom: 10px; }
    .gm-clase { display: inline-block; background: #1d4ed8; color: white; font-weight: bold; font-size: 10pt; padding: 2px 10px; border-radius: 12px; }
    .gm-titulo { font-size: 14pt; font-weight: bold; color: #0f172a; margin: 6px 0 2px; }
    .gm-meta { font-size: 10.5pt; color: #475569; }
    .gm-logro { background: #fefce8; border-left: 4px solid #eab308; padding: 8px 12px; border-radius: 4px; margin-bottom: 10px; font-size: 11pt; }
    .gm-prepara { font-size: 10.5pt; color: #334155; margin-bottom: 10px; }
    .gm-recurso { background: #fffbeb; border: 1px solid #fcd34d; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
    .gm-recurso-head { font-weight: 600; color: #92400e; font-size: 10.5pt; margin-bottom: 6px; }
    .gm-recurso-body { font-family: 'Courier New', monospace; font-size: 10.5pt; color: #1e293b; padding: 6px 8px; background: white; border-radius: 4px; }
    .gm-recurso-body div { margin: 2px 0; }
    .gm-recurso-sub { font-size: 10.5pt; color: #334155; margin: 6px 0 2px; }
    .gm-recurso-tip { font-size: 9.5pt; color: #78350f; margin-top: 5px; }
    .gm-tabla { border-collapse: collapse; width: 100%; font-size: 10pt; }
    .gm-tabla th, .gm-tabla td { border: 1px solid #e2e8f0; padding: 4px 8px; text-align: left; }
    .gm-tabla th { background: #f1f5f9; font-weight: 700; }
    .gm-destreza { background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
    .gm-destreza-head { font-weight: 700; color: #0369a1; font-size: 10.5pt; margin-bottom: 6px; }
    .gm-guion-texto { font-family: 'Courier New', monospace; }
    .gm-respuestas { background: #ecfdf5; border-left: 3px solid #10b981; padding: 5px 9px; border-radius: 4px; font-size: 10pt; color: #065f46; margin-top: 6px; }
    .gm-gramatica { background: #faf5ff; border: 1px solid #e9d5ff; border-radius: 8px; padding: 9px 12px; margin-bottom: 10px; font-size: 10.5pt; }
    .gm-gramatica-head { font-weight: 700; color: #7e22ce; font-size: 10.5pt; margin-bottom: 4px; }
    .gm-gramatica div { margin: 2px 0; }
    .gm-guion { margin-bottom: 10px; }
    .gm-momento { margin-bottom: 10px; }
    .gm-momento-head { font-weight: bold; color: #1d4ed8; font-size: 11.5pt; margin-bottom: 3px; }
    .gm-pasos { margin: 0 0 0 4px; padding-left: 22px; }
    .gm-pasos li { margin-bottom: 6px; font-size: 10.5pt; line-height: 1.45; }
    .gm-min { display: inline-block; background: #e0e7ff; color: #3730a3; font-size: 8.5pt; font-weight: bold; padding: 0 5px; border-radius: 8px; margin-right: 4px; }
    .gm-org { display: inline-block; background: #f1f5f9; color: #475569; font-size: 8pt; text-transform: uppercase; letter-spacing: .3px; padding: 0 5px; border-radius: 6px; }
    .gm-dice { color: #0f172a; font-weight: 600; }
    .gm-aclara { color: #64748b; font-style: italic; }
    .gm-estud, .gm-esp, .gm-rev { display: block; font-size: 10pt; color: #475569; margin-top: 2px; }
    .gm-sub-head { font-weight: 700; font-size: 10.5pt; margin-bottom: 3px; }
    .gm-apoyos { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 12px; margin-bottom: 10px; }
    .gm-apoyos ul { margin: 0; padding-left: 18px; font-size: 10pt; color: #334155; }
    .gm-ojo { background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 9px 12px; margin-bottom: 10px; }
    .gm-ojo .gm-sub-head { color: #b91c1c; }
    .gm-ojo ul { margin: 0; padding-left: 18px; }
    .gm-ojo li { margin-bottom: 3px; font-size: 10pt; color: #7f1d1d; }
    .gm-eval { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 9px 12px; margin-bottom: 10px; font-size: 10.5pt; color: #065f46; }
    .gm-eval .gm-sub-head { color: #047857; }
    .gm-eval div { margin: 2px 0; }
    .gm-instrumento { background: #fdf4ff; border-color: #e9d5ff; }
    .gm-instrumento .gm-recurso-head { color: #7e22ce; }
    .gm-crit { margin: 4px 0 0; padding-left: 18px; font-size: 10pt; color: #334155; }
    .gm-crit li { margin-bottom: 2px; }
    .gm-pie { display: flex; flex-direction: column; gap: 3px; border-top: 1px dashed #cbd5e1; padding-top: 8px; font-size: 10pt; color: #475569; }
    @media print { body { background: white; } .gm-ficha { box-shadow: none; } .gm-no-print, .gm-no-print * { display: none !important; } }
  `;

  const logoHtml = logoUrl ? `<img src="${logoUrl}" alt="MINERD">` : "";

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<title>Guía del Maestro — ${esc(m.titulo || "")}</title>
<style>${estilos}</style></head><body>
<div class="gm-page">
  <div class="gm-header">
    ${logoHtml}
    <h1>Guía del Maestro</h1>
    <div class="gm-sub">${esc(m.titulo || "")} · ${esc(m.asignatura || m.area || "")} · ${esc(m.grado || "")} ${esc(m.seccion || "")}</div>
    <div class="gm-sub">Producto final: <strong>${esc(productoCorto)}</strong></div>
  </div>
  <div class="gm-intro">
    Esta guía desarrolla la planificación clase por clase, con todo lo que necesitas para darla:
    propósito, materiales listos para usar, el paso a paso de Inicio/Desarrollo/Cierre (qué dices,
    qué muestras, qué hacen los estudiantes y qué respuesta esperar), las lecturas y guiones
    completos con sus respuestas, los apoyos para quien lo necesite, los errores a vigilar y cómo
    comprobar el aprendizaje. Los textos en el idioma son materiales didácticos originales; si hay
    un guion de escucha, léelo tú en voz alta (no necesitas audio ni internet).
  </div>
  ${fichasHtml}
</div>
<div class="gm-no-print" style="position:fixed;bottom:20px;right:20px;z-index:999;display:flex;gap:8px">
  <button onclick="window.print()" style="background:#1d4ed8;color:white;border:none;padding:10px 20px;border-radius:6px;font-size:13px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)">🖨️ Guardar como PDF</button>
  <button onclick="window.close()" style="background:#64748b;color:white;border:none;padding:10px 16px;border-radius:6px;font-size:13px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)">✕ Cerrar</button>
</div>
</body></html>`;
};
