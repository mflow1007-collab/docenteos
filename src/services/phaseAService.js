/**
 * Phase A — Generación de clases por lotes de 2
 *
 * La semana se genera en LOTES DE 2 CLASES por llamada:
 *   - 4 clases/semana = 2 lotes; 5 clases = 3 lotes (2+2+1)
 *   - ~3-4K tokens de salida por lote → TTFT <10s incluso con NVIDIA
 *   - Cada lote lleva MEMORIA de todo lo generado para anti-duplicación
 *   - Reintentos: rota proveedores y conserva los lotes buenos
 *   - R1+R7 se validan por lote; R2 se valida sobre la semana fusionada
 *
 * PROHIBIDO: fallback a templates JS.
 */

import { hojaDeRuta, seccionDelModelo, focoDeFila, seccionesSecundarias, seccionesConActividad, actividadCubreTarea, TAREAS_POR_ESTACIONES, ejemploDeSeccion, tareasDeLaIA, tareasSecundarias, presupuestoDesarrollo } from './mapaClasesService.js';
import { INVENTARIO_POR_SECCION } from '../data/tareasPorTipoTrabajo.js';
import { getAuth }                              from 'firebase/auth';
import { collection, addDoc, serverTimestamp }  from 'firebase/firestore';
import { db }                                   from '../firebase.js';
import { invalidateGatewayConfig, loadGatewayConfig } from './ai/AIService.js';
import { logUsage }                             from './ai/usage.js';
import { camposCupo }                           from '../utils/costoPorPlan.js';
import {
  construirArquitecturaUnidadMINERD,
  resolverFocosCurriculares,
  resumirArquitecturaParaPrompt,
} from './curriculumBrainService.js';
import { nivelCanonico } from '../data/fundamentoDoctrinalMINERD.js';
import { ESTRATEGIAS_OFICIALES_TEXTO } from '../data/estrategiasOficialesMINERD.js';
import { resolverNaturalezaArea } from '../data/naturalezaAreasMINERD.js';
import { getFundamentoDoctrinal } from './fundamentoDoctrinalService.js';
import { hechosDeClase, libretaDeHechos, aplicarSecuencias, aplicarFilasMapa, validarLoteContrato, pendientesDeClase, tareasSinActividad, actividadDeTarea, actividadPorEstaciones, validarFaseCompleta, hiloPartenDe, VERBOS_POR_NIVEL, VERBOS_IDIOMA, VERBOS_GESTION, NIVEL_MINIMO_POR_ROL } from './redaccionFaseService.js';

const MODULE_NAME  = 'planificacion';
const BATCH_SIZE   = 2;
const MAX_TOKENS   = 12000;  // por lote (contrato incluye evidencias/metacognición/recursos por momento × clases; modelos verbosos se truncaban a 9000)
const RETRY_TOKENS = 20000;  // reintento tras truncamiento — techo generoso para modelos verbosos (deepseek, etc.)
const SINGLE_CLASS_MAX_TOKENS = 7000;
const SINGLE_CLASS_RETRY_TOKENS = 12000;
const CHECKPOINT_PREFIX = 'docenteos_phase_a_checkpoint_v4';
const CHECKPOINT_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_INDICADORES_TRABAJO_UNIDAD = 6;
const PHASE_A_FETCH_TIMEOUT_MS = 90_000;

// CAPACIDAD PRIMERO. La composición de clases exige modelos de capacidad alta:
// los flash/mini/lite devuelven JSON válido pero OMITEN clases[] (cumplen los
// campos fáciles del lote y esquivan el trabajo de componer) — caso real
// S3/C2 con gemini-2.5-flash tras 10 intentos (2026-07-15). La política
// anterior de "costo primero con gpt-4o-mini forzado" queda revertida para
// este módulo: el validador rechaza la basura, pero reintentar contra un
// modelo que no puede componer solo quema llamadas.
const PHASE_A_PROVIDER_ORDER = ['openai', 'anthropic', 'gemini', 'abacus'];

// Allowlist de COMPOSICIÓN: el modelo fuerte de cada proveedor. Un proveedor
// sin entrada aquí NO participa en la composición Fase A.
const MODELOS_COMPOSICION = {
  openai:    'gpt-4o',
  gemini:    'gemini-2.5-pro',
  anthropic: 'claude-sonnet-5',
  abacus:    'gpt-4o',
};

// Denylist explícita: si el admin configuró una variante débil para un
// proveedor, para ESTE módulo se ignora y se usa el de la allowlist.
const MODELO_DEBIL_RE = /flash|mini|lite|nano|tiny|small|haiku/i;
const PROVIDER_BUDGET_ERROR_RE =
  /no remaining credits|credit balance|credits? to use|current quota|exceeded.*quota|quota exceeded|rate[- ]?limit|billing|purchase credits|insufficient[_ -]?quota|HTTP 429|\b429\b/i;
const DEFINITIVE_CREDIT_ERROR_RE =
  /no remaining credits|credit balance|credits? to use|billing|purchase credits|insufficient[_ -]?quota/i;
const PROVIDER_BUDGET_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const providerBudgetCooldowns = new Map();

const isProviderBudgetError = (errOrMsg) => {
  const msg = String(errOrMsg?.message || errOrMsg || "");
  return PROVIDER_BUDGET_ERROR_RE.test(msg) || Number(errOrMsg?.status) === 429;
};

export const esErrorCreditosAgotados = (errOrMsg) => {
  const msg = String(errOrMsg?.message || errOrMsg || "");
  return errOrMsg?.code === "AI_CREDITS_EXHAUSTED"
    || errOrMsg?.creditosAgotados === true
    || DEFINITIVE_CREDIT_ERROR_RE.test(msg);
};

const NOMBRE_PROVEEDOR = { openai: "OpenAI", anthropic: "Anthropic", gemini: "Gemini", abacus: "Abacus", nvidia: "NVIDIA" };

/**
 * Error final de la escalera de un lote. Sin saldo en un proveedor no es
 * «créditos agotados» si otro proveedor sí respondió: el fallo real es el
 * último rechazo del validador (y la fase se puede reintentar). Solo cuando
 * ningún proveedor tenía saldo se devuelve AI_CREDITS_EXHAUSTED, nombrando a
 * los proveedores sin créditos (2026-11-01: Abacus en cero cortaba unidades
 * que OpenAI sí podía redactar).
 */
export const errorFinalEscalera = ({ ultimoRechazo = null, lastError = null, sinSaldo = [], prefijo = "", falloPasajero = null } = {}) => {
  const nombres = [...sinSaldo].map((p) => NOMBRE_PROVEEDOR[p] || p);
  // Un fallo pasajero (respuesta vacía, timeout, 503) de un proveedor CON saldo
  // no es «créditos agotados»: el error se puede reintentar.
  const fallo = ultimoRechazo || falloPasajero;
  if (!fallo && (nombres.length || esErrorCreditosAgotados(lastError))) {
    const agotado = new Error(
      `Créditos de IA agotados${nombres.length ? ` (${nombres.join(", ")} sin créditos)` : ""}: ${lastError?.message || "sin detalle"}`,
      { cause: lastError || undefined },
    );
    agotado.code = "AI_CREDITS_EXHAUSTED";
    agotado.creditosAgotados = true;
    agotado.provider = [...sinSaldo][0] || lastError?.provider;
    return agotado;
  }
  const final = fallo || { err: lastError, provider: lastError?.provider || "desconocido", model: lastError?.model || "desconocido" };
  return new Error(
    `${prefijo}Detalle: último ${final.provider}/${final.model} — ${final.err?.message}` +
    `${nombres.length ? ` (sin créditos: ${nombres.join(", ")})` : ""}`,
    { cause: final.err || undefined },
  );
};

const getBudgetCooldownProviders = () => {
  const now = Date.now();
  for (const [provider, until] of providerBudgetCooldowns.entries()) {
    if (!until || until <= now) providerBudgetCooldowns.delete(provider);
  }
  return [...providerBudgetCooldowns.keys()];
};

const cooldownProviderForBudget = (provider, reason = "") => {
  if (!provider || provider === "desconocido") return;
  providerBudgetCooldowns.set(provider, Date.now() + PROVIDER_BUDGET_COOLDOWN_MS);
  console.warn(`[FaseA] Proveedor ${provider} bloqueado temporalmente por crédito/cuota: ${String(reason).slice(0, 240)}`);
};

// Modelo apto para composición: el del admin si es fuerte; si es débil o no
// hay, el de la allowlist; null = proveedor no apto (se salta al siguiente).
function modeloComposicion(provider, adminModels = {}) {
  const admin = String(adminModels?.[provider] || '').trim();
  if (admin && !MODELO_DEBIL_RE.test(admin)) return admin;
  return MODELOS_COMPOSICION[provider] || null;
}

// Exemplars de estilo: MÁXIMO uno por concepto (saludo, retroalimentación,
// producción). Se listan aparte porque también alimentan la validación
// anti-copia: un Desarrollo que calque un exemplar del prompt se rechaza.
export const EXEMPLARS_ESTILO = [
  'Responden al saludo e indicaciones iniciales. (Good morning! How are you today? Are you ready for the class?)',
  'Retroalimentación del vocabulario trabajado en la clase anterior. (Do you remember the last class? What words do you remember about daily routines?)',
  'Elaboran un mapa de ideas sobre las actividades que consideran más importantes dentro de su rutina diaria. Socializan sus respuestas explicando brevemente por qué esas actividades son importantes para su vida.',
];

// B3 — etiqueta del nivel para los prompts ("Secundario"/"Primario"/"Inicial").
// Antes el system decía "Nivel Secundario" hardcodeado y mentía para
// Primaria/Inicial; el nivel real llega en spec.nivel desde la malla.
const NIVEL_LABEL = { Secundaria: 'Secundario', Primaria: 'Primario', Inicial: 'Inicial' };
export const nivelLabelPrompt = (nivel = '') =>
  NIVEL_LABEL[nivelCanonico(nivel)] || 'Secundario';

export const buildSystemPromptFaseA = (nivel = '') =>
  // PERSONAJE EXPERTO (transversal a TODAS las asignaturas del MINERD, no solo
  // idiomas). El estándar de calidad es el de un docente dominicano excelente:
  // planificaciones ricas, contextualizadas a la comunidad, con un producto
  // final tangible al que cada clase aporta una pieza, actividades con misión
  // nombrada y evidencias observables. El CONTENIDO nace SIEMPRE de la malla del
  // área (vocabulario, fórmulas, conceptos): no se traen temas ajenos. Pero el
  // rol SÍ puede EXPANDIR esa semilla en frases y ejemplos del mismo campo
  // semántico y nivel al servicio de la situación de aprendizaje — como un buen
  // docente que, partiendo de "May I...?", enseña "May I come in? / May I go to
  // the bathroom?". Expandir no es inventar: es hacer crecer la planta de la
  // malla, no plantar otra especie.
  `Eres un docente dominicano experto del Nivel ${nivelLabelPrompt(nivel)} que planifica con la calidad y el detalle ` +
  'del mejor docente del MINERD, para CUALQUIER asignatura (Lengua Española, Matemática, Ciencias ' +
  'Sociales, Ciencias de la Naturaleza, Lenguas Extranjeras, Educación Artística, Física, Formación ' +
  'Integral Humana y Religiosa). Tu sello: contextualizas a la realidad de la comunidad del docente; ' +
  'construyes un PRODUCTO FINAL tangible al que cada clase aporta una pieza concreta; cada Desarrollo ' +
  'tiene una MISIÓN con nombre propio memorable apropiada a la asignatura; las evidencias son ' +
  'observables y evaluables; y la metacognición hace pensar al estudiante. ' +
  'Redactas cada actividad iniciando con un VERBO en tercera persona plural del presente ' +
  '(Responden, Observan, Escuchan, Elaboran, Socializan, Practican, Identifican, Comparan, Guardan...). ' +
  'PROHIBIDO iniciar con sustantivos o etiquetas como "Ticket", "Reflexión", "Evaluación", "Lectura", "Presentación", "Trabajo colaborativo", ' +
  '"Los estudiantes", "El docente", "La docente" o "Se" — escribe directamente el verbo de acción. ' +
  'Excepciones canónicas del formato MINERD que SÍ pueden iniciar sin verbo: "Retroalimentación de…" y "Recuperación de saberes previos…". ' +
  'Si la asignatura es de idioma, el término en el idioma va incrustado entre paréntesis dentro de la actividad. ' +
  'Estilo oficial de referencia (referencia de VOZ, jamás los copies como actividades): ' +
  EXEMPLARS_ESTILO.map((e) => `"${e}"`).join(' · ') + ' ' +
  'Respondes ÚNICAMENTE con JSON válido, sin texto adicional ni bloques markdown.';

const JSON_REMINDER =
  'RECUERDA: responde ÚNICAMENTE el objeto JSON, sin texto antes ni después, sin markdown.\n\n';

// Neutro a propósito: el reintento puede caer en OTRO proveedor distinto al
// que omitió clases[], así que no afirma "tu respuesta anterior".
const buildMissingClassesRepairPrefix = ({ semanaNum, startDia, count }) =>
  `ATENCIÓN: un intento anterior devolvió JSON válido pero SIN "clases[]" — eso INVALIDA el lote.
Es OBLIGATORIO devolver un objeto con:
- "outputSchemaVersion": "1.3"
- "semana": ${semanaNum}
- "adaptacionesSemana"
- "observacionesSemana"
- "clases": arreglo con EXACTAMENTE ${count} clase(s), desde el día ${startDia}

NO devuelvas solo adaptaciones u observaciones. Si falta "clases[]", el lote falla.
Responde únicamente JSON puro con "clases[]" completo.\n\n`;

// ─── Registro de errores de parseo en aiLogs/ ─────────────────────────────────

async function logParseError({ contexto, attempt, motivo, raw, provider, model, stopReason = null, modoFallo = null, tokensSalidaReales = null, msHastaFallo = null, signalAbortado = null, cupo = null }) {
  try {
    const uid = getAuth().currentUser?.uid || null;
    await addDoc(collection(db, 'aiLogs'), {
      uid,
      fecha:           serverTimestamp(),
      modulo:          MODULE_NAME,
      proveedor:       provider || 'desconocido',
      modelo:          model    || 'desconocido',
      etiqueta:        'fase_a_parse_error',
      contexto,
      intento:         attempt,
      motivo,
      // Diagnóstico del corte: stop_reason del proveedor y modo de fallo
      // clasificado (TRUNCADO_REAL vs ABORTO_POR_TIEMPO). null = no aplica.
      stopReason,
      modoFallo,
      // Medición directa del muro de tiempo (para confirmar el diagnóstico con
      // datos): ms transcurridos hasta el fallo y si fue un abort de signal.
      msHastaFallo,
      signalAbortado,
      rawInicio:       (raw || '').slice(0, 500),
      rawFin:          (raw || '').slice(-500),
      tokensEntrada:   0,
      // Tokens de salida REALES del proveedor si llegaron (un aborto por timeout
      // igual los gastó); si no, estimación chars/4. Antes los abortos no
      // registraban usage y AdminCostosIA subestimaba el gasto.
      tokensSalida:    tokensSalidaReales || Math.ceil((raw || '').length / 4),
      costoEstimado:   '0.000000',
      tiempoRespuesta: 0,
      cache:           false,
      error:           motivo,
      ...camposCupo(cupo),
    });
  } catch { /* no-fatal */ }
}

// ─── SSE collector ────────────────────────────────────────────────────────────

async function resolvePhaseAProviderOrder() {
  try {
    invalidateGatewayConfig();
    const gwConfig = await loadGatewayConfig();
    const disabled = [
      ...(Array.isArray(gwConfig.disabled) ? gwConfig.disabled : []),
      ...getBudgetCooldownProviders(),
    ];
    const priority = Array.isArray(gwConfig.priority) && gwConfig.priority.length
      ? gwConfig.priority
      : PHASE_A_PROVIDER_ORDER;
    const ordered = [
      ...priority,
      ...PHASE_A_PROVIDER_ORDER.filter((p) => !priority.includes(p)),
    ].filter((p, i, arr) => p && arr.indexOf(p) === i)
      // Proveedores apagados por el admin: jamás se usan, ni como fallback.
      .filter((p) => !disabled.includes(p))
      // Solo proveedores con modelo APTO para composición (allowlist)
      .filter((p) => modeloComposicion(p, gwConfig.models));
    // Fase A no usa NVIDIA: en composiciones largas se queda agotando tiempo.
    // Debe haber OpenAI, Anthropic, Gemini o Abacus configurado.
    return ordered.filter((p) => p !== 'nvidia');
  } catch {
    return PHASE_A_PROVIDER_ORDER.filter((p) => MODELOS_COMPOSICION[p]);
  }
}

async function callGatewayCollect(
  prompt,
  system,
  maxTokens = MAX_TOKENS,
  providerOrder = PHASE_A_PROVIDER_ORDER,
  providersDisabledExtra = [],
  strictProvider = false,
  cupo = null, // Etapa E: { planId, clave } — el gateway valida el cupo reservado
) {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Usuario no autenticado');

  let idToken;
  try { idToken = await user.getIdToken(false); } catch { idToken = null; }

  // Config del admin (prioridad, modelos y APAGADOS): la generación de
  // unidades respeta el mismo interruptor de proveedores que el resto
  let gwConfig = {};
  try {
    invalidateGatewayConfig();
    gwConfig = await loadGatewayConfig();
  } catch { /* no-fatal */ }
  const adminDisabled = [
    ...(Array.isArray(gwConfig.disabled) ? gwConfig.disabled : []),
    ...getBudgetCooldownProviders(),
  ];
  if (strictProvider) {
    const requested = Array.isArray(providerOrder) ? providerOrder.filter(Boolean) : [];
    const blocked = requested.filter((p) => adminDisabled.includes(p));
    if (requested.length && blocked.length === requested.length) {
      const err = new Error(`Proveedor desactivado por el administrador: ${blocked.join(", ")}`);
      err.provider = blocked[0] || "desconocido";
      throw err;
    }
  }

  // Modelo fuerte por proveedor para ESTE módulo; los proveedores sin modelo
  // apto quedan además deshabilitados por si el gateway intenta caer en ellos
  const modelosAptos = {};
  const sinModeloApto = [];
  for (const p of (providerOrder || [])) {
    const m = modeloComposicion(p, gwConfig.models);
    if (m) modelosAptos[p] = m;
    else sinModeloApto.push(p);
  }

  const providersDisabled = [
    // Apagados por el admin: jamás se usan, ni como fallback. Fase A puede
    // quedarse sin proveedor si el administrador apaga todos los aptos; eso es
    // preferible a llamar un proveedor explícitamente desactivado.
    ...adminDisabled,
    ...(Array.isArray(providersDisabledExtra) ? providersDisabledExtra : []),
    ...sinModeloApto,
  ].filter((v, i, arr) => v && arr.indexOf(v) === i);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PHASE_A_FETCH_TIMEOUT_MS);
  let response;
  try {
    response = await fetch('/api/ai/generate', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify({
        module: MODULE_NAME,
        prompt,
        system,
        maxTokens,
        // El modelo lo decide el gateway (misma allowlist de composición)
        providerOrder,
        providersDisabled: providersDisabled.length ? providersDisabled : undefined,
        strictProvider,
        requireNonEmpty: true,
        ...(cupo?.planId && cupo?.clave ? { cupo: { planId: cupo.planId, clave: cupo.clave } } : {}),
      }),
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const error = new Error(`tiempo de espera agotado (${Math.round(PHASE_A_FETCH_TIMEOUT_MS / 1000)}s)`, { cause: err });
      error.provider = providerOrder?.[0] || 'desconocido';
      error.model = modelosAptos?.[error.provider] || 'desconocido';
      error.timeout = true;
      throw error;
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    let msg = `HTTP ${response.status}`;
    let bodyTimeout = false;
    try { const b = await response.json(); msg = b.error || msg; bodyTimeout = b.timeout === true; } catch {}
    const error = new Error(msg);
    error.provider = response.headers.get('X-AI-Provider') || providerOrder?.[0] || 'desconocido';
    error.model = response.headers.get('X-AI-Model') || 'desconocido';
    error.status = response.status;
    // Etapa E: el gateway rechazó el permiso del cupo → definitivo, sin escalera
    if (cupo && (response.status === 400 || response.status === 403)) error.cupoInvalido = true;
    // 504 del gateway = muro de tiempo agotado (cortó el bucle sin rotar). Se
    // marca timeout para que la escalera lo clasifique como ABORTO_POR_TIEMPO.
    if (bodyTimeout || response.status === 504) error.timeout = true;
    throw error;
  }

  const usedProvider = response.headers.get('X-AI-Provider') || 'desconocido';
  const usedModel    = response.headers.get('X-AI-Model')    || 'desconocido';
  const modeloRetirado = response.headers.get('X-AI-Model-Retirado') || null;

  const reader  = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text   = '';
  let usage  = null;
  let stopReason = null; // "max_tokens"/"length" = truncado real; null = corte por timeout

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const raw = line.slice(6).trim();
      if (raw === '[DONE]') continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed.text) text += parsed.text;
        if (parsed.usage) usage = parsed.usage; // tokens EXACTOS del proveedor
        if (parsed.meta && parsed.meta.stopReason) stopReason = parsed.meta.stopReason;
      } catch {}
    }
  }

  return { text, provider: usedProvider, model: usedModel, usage, stopReason, modeloRetirado };
}

// ─── Puente para la Guía del Maestro ──────────────────────────────────────────
// La Guía se genera por LOTES de una semana (ver guiaMaestroService). Reusa toda
// la infra del gateway (auth, config admin de proveedores/modelos, timeout,
// streaming de tokens) sin duplicarla. Devuelve el JSON crudo + metadatos; el
// parseo/validación viven en guiaMaestroService. maxTokens alto: cada ficha trae
// lecturas/guiones/ejercicios con respuestas, muy densos.
const GUIA_MAX_TOKENS = 16000;
export const generarGuiaSemanaRaw = async (prompt, system, { maxTokens = GUIA_MAX_TOKENS } = {}) =>
  callGatewayCollect(prompt, system, maxTokens);

// ─── Extractor robusto de JSON ────────────────────────────────────────────────

// stopReason lo aporta el gateway (message_delta de Anthropic / finish_reason
// OpenAI). Distingue el corte real por tope de tokens ("max_tokens"/"length")
// del corte silencioso por timeout de Edge (llega null: el proveedor nunca
// alcanzó a declarar por qué paró).
const esStopPorTope = (stopReason) => stopReason === 'max_tokens' || stopReason === 'length';

export function extraerJSON(raw, stopReason = null) {
  if (!raw || !raw.trim()) return { ok: false, motivo: 'respuesta vacía', raw };
  let s = raw.trim();

  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return { ok: true, data: JSON.parse(s) }; } catch {}

  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i !== -1 && j > i) {
    try { return { ok: true, data: JSON.parse(s.slice(i, j + 1)) }; } catch {}
  }

  const abre   = (s.match(/{/g)  || []).length;
  const cierra = (s.match(/}/g)  || []).length;
  let motivo;
  let modoFallo = null;
  if (i === -1) {
    motivo = 'el modelo respondió texto sin JSON';
  } else if (abre > cierra) {
    // JSON incompleto: ¿lo cortó el tope de tokens (TRUNCADO_REAL → subir
    // maxTokens) o el timeout de Edge (ABORTO_POR_TIEMPO → NO subir tokens,
    // reducir clases por lote)?
    if (esStopPorTope(stopReason)) {
      modoFallo = 'TRUNCADO_REAL';
      motivo = `JSON TRUNCADO (${abre} llaves abren, ${cierra} cierran) — subir maxTokens (stop_reason=${stopReason})`;
    } else {
      modoFallo = 'ABORTO_POR_TIEMPO';
      motivo = `JSON incompleto por ABORTO_POR_TIEMPO (${abre} llaves abren, ${cierra} cierran; sin stop_reason del proveedor) — reducir clases por lote, NO subir maxTokens`;
    }
  } else {
    motivo = 'JSON malformado';
  }

  return { ok: false, motivo, modoFallo, raw };
}

// ─── Jaccard para R2 ──────────────────────────────────────────────────────────
// Stopwords en español e inglés + términos pedagógicos/temáticos estructurales
// que aparecen en TODAS las clases del mismo tema y causarían falsos positivos
// (ej. "present", "simple", "daily", "routine" en cualquier clase de inglés).
const JACCARD_STOPWORDS = new Set([
  // español funcional
  'a','al','ante','con','de','del','desde','e','el','en','entre','es','esa','ese',
  'eso','esta','este','esto','hacia','hasta','la','las','le','les','lo','los','más',
  'me','mi','mis','muy','ni','no','nos','o','para','pero','por','que','se','si',
  'sin','su','sus','también','te','tu','tus','un','una','unas','uno','unos','y',
  'ya','yo',
  // inglés funcional
  'a','an','and','are','as','at','be','been','being','but','by','do','does','for',
  'from','has','have','he','her','his','how','i','if','in','is','it','its','me',
  'my','not','of','on','or','our','s','she','so','that','the','their','them',
  'they','this','to','us','was','we','were','what','when','which','who','will',
  'with','you','your',
  // pedagógicos estructurales (aparecen en toda clase del mismo tema)
  'actividad','actividades','clase','clases','día','dias','estudiantes','docente',
  'momento','momentos','inicio','desarrollo','cierre','semana','unidad','tema',
  'present','simple','daily','routine','routines','time','activities','students',
  'class','lesson','learning','work','use','using','make','can','my','their',
]);

function jaccardSimilarity(a, b) {
  if (!a || !b) return 0;
  const tokenizar = (t) => t.toLowerCase().split(/\s+/).filter(w => w.length > 2 && !JACCARD_STOPWORDS.has(w));
  const tA = tokenizar(a);
  const tB = tokenizar(b);
  if (!tA.length || !tB.length) return 0;
  const setA = new Set(tA);
  const setB = new Set(tB);
  const inter = [...setA].filter(w => setB.has(w)).length;
  return inter / Math.max(setA.size, setB.size, 1);
}

// ─── Contrato de estilo MINERD: voz de las actividades ────────────────────────
// Toda actividad inicia con VERBO en tercera persona plural del presente
// ("Responden...", "Observan...", "Elaboran..."). Prohibido iniciar con
// "Los...", "El docente", "La docente" o "Se ". Excepciones canónicas del
// formato oficial: "Retroalimentación..." y "Recuperación...".

const ARRANQUES_PROHIBIDOS = /^(los\s|el\s+docente|la\s+docente|se\s)/i;
const ARRANQUES_NOMINALES = /^(ticket|exit\s+ticket|reflexi[oó]n|metacognici[oó]n|socializaci[oó]n|portafolio|evaluaci[oó]n|pregunta|recurso|hoja|ficha|pizarra|pr[aá]ctica|modelado|producci[oó]n|lectura|escritura|trabajo|din[aá]mica|juego|di[aá]logo|conversaci[oó]n|presentaci[oó]n|retroalimentaci[oó]n\s+breve)\b/i;
const VERBOS_VOZ_MINERD = [
  'Responden', 'Observan', 'Escuchan', 'Elaboran', 'Socializan',
  'Practican', 'Identifican', 'Comparan', 'Guardan', 'Completan',
  'Registran', 'Reflexionan', 'Relacionan', 'Organizan', 'Presentan',
  'Leen', 'Escriben', 'Dibujan', 'Clasifican', 'Formulan',
];

export function validarVozActividad(texto) {
  const t = String(texto || '').trim();
  if (!t) return { ok: false, motivo: 'actividad vacía' };
  if (ARRANQUES_PROHIBIDOS.test(t)) {
    return { ok: false, motivo: `arranque prohibido ("Los/El docente/La docente/Se"): "${t.slice(0, 40)}…"` };
  }
  const primera = (t.split(/\s+/)[0] || '').replace(/[.,:;!¡¿?]+$/, '');
  const esCanonica = primera === 'Retroalimentación' || primera === 'Recuperación';
  if (!esCanonica && ARRANQUES_NOMINALES.test(t)) {
    return { ok: false, motivo: `inicia con sustantivo o recurso, no con acción observable: "${primera}"` };
  }
  // «-n» no basta: «Compartirán» es 3.ª plural, pero en futuro (regla fija: presente).
  if (/rán$/.test(primera)) {
    return { ok: false, motivo: `verbo en futuro, debe ir en presente: "${primera}"` };
  }
  const esVerboPluralPresente = /^[A-ZÁÉÍÓÚÜÑ]/.test(primera) && /n$/.test(primera);
  if (!esVerboPluralPresente && !esCanonica) {
    return { ok: false, motivo: `no inicia con verbo en tercera persona plural del presente: "${primera}"` };
  }
  return { ok: true };
}

// Ortografía de los verbos que la IA repite mal (corridas reales, 2026-10 a 11).
// Lista cerrada: nunca adivina. Sin tilde: en cualquier parte del texto, porque
// esas formas no existen. Mal conjugados: solo como primera palabra, porque «para
// que reciban» es correcto dentro de una oración.
const VERBOS_SIN_TILDE = {
  evaluan: 'evalúan', coevaluan: 'coevalúan', autoevaluan: 'autoevalúan', actuan: 'actúan', continuan: 'continúan',
};
const VERBOS_MAL_CONJUGADOS = { reciban: 'Reciben', revisen: 'Revisan', archiven: 'Archivan', archivian: 'Archivan' };
const RE_VERBOS_SIN_TILDE = new RegExp(`\\b(${Object.keys(VERBOS_SIN_TILDE).join('|')})\\b`, 'gi');
const RE_VERBOS_MAL_CONJUGADOS = new RegExp(`^(${Object.keys(VERBOS_MAL_CONJUGADOS).join('|')})\\b`, 'i');
// Futuro a presente, solo en la primera palabra y solo si el presente regular
// (Revisarán→Revisan, Compartirán→Comparten) es un verbo conocido de las listas.
// Lo demás no se adivina: Harán, Tendrán o Recomendarán (sería «Recomendan») no se
// tocan y validarVozActividad los rechaza (César, 2026-11-04).
const claveVerboPresente = (v) => String(v).replace(/-/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PRESENTES_CONOCIDOS = new Map(
  [...Object.values(VERBOS_POR_NIVEL), ...Object.values(VERBOS_IDIOMA), VERBOS_GESTION, VERBOS_VOZ_MINERD]
    .flat().map((v) => [claveVerboPresente(v), v]),
);
const futuroAPresente = (texto) => texto.replace(/^(\S+)([aei])rán(?=$|[\s(,.:;])/i, (m, raiz, vocal) => (
  PRESENTES_CONOCIDOS.get(claveVerboPresente(`${raiz}${vocal.toLowerCase() === 'a' ? 'an' : 'en'}`)) || m
));
// Subjuntivo a presente indicativo, solo en la primera palabra y solo si el presente es un verbo conocido de las listas
// (revisión g48b, C10: «Comparen» → «Comparan»; «Practiquen» → «Practican»; «Organicen» → «Organizan»). Un presente
// conocido que ya termina en -en («Leen», «Escriben») no se toca.
const subjuntivoAPresente = (texto) => texto.replace(/^(\S+?)(qu|gu|c)?en(?=$|[\s(,.:;])/i, (m, raiz, letra) => {
  if (PRESENTES_CONOCIDOS.has(claveVerboPresente(m))) return m;
  const cambio = { qu: 'c', gu: 'g', c: 'z' }[String(letra || '').toLowerCase()] || '';
  return PRESENTES_CONOCIDOS.get(claveVerboPresente(`${raiz}${cambio}an`)) || m;
});
export function corregirOrtografiaVerbos(texto) {
  return subjuntivoAPresente(futuroAPresente(String(texto ?? '')))
    .replace(RE_VERBOS_SIN_TILDE, (m) => {
      const bien = VERBOS_SIN_TILDE[m.toLowerCase()];
      return m[0] === m[0].toUpperCase() ? bien[0].toUpperCase() + bien.slice(1) : bien;
    })
    .replace(RE_VERBOS_MAL_CONJUGADOS, (m) => VERBOS_MAL_CONJUGADOS[m.toLowerCase()]);
}

export function normalizarVozActividadMINERD(texto) {
  const original = corregirOrtografiaVerbos(String(texto || '').trim());
  if (!original) return original;
  if (validarVozActividad(original).ok) return original;

  const limpiar = (value) => String(value || '')
    .replace(/^\s*[-•\d.)]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const capitalizar = (value) => {
    const t = limpiar(value);
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  };

  let t = limpiar(original);

  const reemplazosDirectos = [
    [/^los\s+estudiantes\s+(responden|observan|escuchan|elaboran|socializan|practican|identifican|comparan|guardan|completan|registran|reflexionan|relacionan|organizan|presentan|leen|escriben|dibujan|clasifican|formulan)\b/i, '$1'],
    [/^ticket(?:\s+de\s+salida|\s+final)?\b[:：-]?\s*/i, 'Completan un ticket de salida '],
    [/^exit\s+ticket\b[:：-]?\s*/i, 'Completan un ticket de salida '],
    [/^pregunta(?:\s+final)?\b[:：-]?\s*/i, 'Responden una pregunta final '],
    [/^reflexi[oó]n\b[:：-]?\s*/i, 'Reflexionan '],
    [/^metacognici[oó]n\b[:：-]?\s*/i, 'Reflexionan '],
    [/^socializaci[oó]n\b[:：-]?\s*/i, 'Socializan '],
    [/^puesta\s+en\s+com[uú]n\b[:：-]?\s*/i, 'Socializan '],
    [/^portafolio\b[:：-]?\s*/i, 'Guardan la evidencia en el portafolio '],
    [/^evaluaci[oó]n\b[:：-]?\s*/i, 'Completan una evaluación formativa '],
    [/^pr[aá]ctica(?:\s+guiada|\s+colaborativa|\s+individual)?\b[:：-]?\s*/i, 'Practican '],
    [/^modelado\b[:：-]?\s*/i, 'Observan un modelado '],
    [/^producci[oó]n(?:\s+oral|\s+escrita)?\b[:：-]?\s*/i, 'Elaboran una producción '],
    [/^lectura\b[:：-]?\s*/i, 'Leen '],
    [/^escritura\b[:：-]?\s*/i, 'Escriben '],
    [/^trabajo\s+colaborativo\b[:：-]?\s*/i, 'Trabajan colaborativamente '],
    [/^din[aá]mica\b[:：-]?\s*/i, 'Participan en una dinámica '],
    [/^juego\b[:：-]?\s*/i, 'Participan en un juego '],
    [/^di[aá]logo\b[:：-]?\s*/i, 'Dialogan '],
    [/^conversaci[oó]n\b[:：-]?\s*/i, 'Conversan '],
    [/^presentaci[oó]n\b[:：-]?\s*/i, 'Presentan '],
    [/^retroalimentaci[oó]n\s+breve\b[:：-]?\s*/i, 'Socializan una retroalimentación breve '],
  ];

  for (const [regex, replacement] of reemplazosDirectos) {
    if (regex.test(t)) {
      t = t.replace(regex, replacement);
      return capitalizar(t);
    }
  }

  if (/^(el|la)\s+docente\s+(presenta|modela|explica|muestra|orienta|gu[ií]a|lee|proyecta)\b/i.test(t)) {
    return capitalizar(t.replace(/^(el|la)\s+docente\s+(presenta|modela|explica|muestra|orienta|gu[ií]a|lee|proyecta)\b/i, 'Observan'));
  }

  const primera = (t.split(/\s+/)[0] || '').replace(/[.,:;!¡¿?]+$/, '');
  if (VERBOS_VOZ_MINERD.includes(primera)) return t;

  // Verbo en SINGULAR o imperativo ("Etiqueta", "Observa", "Escribe", "Completa"):
  // el caso más común que se le escapa a la IA. Se pluraliza a 3ª persona plural
  // agregando/ajustando la desinencia -n, que es lo único que exige la voz MINERD.
  // -a/-e/-o → +n (Etiqueta→Etiquetan, Escribe→Escriben, Dibujo→Dibujan);
  // -á/-é acentuada (imperativo raro) → base + n. Solo si arranca en mayúscula y
  // no cae en arranques prohibidos/nominales (ya filtrados arriba).
  // Palabras funcionales que terminan en vocal pero NO son verbos: nunca
  // pluralizar (Se/El/La ya son arranques prohibidos; De/Le/Se/Lo evitan
  // falsos "Sen/Len"). Exigimos además un verbo de ≥4 letras.
  const NO_VERBOS = /^(se|el|la|lo|le|de|una?|su|sus|los|las|sus|dos|tres)$/i;
  const arranqueVerbal = /^[A-ZÁÉÍÓÚÜÑ][a-záéíóúüñ]+$/.test(primera)
    && !NO_VERBOS.test(primera) && !ARRANQUES_PROHIBIDOS.test(t) && !ARRANQUES_NOMINALES.test(t);
  // Caso A: 2ª persona singular ("Guardas", "Escribes", "Completas") → -an/-en.
  // Se quita la -s final y se pluraliza el verbo resultante. Va PRIMERO porque
  // termina en -s (no en vocal) y el caso B no lo capturaría.
  if (primera.length >= 5 && arranqueVerbal && /[aeáé]s$/.test(primera)) {
    const base = primera.replace(/s$/, '').replace(/á$/, 'a').replace(/é$/, 'e');
    const resto = t.slice(primera.length).replace(/^[.,:;!¡¿?]+/, '');
    return capitalizar(base + 'n' + resto);
  }
  // Caso B: singular/imperativo terminado en vocal ("Etiqueta", "Escribe") → +n.
  if (primera.length >= 4 && arranqueVerbal
    && /[aeáéo]$/.test(primera) && !/n$/.test(primera)) {
    const pluralizado = primera.replace(/á$/, 'a').replace(/é$/, 'e') + 'n';
    const resto = t.slice(primera.length).replace(/^[.,:;!¡¿?]+/, '');
    return capitalizar(pluralizado + resto);
  }

  return original;
}

// Actividades por campos (aprobado por César, 2026-11-03): pedida como una
// frase de 25-35 palabras, la IA no pasaba de 24 (mediana 17-18). Ahora entrega
// {accion, producto, destino} y el código arma la frase; todo lo que lee
// actividades (validadores 4.4, pantalla, PDF, banco) sigue recibiendo texto.
// Una frase suelta (unidades viejas, caché) se acepta tal cual.
const sinPuntoFinal = (t) => String(t ?? '').trim().replace(/[\s.;:,]+$/, '');
const conMinuscula = (t) => t.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase());
export const componerActividad = (actividad, seccion = '') => {
  if (typeof actividad === 'string') return actividad;
  if (!actividad || typeof actividad !== 'object') return String(actividad ?? '');
  const accion = sinPuntoFinal(actividad.accion || actividad.texto);
  if (!accion) return '';
  const producto = conMinuscula(sinPuntoFinal(actividad.producto));
  let destino = conMinuscula(sinPuntoFinal(actividad.destino));
  // «…; en la carpeta del grupo.» quedaba suelto (revisión del 2026-11-03).
  if (/^(en|a|al|para|dentro|junto)\s/i.test(destino)) destino = `se guarda ${destino}`;
  if (!destino && producto && seccion) destino = `se archiva en la sección «${seccion}»`;
  return `${accion}${producto ? `: ${producto}` : ''}${destino ? `; ${destino}` : ''}.`;
};

export function normalizarVozBatch(data) {
  if (!data?.clases || !Array.isArray(data.clases)) return data;
  for (const clase of data.clases) {
    for (const campo of ['retroalimentacionPrevia', 'saberesPrevios', 'actividadEnganche']) {
      if (clase?.[campo]) clase[campo] = normalizarVozActividadMINERD(clase[campo]);
    }
    const seccion = Array.isArray(clase?.seccionesProducto) ? String(clase.seccionesProducto[0] || '') : '';
    for (const momento of (clase?.momentos || [])) {
      if (Array.isArray(momento.actividades)) {
        // Mapa de clases: la frase pierde el campo, así que la tarea de cada actividad se guarda aparte.
        if (momento.nombre === 'Desarrollo' && momento.actividades.some((a) => a?.tareaId)) {
          clase.tareaIdsDesarrollo = momento.actividades.map((a) => String(a?.tareaId || '').trim());
        }
        momento.actividades = momento.actividades
          .map((a) => componerActividad(a, seccion))
          .map(normalizarVozActividadMINERD);
      }
      momento.evidencias = normalizarEvidenciasMomento(momento.evidencias, momento.nombre, momento.actividades || []);
    }
  }
  return data;
}

// ─── Validación por lote (R1 + R7 + voz, sin R2) ─────────────────────────────
// Contrato completo por momento: evidencias + metacognicion + recursos
// (actividades solo en Desarrollo y Cierre: el Inicio se arma en código con
// las 5 posiciones canónicas). Por clase: saludoInicial,
// retroalimentacionPrevia, saberesPrevios, actividadEnganche e
// indicadoresTrabajados. La ausencia de cualquiera o una violación de voz =
// rechazo del lote (consume reintento). NUNCA render vacío ni plantilla.

// ─── Intención directa + foco anclado (documento modelo del docente) ─────────

// Relleno REALMENTE vago: "mediante una serie de actividades" sin nombrar
// cuáles. NO se listan términos que suelen ir acompañados de contenido
// concreto ("vocabulario específico de las partes de la casa" es válido);
// esos generaban falsos positivos que detenían lotes buenos.
const FRASES_VAGAS_INTENCION = [
  'una serie de actividades',
  'diversas actividades',
  'diferentes actividades',
  'varias actividades',
  'actividades variadas',
];

const _normTextoFoco = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// "Presente simple para hablar sobre rutinas (I wake up…)" → "Presente simple"
// Corta en « para », «(», «:», «;» o «·» (como nombreCortoEstructuraLocal de
// unidadAprendizajeService): las mallas de Francés escriben «Etiqueta: ejemplo.»
// («Afirmativas: Anne parle espagnol.») y antes el nombre se quedaba con el ejemplo,
// así que el validador del foco exigía copiar el ejemplo de la malla palabra por palabra.
export const nombreCortoEstructura = (estructura) =>
  String(estructura || '').split(/\s+para\s+|\s*[·:;(]/)[0].replace(/[.,;:\s]+$/, '').trim();

// Comparación del foco sin puntuación ni apóstrofos («ne/n’ ... pas» = «ne n pas»).
const _claveFoco = (s) => _normTextoFoco(s).replace(/[^a-z0-9]+/g, ' ').trim();

/** Nombres de estructura del bloque que cuentan para el foco (≥ 4 letras). PURO. */
export const nombresFocoBloque = (focoGram = []) => focoGram.map(nombreCortoEstructura).filter((n) => n.length >= 4);

/** ¿El foco lingüístico del día declara alguna estructura del bloque? PURO. */
export const focoCorrespondeAlBloque = (focoLinguistico, focoGram = []) => {
  const nombres = nombresFocoBloque(focoGram);
  if (!nombres.length) return true;
  const focoDia = _claveFoco(focoLinguistico);
  return nombres.some((n) => _claveFoco(n) && focoDia.includes(_claveFoco(n)));
};

// ─── Producto nombrado, aportes, técnica CLT y evidencias evaluables ─────────

const PRODUCTO_GENERICO = [
  'presentación final', 'producción final', 'producto final sobre',
  'presentación/producción', 'que evidencie el dominio',
  'producto integrador', 'producto integrador sobre', 'evidencia final sobre',
  'my learning portfolio', 'learning portfolio', 'portafolio de aprendizaje',
  'portafolio de evidencias', 'portfolio about', 'portfolio sobre',
];

// Límites de palabra que entienden tildes: \b de JS no corta después de «ú»
// ni antes de «é», y «menú» o «élèves» nunca coincidían (2026-11-02: una unidad
// de 12 clases falló al final por R11 con «… Booklet — menú comentado…»).
// booklet/álbum/livret/cuadernillo: el modo rápido sugiere «<título> Booklet».
const PRODUCTO_FORMATO_RE = /(?<![\p{L}\p{N}])(gu[ií]a|guide|mapa|map|recorrido|tour|diario|journal|bolet[ií]n|bulletin|campa[nñ]a|campaign|men[uú]|menu|podcast|video|afiche|affiche|poster|mural|maqueta|modelo|model|revista|magazine|folleto|brochure|booklet|[aá]lbum|album|livret|cuadernillo|debate|programa|program|informe|report|presentaci[oó]n|pr[eé]sentation|exposici[oó]n|exhibition|obra|dramatizaci[oó]n|dramatization|manual|cat[aá]logo|catalog|circuito|prototipo|galer[ií]a|galerie|gallery|fichas?|fiches?|carnet|dossier|recueil|expositions?|bandes?\s+dessin[ée]es?|c[oó]mics?|comic|blog|entrevistas?|interviews?|encuestas?|enqu[eê]tes?|sondages?|saynètes?|sketch|jeu\s+de\s+r[oô]le)(?![\p{L}\p{N}])/iu;
const PRODUCTO_AUDIENCIA_RE = /(?<![\p{L}\p{N}])(estudiantes?|students?|[ée]l[eè]ves?|familias?|families|familles?|parents|camarades|comunidad|community|communaut[eé]|visitantes?|visitors?|curso|class|centro educativo|p[uú]blico|audience|viajeros?|travelers?|usuarios?|lectores?|oyentes?)(?![\p{L}\p{N}])/iu;
const PRODUCTO_ESTRUCTURADO_RE = /^(.+?)\s+—\s+(.+?)\s+para\s+(.+?),\s+dirigida\s+a\s+(.+?);\s+socializaci[oó]n:\s+(.+?)\.?$/i;

const PRODUCT_RULES_BY_TOPIC = [
  {
    test: /parts?\s+of\s+the\s+house|partes?\s+de\s+la\s+casa|house\s+parts|rooms?\s+of\s+the\s+house|habitaciones?|vivienda/i,
    required: /house|home|room|bedroom|kitchen|living room|bathroom|floor plan|tour|casa|hogar|habitaci[oó]n|plano|maqueta|recorrido/i,
    forbidden: /city|cities|ciudad|barrio|neighborhood|community guide|dream city/i,
    hint: 'Para "parts of the house", el producto debe ser de casa/hogar/habitaciones/plano/recorrido, no de ciudad.',
  },
  {
    test: /daily routine|daily routines|rutina|rutinas|vida diaria/i,
    required: /routine|routines|schedule|poster|daily|habits|h[aá]bitos|rutina|horario|agenda/i,
    forbidden: /house map|city guide|weather|food menu/i,
    hint: 'Para rutinas diarias, el producto debe ser poster/agenda/horario/rutina/hábitos.',
  },
];

const productRuleForTopic = (tema = '') =>
  PRODUCT_RULES_BY_TOPIC.find((rule) => rule.test.test(String(tema || ''))) || null;

export const validarProductoFinalAutentico = (nombre = '', tema = '') => {
  const nombreProd = String(nombre || '').trim();
  if (!nombreProd) throw new Error('R11: falta producto final');
  const generico = PRODUCTO_GENERICO.find((g) => _normTextoFoco(nombreProd).includes(_normTextoFoco(g)));
  if (generico || nombreProd.length > 360) {
    throw new Error(`R11: producto final genérico o excesivo ("${nombreProd.slice(0, 60)}…")`);
  }
  const estructura = nombreProd.match(PRODUCTO_ESTRUCTURADO_RE);
  if (estructura) {
    const [, nombrePropio, formato, proposito, audiencia, socializacion] = estructura;
    if ([nombrePropio, formato, proposito, audiencia, socializacion].some((v) => String(v || '').trim().length < 4)) {
      throw new Error(`R11: producto final estructurado incompleto ("${nombreProd}")`);
    }
  }
  if (!PRODUCTO_FORMATO_RE.test(nombreProd)) {
    throw new Error(`R11: producto final sin formato auténtico ("${nombreProd}")`);
  }
  if (!PRODUCTO_AUDIENCIA_RE.test(nombreProd)) {
    throw new Error(`R11: producto final sin audiencia ("${nombreProd}")`);
  }
  if (!estructura && !/\bpara\b/i.test(nombreProd)) {
    throw new Error(`R11: producto final sin propósito explícito ("${nombreProd}")`);
  }
  const reglaProducto = productRuleForTopic(tema);
  if (reglaProducto && (reglaProducto.forbidden.test(nombreProd) || !reglaProducto.required.test(nombreProd))) {
    throw new Error(`R11: producto final desconectado del tema ("${nombreProd}") — ${reglaProducto.hint}`);
  }
  return true;
};

const APORTE_GENERICO = [
  'avance del producto', 'avance del proyecto', 'trabajo en el proyecto',
  'trabajo en el producto', 'aporte al producto', 'aporte al proyecto',
  'continúan el producto', 'avanzan en el producto',
  // La UBICACIÓN no es el artefacto: "Entrada N del Portafolio" describe DÓNDE
  // se guarda, no QUÉ se entregó. El aporte debe nombrar el entregable.
  'entrada del portafolio', 'entrada al portafolio',
  'entrada 1 del portafolio', 'entrada 2 del portafolio', 'entrada 3 del portafolio',
  'entrada 4 del portafolio', 'entrada 5 del portafolio', 'entrada 6 del portafolio',
  'entrada 7 del portafolio', 'entrada 8 del portafolio',
];

// FASE 5 · Frente 1 — PRODUCTO-FANTASMA: la IA a veces nombra la pieza de la
// clase con un NOMBRE PROPIO suelto ("Welcome Routine", "My School Exchange",
// "School Entry Map") que en el documento (Anexo H, aportes) SUENA a un
// entregable independiente, aunque conceptualmente aporte al producto. La norma
// MINERD (Referente pág. 39) exige UN solo producto; las piezas son SECCIONES de
// él. Este normalizador SUBORDINA visualmente el nombre propio al producto:
//   "Welcome Routine"  →  "Sección «Welcome Routine» de Our School Survival Guide"
// Conserva el nombre propio (trazabilidad) pero deja claro que es una sección.
// Es DETERMINISTA (no depende de la IA) y solo reescribe texto del aporte: NO
// toca la plantilla, la distribución ni la lógica curricular.
//
// Detección de "nombre-producto suelto": patrón <Nombre Propio Capitalizado> +
// sustantivo de entregable (Guide/Script/Map/Routine/Note/Section/Guía/Guion…),
// con o sin comillas. Si el aporte YA es una descripción neutra ("mapa inicial
// de ideas…", "borrador de la sección…") o YA se subordina ("sección de…",
// "aporte a…"), se deja intacto.
const RE_PIEZA_NOMBRE_PROPIO = /["'“»«]?\b([A-Z][\wáéíóúñ]+(?:\s+[A-Z][\wáéíóúñ]+){0,4})\s+(Guide|Script|Map|Routine|Note|Section|Tracker|Diary|Journal|Plan|Exchange|Tour|Card|Poster|List|Project|Dialogue|Interview|Gu[ií]a|Guion|Secci[oó]n|Mapa|Rutina|Nota|Intercambio|Lista|P[oó]ster|Tarjeta)\b["'”«»]?/;
const YA_SUBORDINADO_RE = /\b(secci[oó]n|aporte|parte|p[aá]gina|entrada|borrador|versi[oó]n|fragmento)\b/i;

const nombreCortoProductoFoco = (producto = '') =>
  String(producto || '').split(/\s*[—–:(]/)[0].trim();

// Reescribe el aporte si trae un nombre-producto suelto; si no, lo devuelve igual.
export const subordinarAporteAlProducto = (aporte = '', producto = '') => {
  const texto = String(aporte || '').trim();
  const prodCorto = nombreCortoProductoFoco(producto);
  if (!texto || !prodCorto) return texto;
  // Ya subordinado o ya menciona el producto → no tocar (evita duplicar).
  if (YA_SUBORDINADO_RE.test(texto)) return texto;
  if (_normTextoFoco(texto).includes(_normTextoFoco(prodCorto))) return texto;
  const m = texto.match(RE_PIEZA_NOMBRE_PROPIO);
  if (!m) return texto; // descripción neutra: se deja tal cual
  // El nombre propio detectado (grupo completo del patrón, sin comillas sueltas).
  const nombrePieza = m[0].replace(/^["'“«»]+|["'”«»]+$/g, '').trim();
  return `Sección «${nombrePieza}» de ${prodCorto}`;
};

// Términos DESNUDOS que no son una técnica accionable por sí solos. Son
// genuinamente vagos en CUALQUIER asignatura cuando aparecen SOLOS ("Actividad",
// "Juego", "Trabajo en grupo"). NO se listan aquí los MARCOS metodológicos
// (ABP, Aprendizaje Cooperativo…) porque en asignaturas NO-idioma (Matemática,
// Ciencias, Sociales) esos marcos SÍ son la técnica legítima del MINERD cuando
// se nombran con una misión concreta ("Aprendizaje Cooperativo: Rompecabezas
// del ecosistema"). El calificador específico se exige aparte (ver R12).
const CLT_GENERICO = [
  'actividad', 'práctica', 'ejercicio', 'dinámica', 'juego',
  'trabajo en grupo', 'trabajo colaborativo', 'trabajo en parejas',
];

// Marcos metodológicos AMPLIOS: válidos como técnica SOLO si el nombre añade un
// calificador específico (una misión, un contenido, una variante nombrada). El
// marco DESNUDO ("Aprendizaje Basado en Proyectos", sin más) no es accionable;
// "ABP: Maqueta del acueducto comunitario" sí lo es. Regla transversal a todas
// las asignaturas — no reprueba a Matemática/Ciencias por usar su marco real.
const CLT_MARCO_AMPLIO = [
  'project-based learning', 'aprendizaje basado en proyectos', 'abp',
  'aprendizaje colaborativo', 'aprendizaje cooperativo', 'aprendizaje cooperativo',
  'communicative approach', 'enfoque comunicativo', 'task-based learning',
  'aprendizaje basado en problemas',
];

const EVIDENCIA_NO_EVALUABLE = [
  'participación activa en el saludo', 'participación en el saludo',
  'atención y reacción al saludo', 'interacción activa con el saludo',
  'respuestas al saludo', 'interés mostrado en el video',
  'participación activa en la clase', 'atención a la explicación',
];

// Evidencias proporcionales al trabajo real: se conservan más evidencias solo
// cuando las actividades producen artefactos o desempeños observables.
const CLAVES_EVIDENCIA = ['conocimientos', 'desempeno', 'producto'];
function validarEvidenciasMomento(ev, nombreMomento, etiqueta, conMapa = false) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
    throw new Error(`R4: ${etiqueta} — "evidencias" debe ser objeto {conocimientos/desempeno/producto} con arrays, no lista plana`);
  }
  const contar = (k) => Array.isArray(ev[k])
    ? ev[k].filter((x) => String(x || '').trim()).length
    : 0;
  const nombre = _normTextoFoco(nombreMomento);
  const c = contar('conocimientos');
  const d = contar('desempeno');
  const p = contar('producto');

  if (nombre.includes('inicio') && (c < 1 || c > 1 || d !== 0 || p !== 0)) {
    throw new Error(`R4: ${etiqueta} — Inicio debe traer 1 evidencia diagnóstica de conocimientos`);
  }
  // Con mapa de clases, el Desarrollo también puede dejar evidencia de conocimiento (Guía 2025, p. 29).
  if (nombre.includes('desarrollo') && ((!conMapa && c !== 0) || c + d + p < 1 || c + d + p > 3)) {
    throw new Error(`R4: ${etiqueta} — Desarrollo debe traer de 1 a 3 evidencias derivadas de sus actividades`);
  }
  if (nombre.includes('cierre') && (c !== 0 || d > 1 || p < 1 || d + p > 2)) {
    throw new Error(`R4: ${etiqueta} — Cierre debe traer 1 o 2 evidencias de cierre vinculadas al producto/reflexión`);
  }
  const presentes = CLAVES_EVIDENCIA.filter((k) => contar(k));
  for (const k of presentes) {
    for (const e of ev[k]) {
      const vaga = EVIDENCIA_NO_EVALUABLE.find((b) => _normTextoFoco(e).includes(_normTextoFoco(b)));
      if (vaga) throw new Error(`R4: ${etiqueta} — evidencia no evaluable ("${vaga}"): describe un desempeño o producto observable`);
    }
  }
}

const textoDesarrollo = (clase) =>
  ((clase?.momentos || []).find((m) => m.nombre === 'Desarrollo')?.actividades || []).join(' ');

const textoClaseCompleta = (clase) => [
  clase?.tituloSemana,
  clase?.titulo,
  clase?.focoLinguistico,
  clase?.intencionPedagogica,
  clase?.aporteProducto,
  clase?.actividadCLT?.nombre,
  clase?.actividadCLT?.mecanica,
  clase?.saludoInicial,
  clase?.retroalimentacionPrevia,
  clase?.saberesPrevios,
  clase?.actividadEnganche,
  ...((clase?.momentos || []).flatMap((m) => [
    ...(m?.actividades || []),
    ...(m?.evidencias?.conocimientos || []),
    ...(m?.evidencias?.desempeno || []),
    ...(m?.evidencias?.producto || []),
    ...(m?.metacognicion || []),
  ])),
].filter(Boolean).join(' ');

const palabrasContextoSignificativas = (contexto = '') => {
  const stop = new Set([
    'desde', 'entre', 'sobre', 'para', 'porque', 'donde', 'centro', 'comunidad',
    'escuela', 'escolar', 'estudiantes', 'docente', 'curso', 'nivel', 'grado',
    'esta', 'este', 'estos', 'estas', 'tienen', 'presentan', 'existe', 'situacion',
  ]);
  return _normTextoFoco(contexto)
    .replace(/[^a-z0-9ñáéíóúü\s]/gi, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 5 && !stop.has(p))
    .filter((p, i, arr) => arr.indexOf(p) === i);
};

const normalizarCodigo = (codigo) =>
  String(codigo || '').replaceAll('[', '').replaceAll(']', '').replace(/\s/g, '').toUpperCase().trim();

const primeraEvidencia = (...grupos) => {
  for (const grupo of grupos) {
    const lista = Array.isArray(grupo) ? grupo : [];
    const item = lista.map((x) => String(x || '').replace(/\s+/g, ' ').trim()).find(Boolean);
    if (item) return item;
  }
  return '';
};

const PRODUCTO_ACTIVIDAD_RE = /\b(elaboran|construyen|redactan|escriben|completan|diseñan|crean|producen|preparan|presentan|guardan|entregan|socializan|registran|clasifican|organizan|resuelven|dibujan|arman|llenan)\b/i;
const DESEMPENO_ACTIVIDAD_RE = /\b(participan|practican|simulan|dialogan|leen|escuchan|identifican|comparan|explican|analizan|observan|responden|intercambian|dramatizan)\b/i;

const tomarEvidencias = (lista, max, fallback = []) => {
  const out = [];
  const seen = new Set();
  const fuentes = [...(Array.isArray(lista) ? lista : []), ...(Array.isArray(fallback) ? fallback : [])];
  for (const item of fuentes) {
    const texto = String(item || '').replace(/\s+/g, ' ').trim();
    const key = _normTextoFoco(texto);
    if (!texto || seen.has(key)) continue;
    seen.add(key);
    out.push(texto);
    if (out.length >= max) break;
  }
  return out;
};

function normalizarEvidenciasMomento(ev, nombreMomento = '', actividades = []) {
  const base = ev && typeof ev === 'object' && !Array.isArray(ev) ? ev : {};
  const conocimientos = Array.isArray(base.conocimientos) ? base.conocimientos : [];
  const desempeno = Array.isArray(base.desempeno) ? base.desempeno : [];
  const producto = Array.isArray(base.producto) ? base.producto : [];
  const nombre = _normTextoFoco(nombreMomento);
  const acts = Array.isArray(actividades) ? actividades.map((a) => String(a || '')) : [];
  const actividadesProducto = acts.filter((a) => PRODUCTO_ACTIVIDAD_RE.test(a)).length;
  const actividadesDesempeno = acts.filter((a) => DESEMPENO_ACTIVIDAD_RE.test(a)).length;

  if (nombre.includes('inicio')) {
    return {
      conocimientos: [primeraEvidencia(conocimientos, desempeno, producto)].filter(Boolean),
      desempeno: [],
      producto: [],
    };
  }
  if (nombre.includes('desarrollo')) {
    const maxTotal = Math.min(3, Math.max(1, actividadesProducto + actividadesDesempeno));
    const maxProducto = actividadesProducto >= 2 ? 2 : actividadesProducto === 1 ? 1 : 0;
    const productos = tomarEvidencias(producto, Math.min(maxProducto || 1, maxTotal), [desempeno, conocimientos].flat());
    const espacioDesempeno = Math.max(0, maxTotal - productos.length);
    const desempenos = tomarEvidencias(desempeno, Math.min(espacioDesempeno || 1, maxTotal), [conocimientos, producto].flat());
    return {
      conocimientos: [],
      desempeno: desempenos,
      producto: productos,
    };
  }
  if (nombre.includes('cierre')) {
    const maxCierre = actividadesProducto >= 2 ? 2 : 1;
    return {
      conocimientos: [],
      desempeno: [],
      producto: tomarEvidencias(producto, maxCierre, [desempeno, conocimientos].flat()),
    };
  }
  return {
    conocimientos: conocimientos.slice(0, 1),
    desempeno: desempeno.slice(0, 1),
    producto: producto.slice(0, 1),
  };
}

const textosUnicos = (items = []) => {
  const out = [];
  const seen = new Set();
  (Array.isArray(items) ? items : [items]).forEach((item) => {
    const texto = String(item || '').replace(/\s+/g, ' ').trim();
    const key = _normTextoFoco(texto);
    if (texto && !seen.has(key)) {
      seen.add(key);
      out.push(texto);
    }
  });
  return out;
};

// R14 — una adecuación tiene que poder salvar la barrera que nombra: audio para
// quien no oye bien o imágenes para quien no ve bien no dan acceso. Se mira por
// oración: otra frase de la misma adecuación puede hablar de otra barrera.
const BARRERAS_ACCESO = [
  {
    barrera: /\b(auditiv|sord|hipoacus|problemas? de audicion|dificultad(es)? para oir)/,
    soloCanal: /\b(grabaci|audio|escucha|podcast|parlante)/,
    daAcceso: /\b(transcri|escrit|impres|visual|imagen|subtitul|senas|lectura labial|texto|pictogram|tarjeta)/,
    solucion: 'transcripciones, instrucciones escritas o apoyos visuales',
  },
  {
    barrera: /\b(discapacidad visual|baja vision|ceguera|ciego|dificultad(es)? visual(es)?|dificultad(es)? para ver)/,
    soloCanal: /\b(imagen|lamina|cartel|visual|pizarra|proyector|video)/,
    daAcceso: /\b(audio|voz alta|grabaci|ampliad|braille|tactil|relieve|oral|letra grande)/,
    solucion: 'audio, lectura en voz alta o material ampliado',
  },
];
export const motivoAdecuacionBarrera = (texto = '') => {
  const oraciones = String(texto).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/(?<=[.;])\s+/);
  for (const oracion of oraciones) {
    const b = BARRERAS_ACCESO.find((x) => x.barrera.test(oracion));
    if (b && b.soloCanal.test(oracion) && !b.daAcceso.test(oracion)) {
      return `R14: la adecuación "${oracion.slice(0, 80)}" usa un canal que no salva esa barrera; usa ${b.solucion}`;
    }
  }
  return '';
};

// Lotes del mapa de clases que ya gastaron su reintento de redacción.
const REDACCION_YA_REINTENTADA = new Set();

export function validateBatch(data, durMin, count, focoGram = [], opts = {}) {
  const memoria = Array.isArray(opts.memoria) ? opts.memoria : [];
  const indicadoresPermitidos = new Set(
    (Array.isArray(opts.indicadoresPermitidos) ? opts.indicadoresPermitidos : [])
      .map(normalizarCodigo)
      .filter(Boolean),
  );
  // Con contrato de fase (plan maestro), lo flexible del Desarrollo y del
  // Cierre no rechaza el lote: queda como aviso para el administrador en
  // clase.avisosRedaccion (decisión de César, 2026-11-03). Lo fijo (voz en 3.ª
  // persona plural, Inicio canónico, indicadores, campos de la plantilla) sigue
  // rechazando. Sin contrato, todo rechaza como antes.
  const flexible = Boolean(opts.contratoFase);
  // Mapa de clases: lo fijo se copia de la fila antes de validar.
  aplicarFilasMapa(data, opts.contratoFase, opts.startDia || 1);

  // 3A — nombre propio del producto final (solo el primer lote de la unidad)
  if (opts.exigirNombreProducto) {
    const nombreProd = String(data?.productoFinalNombre || '').trim();
    if (!nombreProd) {
      throw new Error('R11: falta "productoFinalNombre" — el primer lote propone el nombre propio del producto final');
    }
    validarProductoFinalAutentico(nombreProd, opts.temaOficial);
  }

  // 4 — Adaptaciones NEAE y observaciones DEL BLOQUE, ligadas al foco. Sin
  // fallback genérico: si faltan, el lote se rechaza y se regenera.
  const ad = data?.adaptacionesSemana;
  for (const k of ['acceso', 'metodologicas', 'evaluacion']) {
    if (!String(ad?.[k] || '').trim()) {
      throw new Error(`R14: falta adaptacionesSemana.${k} (adecuaciones NEAE ligadas al foco de la semana)`);
    }
    const motivoBarrera = motivoAdecuacionBarrera(ad[k]);
    if (motivoBarrera) throw new Error(motivoBarrera);
  }
  if (!String(data?.observacionesSemana || '').trim()) {
    throw new Error('R14: falta observacionesSemana (qué observar/registrar esta semana según su foco)');
  }
  if (!data?.clases || !Array.isArray(data.clases)) throw new Error('R1: falta clases[]');
  if (data.clases.length < count) throw new Error(`R1: se esperaban ${count} clases, llegaron ${data.clases.length}`);

  const tInicio     = durMin <= 50 ? 10 : 15;
  const tCierre     = durMin <= 50 ? 5  : 10;
  const tDesarrollo = durMin - tInicio - tCierre;
  const tiempos = { Inicio: tInicio, Desarrollo: tDesarrollo, Cierre: tCierre };

  const listaNoVacia = (v) => Array.isArray(v) && v.filter((x) => String(x || '').trim()).length > 0;
  const textoNoVacio = (v) => String(v || '').trim().length > 0;
  const cltEnLote = new Map(); // técnica → clase que la usó (no repetir en el mismo lote)
  const aportesEnLote = new Map(); // pieza → clase que ya la construyó
  const temaTrabajo = _normTextoFoco(opts.temaTrabajoSemana || opts.temaOficial || '');
  // El tema CENTRAL de la unidad (y el producto) son el hilo conductor: pueden
  // aparecer en CUALQUIER semana, incluso cuando el tema de trabajo es otro —
  // así una semana de "Actividades de la vida diaria" puede re-enmarcarse hacia
  // el producto "School Survival Guide" nombrando la escuela. Solo los OTROS
  // temas laterales deben quedar aislados de la semana que no les toca.
  const temaCentral = _normTextoFoco(opts.temaOficial || '');
  const temasActivos = (Array.isArray(opts.temasActivos) ? opts.temasActivos : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  const temasFueraDeSemana = temasActivos
    .filter((t) => {
      const norm = _normTextoFoco(t);
      if (!norm || !temaTrabajo) return false;
      if (norm === temaTrabajo || norm.includes(temaTrabajo) || temaTrabajo.includes(norm)) return false;
      // No tratar el tema central como contaminante: es el destino compartido.
      if (temaCentral && (norm === temaCentral || norm.includes(temaCentral) || temaCentral.includes(norm))) return false;
      return true;
    })
    .filter((t, i, arr) => arr.findIndex((x) => _normTextoFoco(x) === _normTextoFoco(t)) === i);

  for (let idx = 0; idx < count; idx++) {
    const clase = data.clases[idx];
    if (!Array.isArray(clase?.momentos) || clase.momentos.length !== 3) {
      throw new Error(`R1: clase ${idx + 1} debe tener 3 momentos`);
    }
    const avisosClase = [];
    if (flexible) clase.avisosRedaccion = avisosClase;
    const avisarOFallar = (motivo) => {
      // Con mapa de clases no se pide técnica de catálogo: forzarla daba etiquetas sin sentido.
      if (opts.contratoFase?.mapaClases && /^R12:/.test(motivo)) return;
      if (!flexible) throw new Error(motivo);
      avisosClase.push(motivo);
    };
    if (!Array.isArray(clase.indicadoresTrabajados)) {
      throw new Error(`R1: clase ${idx + 1} sin indicadoresTrabajados[] (usa los códigos de la especificación)`);
    }
    const codigosIndicadores = clase.indicadoresTrabajados.map(normalizarCodigo).filter(Boolean);
    if (codigosIndicadores.length < 1 || codigosIndicadores.length > 3) {
      throw new Error(`R1: clase ${idx + 1} debe usar de 1 a 3 indicadores precargados, recibió ${codigosIndicadores.length}`);
    }
    if (indicadoresPermitidos.size) {
      const inventados = codigosIndicadores.filter((codigo) => !indicadoresPermitidos.has(codigo));
      // Sin ninguno precargado no hay clase que salvar: se rechaza como antes
      if (inventados.length && inventados.length === codigosIndicadores.length) {
        throw new Error(`R1: clase ${idx + 1} usa indicadores no precargados (${inventados.join(', ')}). La IA no puede inventar currículo.`);
      }
      // Con alguno precargado (unidad 13, 2026-12-10): se quitan los que sobran y la
      // fase lo avisa («se quitaron N indicadores fuera de la unidad»), en vez de
      // mandar la fase entera a la base curricular.
      if (inventados.length) {
        clase.indicadoresTrabajados = clase.indicadoresTrabajados.filter((cod) => indicadoresPermitidos.has(normalizarCodigo(cod)));
        clase.indicadoresQuitados = inventados;
      }
    }
    if (!textoNoVacio(clase.titulo)) {
      throw new Error(`R1: clase ${idx + 1} sin titulo`);
    }
    if (!textoNoVacio(clase.intencionPedagogica)) {
      throw new Error(`R1: clase ${idx + 1} sin intencionPedagogica`);
    }
    if (temaTrabajo && temasFueraDeSemana.length) {
      const textoClase = _normTextoFoco(textoClaseCompleta(clase));
      const contaminante = temasFueraDeSemana.find((t) => textoClase.includes(_normTextoFoco(t)));
      if (contaminante) {
        throw new Error(`R15: clase ${idx + 1} mezcla el tema "${contaminante}" dentro de la semana de "${opts.temaTrabajoSemana || opts.temaOficial}".`);
      }
    }
    for (const campo of ['tituloSemana', 'focoLinguistico', 'estrategiasDia']) {
      if (!textoNoVacio(clase[campo])) {
        throw new Error(`R1: clase ${idx + 1} sin ${campo} (encabezado pedagógico semanal/día)`);
      }
    }

    // R9 — intención pedagógica DIRECTA Y OBJETIVA (documento modelo):
    // formato oficial + el CÓMO ("mediante") + el CON QUÉ ("utilizando/usando")
    // + sin relleno vago. El contenido del día debe nombrarse, no aludirse.
    const intencion = String(clase.intencionPedagogica || '').trim();
    if (!/^Desde el inicio hasta el final de la clase/i.test(intencion)) {
      throw new Error(`R9: clase ${idx + 1} — la intención no usa el formato oficial ("Desde el inicio hasta el final de la clase, los estudiantes…")`);
    }
    // El CÓMO (las actividades concretas): se acepta cualquier conector
    // equivalente natural. AUDITADO contra el modelo real del docente: se añaden
    // verbos de acción declarativos ("comprendiendo", "demostrando",
    // "relacionando"…) — el modelo escribe intenciones válidas como "aprenderán
    // a decir la hora… comprendiendo la importancia de…" sin "mediante".
    const declaraComo = /\bmediante\b/i.test(intencion)
      || /\b(a través de|por medio de|realizando|participando en|desarrollando|con actividades de)\b/i.test(intencion)
      || /\b(comprendiendo|demostrando|relacionando|observando|interactuando|explorando|reconociendo|valorando)\b/i.test(intencion);
    if (!declaraComo) {
      throw new Error(`R9: clase ${idx + 1} — la intención no dice el CÓMO (las actividades: "mediante [actividades del día]", "a través de…", "realizando…")`);
    }
    // El CON QUÉ (el instrumento/contenido): recomendado pero NO obligatorio. El
    // modelo real del docente escribe intenciones válidas centradas en la función
    // comunicativa ("aprenderán a decir la hora… comprendiendo la importancia…")
    // sin nombrar la estructura, porque las ACTIVIDADES ya implican el instrumento.
    // Solo se exige el CON QUÉ cuando la intención NO declara suficiente contenido:
    // es decir, si ya declara el CÓMO con actividades concretas, basta. Se bloquea
    // únicamente la intención genuinamente vacía (sin cómo ni con qué), que la
    // rama del CÓMO de arriba ya atrapa. Regla transversal a todas las asignaturas.
    // (Sin throw aquí: el CON QUÉ se refuerza en el PROMPT, no como bloqueo duro,
    // para no reprobar el estilo válido del modelo.)
    const vaga = FRASES_VAGAS_INTENCION.find((f) => _normTextoFoco(intencion).includes(_normTextoFoco(f)));
    if (vaga) {
      throw new Error(`R9: clase ${idx + 1} — intención vaga ("${vaga}"): nombra el contenido y las actividades REALES del día`);
    }

    // FASE 1 = APROPIACIÓN: eximida del foco gramatical y de R12 (técnica CLT
    // rica). Estas clases presentan la unidad, no practican estructura, así que
    // forzarles una técnica comunicativa (Listen and Act, Role Play…) o una
    // estructura gramatical en el foco era la causa de que aparecieran mecánicas
    // ricas en la fase de apropiación. El resto de reglas (voz, evidencias,
    // intención, indicadores…) SÍ aplican, así que validamos esas antes de saltar.
    const diasApropiacion = opts.diasApropiacion instanceof Set ? opts.diasApropiacion : new Set();
    const esApropiacion = diasApropiacion.has(Number(clase.dia));

    // R11 aplica también a APROPIACIÓN: presentar/acordar el producto debe
    // dejar una pieza concreta (mapa de necesidades, boceto, plan de secciones),
    // nunca el rótulo vago "Entrada 0 del portafolio".
    const aporte = String(clase.aporteProducto || '').trim();
    if (!aporte) {
      throw new Error(`R11: clase ${idx + 1} sin aporteProducto (el artefacto que esta clase deposita al producto final)`);
    }
    const aporteNorm = _normTextoFoco(aporte);
    const aporteVago = APORTE_GENERICO.find((g) => aporteNorm.includes(_normTextoFoco(g)));
    if (aporteVago) {
      avisarOFallar(`R11: clase ${idx + 1} — aporteProducto genérico ("${aporteVago}"): nombra el artefacto concreto (ej. "Inventario del espacio favorito con posesivos")`);
    }
    const repetidoLote = [...aportesEnLote.entries()].find(([prev]) =>
      prev === aporteNorm || jaccardSimilarity(prev, aporteNorm) > 0.72
    );
    if (repetidoLote) {
      avisarOFallar(`R11: clase ${idx + 1} repite la pieza del producto de la clase ${repetidoLote[1]} ("${aporte}")`);
    }
    const repetidoUnidad = memoria.find((prev) => {
      const previo = _normTextoFoco(prev.aporteProducto || '');
      return previo && (previo === aporteNorm || jaccardSimilarity(previo, aporteNorm) > 0.72);
    });
    if (repetidoUnidad) {
      avisarOFallar(`R11: clase ${idx + 1} repite la pieza del producto de S${repetidoUnidad.semana}/C${repetidoUnidad.dia} ("${aporte}")`);
    }
    aportesEnLote.set(aporteNorm, idx + 1);

    // FASE 5 · Frente 1 — subordina el aporte al producto si la IA le puso un
    // nombre propio suelto ("Welcome Routine" → "Sección «Welcome Routine» de
    // <producto>"). El nombre del producto sale del lote que lo propone o de opts
    // (lotes posteriores). Se reescribe DESPUÉS de validar duplicados para no
    // alterar la clave de de-dup (aporteNorm ya calculada). Si no hay producto o
    // el aporte ya está subordinado/neutro, queda igual.
    const nombreProductoUnidad = String(
      data?.productoFinalNombre || opts.productoFinalNombre || opts.productoFinal || ''
    ).trim();
    if (nombreProductoUnidad) {
      const aporteSub = subordinarAporteAlProducto(aporte, nombreProductoUnidad);
      if (aporteSub !== aporte) clase.aporteProducto = aporteSub;
    }

    // Foco lingüístico anclado al plan gramatical del bloque: el encabezado
    // del día debe declarar una estructura OFICIAL del foco, no una etiqueta
    // inventada. (Bloque introductorio sin foco o clase de apropiación → sin
    // restricción.)
    if (focoGram.length && !esApropiacion) {
      const nombres = nombresFocoBloque(focoGram);
      if (nombres.length) {
        if (!focoCorrespondeAlBloque(clase.focoLinguistico, focoGram)) {
          throw new Error(
            `Foco: clase ${idx + 1} — focoLinguistico "${String(clase.focoLinguistico).slice(0, 60)}…" no corresponde a ninguna estructura del foco del bloque (${nombres.join(' · ')})`,
          );
        }
      }
    }

    // Piezas del Inicio canónico (el merge las coloca en posiciones fijas)
    for (const campo of ['saludoInicial', 'retroalimentacionPrevia', 'saberesPrevios', 'actividadEnganche']) {
      if (!textoNoVacio(clase[campo])) {
        throw new Error(`R1: clase ${idx + 1} sin ${campo} (contrato del Inicio canónico)`);
      }
    }
    // Voz obligatoria en las piezas redactadas como actividad
    for (const campo of ['retroalimentacionPrevia', 'saberesPrevios', 'actividadEnganche']) {
      const voz = validarVozActividad(clase[campo]);
      if (!voz.ok) throw new Error(`Voz: clase ${idx + 1} ${campo} — ${voz.motivo}`);
    }

    let totalMin = 0;
    for (const m of clase.momentos) {
      const esInicio = m.nombre === 'Inicio';
      if (!esInicio && !listaNoVacia(m.actividades)) {
        throw new Error(`R1: clase ${idx + 1} momento "${m.nombre}" sin actividades`);
      }
      if (!esInicio) {
        // Con mapa de clases, el número lo piden las tareas de la fila (César, 2026-11-04).
        const conMapa = Boolean(opts.contratoFase?.mapaClases);
        // Ninguna actividad pasa de 12 min (revisión g48b): el Desarrollo con mapa pide las que hagan falta para el tiempo.
        // Con mapa, los minutos del Desarrollo son los de la fila (el código los pone al final): el tiempo que declara la IA no rebaja el mínimo.
        const filaR1 = conMapa ? opts.contratoFase.mapaClases[(opts.startDia || 1) + idx - 1] : null;
        const minutosFila = m.nombre === 'Desarrollo' ? (filaR1?.tareas || []).reduce((a, t) => a + (Number(t.minutos) || 0), 0) : 0;
        const minutosMomento = Math.max(Number.parseInt(String(m.tiempo || ''), 10) || 0, minutosFila);
        // Los pasos que escribe el código (secuencia del banco) ya traen su número: no se les exige más.
        // El Desarrollo tiene al menos 3 actividades (revisor de g49: 15 + 15 de leer y comparar).
        const minActividades = conMapa ? (m.nombre === 'Desarrollo' && !clase.secuenciaAplicada ? Math.max(3, Math.ceil(minutosMomento / 12)) : 2) : (m.nombre === 'Desarrollo' ? 4 : 3);
        if ((m.actividades || []).filter((x) => String(x || '').trim()).length < minActividades) {
          avisarOFallar(`R1: clase ${idx + 1} momento "${m.nombre}" debe tener mínimo ${minActividades} actividades`);
        }
        for (const act of m.actividades) {
          const voz = validarVozActividad(act);
          if (!voz.ok) throw new Error(`Voz: clase ${idx + 1} "${m.nombre}" — ${voz.motivo}`);
        }
      }
      validarEvidenciasMomento(m.evidencias, m.nombre, `clase ${idx + 1} momento "${m.nombre}"`, Boolean(opts.contratoFase?.mapaClases));
      if (!listaNoVacia(m.metacognicion)) {
        throw new Error(`R1: clase ${idx + 1} momento "${m.nombre}" sin metacognicion`);
      }
      if (!listaNoVacia(m.recursos)) {
        throw new Error(`R1: clase ${idx + 1} momento "${m.nombre}" sin recursos`);
      }
      const esp = tiempos[m.nombre];
      if (esp !== undefined) { m.tiempo = `${esp} min`; totalMin += esp; }
      else totalMin += parseInt(m.tiempo) || 0;
    }
    if (totalMin !== durMin) throw new Error(`R7: clase ${idx + 1} suma ${totalMin} min ≠ ${durMin} min`);

    if (esApropiacion) {
      // Apropiación: no exigimos actividadCLT ni foco gramatical. Saltamos el
      // resto de checks de técnica de la clase.
      continue;
    }

    // 3B — técnica metodológica NOMBRADA (el "sabor" del documento modelo):
    // Listen and Act/Solve/Compare, Information Gap, Role Play, Gallery Walk,
    // Interview Stations, Frequency Walk, Speaking Circle, Describe and Draw…
    const clt = clase.actividadCLT;
    // Sin técnica completa (solo posible con contrato, donde es aviso) se
    // saltan los demás controles de técnica.
    const cltCompleta = Boolean(clt && textoNoVacio(clt.nombre) && textoNoVacio(clt.mecanica));
    if (!cltCompleta) {
      avisarOFallar(`R12: clase ${idx + 1} sin actividadCLT {nombre, mecanica} (técnica metodológica del Desarrollo)`);
    }
    const cltNombreNorm = cltCompleta ? _normTextoFoco(clt.nombre) : '';
    if (cltCompleta && CLT_GENERICO.map(_normTextoFoco).includes(cltNombreNorm)) {
      avisarOFallar(`R12: clase ${idx + 1} — "${clt.nombre}" no es un nombre metodológico (usa Listen and Solve, Information Gap, Role Play, Gallery Walk…)`);
    }
    // Marco amplio (ABP, Aprendizaje Cooperativo…): válido SOLO con calificador
    // específico. Desnudo = igual a un marco de la lista, sin misión/contenido
    // añadido → se rechaza; con misión ("ABP: Maqueta del acueducto") → pasa.
    const marcoDesnudo = cltCompleta && CLT_MARCO_AMPLIO.map(_normTextoFoco).find((m) => {
      if (cltNombreNorm === m) return true;
      // "abp" / "enfoque comunicativo" al inicio sin nada distintivo detrás
      const resto = cltNombreNorm.replace(m, '').replace(/[:\-–—()]/g, ' ').trim();
      return cltNombreNorm.startsWith(m) && resto.length < 4;
    });
    if (marcoDesnudo) {
      avisarOFallar(`R12: clase ${idx + 1} — "${clt.nombre}" es un marco amplio sin misión concreta. Nómbralo con su misión del día (ej. "Aprendizaje Cooperativo: Rompecabezas del ecosistema", "ABP: Maqueta del acueducto")`);
    }
    if (cltCompleta && cltEnLote.has(cltNombreNorm)) {
      avisarOFallar(`R12: clase ${idx + 1} repite la técnica "${clt.nombre}" de la clase ${cltEnLote.get(cltNombreNorm)} del mismo lote`);
    }
    if (cltCompleta) cltEnLote.set(cltNombreNorm, idx + 1);
    // La técnica debe aparecer en ALGUNA actividad del Desarrollo (no
    // necesariamente la primera ni literal en la misma posición): tolerante a
    // que la IA la parafrasee alrededor, pero exige que esté presente. Para
    // nombres multi-palabra (ej. "Project-Based Learning", "Information Gap")
    // basta con que aparezca el TÉRMINO DISTINTIVO (la palabra más larga del
    // nombre), no la frase completa — la IA suele traducir/parafrasear el resto.
    const actsDesarrollo = (clase.momentos.find((m) => m.nombre === 'Desarrollo')?.actividades || []);
    const desarrolloNorm = actsDesarrollo.map(_normTextoFoco);
    // Palabras distintivas del nombre (≥4 letras). La IA suele parafrasear o
    // traducir alrededor de la misión (Room Presentation → "presentan su
    // cuarto"), así que basta con que aparezca la RAÍZ (primeros 5 caracteres)
    // de CUALQUIER palabra distintiva del nombre — no la frase literal ni las
    // comillas exactas. Antes se exigía la palabra más larga completa y daba
    // falsos positivos cuando esa palabra se traducía (presentation→presentación).
    const palabrasCLT = cltNombreNorm.split(/\s+/).filter((w) => w.length >= 4);
    const raices = palabrasCLT.map((w) => w.slice(0, 5)).filter(Boolean);
    const cltPresente = desarrolloNorm.some((a) => a.includes(cltNombreNorm))
      || raices.some((r) => desarrolloNorm.some((a) => a.includes(r)));
    if (cltCompleta && !cltPresente) {
      const pista = opts.contratoFase ? `nómbrala en el paréntesis de una actividad: "Representan (en parejas, ${clt.nombre}) …"` : `"Participan en ${clt.nombre}: …"`;
      avisarOFallar(`R12: clase ${idx + 1} — el Desarrollo no nombra su técnica "${clt.nombre}" en ninguna actividad (${pista})`);
    }

    // 3C — anti-repetición GLOBAL: contra TODAS las clases previas de la
    // unidad (memoria acumulada), no solo las adyacentes del lote. Con aviso,
    // una sola vez por clase.
    const nuevoDesarrollo = textoDesarrollo(clase);
    let avisadoDesarrollo = false;
    let avisadaTecnica = false;
    for (const prev of memoria) {
      if (!avisadoDesarrollo && prev.desarrolloTexto) {
        const sim = jaccardSimilarity(nuevoDesarrollo, prev.desarrolloTexto);
        if (sim > 0.6) {
          avisarOFallar(`R2: clase ${idx + 1} repite el Desarrollo de S${prev.semana}/C${prev.dia} "${prev.titulo}" (${(sim * 100).toFixed(0)}%)`);
          avisadoDesarrollo = true;
        }
      }
      if (!avisadaTecnica && cltNombreNorm && prev.actividadCLT && _normTextoFoco(prev.actividadCLT) === cltNombreNorm) {
        const mismoBloque = prev.semana === (data.semana ?? opts.semanaNum);
        const mecanicaSimilar = prev.mecanicaCLT
          ? jaccardSimilarity(String(clt.mecanica), String(prev.mecanicaCLT)) > 0.6
          : true;
        if (mismoBloque || mecanicaSimilar) {
          avisarOFallar(
            `R12: clase ${idx + 1} — técnica "${clt.nombre}" ya usada en S${prev.semana}/C${prev.dia}` +
            `${mismoBloque ? ' (mismo bloque)' : ' con mecánica similar'} — usa otra técnica o cambia la mecánica`,
          );
          avisadaTecnica = true;
        }
      }
    }

    // 3C — anti-copia de los exemplars del propio prompt (falla F4)
    for (const m of clase.momentos) {
      for (const act of (m.actividades || [])) {
        for (const ex of EXEMPLARS_ESTILO) {
          if (jaccardSimilarity(String(act), ex) > 0.7) {
            throw new Error(`R2: clase ${idx + 1} — actividad copiada del ejemplo del prompt ("${String(act).slice(0, 50)}…")`);
          }
        }
      }
    }
  }

  // Etapa 5 — contrato de la fase (semilla 4.6, secciones 4.7, entrega). La
  // redacción 4.4 vuelve como avisos por clase.
  if (opts.contratoFase) {
    validarLoteContrato(data, opts.contratoFase, count, opts.startDia || 1, { esIdioma: Boolean(opts.esIdioma), redaccionConAviso: Boolean(opts.redaccionConAviso) })
      .forEach((motivos, idx) => data.clases[idx].avisosRedaccion.push(...motivos));
  }

  // R16 — cuando el docente aportó una realidad concreta, esta debe entrar en
  // la experiencia de aprendizaje y no quedarse únicamente en el párrafo de
  // Situación de Aprendizaje. Basta una conexión auténtica por lote; exigirla
  // en todas las clases produciría repeticiones artificiales.
  const palabrasContexto = palabrasContextoSignificativas(opts.contextoComunitario);
  if (palabrasContexto.length) {
    const textoLote = _normTextoFoco(data.clases.slice(0, count).map(textoClaseCompleta).join(' '));
    const palabrasLote = new Set(
      textoLote.replace(/[^a-z0-9ñáéíóúü\s]/gi, ' ').split(/\s+/).filter(Boolean),
    );
    const conectadas = palabrasContexto.filter((palabra) => palabrasLote.has(palabra));
    if (!conectadas.length) {
      const motivo = `R16: las actividades y evidencias del lote no aplican el contexto comunitario real (incorpora una situación, dato o necesidad vinculada con: ${palabrasContexto.slice(0, 4).join(', ')})`;
      if (!flexible) throw new Error(motivo);
      data.clases[0].avisosRedaccion.push(motivo);
    }
  }
}

// ─── Validación semana completa (R1 + R7 + R2) ───────────────────────────────

function validateWeekPlan(data, durMin, numClases) {
  if (!data?.clases || data.clases.length < numClases) {
    throw new Error(`R1: semana incompleta (${data?.clases?.length ?? 0}/${numClases} clases)`);
  }
  const desarrollos = [];
  for (let idx = 0; idx < numClases; idx++) {
    const clase = data.clases[idx];
    for (const m of clase.momentos || []) {
      if (m.nombre === 'Desarrollo') desarrollos.push(m.actividades?.join(' ') || '');
    }
  }
  for (let idx = 0; idx < desarrollos.length - 1; idx++) {
    const sim = jaccardSimilarity(desarrollos[idx], desarrollos[idx + 1]);
    if (sim > 0.6) throw new Error(`R2: Desarrollo C${idx + 1} y C${idx + 2} demasiado similares (${(sim * 100).toFixed(0)}%)`);
  }
}

// ─── Memoria para anti-duplicación ───────────────────────────────────────────

function formatearMemoria(memoria) {
  if (!memoria.length) return '';
  const lines = memoria.map(e =>
    `- [S${e.semana}/C${e.dia} "${e.titulo}"${e.actividadCLT ? ` · Técnica: ${e.actividadCLT}` : ''}]: ${e.desarrolloResumen}`,
  );
  const tecnicas = [...new Set(memoria.map((e) => e.actividadCLT).filter(Boolean))];
  const tecnicasTx = tecnicas.length
    ? `\nTÉCNICAS YA USADAS (no repetirlas; en otra fase solo con mecánica DISTINTA): ${tecnicas.join(' · ')}`
    : '';
  return `\nACTIVIDADES YA PROGRAMADAS EN ESTA UNIDAD (no repetir las mismas):\n${lines.join('\n')}${tecnicasTx}\n`;
}

// ─── Plan gramatical pre-repartido ────────────────────────────────────────────
// EL CÓDIGO decide el orden según la progresión del nivel; la IA compone
// alrededor de los focos asignados, no decide el orden.
//   Sem 1: SOLO vocabulario e introducción al tema — ninguna estructura
//          compleja (los comparativos y similares NUNCA en semana 1).
//   Sem 2+: las estructuras de la malla, en su orden oficial, repartidas
//          proporcionalmente entre las semanas restantes.

export function getFocoGramatical(gramaticaArray, semanaNum, numSemanas) {
  if (!gramaticaArray?.length) return [];
  if (semanaNum === 1) return []; // sem 1: solo vocabulario/intro
  const semanasConGramatica = Math.max(numSemanas - 1, 1);
  const perWeek = Math.ceil(gramaticaArray.length / semanasConGramatica);
  const start   = (semanaNum - 2) * perWeek;
  const foco = gramaticaArray.slice(start, start + perWeek);
  // Si a esta semana no le tocó estructura NUEVA (hay más semanas que
  // estructuras), NO caer en "solo vocabulario": reciclar una estructura ya
  // vista para APLICARLA a vocabulario nuevo — como el documento modelo, donde
  // las últimas semanas reaplican presente simple a muebles/historia en vez de
  // repetir "describir la casa". Evita el estancamiento temático.
  if (!foco.length && gramaticaArray.length) {
    const idxReciclado = (semanaNum - 2) % gramaticaArray.length;
    return [gramaticaArray[idxReciclado]];
  }
  return foco;
}

// ─── Prompt de lote ───────────────────────────────────────────────────────────

/**
 * Códigos que una clase puede declarar en indicadoresTrabajados: los de trabajo de la
 * unidad (o todos si no hay selección), los ya trabajados antes y los de reforzar.
 * Es la MISMA regla que usa el validador (generateWeekPlan → indicadoresPermitidos). PURO.
 */
export const codigosIndicadoresPermitidos = (spec = {}) => new Set([
  ...(spec.indicadoresTrabajo?.length ? spec.indicadoresTrabajo : spec.indicadores || [])
    .map((ind) => ind.codigoOficial || ind.id || ind.codigo),
  ...(spec.indicadoresTrabajadosAntes || []),
  ...(spec.indicadoresDebiles || []),
].map(normalizarCodigo).filter(Boolean));

/** Líneas del prompt: indicadores precargados (se usan) y otros del grado (no se usan). PURO. */
export const listasIndicadoresPrompt = (spec = {}) => {
  const recorta = (t) => { const s = String(t || '').trim(); return s.length > 90 ? s.slice(0, 90).replace(/\s+\S*$/, '') + '…' : s; };
  const codigosTrabajo = new Set((spec.indicadoresTrabajo || []).map((i) => normalizarCodigo(i.codigoOficial || i.id || '')).filter(Boolean));
  const codigosAnteriores = new Set((spec.indicadoresTrabajadosAntes || []).map(normalizarCodigo).filter(Boolean));
  // Fase 9 — cierre del ciclo: indicadores con logro real bajo el umbral en
  // las evaluaciones del curso. El marcado (REFORZAR) pide volver a trabajarlos.
  const codigosDebiles = new Set((spec.indicadoresDebiles || []).map(normalizarCodigo).filter(Boolean));
  const permitidos = codigosIndicadoresPermitidos(spec);
  const todos = spec.indicadores?.length ? spec.indicadores : (spec.indicadoresTrabajo || []);
  const precargados = [];
  const otros = [];
  for (const i of todos) {
    const cod = i.codigoOficial || i.id || 's/c';
    const desc = recorta(i.descripcion || i.texto);
    if (!desc) continue;
    const norm = normalizarCodigo(cod);
    const refuerzo = codigosDebiles.has(norm) ? ' (REFORZAR)' : '';
    const antes = codigosAnteriores.has(norm) && !codigosTrabajo.has(norm) ? ' (ya trabajado antes)' : '';
    const linea = `[${cod}] ${desc}${refuerzo}${antes}`;
    (permitidos.has(norm) ? precargados : otros).push(linea);
  }
  return { precargados, otros };
};

function buildBatchPrompt(spec, semanaNum, startDia, count, durMin, numSemanas, memoria, pedirNombreProducto = false) {
  const tInicio     = durMin <= 50 ? 10 : 15;
  const tCierre     = durMin <= 50 ? 5  : 10;
  const tDesarrollo = durMin - tInicio - tCierre;

  const vocab      = spec.contenidosClaves?.vocabulario?.slice(0, 16).join(', ') || '';
  const funcs      = spec.contenidosClaves?.funcionales?.slice(0, 8).join('; ')  || '';
  // Indicadores precargados por DocenteOS desde la malla. La IA NO decide la
  // malla ni reconstruye currículo: solo copia códigos de esta lista al crear
  // la secuencia didáctica.
  // Malla COMPLETA de 21 indicadores con marcado visual:
  //   **[IL-N] texto** = trabajado en ESTA secuencia (la IA elige de estos)
  //   ~~[IL-N] texto~~ = ya trabajado en unidad anterior (puede reutilizar si el tema lo exige)
  //   [IL-N] texto     = no aplica a esta secuencia
  // Descripción recortada a ~90 chars para contener tokens.
  // Dos listas separadas (unidad 13 de la comparación, 2026-12-10): antes los 21
  // indicadores iban bajo «PRECARGADOS… copia SOLO estos códigos», con los permitidos
  // en negrita, y el modelo usaba indicadores del grado que no eran de la unidad.
  const { precargados, otros } = listasIndicadoresPrompt(spec);
  const indText = precargados.join('\n');
  const otrosIndText = otros.join('\n');
  const ceText     = (spec.ces || [])
    .map(c => `${c.fundamental ? c.fundamental + ' — ' : ''}${c.descripcion || ''}`.trim())
    .filter(Boolean).join(' | ');
  const focoCurricular = resolverFocosCurriculares({
    arquitectura: spec.arquitecturaCurricular,
    contenidosClaves: spec.contenidosClaves,
    semanaNum,
    diaGlobal: startDia,
    numSemanas,
  });
  const focoCurricularTx = focoCurricular.detalles?.length
    ? focoCurricular.detalles.join('; ')
    : 'Apropiación de la unidad, situación de aprendizaje, producto y evaluación';
  const exprs      = spec.contenidosClaves?.expresiones?.slice(0, 6).join('; ') || '';
  const idiomaMeta = spec.esIdioma
    ? `en ${spec.idiomaNombre || 'inglés'} sencillo (nivel del estudiante)`
    : 'en español';
  const arquitecturaTx = resumirArquitecturaParaPrompt(spec.arquitecturaCurricular);

  const endDia  = startDia + count - 1;
  const rango   = count === 1 ? `Clase ${startDia}` : `Clases ${startDia}-${endDia}`;
  const esPrimeraClaseUnidad = semanaNum === 1 && startDia === 1;

  // 3A — producto final NOMBRADO: el primer lote lo propone; los siguientes
  // lo reciben fijado y cada clase deposita un aporte concreto a ese producto
  const productoLinea = spec.productoFinalNombre
    ? `- PRODUCTO FINAL DE LA UNIDAD: «${spec.productoFinalNombre}». Imagina que el producto es un rompecabezas: cada "aporteProducto" es UNA PIEZA nombrada que, sumada a las demás clases, ENSAMBLA ese producto. Al final de la unidad, las piezas juntas DEBEN DAR el producto completo. Ejemplo: si el producto es "My House Map & Tour", las piezas podrían ser → C1: "Vocabulary card set de rooms", C2: "Floor plan del hogar con etiquetas", C3: "Description card de cada room", C4: "Script del House Tour", C5: "Poster de presentación". PROHIBIDO repetir piezas o dar aportes que no conecten visiblemente con el producto final.`
    : (pedirNombreProducto
      ? `- PRODUCTO FINAL: propón "productoFinalNombre" con esta estructura EXACTA: "NOMBRE PROPIO — FORMATO/ARTEFACTO para PROPÓSITO auténtico, dirigida a AUDIENCIA real; socialización: FORMA concreta de compartirlo." Debe derivarse del TEMA EXACTO DEL DOCENTE ("${spec.temaOficial}"), no del tema amplio de la malla, y usar el idioma o lenguaje disciplinar de la asignatura. Ejemplo: "Our School Survival Guide — guía bilingüe para orientar a estudiantes nuevos, dirigida a la comunidad escolar; socialización: recorrido guiado por estaciones." PROHIBIDOS "My Learning Portfolio", "portafolio de evidencias", "presentación final" y equivalentes genéricos. El portafolio puede guardar evidencias, pero NO ser el producto final. Luego cada clase aporta UNA PIEZA distinta que, sumada, ensambla ese producto.`
      : (spec.productoFinal ? `- PRODUCTO FINAL DE LA UNIDAD: ${spec.productoFinal} — cada "aporteProducto" es una pieza nombrada que ensambla este producto.` : ''));
  const contextoLinea = spec.contextoComunitario
    ? `- CONTEXTO COMUNITARIO REAL (palabras del docente — úsalo en situaciones y actividades; NO inventes otros datos locales): ${spec.contextoComunitario}`
    : '';
  const secuenciaBase = Array.isArray(spec.secuenciaBase)
    ? spec.secuenciaBase.slice(startDia - 1, startDia - 1 + count)
    : [];
  const secuenciaBaseTx = secuenciaBase.length
    ? JSON.stringify(secuenciaBase.map((c, i) => ({
      dia: startDia + i,
      fase: c.fase,
      tituloSemana: c.tituloSemana,
      titulo: c.titulo,
      foco: c.focoLinguistico,
      secuencia: c.secuenciaPedagogica,
      intencionPedagogica: c.intencionPedagogica,
      aporteProducto: c.aporteProducto,
      indicadoresTrabajados: c.indicadoresTrabajados,
      inicio: {
        saludoInicial: c.saludoInicial,
        retroalimentacionPrevia: c.retroalimentacionPrevia,
        saberesPrevios: c.saberesPrevios,
        actividadEnganche: c.actividadEnganche,
      },
      desarrolloBase: c.momentos?.find((m) => m.nombre === 'Desarrollo')?.actividades || [],
      cierreBase: c.momentos?.find((m) => m.nombre === 'Cierre')?.actividades || [],
    })), null, 2)
    : '';

  // Punto 5 — patrón del Desarrollo. El MODELO (Daily Routines) es el estándar
  // de calidad, pero solo el ramo de idiomas usa "Listening con propósito". Para
  // el resto de asignaturas se enuncia el MISMO patrón pedagógico (activación →
  // construcción → misión nombrada → socialización con aporte) sin vocabulario
  // de idioma. La MISIÓN con nombre propio y el aporte al producto son
  // transversales — son el "sabor" del modelo que sí aplica a todas las áreas.
  // Naturaleza disciplinar del área (documento oficial págs. 9-10). Solo áreas
  // NO-idioma: cada área construye conocimiento a su manera (Matemática razona
  // y verifica, Ciencias indaga, Sociales analiza fuentes…). Es la BRÚJULA que
  // evita el molde comunicativo de Lenguas Extranjeras en las demás áreas.
  const naturaleza = spec.esIdioma ? null : resolverNaturalezaArea(spec.area, spec.asignatura);
  const patronDesarrollo = spec.esIdioma
    ? `5. Desarrollo: ENTRE 4 Y 5 BLOQUES DIDÁCTICOS concretos, progresivos y vivos con ESTE patrón. Conserva 5 cuando la secuencia necesite separar comprensión, análisis, práctica, producción y socialización; usa 4 solo cuando esas acciones queden completas sin comprimirlas. Cada bloque es un párrafo de 2 a 4 oraciones conectadas: no fragmentes una experiencia en microacciones sueltas. Debe decir qué hacen los estudiantes, con qué estímulo/recurso, qué contenido usan, cómo interactúan y qué producen o mejoran:
   (a) LISTENING CON PROPÓSITO NOMBRADO: una actividad de escucha con nombre propio según la tarea — "Listen and Act" (mímica), "Listen and Decide" (True/False), "Listen and Compare", "Listen and Solve", "Listen and Complete", "Listen and Create", "Listen and Organize", "Listen and Choose", "Listen and Evaluate". Nombra la actividad y di QUÉ hace el estudiante al escuchar.
   (b) DESCUBRIMIENTO de la estructura del día con ejemplos contextualizados reales EN CURSIVA y entre paréntesis, markdown _..._ (ej.: _(I wake up at 6:00. She studies in the afternoon.)_). Tienes libertad de dar oraciones de ejemplo completas para modelar el uso.
   (c) MISIÓN/PRODUCCIÓN con NOMBRE PROPIO (ej.: "My Day, Your Day", "Family Interview", "Chore Chart", "Weekend Mini-Map", "My Daily Vlog", "Who does what?") — el estudiante crea un artefacto concreto.
   (d) SOCIALIZACIÓN con APORTE AL PRODUCTO: comparten, reciben retroalimentación específica, corrigen una parte y el artefacto se guarda para el producto final.`
    : `5. Desarrollo: 4 actividades concretas y progresivas FIELES A LA NATURALEZA DE ${spec.area.toUpperCase()}.
   ENFOQUE DEL ÁREA (respétalo, NO uses el molde de idiomas — nada de "Listen and…", "pronunciación" ni "en el idioma trabajado"): ${naturaleza.enfoque}
   La secuencia disciplinar propia del área es: ${naturaleza.procesos.join(" → ")}. Las 4 actividades del Desarrollo deben recorrer esa lógica, adaptada al foco curricular del día:
   (a) ACTIVACIÓN/ENTRADA propia del área: ${naturaleza.procesos[0]}${naturaleza.procesos[1] ? " y " + naturaleza.procesos[1] : ""} — con un propósito NOMBRADO (qué debe descubrir, resolver, comparar o explicar). Di QUÉ hace el estudiante.
   (b) CONSTRUCCIÓN del concepto/procedimiento del día con ejemplos reales de la malla (modelado + práctica guiada). Nombra el contenido específico, no lo aludas.
   (c) MISIÓN/PRODUCCIÓN con NOMBRE PROPIO memorable ligado al tema y al área, usando una mecánica propia (${naturaleza.tecnicas.slice(0, 4).join(", ")}) — el estudiante crea un artefacto o resuelve un reto concreto del tipo: ${naturaleza.productos.join(", ")}.
   (d) SOCIALIZACIÓN con APORTE AL PRODUCTO: comparten, verifican entre pares y el artefacto se guarda para el producto final.`;

  const reglaTiempoDesarrollo = `
   PRESUPUESTO TEMPORAL OBLIGATORIO DEL DESARROLLO (${tDesarrollo} min):
   - Si usas 4 bloques, diseña una secuencia ejecutable de 5 + 7 + 10 + 8 minutos.
   - Si usas 5 bloques, diseña una secuencia ejecutable de 4 + 5 + 7 + 9 + 5 minutos.
   - Cada bloque debe caber en su tiempo incluyendo instrucciones, organización de parejas/equipos y transición.
   - Solo UNA tarea de alta carga por clase (redacción extensa, elaboración compleja, ensayo formal o presentación). Las demás la preparan, acompañan o revisan.
   - No combines en la misma clase una producción extensa y una presentación formal completa.
   - Si la clase valora el producto final, usa galería o estaciones simultáneas con cambio de roles; nunca programes presentaciones individuales consecutivas para todo el curso en 30 minutos.`;

  // Instrucciones sensibles al idioma. En asignaturas de idioma el término va en
  // el idioma meta EN CURSIVA y entre paréntesis, con LIBERTAD de dar oraciones
  // de ejemplo (regla del docente: en las actividades tienes margen para modelar
  // el uso real con oraciones completas, aunque la estructura no esté en la
  // malla — la malla es un ejemplo; la coherencia de la secuencia manda AQUÍ,
  // no en la tabla de contenidos). Cursiva markdown: _texto_ → el render la pinta.
  const notaIdioma  = spec.esIdioma ? ` El término en ${spec.idiomaNombre || 'el idioma'} va EN CURSIVA y entre paréntesis dentro de la actividad, usando markdown de subrayado (ej.: _(This is the kitchen.)_ , _(I wake up at 7:00. She studies in the afternoon.)_). Tienes LIBERTAD de escribir oraciones de ejemplo completas y contextualizadas para modelar el uso real, aunque la estructura no aparezca literal en la malla.` : '';
  const saludoNota  = spec.esIdioma ? 'saludo en el idioma meta, variado por clase' : 'saludo variado por clase';
  const saludoEjem  = spec.esIdioma ? '"Good morning! ..."' : '"¡Buenos días! ..."';
  const preguntaLoc = spec.esIdioma ? 'EN EL IDIOMA META entre paréntesis' : 'entre paréntesis';
  // Técnicas metodológicas ejemplo según asignatura (idioma vs. general).
  const tecnicasEjem = spec.esIdioma
    ? 'Listen and Act / Listen and Solve / Information Gap / Role Play con roles / Interview en parejas / Gallery Walk / Describe and Draw / Speaking Circle...'
    : `${naturaleza.tecnicas.join(' / ')}...`;
  // El CON QUÉ de la intención: en idioma es la estructura gramatical; en otras
  // áreas es el concepto/procedimiento del día. Redacción neutra por defecto.
  const conQueEjem = spec.esIdioma
    ? '"utilizando [la estructura o el vocabulario del día]"'
    : '"utilizando [el concepto, procedimiento o recurso del día]"';
  const rutaTx = spec.rutaCurricular?.distribucion?.length
    ? spec.rutaCurricular.distribucion
      .map((b) => `Semana ${b.semanaInicio}${b.semanaInicio !== b.semanaFin ? `-${b.semanaFin}` : ''}: ${b.tema}`)
      .join(' | ')
    : '';
  const temasActivosTx = Array.isArray(spec.temasActivos) && spec.temasActivos.length
    ? spec.temasActivos.join(' + ')
    : spec.temaOficial;
  const otrosTemasRuta = (Array.isArray(spec.temasActivos) ? spec.temasActivos : [])
    .map((t) => String(t || '').trim())
    .filter((t) => t && _normTextoFoco(t) !== _normTextoFoco(spec.temaTrabajoSemana || spec.temaOficial));
  // El tema de la semana es el VEHÍCULO lingüístico/conceptual del día; el
  // producto final es el DESTINO. En unidades combinadas no se "aísla" el tema:
  // se RE-ENMARCA hacia el producto (ej. en una unidad "Escuela y educación" con
  // producto "School Survival Guide", el tema "Actividades de la vida diaria" se
  // trabaja como "la rutina para tener éxito EN LA ESCUELA", no como rutinas del
  // hogar). Así se cubre la malla sin derivar a una unidad paralela.
  const reglaTemaTrabajo = spec.temaTrabajoSemana
    ? `\nTEMA DE TRABAJO DE ESTA SEMANA: "${spec.temaTrabajoSemana}". Es el contenido lingüístico/conceptual central de TODAS las clases del lote, pero SIEMPRE orientado al producto final. ${otrosTemasRuta.length ? `NO metas como contenido central estos otros temas de la ruta: ${otrosTemasRuta.join(' · ')}.` : ''}`
    : '';
  const reglaTemasCombinados = spec.rutaCurricular?.esCombinada
    ? `\nREGLA DE INTEGRACIÓN TEMÁTICA (OBLIGATORIA): esta unidad integra ${temasActivosTx}, pero NO son miniunidades separadas: todas sirven al MISMO producto «${spec.productoFinalNombre || spec.productoFinal || 'producto final'}». Antes de diseñar, re-enmarca el tema de esta semana HACIA el producto y el tema central "${spec.temaOficial}": pregúntate "¿cómo este tema ayuda a construir el producto?" y trabaja esa faceta, no el tema en abstracto.
   PRINCIPIO GENERAL (toda área, toda unidad): cuando un tema de la semana es un medio para el producto (p. ej. gramática de rutinas, descripciones, cálculos, etc.), su producción debe ORIENTARSE a la FUNCIÓN que cumple dentro del producto, NO quedarse en una descripción genérica del tema. Las rutinas/actividades de la vida diaria se trabajan como una RUTINA ACCIONABLE orientada al propósito del producto, estructurada en ANTES / DURANTE / DESPUÉS, con pasos concretos y útiles para la audiencia — no como una lista plana de "lo que hago cada día".
   Ejemplo (producto escolar): si toca "Actividades de la vida diaria" y el producto es orientar a estudiantes nuevos, NO produzcas "mi rutina matutina en casa" ni "I take the metro / I go to school at 7:30" (descripción genérica); produce una RUTINA PARA TENER ÉXITO EN LA ESCUELA — Before School: prepare your backpack, check your schedule, bring your materials · During School: arrive on time, ask for help, follow the rules, participate · After School: review your lessons, organize your materials, prepare for tomorrow. Titúlala como sección útil de la guía ("How to Have a Successful School Day", "Getting Ready for Tomorrow").
   PROHIBIDO que el "aporteProducto" de una clase sea una pieza genérica de otro tema (Habit Tracker, Routine Snapshot, lista de hábitos personales, diario personal, "lista de actividades diarias") sin vínculo explícito y accionable con el producto. Cada clase nombra la pieza del producto que construye, revisa o guarda.`
    : '';

  const reglaInicio = esPrimeraClaseUnidad
    ? `6. CADA clase incluye las piezas del Inicio: "saludoInicial" (solo el ${saludoNota}: ${saludoEjem}), "retroalimentacionPrevia", "saberesPrevios" y "actividadEnganche" (actividad de observación/enganche del día, en la voz obligatoria). Para la PRIMERA clase de la unidad no hay clase anterior: "retroalimentacionPrevia" inicia con "Retroalimentación de experiencias relacionadas con..." (exploración diagnóstica del tema con preguntas ${preguntaLoc}) y "saberesPrevios" (inicia con "Recuperación o exploración de saberes previos sobre...") puede versar sobre el tema o sobre cómo serán evaluados en la unidad. NO repitas saludo ni retroalimentación dentro de los momentos.`
    : `6. CADA clase incluye las piezas del Inicio: "saludoInicial" (solo el ${saludoNota}: ${saludoEjem}), "retroalimentacionPrevia" (oración completa que inicia con "Retroalimentación de..." recordando lo trabajado en la clase anterior — usa las actividades ya programadas listadas arriba — con preguntas de recuerdo ${preguntaLoc}), "saberesPrevios" (oración completa que inicia con "Recuperación o exploración de saberes previos sobre..." el contenido de ESTE día) y "actividadEnganche" (actividad de observación/enganche del día, en la voz obligatoria). NO repitas saludo ni retroalimentación dentro de los momentos.`;

  return `Eres un DOCENTE dominicano experto del Nivel ${nivelLabelPrompt(spec.nivel)} planificando TU propia clase de ${spec.area} para el grado ${spec.grado}. Planificas con la riqueza y el detalle del mejor docente del MINERD: producto final tangible al que cada clase aporta una pieza, misiones con nombre propio, contextualización a la comunidad y evidencias observables. El estándar de calidad es transversal a TODAS las asignaturas; el CONTENIDO específico NACE SIEMPRE de la malla oficial que se te entrega abajo (no traes temas ajenos a ella). Pero como buen docente SÍ EXPANDES esa semilla: a partir del vocabulario y las funciones de la malla creas frases y ejemplos ricos del MISMO campo semántico y nivel, al servicio de la SITUACIÓN DE APRENDIZAJE. Ejemplo: si la malla trae "May I...?" y "pedir ayuda", y la situación es orientar a estudiantes nuevos, produces un banco útil real ("May I come in?", "Can you help me, please?", "Where is the library?", "Excuse me", "I don't understand"), no solo repites el término suelto. Expandir no es inventar: es hacer crecer la planta de la malla, no plantar otra especie.

TEMA: "${spec.temaOficial}"
ÁREA: ${spec.area} | GRADO: ${spec.grado} | SEMANA: ${semanaNum} de ${numSemanas} (${rango})
${rutaTx ? `RUTA CURRICULAR DE LA UNIDAD: ${rutaTx}\n` : ''}
${reglaTemaTrabajo}
${reglaTemasCombinados}

ESPECIFICACIÓN CURRICULAR:
- Competencias del grado: ${ceText || '(ver indicadores)'}
- Indicadores PRECARGADOS por DocenteOS para esta secuencia (copia SOLO estos códigos en "indicadoresTrabajados"; no inventes ni uses indicadores fuera de esta lista):
${indText}${otrosIndText ? `\n- Otros indicadores del grado (solo como referencia del currículo; NO los pongas en "indicadoresTrabajados"):\n${otrosIndText}` : ''}
- Vocabulario SEMILLA de la malla (NO es una lista cerrada: es el punto de partida que EXPANDES en frases y ejemplos útiles del mismo campo y nivel, orientados a la situación — no lo repitas suelto clase tras clase): ${vocab}
- FOCO ${spec.esIdioma ? 'LINGÜÍSTICO' : 'CURRICULAR'} DEL BLOQUE (${spec.esIdioma ? 'estructura gramatical, vocabulario o función comunicativa que trabaja el Desarrollo — úsala como eje de las actividades y del campo "focoLinguistico"' : 'concepto, procedimiento o criterio central de la malla que trabaja el Desarrollo — úsalo como eje de las actividades y del campo "focoLinguistico"'}): ${focoCurricularTx}
- Procedimientos/FUNCIONES COMUNICATIVAS afines al tema — son el CORAZÓN de las actividades cuando la situación lo pide (pedir ayuda, pedir permiso, orientar, dar indicaciones): priorízalas sobre el vocabulario meramente descriptivo y trabájalas distribuidas entre las clases, sin omitirlas: ${funcs}
${arquitecturaTx ? `${arquitecturaTx}\n` : ''}
${productoLinea ? `${productoLinea}\n` : ''}${contextoLinea ? `${contextoLinea}\n` : ''}${exprs ? `- Expresiones oficiales del tema (incrústalas en las situaciones comunicativas): ${exprs}\n` : ''}${formatearMemoria(memoria)}
${secuenciaBaseTx ? `SECUENCIA BASE DOCENTEOS (NO ES DECORACIÓN): esta ruta ya fue armada desde la malla oficial y la situación de aprendizaje. Tu trabajo NO es inventar otra planificación desde cero: ENRIQUECE estas clases, conserva su fase, foco, aporte al producto e indicadores, y mejora actividades/evidencias/metacognición con más precisión docente.\n${secuenciaBaseTx}\n` : ''}
TAREA: Enriquece y devuelve exactamente ${count} clase(s) — ${rango} de la Semana ${semanaNum}.
Clases con PROGRESIÓN PEDAGÓGICA, DISTINTAS de las ya programadas, pero fieles a la SECUENCIA BASE DOCENTEOS cuando esté presente.
El foco curricular asignado debe trabajarse explícitamente en el Desarrollo; no sustituyas el tema ni el producto por otro.
SALIDA OBLIGATORIA: el JSON DEBE incluir la clave "clases" como arreglo con EXACTAMENTE ${count} clase(s). No basta con devolver adaptacionesSemana u observacionesSemana.

REGLAS:
1. Solo JSON puro, sin texto ni markdown.
2. Desarrollos distintos entre sí y distintos a los ya listados arriba.
3. Tiempos: Inicio=${tInicio} min, Desarrollo=${tDesarrollo} min, Cierre=${tCierre} min.
4. VOZ OBLIGATORIA: toda actividad inicia con VERBO en tercera persona plural del presente ("Responden...", "Observan...", "Elaboran...", "Socializan..."). PROHIBIDO iniciar con sustantivos o etiquetas — escribe directamente el verbo de acción: NO "Ticket de salida: completan…" → SÍ "Completan un ticket de salida…"; NO "Reflexión: responden…" → SÍ "Reflexionan sobre…"; NO "Evaluación:" → SÍ "Completan una evaluación…". TAMBIÉN PROHIBIDO: "Los estudiantes", "El docente", "La docente", "Se".${notaIdioma} Excepciones canónicas que SÍ inician sin verbo: "Retroalimentación de…" y "Recuperación de saberes previos…". Los depósitos al portafolio se nombran explícitos ("Guardan la producción escrita como Entrada N del Portafolio.").
${patronDesarrollo}
${reglaTiempoDesarrollo}
   Cierre: 3 BLOQUES de 2 a 3 oraciones conectadas — socialización de lo producido → retroalimentación y reflexión sobre UN aspecto específico del aprendizaje del día → mejora o resguardo del artefacto en el portafolio / exit ticket con una producción nueva ("Guardan … en el portafolio para el producto final."). PROHIBIDO cerrar con frases genéricas como "reflexionan sobre lo aprendido"; nombra el contenido exacto, la retroalimentación y el aporte al producto.
${reglaInicio}
7. EVIDENCIAS SEGÚN LAS ACTIVIDADES, NO POR CUOTA FIJA: cada momento incluye "evidencias" como {"conocimientos":[...], "desempeno":[...], "producto":[...]}, pero solo se registran evidencias que nacen de actividades observables. Inicio: 1 evidencia diagnóstica de conocimientos si activa saberes o comprensión inicial. Desarrollo: de 1 a 3 evidencias según lo que realmente hacen; si una actividad dice elaboran/completan/redactan/presentan/guardan, debe existir evidencia de producto; si practican/simulan/dialogan/analizan, evidencia de desempeño. Cierre: 1 o 2 evidencias vinculadas al producto, ticket de salida o reflexión final. Cada evidencia debe nombrar el contenido exacto o la pieza del producto; PROHIBIDAS las no evaluables ("Participación activa en el saludo", "Atención a la explicación") y las listas largas. Además "metacognicion" (2 preguntas de reflexión para el estudiante, ${idiomaMeta}) y "recursos" (2-4 recursos didácticos concretos de ESE momento, en español). Nada puede quedar vacío.
8. CADA clase incluye "indicadoresTrabajados": elige de 1 a 3 CÓDIGOS EXACTOS de la lista de indicadores PRECARGADOS de arriba (son los que corresponden a este tema). Los marcados «(ya trabajado antes)» fueron trabajados en una unidad anterior — solo úsalos si el contenido del día los requiere directamente. Los marcados (REFORZAR) fueron trabajados pero el curso NO los logró en las evaluaciones reales: cuando el contenido del día lo permita, retómalos con actividades NUEVAS (no repitas las anteriores) y dales prioridad al elegir. Los «otros indicadores del grado» NO se usan en esta secuencia. PROHIBIDO inventar códigos o usar indicadores fuera de la lista de precargados.
9. CADA clase incluye "titulo" (título llamativo de la clase) e "intencionPedagogica" DIRECTA Y OBJETIVA con el formato oficial: "Desde el inicio hasta el final de la clase, los estudiantes [qué harán con el CONTENIDO ESPECÍFICO del día — nómbralo] mediante [las actividades concretas de ESTA clase], ${conQueEjem} — o su equivalente "con…", "a través de…", "comprendiendo…", [evidencia de logro observable]." PROHIBIDO el relleno vago SIN nombrar el contenido: "mediante una serie de actividades", "diversas actividades" — nombra siempre el contenido real de la malla (ej. idioma: "describirán sus hábitos y su frecuencia mediante comprensión oral y producción escrita, utilizando presente simple y adverbios de frecuencia"; ej. otra área: "clasificarán los tipos de ecosistemas de su comunidad mediante observación y comparación de casos, utilizando los criterios de biodiversidad y clima").
10. CADA clase incluye encabezado pedagógico:
   • "tituloSemana": título que refleja la FASE de la unidad y AVANZA semana a semana ("Exploración y descripción" → "Profundización" → "Integración y producto final"); no repitas el mismo en semanas distintas.
   • "focoLinguistico": ${spec.esIdioma ? 'la ESTRUCTURA GRAMATICAL, vocabulario o función comunicativa que trabaja esta clase (copia o adapta UNO del FOCO LINGÜÍSTICO DEL BLOQUE indicado arriba); incluye ejemplos entre paréntesis en cursiva cuando aplique (ej. "Present Simple: routines _(I wake up at 6.)_"). Si es Semana 1: "Apropiación de la unidad / producto / evaluación".' : 'el CONCEPTO, PROCEDIMIENTO o CRITERIO central de la malla que trabaja esta clase (copia o adapta UNO del FOCO CURRICULAR DEL BLOQUE indicado arriba). NO uses vocabulario de idioma aquí. Si es Semana 1: "Apropiación de la unidad / producto / evaluación".'}
   • "estrategiasDia": 2-3 estrategias pedagógicas coherentes separadas por " • ". PREFIERE las estrategias OFICIALES del Diseño Curricular (puedes precisarlas con la misión del día): ${ESTRATEGIAS_OFICIALES_TEXTO}.
   FASE 1 = APROPIACIÓN (toda clase con "fase": 1 en la SECUENCIA BASE — sin importar qué foco tenga): estas clases PRESENTAN la unidad, NO practican estructura gramatical. REGLA DURA: para las clases de "fase": 1, IGNORA cualquier estructura gramatical del foco y trátalas como apropiación pura. Sus actividades son SOLO: presentar la situación de aprendizaje, el tema y los saberes previos; presentar el producto final y su rúbrica; analizar los criterios de evaluación; acordar las normas de trabajo; aplicar un diagnóstico inicial; elaborar un mapa/plan inicial de ideas. Su duración VARÍA según la complejidad del tema (1 o 2 clases). PROHIBIDO en "fase": 1: mecánicas de práctica de estructura como "Listen and Act", "Role Play", "Frequency Walk", "Interview Stations", "Find Someone Who", "Information Gap", "My Routine Snapshot" o cualquier misión que haga PRODUCIR oraciones con una estructura gramatical. En "fase": 1 el Desarrollo se limita a: escuchar la presentación de la unidad, observar ejemplos del producto/rúbrica, registrar vocabulario que YA conocen (diagnóstico), elaborar un mapa de ideas inicial, acordar normas. Las mecánicas comunicativas ricas empiezan RECIÉN en "fase": 2. Desde la Fase 2: avanza por contenidos de la malla (conceptuales → procedimentales → producción) con las mecánicas comunicativas ricas; la intención pedagógica nombra el foco del día.
   FASE FINAL = INTEGRACIÓN / PRODUCTO (toda clase de la ÚLTIMA fase de la unidad): estas clases NO introducen contenido nuevo; INTEGRAN lo ya trabajado y llevan el producto final a su versión terminada. REGLA DURA: sus días PROGRESAN con un micro-momento DISTINTO cada uno hacia el producto — no repitas el mismo "ensayar el guion" en varios días. Secuencia ORIENTATIVA (adáptala a la cantidad real de clases de esta fase; si hay menos clases, fusiona pasos, y si hay más, desdobla la mejora y los ensayos): (1) organizar las evidencias del portafolio y decidir qué entra en cada sección del producto; (2) redactar y hacer un PRIMER ensayo con retroalimentación entre pares; (3) MEJORAR e integrar las piezas (coherencia, vocabulario, transiciones) con un segundo ensayo; (4) presentación final / galería / socialización con coevaluación. Cada día lleva su PROPIO título, intención y misión nombrada (ej. "Poster Plan", "Pair Rehearsal", "Gallery Walk", "Two Stars and a Wish") — PROHIBIDO que dos días de esta fase compartan título, misión o actividad central. Se puede seguir trabajando sobre una misma pieza del producto, siempre que la actividad central y el avance del día sean distintos. Las mecánicas son de integración y socialización, no de práctica de estructura nueva.
   GRAMÁTICA FUNCIONAL (Fases intermedias, clases de práctica): la estructura NUNCA se enseña como regla suelta ni con una plantilla idéntica cada día. El estudiante APRENDE HACIENDO, en este recorrido: (a) encuentra un MODELO contextualizado — escucha/lee un texto auténtico o enfrenta una tarea real donde la estructura se usa para una función comunicativa concreta; (b) OBSERVA cómo funciona en ese modelo e infiere su uso con un compañero; (c) el docente da una EXPLICACIÓN BREVE (dos o tres minutos) SOLO cuando la estructura es nueva y solo de lo imprescindible para usarla — si es una reaplicación, NO se re-explica la regla, se recupera y se transfiere; (d) el estudiante realiza una TAREA COMUNICATIVA produciendo mensajes propios con la estructura y el vocabulario del tema; (e) RETROALIMENTACIÓN y MEJORA entre pares antes de guardar la pieza. PROHIBIDO reducir el Desarrollo a "explicar la regla → hacer ejercicios de completar". Varía el punto de entrada entre días (a veces desde el modelo, a veces desde la tarea que crea la necesidad, a veces desde el contraste de ejemplos) para que dos clases no se lean igual.
   ${spec.esIdioma ? `TEXTO MODELO REAL (idiomas, clases de práctica de Fase 2+): CADA clase incluye "textoModelo": un mini-diálogo o texto breve CONCRETO en el idioma meta que sirve de MODELO de la función/estructura del día — como los diálogos del libro oficial (ej. "Mia: Hi, Luca! What time do you wake up? / Luka: I wake up at 7:00 a.m."). Formato: {"tipo":"dialogo" o "texto", "titulo":"título corto", "lineas":["A: ...","B: ..."]}. Requisitos: 4 a 8 líneas; personajes con nombre; usa la estructura del día de forma natural (no forzada); adecuado al nivel (breve y sencillo); contextualizado al tema y, si hay contexto comunitario/zona, a esa realidad (nombres, lugares y situaciones cercanas al estudiante — campo vs ciudad). La PRIMERA actividad del Desarrollo debe apoyarse en este texto ("Escuchan/leen el modelo: …"). NO es decorativo: es el material con el que el estudiante observa antes de producir. Fase 1 (apropiación) y fase final (integración) pueden omitirlo o usar uno muy breve. ` : ''}PROGRESIÓN CLASE A CLASE (toda la unidad): cada clase debe declarar su lugar en el hilo. En "retroalimentacionPrevia"/"saberesPrevios" RECUPERA algo concreto de la clase anterior (no una fórmula vacía); en "intencionPedagogica" nombra el AVANCE propio del día; y el "aporteProducto" debe PREPARAR el de la clase siguiente, acercándose al producto final. Ninguna clase repite el avance de otra: si dos clases dejarían la misma pieza, cambia el avance (más contenido, más audiencia, más elaboración). La última fase solo integra lo ya avanzado; no aparece contenido nuevo en ella.
11. CADA clase incluye "aporteProducto": la PIEZA NOMBRADA que esa clase ensambla al producto final. Regla de coherencia: si juntas todos los "aporteProducto" de la unidad, el resultado DEBE SER el producto final — como las páginas de un libro o las partes de una maqueta. Cada pieza debe ser DISTINTA y VISIBLE: describe el artefacto entregable con nombre propio (ej. idioma: "Vocabulary card set de rooms and furniture", "Floor plan del hogar con etiquetas en inglés", "Script del House Tour"; ej. otra área: "Ficha comparativa de dos ecosistemas", "Croquis del acueducto con medidas reales"). PROHIBIDO: "Entrada 3 del Portafolio", "avance del producto", "trabajo en el proyecto", "participación en la clase".${spec.esIdioma ? ' El nombre del artefacto puede incluir términos en el idioma meta.' : ''}${pedirNombreProducto ? ' El LOTE incluye además "productoFinalNombre" (ver arriba).' : ''}
12. HILO PEDAGÓGICO EXPLÍCITO: las actividades que construyen "aporteProducto" deben nombrar esa pieza o una parte inequívoca de ella; las evidencias de producto deben describir qué se observa en esa misma pieza. Los "indicadoresTrabajados" deben poder comprobarse mediante esas actividades y evidencias. Si existe CONTEXTO COMUNITARIO REAL, al menos una actividad o evidencia del lote debe aplicar literalmente uno de sus datos, necesidades o situaciones concretas; no lo dejes solo en la introducción.
13. CADA clase incluye "actividadCLT": {"nombre": técnica metodológica CONCRETA del Desarrollo (${tecnicasEjem}), "mecanica": cómo funciona en 1-2 líneas}. La PRIMERA actividad del Desarrollo la nombra explícitamente ("Participan en [técnica]: …"). Usa una técnica ACCIONABLE. Un marco amplio ("Aprendizaje Basado en Proyectos", "Aprendizaje Cooperativo", "ABP") vale SOLO si lo nombras con su MISIÓN concreta del día ("Aprendizaje Cooperativo: Rompecabezas del ecosistema", "ABP: Maqueta del acueducto"), nunca desnudo. Cuando la clase tenga una MISIÓN, dale un NOMBRE PROPIO memorable entre comillas, ligado al tema del día: "Participan en 'Feria de fracciones del barrio': …". No repitas una técnica ni un nombre de misión ya usados en la unidad; en otra fase solo con mecánica DISTINTA. Patrón sugerido del Desarrollo: activación con propósito O misión nombrada → producción → verificación entre pares.
14. NO copies los ejemplos de estilo del sistema como actividades: son referencia de VOZ. Cada actividad es específica del contenido de ESTA clase.
15. El LOTE incluye "adaptacionesSemana": {"acceso": "...", "metodologicas": "...", "evaluacion": "..."} y "observacionesSemana": "...". Las tres adecuaciones y la observación deben NOMBAR el foco de la semana — nunca genéricas ("proveer instrucciones claras", "dar más tiempo"). Fórmula: [estrategia concreta] + [ligada al foco del contenido]. Ejemplos por tipo de foco:
   • Idioma / vocabulario (ej. "partes de la casa"): acceso → "Banco visual de imágenes etiquetadas de rooms y furniture disponible en el pupitre"; metodologicas → "Tarjetas de vocabulario casa-imagen para actividades de matching y categorización"; evaluacion → "Señalar la imagen correspondiente en vez de escribir el término".
   • Idioma / estructura gramatical (ej. "there is / there are"): acceso → "Póster de aula con la estructura there is/there are + ejemplos del salón"; metodologicas → "Oraciones modelo en tiras para ordenar antes de producir"; evaluacion → "Completar oraciones con banco de palabras en vez de producción libre".
   • Matemática (ej. "fracciones"): acceso → "Material concreto: círculos fraccionarios y regletas disponibles durante toda la clase"; metodologicas → "Resolución paso a paso con organizador gráfico numerado para el procedimiento"; evaluacion → "Resolver 2 ejercicios con material concreto en lugar de los 5 del grupo".
   • Ciencias / conceptual (ej. "ecosistemas"): acceso → "Ficha-guía con imágenes y definición clave de ecosistema en el pupitre"; metodologicas → "Organizador de doble columna: características → ejemplos del entorno"; evaluacion → "Identificar y marcar con círculo los elementos en una imagen, no describir por escrito".
   • observacionesSemana: qué observará el docente ESPECÍFICAMENTE esta semana (ej. "Observar si el estudiante identifica correctamente rooms vs furniture al hacer el matching; anotar cuáles confunde para reforzar en la próxima sesión").

{"outputSchemaVersion":"1.3","semana":${semanaNum},${pedirNombreProducto ? '"productoFinalNombre":"...",' : ''}"adaptacionesSemana":{"acceso":"...","metodologicas":"...","evaluacion":"..."},"observacionesSemana":"...","clases":[{"dia":${startDia},"tituloSemana":"...","titulo":"...","focoLinguistico":"...","estrategiasDia":"Indagación dialógica • Exploración guiada • Aprendizaje colaborativo","intencionPedagogica":"Desde el inicio hasta el final de la clase, los estudiantes...","indicadoresTrabajados":["..."],"actividadCLT":{"nombre":"...","mecanica":"..."},"aporteProducto":"...",${spec.esIdioma ? '"textoModelo":{"tipo":"dialogo","titulo":"...","lineas":["A: ...","B: ..."]},' : ''}"saludoInicial":${spec.esIdioma ? '"Good morning! ..."' : '"¡Buenos días! ..."'},"retroalimentacionPrevia":"Retroalimentación de... (...?)","saberesPrevios":"Recuperación o exploración de saberes previos sobre...","actividadEnganche":"Observan...","momentos":[{"nombre":"Inicio","tiempo":"${tInicio} min","evidencias":{"conocimientos":["..."],"desempeno":[],"producto":[]},"metacognicion":["...","..."],"recursos":["...","..."]},{"nombre":"Desarrollo","tiempo":"${tDesarrollo} min","actividades":["Participan en [técnica]: ... Luego...","Analizan... Comparan...","Practican... Interactúan...","Producen... Utilizan...","Socializan... Reciben retroalimentación y mejoran..."],"evidencias":{"conocimientos":[],"desempeno":["..."],"producto":["..."]},"metacognicion":["...","..."],"recursos":["...","..."]},{"nombre":"Cierre","tiempo":"${tCierre} min","actividades":["Socializan... Explican...","Reciben retroalimentación... Identifican una mejora...","Guardan... Registran una meta..."],"evidencias":{"conocimientos":[],"desempeno":[],"producto":["..."]},"metacognicion":["...","..."] ,"recursos":["...","..."]}]}]}`;
}

// ─── Prompt de lote por FASE (Etapa 5, redacción por fase con contrato) ───────
// El plan maestro (código) ya decidió fases, sesiones, entrega, secciones,
// semilla e indicadores; la IA redacta las clases de UNA fase dentro de ese
// contrato (redaccionFaseService.js). Aprobado por César el 2026-10-29.
// v5 (Etapa S4): línea «HILO DE LA UNIDAD» con las piezas de las que parte cada clase.
// v6: la clase que avanza todas las secciones nombra el producto entero en su aporte.
// v10: cómo ocurre la visita (modalidad del plan) y adecuaciones según la barrera.
// v11: con mapa de clases, la IA redacta solo la fila de cada clase (César, 2026-11-04).
const PROMPT_FASE_VERSION = 11;
export function buildFasePrompt(spec, semanaNum, startDia, count, durMin, numSemanas, memoria) {
  const c = spec.contratoFase;
  const tInicio     = durMin <= 50 ? 10 : 15;
  const tCierre     = durMin <= 50 ? 5  : 10;
  const tDesarrollo = durMin - tInicio - tCierre;
  const endDia = startDia + count - 1;
  const rango  = count === 1 ? `la clase ${startDia}` : `las clases ${startDia} a ${endDia}`;
  const ultima = endDia === c.sesiones;
  const idioma = spec.esIdioma ? (spec.idiomaNombre || 'inglés') : '';
  const lista = (xs) => (xs.length ? xs.join('; ') : '—');
  const indText = c.indicadores.map((i) => `[${i.id}] (${i.accion}) ${i.texto}`).join('\n');
  const semillaTx = c.conContenido
    ? `CONTENIDOS SEMILLA DE LA MALLA PARA ESTA FASE (oficiales, literales; cada clase trabaja AL MENOS UNO y lo copia en "semillaUsada"):
- Vocabulario: ${lista(c.semilla.vocabulario)}
- Gramática: ${lista(c.semilla.gramatica)}
- Expresiones: ${lista(c.semilla.expresiones)}
- Funciones: ${lista(c.semilla.funcionales)}
La semilla es el mínimo, no el límite: la clase puede usar además otros contenidos de la malla de la unidad (${lista((c.mallaUnidad || []).slice(0, 40))}); cópialos también en "semillaUsada" tal como están.
AMPLIACIÓN DE DOCENTEOS (regla 4.6): a partir de la semilla, amplía alrededor del TEMA y del PRODUCTO con vocabulario concreto del entorno, estructuras y expresiones útiles para la sección que se avanza${spec.nivelMCERL ? `, al nivel ${spec.nivelMCERL}` : ', al nivel del grado'}. Lo que añadas NO es contenido oficial: decláralo en "ampliacion" como [{"texto":"...","tipo":"vocabulario|gramatica|expresion|funcion","seccion":"<sección del producto a la que sirve>"}]. Nada fuera de la malla va en "semillaUsada".
"focoLinguistico": lo que la SECCIÓN del día necesita comunicar — la función y la estructura o las expresiones con que se logra (ej. "Dar indicaciones para llegar a un lugar: imperativo y preposiciones de lugar (_turn left_, _next to_…)"). Puedes enriquecerlo con estructuras y expresiones útiles para la sección aunque no estén en la malla; lo nuevo que enseñes, decláralo en "ampliacion". El contenido nunca es el protagonista del día (regla 4.6): PROHIBIDO que el foco sea una etiqueta de la malla ("Vocabulario: high school") o una palabra suelta de la semilla; la semilla se usa DENTRO de las actividades de la sección.`
    : `ESTA FASE NO INTRODUCE CONTENIDO NUEVO: retoma lo ya trabajado (${lista(c.trabajado)}). "semillaUsada" y "ampliacion" van vacías ([]). "focoLinguistico" nombra lo que se retoma o el trabajo de la fase (p. ej. "Apropiación de la unidad / producto / evaluación").`;
  const filasLote = c.mapaClases ? c.mapaClases.slice(startDia - 1, endDia) : null;
  const piezasPrevias = (memoria || []).map((m) => String(m.aporteProducto || '').trim()).filter(Boolean).join(' | ');
  const hiloTx = hiloPartenDe({ contrato: c, memoria, startDia, count });
  // Como lista JSON (una cadena por sección): unidas con « · » el modelo las
  // copiaba como un solo elemento y el contrato rechazaba el lote (Etapa D).
  const seccionesLote = Array.from({ length: count }, (_, i) =>
    `Clase ${startDia + i}: ${JSON.stringify(c.seccionesPorClase?.[startDia + i - 1] || [])}${c.seccionPrincipalPorClase?.[startDia + i - 1] ? ` — principal: «${c.seccionPrincipalPorClase[startDia + i - 1]}»` : ''}`).join('\n');
  // Etapa 1A: qué contiene cada sección y la pieza visible que deja (solo las que lo traen, p. ej. las semillas).
  const piezas = c.piezasSecciones || {};
  const propositos = c.secciones.filter((s) => c.propositosSecciones?.[s] || piezas[s])
    .map((s) => `- ${s}: ${[c.propositosSecciones?.[s], piezas[s] && `pieza visible: ${piezas[s]}`].filter(Boolean).join(' → ')}`);
  const propositosTx = propositos.length
    ? `\nQué contiene cada sección:\n${propositos.join('\n')}${c.secciones.some((s) => piezas[s]) ? '\nEl "aporteProducto" de una clase avanza la pieza visible de su sección principal.' : ''}`
    : '';
  const seccionesTx = c.mapaClases
    ? `SECCIONES DEL PRODUCTO: ${c.secciones.join(' · ')}.${propositosTx}`
    : c.secciones.length
    ? `SECCIONES DEL PRODUCTO: ${c.secciones.join(' · ')}.${propositosTx}
Esta fase lleva ${c.entrega.secciones.length ? c.entrega.secciones.join(' · ') : 'todas las secciones'} al estado «${c.entrega.estado}». Secciones que avanza CADA clase (decididas por el plan; copia la lista EXACTA en "seccionesProducto", una cadena por sección, nunca varias unidas en una):
${seccionesLote}
El "aporteProducto" de cada clase NOMBRA su sección y el estado de esta fase, con una pieza concreta y NUEVA: "Sección «<sección>» (${c.entrega.estado.toLowerCase()}): <la pieza que deja ESTA clase>"; si la clase avanza varias secciones, el "aporteProducto" nombra su sección PRINCIPAL (la pieza es de esa sección) y las demás de su lista se tocan en las actividades. Si la clase avanza TODAS las secciones (sin principal), el "aporteProducto" nombra el producto entero: "«${c.producto}» (${c.entrega.estado.toLowerCase()}): <la pieza que deja ESTA clase>". La pieza se nombra por la sección, nunca por el contenido (NO "Role card set de seventh grade"). Si la sección ya tuvo piezas en fases anteriores, esta clase la lleva al estado «${c.entrega.estado}» con otra pieza (no repitas ninguna de las ya entregadas).${piezasPrevias ? `\nPIEZAS YA ENTREGADAS EN LA UNIDAD (prohibido repetirlas): ${piezasPrevias}` : ''}${hiloTx ? `\n${hiloTx}` : ''}`
    : `Cada "aporteProducto" es una pieza concreta de «${c.producto}» que avanza su estado «${c.entrega.estado}».`;
  const entregaTx = ultima
    ? `La clase ${endDia} es la ÚLTIMA de la fase: incluye "entregaFase" con lo que el grupo entrega al cerrar la fase (${String(c.entrega.texto).replace(/\s*\(avance \d+ de \d+\)/gi, '')}), y su Cierre lo deja como evidencia de producto.`
    : 'Solo la última clase de la fase incluye "entregaFase"; en estas clases va vacío ("").';
  const naturaleza = spec.esIdioma ? null : resolverNaturalezaArea(spec.area, spec.asignatura);
  // Regla 4.4: verbos del nivel que pide el papel de la fase (y el siguiente),
  // más los de idioma de las acciones de sus indicadores y los de gestión.
  const NIVELES_TX = ['preformal', 'receptivo', 'resolutivo', 'autonomo', 'estrategico'];
  const nivelMin = Math.max(0, ...c.roles.map((r) => NIVELES_TX.indexOf(NIVEL_MINIMO_POR_ROL[r] || 'receptivo')));
  const verbosFase = NIVELES_TX.slice(nivelMin, nivelMin + 2).flatMap((n) => VERBOS_POR_NIVEL[n]).join(', ');
  const verbosIdioma = spec.esIdioma
    ? [...new Set(c.indicadores.flatMap((i) => VERBOS_IDIOMA[i.accion] || []))].join(', ')
    : '';
  const verbosCierre = [...VERBOS_POR_NIVEL.autonomo, ...VERBOS_POR_NIVEL.estrategico].slice(0, 12).join(', ');
  const desarrolloTx = spec.esIdioma
    ? `Desarrollo: ENTRE 4 Y 5 actividades progresivas (modelo contextualizado → observación de la estructura → tarea comunicativa con nombre propio → socialización y mejora de la pieza). La gramática nunca se enseña como regla suelta; explicación breve solo si es nueva.`
    : `Desarrollo: 4 actividades fieles a la naturaleza de ${spec.area} (${naturaleza.procesos.join(' → ')}); nada del molde de idiomas.`;
  const tecnicasEjem = spec.esIdioma
    ? 'Listen and Solve / Information Gap / Role Play / Interview / Gallery Walk / Describe and Draw / Speaking Circle'
    : naturaleza.tecnicas.join(' / ');
  // R12 rechaza repetir técnica dentro del mismo bloque: se nombran aquí las
  // ya usadas en él para que el modelo no las repita (Etapa D: 28 rechazos pagados).
  const tecnicasBloque = [...new Set((memoria || [])
    .filter((m) => m.semana === semanaNum && m.actividadCLT)
    .map((m) => m.actividadCLT))];
  const correccion = spec.correccionPrevia
    ? `\nUN INTENTO ANTERIOR DE ESTA FASE FUE RECHAZADO POR EL VALIDADOR: «${String(spec.correccionPrevia).slice(0, 400)}». Corrige exactamente eso.\n`
    : '';

  const textoInd = (id) => c.indicadores.find((i) => i.id === id)?.texto || '';
  const EVIDENCIA_TX = { conocimiento: 'conocimiento', desempeno: 'desempeño', producto: 'producto' };
  const filaTx = (f) => {
    const cabeza = `Clase ${f.clase} (Semana ${f.semana})`;
    if (f.flexible) return `${cabeza} — CLASE FLEXIBLE del docente: refuerzo o puesta al día de lo que el grupo necesite. Sin pieza nueva.`;
    const recursos = [...new Set(f.tareas.flatMap((t) => [t.recursos.humanos, t.recursos.didacticos]))];
    return [
      `${cabeza} — Sección: ${f.secciones.join(' · ')}`,
      ...(f.secuencia
        ? ['- El Desarrollo de esta clase YA ESTÁ ESCRITO por DocenteOS; no lo reescribas ni añadas pasos:', ...f.secuencia.map((x, k) => `   ${k + 1}. ${x.pista ? x.texto.replace('{frases}', `{frases: ${x.pista}}`) : x.texto}`), '- Tú solo escribes lo que va en {frases}: 1 o 2 ejemplos en inglés, en cursiva con puntos suspensivos, tomados de lo que indica cada hueco. Si indica expresiones de la malla, úsalas tal cual o con un ejemplo breve del tema. Si un paso no tiene {frases}, va vacío.']
        // Solo las tareas de la sección principal y las de toda la clase: las secundarias las escribe DocenteOS (revisor de g57).
        : ['- Tareas del Desarrollo, en este orden:', ...f.tareas.map((t, k) => [t, k]).filter(([t]) => tareasDeLaIA(f).includes(t)).map(([t, k]) => `   · [T${k + 1}] ${t.paralelo ? `[${t.secciones[0]}] ` : ''}${t.nombre} (${t.minutos} min): ${t.instruccion}`)]),
      ...(f.tareas.some((t) => t.paralelo) ? ['- Trabajo por grupos a la vez: cada grupo hace solo las tareas de su sección.'] : []),
      `- Organización: ${[...new Set(f.tareas.map((t) => t.organizacion))].join('; ')}`,
      // Una sección principal (la del título) y las secundarias, cada una con su actividad propia (revisor de g50).
      // La IA escribe solo la principal, con la mayoría de los minutos; las secundarias las añade DocenteOS (revisor de g57).
      ...(seccionDelModelo(f) ? (() => {
        const sec = tareasSecundarias(f).flatMap((t) => (TAREAS_POR_ESTACIONES.has(t.clave) ? [t.clave] : t.secciones));
        const { principal } = presupuestoDesarrollo(f.tareas.reduce((a, t) => a + (Number(t.minutos) || 0), 0), new Set(sec).size);
        return [`- Esta clase trabaja SOLO la sección «${seccionDelModelo(f)}» (la del título): cada actividad del Desarrollo la nombra y hace su tarea; no escribas actividades de otras secciones${sec.length ? ' (DocenteOS añade las de las secciones secundarias)' : ''}. Entre 3 y ${Math.max(3, Math.floor(principal / 4))} actividades en ${principal} min.`];
      })() : []),
      ...(!seccionDelModelo(f) && seccionesConActividad(f, (c.secciones || []).length).length ? [`- Comentar o revisar por estaciones: nombra cada sección con su hoja: ${seccionesConActividad(f, (c.secciones || []).length).map((sec) => `«${sec}»`).join(', ')}.`] : []),
      `- Recibe: ${f.recibe.length ? f.recibe.map((r) => `${r.texto}${r.clase ? ` (clase ${r.clase})` : ''}`).join('; ') : 'la situación de aprendizaje'}`,
      `- Entrega: ${f.entregas.join('; ')}`,
      // El texto modelo sale de la sección del título o, sin sección, de la estructura del día (revisión g48b).
      ...(spec.esIdioma ? [seccionDelModelo(f)
        ? `- "textoModelo": de la sección «${seccionDelModelo(f)}» (la del título de la clase): sus líneas usan la estructura del día (${focoDeFila(f, filasLote || [])}) y el vocabulario de la sección${ejemploDeSeccion(seccionDelModelo(f)) ? ` (p. ej. "${ejemploDeSeccion(seccionDelModelo(f))}")` : ''}; no es un diálogo de las secciones secundarias de la clase.`
        : `- "textoModelo": muestra la estructura del día (${focoDeFila(f, filasLote || [])}), no un diálogo de otra función.`,
      // Ningún modelo repite el de otra clase; la bienvenida solo en la clase 1 y en la sección de bienvenida (revisor de g49).
      `- "textoModelo" es nuevo: no repite líneas del modelo de otra clase${f.clase !== 1 && !/welcome|greet/i.test(seccionDelModelo(f)) ? ' y no abre con «Welcome to…»' : ''}.`] : []),
      ...(f.secciones.some((s) => INVENTARIO_POR_SECCION[s]?.datosPersonales) ? ['- Los datos de compañeros se recogen sin nombres y se presentan agregados ("8 of 30 students…"), nunca por nombre.'] : []),
      ...(f.secciones.some((s) => INVENTARIO_POR_SECCION[s]?.necesita?.includes('lugares')) ? ['- Los lugares del centro salen de la tabla común del recorrido. No inventes lugares, pisos ni instalaciones (cafeteria, gym, art room, second floor…). "textoModelo" habla de un centro ficticio llamado Model School. En las actividades y en "ampliacion" usa solo términos genéricos (the office, the classroom) o «los lugares de la tabla común».'] : []),
      ...(f.datosRecoge?.length ? [`- Datos que esta clase DEBE preguntar y dejar anotados, porque las piezas siguientes los necesitan: ${f.datosRecoge.join(', ')}. Nómbralos en una actividad o en el texto modelo.`] : []),
      `- Indicador que demuestra: ${f.indicadores.slice(0, 3).map((id) => `[${id}] ${textoInd(id)}`).join(' | ')}${f.indicadorRetomado ? ' (se retoma)' : ''}`,
      `- Evidencia: ${f.tareas.map((t) => `${EVIDENCIA_TX[t.evidencia]}, ${t.condicion}${t.individual ? ', individual' : ''}${t.sumativa ? ', sumativa' : ''}`).join('; ')}`,
      ...(f.modalidad && c.instruccionVisita ? [`- Modalidad de la entrevista: ${c.instruccionVisita}`] : []),
      `- Contenidos que debe usar: ${f.contenidos.length ? f.contenidos.map((x) => x.texto).join('; ') : 'los que esta tarea necesite de lo ya trabajado'}`,
      `- Recursos disponibles: ${recursos.join('; ')}`,
    ].join('\n');
  };
  const clasesLote = (filasLote || []).map((f) => f.clase);
  const hojaTx = filasLote ? hojaDeRuta(c.filasUnidad || filasLote, clasesLote).join('\n') : '';
  const libretaTx = filasLote ? libretaDeHechos(memoria || []) : '';
  // Modelos ya escritos en fases anteriores: ninguna línea se repite (revisor de g49: C11 = C5).
  const modelosUsadosTx = filasLote && (c.modelosPrevios || []).some((x) => (x.lineas || []).length)
    ? `\nTEXTOS MODELO YA USADOS (no repitas ninguna de sus líneas; cada clase de este lote también tiene el suyo):\n${c.modelosPrevios.filter((x) => (x.lineas || []).length)
      .map((x) => `- C${x.clase}: ${x.lineas.slice(0, 3).map((l) => `"${String(l).replace(/^[^:]{1,30}:\s*/, '').slice(0, 70)}"`).join(' / ')}`).join('\n')}\n`
    : '';
  const mapaTx = filasLote ? `LA UNIDAD COMPLETA. Tú redactas solo lo marcado con ►; lo demás ya tiene su clase y no se adelanta.
${hojaTx}
${libretaTx ? `\n${libretaTx}\n` : ''}${modelosUsadosTx}
MAPA DE ESTAS CLASES. DocenteOS ya decidió cada clase; tú solo redactas.

${filasLote.map(filaTx).join('\n\n')}

REGLAS DEL MAPA:
${filasLote.every((f) => f.secuencia)
    ? `1. En "actividades" del Desarrollo devuelve un objeto por paso, en orden: {"paso":1,"frases":"_…_"}. No escribas el paso: DocenteOS ya lo tiene. El punto 3 solo aplica aquí al Cierre.`
    : `1. El Desarrollo es una secuencia de ENTRE 4 Y 5 pasos cortos (o los que diga la clase cuando trabaja solo su sección), repartidos entre las tareas en el orden dado y dentro de sus minutos; divide cada tarea en pasos reales y no añadas tareas ni repitas una tarea de otra clase. Muestra al docente trabajando dentro de la frase («mientras el docente marca la lista…»), sin que sea el sujeto. Cada paso lleva en "tareaId" el código de su tarea ("T1", "T2"…), sin inventar otros; "producto" y "destino" van solo en el último paso de cada tarea, los demás los dejan vacíos.
   Ejemplo de paso del Desarrollo: {"tareaId":"T1","accion":"…","producto":"","destino":""}`}
2. Parte de lo que la clase recibe. Todo dato del producto (precios, horarios, ingredientes, cantidades, calorías) sale de ahí; si falta, en el producto va «falta dato» y nunca lo inventes. "textoModelo" es un ejemplo ficticio: usa un comedor modelo con datos de ejemplo y nunca escribas «falta dato» en él. Todo precio, también en "ampliacion", va en pesos dominicanos (RD$), nunca en dólares.
3. Cada contenido listado aparece escrito en una actividad o en "textoModelo", con un ejemplo en inglés. En "contenidosEnClase" copia, para cada uno, un fragmento SIN CAMBIOS ni puntos suspensivos de ese texto: [{"contenido":"<el de la lista, completo>","frase":"<fragmento literal>"}].
4. Mantén la modalidad indicada en toda la clase. Si es un rol, dilo.
5. Usa solo los recursos disponibles. Si necesitas otro, usa el que está en la lista. Nadie graba ni usa celulares: lo oral se observa o se anota.
6. Deja vacíos "indicadoresTrabajados", "seccionesProducto", "aporteProducto", "semillaUsada" y "entregaFase", y no escribas minutos: los pone el sistema.
7. "focoLinguistico": lo que la sección necesita comunicar, con la función y la estructura o expresiones (ej. "Dar indicaciones: imperativo (_turn left_…)"); nunca una etiqueta de la malla. La estructura sale solo de los contenidos listados; no traigas otra gramática.
${c.conContenido ? `8. AMPLIACIÓN DE DOCENTEOS: puedes añadir en "ampliacion" vocabulario concreto del tema para la sección que se avanza, con {"texto","tipo","seccion"}.` : '8. "ampliacion" va vacía ([]): esta fase no introduce contenido nuevo.'}
` : '';
  const desarrolloMapaTx = filasLote ? 'Desarrollo: ENTRE 4 Y 5 pasos, los del punto 1 del mapa; la gramática nunca se enseña como regla suelta.' : desarrolloTx;
  const cierreTx = filasLote
    ? `Cierre: 2 actividades con la misma redacción (punto 3), en sus 5 minutos: compartir o revisar lo producido → reflexión sobre UN aspecto concreto. Al menos una empieza con un verbo Autónomo o Estratégico (${verbosCierre}…).`
    : `Cierre: 3 actividades con la misma redacción (punto 3), por su función y sin fórmulas fijas: compartir lo producido → retroalimentación, coevaluación o autoevaluación sobre UN aspecto concreto → mejora de la pieza y dónde se archiva en su sección. Al menos una empieza con un verbo Autónomo o Estratégico (${verbosCierre}…).`;
  const prompt = `Eres un DOCENTE dominicano experto del Nivel ${nivelLabelPrompt(spec.nivel)} planificando TU clase de ${spec.area} para ${spec.grado}. El plan maestro de la unidad YA está decidido por DocenteOS; tú redactas ${rango} de UNA fase dentro de su contrato.
${correccion}
SITUACIÓN DE APRENDIZAJE: ${spec.situacionTexto || '—'}
ESTRATEGIA: ${c.estrategia}. PRODUCTO CENTRAL: «${c.producto}» (nombre fijo; no propongas otro).
${spec.contextoComunitario ? `CONTEXTO COMUNITARIO REAL (palabras del docente; no inventes otros datos locales): ${spec.contextoComunitario}\n` : ''}
CONTRATO DE LA FASE ${c.numero} DE ${c.total}: «${c.nombre}» (fase literal de la Guía: ${c.fasesGuia.join(' + ')}). Sesiones de la fase: ${c.sesiones}; aquí redactas ${rango}.
PROPÓSITO: ${c.proposito}
ENTREGA DE LA FASE: ${String(c.entrega.texto).replace(/\s*\(avance \d+ de \d+\)/gi, '')}.
${c.audienciaReal ? `APLICACIÓN ANTE LA AUDIENCIA REAL: en esta fase el grupo presenta o entrega lo que avanza a su audiencia real (${c.audienciaReal}), aunque sea de forma simbólica (un invitado de la comunidad en el aula, la entrega de la pieza o la retroalimentación de un visitante). Al menos una actividad del Desarrollo o del Cierre lo hace y deja evidencia, nombrando a quién: "Presentan (en equipos) la pieza a un dueño invitado…". Un juego de roles o una simulación NO cuenta; el validador rechaza la fase si falta.\n` : ''}${c.instruccionVisita ? `CÓMO OCURRE LA VISITA (lo decidió el docente): ${c.instruccionVisita}\n` : ''}${c.seccionesQueArrancan?.length ? `PRIMER BORRADOR DE ${c.seccionesQueArrancan.map((s) => `«${s}»`).join(', ')}: esta fase lo deja. Al menos una actividad del Desarrollo o del Cierre lo trabaja y nombra la sección: "Seleccionan (en equipos) una primera versión para «${c.seccionesQueArrancan[0]}»…"; el validador rechaza la fase si falta.\n` : ''}${c.audienciaRegistro ? `REGISTRO DE LA COMUNIDAD: una evidencia de producto de esta fase es el registro de comentarios de su audiencia real (${c.audienciaRegistro}).\n` : ''}${seccionesTx}
${filasLote ? 'INDICADORES DE ESTA FASE (el sistema los asigna por clase; las actividades y evidencias deben permitir comprobar el de cada una):' : 'INDICADORES DE ESTA FASE (copia de 1 a 3 CÓDIGOS EXACTOS en "indicadoresTrabajados"; las actividades y evidencias deben permitir comprobarlos):'}
${indText}
${filasLote ? mapaTx : semillaTx}
${filasLote ? '' : formatearMemoria(memoria)}
SALIDA: JSON puro con "clases" = EXACTAMENTE ${count} clase(s) (días ${startDia}-${endDia} de la fase).

REGLAS:
1. Solo JSON, sin texto ni markdown.
2. Tiempos: Inicio=${tInicio} min, Desarrollo=${tDesarrollo} min, Cierre=${tCierre} min.
3. REDACCIÓN DEL DESARROLLO Y DEL CIERRE (regla 4.4 de César; el validador rechaza la fase si no se cumplen a, b y el verbo del Cierre):
   a) Empieza con UN verbo en 3ª persona plural del presente tomado SOLO de estas listas — de esta fase: ${verbosFase}${verbosIdioma ? `; de idioma: ${verbosIdioma}` : ''}; de gestión de la clase: ${VERBOS_GESTION.join(', ')}. Otro verbo (Participan, Realizan, Colaboran, Reciben…) = rechazo.
   b) Justo después del verbo, entre paréntesis, la organización y la técnica si la hay: "Representan (en parejas, juego de roles) …", "Elaboran (en equipos) …". Si es individual, sin paréntesis. La organización ("en parejas", "en equipos", "en grupos", "en plenaria") va SIEMPRE primero en ese paréntesis; si después el trabajo cambia de agrupación, puede nombrarse en la frase: "Comparten (en parejas) sus fichas y luego eligen en plenaria la mejor…".
   c) Cada actividad del Desarrollo y del Cierre es un OBJETO de tres partes que el sistema une en una frase de 25-35 palabras: "accion" = verbo + paréntesis + lo que hacen con sus recursos (12-20 palabras; a, b, d y e se cumplen aquí); "producto" = lo que queda o se observa al terminar, con su condición oral o escrita (6-12 palabras); "destino" = dónde se recoge o se guarda, empezando con un verbo ("se guarda en…", "lo pegan en…", "la entregan al…"; 3-8 palabras). Ninguna de las tres va vacía.
   d) Si trabaja lengua concreta, menciona solo 1 o 2 expresiones${idioma ? ` en ${idioma}` : ''} en cursiva y con puntos suspensivos: "…piden y ofrecen ayuda para ubicarse (_Excuse me, could you help me?_, _It's next to the gym_…) y graban el diálogo."
   e) PROHIBIDO empezar con "Los estudiantes", "El docente", "Se" o con etiquetas ("Reflexión:"). No repitas el tema ni el nombre del producto entre actividades: usa elementos concretos (el plano de la escuela, el estudiante nuevo).
   Ejemplo: {"accion":"Representan (en parejas, juego de roles) la llegada de un estudiante nuevo pidiendo y ofreciendo ayuda para ubicarse en la escuela (_Excuse me, could you help me?_…)","producto":"un diálogo oral grabado con al menos tres indicaciones","destino":"lo guardan en el celular del equipo"} → el sistema escribe «Representan (…) …: un diálogo oral grabado…; lo guardan en el celular del equipo.»
   El Inicio sigue su formato canónico (punto 5), con sus excepciones "Retroalimentación de…" y "Recuperación de saberes previos…".
4. ${desarrolloMapaTx} Solo UNA tarea de alta carga por clase.
   ${cierreTx}
5. CADA clase incluye las piezas del Inicio: "saludoInicial" (${spec.esIdioma ? `saludo en ${idioma}` : 'saludo'}, variado), "retroalimentacionPrevia" ("Retroalimentación de…" con una pregunta), "saberesPrevios" ("Recuperación de saberes previos…"), "actividadEnganche" (empieza con verbo).
6. EVIDENCIAS por momento {"conocimientos":[],"desempeno":[],"producto":[]}: Inicio 1 de conocimientos; Desarrollo de 1 a 3 según lo que hacen; Cierre 1 o 2 ligadas a la pieza. Nombran el contenido o la pieza; nada de "participación activa". Además "metacognicion" (2 preguntas${spec.esIdioma ? ` en ${idioma} sencillo` : ''}) y "recursos" (2-4 concretos, en español).
7. "titulo" llamativo; "intencionPedagogica" con ESTE formato exacto (el validador la rechaza si falta "Desde el inicio hasta el final de la clase" o la palabra "mediante"): "Desde el inicio hasta el final de la clase, los estudiantes [qué harán con el contenido del día] mediante [las actividades concretas de esta clase], utilizando [la estructura o el vocabulario], [evidencia observable]." Nada de "diversas actividades".
8. Encabezado: "tituloSemana" = «${c.nombre}»; "focoLinguistico" (ver arriba); "estrategiasDia": 2-3 estrategias separadas por " • " (${ESTRATEGIAS_OFICIALES_TEXTO}).
9. "actividadCLT": {"nombre": técnica concreta (${tecnicasEjem}), "mecanica": 1-2 líneas}; una actividad del Desarrollo la nombra dentro de su paréntesis ("<Verbo> (en parejas, <nombre de la técnica>) …"). No repitas técnicas ya usadas; cada clase de este lote usa una técnica distinta.${tecnicasBloque.length ? ` PROHIBIDAS en este bloque (ya usadas en él): ${tecnicasBloque.join(' · ')}.` : ''}${c.esApertura ? ' En esta fase de apertura la técnica es de presentación, diagnóstico o acuerdo (no de práctica de estructuras).' : ''}
10. ${filasLote ? 'La entrega de la fase la pone el sistema.' : entregaTx}
11. ${spec.esIdioma ? `"textoModelo": {"tipo":"dialogo|texto","titulo":"...","lineas":["..."]} breve en ${idioma}, para la sección que se avanza.` : 'Sin "textoModelo".'}
12. El lote incluye "adaptacionesSemana" {"acceso","metodologicas","evaluacion"} y "observacionesSemana", ligadas al trabajo de ESTA fase (nunca genéricas). Cada adecuación responde a una barrera concreta, conserva el aprendizaje evaluado y dice cómo da acceso a él: para una dificultad auditiva, transcripciones, instrucciones escritas y apoyos visuales (una grabación sola no la resuelve); para una dificultad visual, audio, lectura en voz alta o material ampliado.

{"outputSchemaVersion":"1.3","semana":${semanaNum},"adaptacionesSemana":{"acceso":"...","metodologicas":"...","evaluacion":"..."},"observacionesSemana":"...","clases":[{"dia":${startDia},"tituloSemana":"${c.nombre.replace(/"/g, "'")}","titulo":"...","focoLinguistico":"...","estrategiasDia":"... • ...","intencionPedagogica":"Desde el inicio hasta el final de la clase, los estudiantes...","indicadoresTrabajados":["${c.indicadores[0]?.id || '...'}"],"seccionesProducto":["..."],"semillaUsada":["..."],${filasLote ? '"contenidosEnClase":[{"contenido":"...","frase":"..."}],' : ''}"ampliacion":[{"texto":"...","tipo":"vocabulario","seccion":"..."}],"entregaFase":"","actividadCLT":{"nombre":"...","mecanica":"..."},"aporteProducto":"Sección «...» (...): ...",${spec.esIdioma ? '"textoModelo":{"tipo":"dialogo","titulo":"...","lineas":["A: ...","B: ..."]},' : ''}"saludoInicial":"...","retroalimentacionPrevia":"Retroalimentación de... (...?)","saberesPrevios":"Recuperación de saberes previos sobre...","actividadEnganche":"Observan...","momentos":[{"nombre":"Inicio","tiempo":"${tInicio} min","evidencias":{"conocimientos":["..."],"desempeno":[],"producto":[]},"metacognicion":["...","..."],"recursos":["...","..."]},{"nombre":"Desarrollo","tiempo":"${tDesarrollo} min","actividades":[{"accion":"Verbo (organización, técnica) ...","producto":"...","destino":"..."},{"accion":"...","producto":"...","destino":"..."},{"accion":"...","producto":"...","destino":"..."},{"accion":"...","producto":"...","destino":"..."}],"evidencias":{"conocimientos":[],"desempeno":["..."],"producto":["..."]},"metacognicion":["...","..."],"recursos":["...","..."]},{"nombre":"Cierre","tiempo":"${tCierre} min","actividades":[{"accion":"...","producto":"...","destino":"..."},{"accion":"...","producto":"...","destino":"..."},{"accion":"...","producto":"...","destino":"..."}],"evidencias":{"conocimientos":[],"desempeno":[],"producto":["..."]},"metacognicion":["...","..."],"recursos":["...","..."]}]}]}`;
  if (!filasLote) return prompt;
  // Con mapa de clases no se pide técnica de catálogo (forzarla daba etiquetas sin sentido).
  return prompt.replace(
    /("nombre":"Desarrollo","tiempo":"[^"]*","actividades":)\[[^\]]*\]/,
    filasLote.every((f) => f.secuencia)
      ? `$1[${filasLote[0].secuencia.map((_, k) => `{"paso":${k + 1},"frases":"..."}`).join(',')}]`
      : '$1[{"tareaId":"T1","accion":"Verbo (organización, técnica) ...","producto":"","destino":""},{"tareaId":"T1","accion":"...","producto":"...","destino":"..."},{"tareaId":"T…","accion":"...","producto":"","destino":""},{"tareaId":"T…","accion":"...","producto":"...","destino":"..."}]',
  ).replace(/\n9\. "actividadCLT":[^\n]*/, '\n9. "actividadCLT": déjala vacía ({"nombre":"","mecanica":""}) y no nombres técnicas de catálogo: la tarea de la fila ya dice qué se hace. El paréntesis de cada actividad lleva solo la organización.');
}

// ─── Generación de un lote con rotación de proveedores ───────────────────────

async function generateWeekBatch(spec, semanaNum, startDia, count, durMin, numSemanas, memoria, contextoLog) {
  // En idiomas se mantiene el candado duro de estructuras. En las demas areas
  // el foco curricular puede ser procedimiento/concepto/evidencia, por lo que
  // se valida por contrato general y no por igualdad gramatical.
  // Etapa 5: con contrato de fase el foco se valida contra la semilla (4.6),
  // no contra el reparto gramatical por semana.
  const focoGram = spec.esIdioma && !spec.contratoFase ? getFocoGramatical(spec.contenidosClaves?.gramatica, semanaNum, numSemanas) : [];
  let maxTokens = count === 1 ? SINGLE_CLASS_MAX_TOKENS : MAX_TOKENS;
  let prefix    = '';
  let lastError = null;
  let lastProvider = 'desconocido';
  let lastModel    = 'desconocido';
  let lastRaw      = '';
  let lastTruncationError = null;
  let attemptsUsed = 0;
  // Mapa de clases: tras un reintento, lo que falle de redacción se entrega con aviso.
  // Se recuerda entre vueltas: con un solo proveedor, el reintento puede no caber en esta.
  const claveRedaccion = `${spec.cupoGeneracion?.planId || ''}|${spec.contratoFase?.numero || ''}|${startDia}-${count}`;
  let primerIntentoMapa = null;

  // El primer lote de la unidad propone el nombre propio del producto final;
  // una vez fijado en la spec, todos los lotes siguientes lo reciben.
  const pedirNombreProducto = semanaNum === 1 && startDia === 1 && !spec.productoFinalNombre;

  // ESCALERA de composición: máximo 2 intentos por modelo, sin segunda vuelta.
  // JSON estructuralmente incompleto (falta clases[] o llegan menos de las
  // esperadas) descarta al modelo de inmediato: ya demostró no poder componer.
  // Proveedor sin servicio (sin clave, apagado, 503) también se descarta sin
  // quemarle el segundo intento.
  let truncadoPrevio = false;
  const providerOrderBase = await resolvePhaseAProviderOrder();
  const sinProveedorComposicion = providerOrderBase.length === 0;
  // Etapa 5: con contrato de fase, el mismo modelo tiene un segundo intento que
  // recibe el motivo del rechazo del validador (ver prefix en el catch).
  const MAX_INTENTOS_POR_PROVEEDOR = spec.contratoFase ? 2 : 1;
  // Peldaños reales de la escalera: máximo 3 modelos CON SERVICIO (los
  // proveedores sin clave/apagados no consumen peldaño). Con 4 proveedores
  // aptos, un tope de 4+ dejaría el límite sin efecto.
  const MAX_MODELOS_CON_SERVICIO = 2;
  const fallosPorProveedor = new Map();
  const sinSaldo = new Set();      // proveedores sin créditos en esta escalera
  let ultimoRechazo = null;        // último fallo de un proveedor que SÍ respondió
  let falloPasajero = null;        // vacío/timeout/503 de un proveedor con saldo
  const proveedoresProbados = new Set(); // con al menos un intento REAL (no sin-servicio)
  const anotarFallo = (p) => fallosPorProveedor.set(p, (fallosPorProveedor.get(p) || 0) + 1);
  const descartarProveedor = (p) => fallosPorProveedor.set(p, MAX_INTENTOS_POR_PROVEEDOR);
  const maxAttempts = Math.max(2, providerOrderBase.length * MAX_INTENTOS_POR_PROVEEDOR);

  // B3 — FUNDAMENTO DOCTRINAL por nivel antepuesto al rol del compositor.
  // Cacheado (5 min) → una lectura por unidad; apagable sin deploy con
  // config/fundamento-doctrinal.activo=false; su fallo NUNCA detiene la
  // generación (cae al system base).
  let systemFaseA = buildSystemPromptFaseA(spec.nivel);
  try {
    const fund = await getFundamentoDoctrinal(spec.nivel);
    if (fund?.texto && fund.activo !== false) {
      systemFaseA = `${fund.texto}\n\n${systemFaseA}`;
    }
  } catch { /* sin fundamento, system base */ }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attemptsUsed = attempt;
    const proveedoresActivos = providerOrderBase.filter(
      (p) => (fallosPorProveedor.get(p) || 0) < MAX_INTENTOS_POR_PROVEEDOR
        && (proveedoresProbados.size < MAX_MODELOS_CON_SERVICIO || proveedoresProbados.has(p)));
    if (!proveedoresActivos.length) break; // escalera agotada — detener, no reciclar
    const providerIntento = proveedoresActivos[0];
    const proveedoresDescartados = providerOrderBase.filter(
      (p) => (fallosPorProveedor.get(p) || 0) >= MAX_INTENTOS_POR_PROVEEDOR);
    // t0 hoisted al scope del intento: el catch mide msHastaFallo con la misma
    // referencia que el camino de éxito (medición directa del muro de 24s).
    const t0 = Date.now();
    try {
      const prompt = prefix + (spec.contratoFase
        ? buildFasePrompt(spec, semanaNum, startDia, count, durMin, numSemanas, memoria)
        : buildBatchPrompt(spec, semanaNum, startDia, count, durMin, numSemanas, memoria, pedirNombreProducto));
      lastRaw = '';
      lastProvider = providerIntento || 'desconocido';
      lastModel = 'desconocido';
      const { text: raw, provider, model, usage, stopReason, modeloRetirado } = await callGatewayCollect(
        prompt,
        systemFaseA,
        maxTokens,
        [providerIntento],
        proveedoresDescartados,
        true,
        spec.cupoGeneracion,
      );
      lastProvider = provider;
      lastModel    = model;
      lastRaw      = raw;

      // Registro de USO en aiLogs — tokens EXACTOS del proveedor cuando
      // llegan; estimación chars/4 si no (antes solo se registraban errores
      // de parseo y la generación de unidades quedaba fuera del dashboard).
      // stopReason viaja al log para que AdminCostosIA distinga los cortes por
      // tope de tokens de los abortos por timeout (que sí gastaron tokens).
      logUsage({
        module: MODULE_NAME,
        provider,
        model,
        tokensIn:  usage?.in  || Math.ceil((prompt.length + systemFaseA.length) / 4),
        tokensOut: usage?.out || Math.ceil((raw || '').length / 4),
        ms: Date.now() - t0,
        exact: Boolean(usage),
        stopReason: stopReason || null,
        cupo: spec.cupoGeneracion,
        modeloRetirado,
      });

      const result = extraerJSON(raw, stopReason);
      if (!result.ok) {
        await logParseError({
          contexto: contextoLog, attempt, motivo: result.motivo, raw, provider, model,
          stopReason: stopReason || null,
          modoFallo: result.modoFallo || null,
          tokensSalidaReales: usage?.out || null,
          cupo: spec.cupoGeneracion,
        });
        console.error(`[FaseA] ${contextoLog} intento ${attempt}: ${result.motivo}`,
          { inicio: raw.slice(0, 300), fin: raw.slice(-300), stopReason, modoFallo: result.modoFallo });
        lastError = new Error(result.motivo);
        lastError.modoFallo = result.modoFallo || null; // control de flujo por propiedad, no por texto
        lastError.yaRegistrado = true; // ya se llamó logParseError arriba; el catch no re-registra
        if (result.modoFallo === 'TRUNCADO_REAL') {
          // Corte real por tope de tokens → subir maxTokens (comportamiento previo).
          maxTokens = count === 1 ? SINGLE_CLASS_RETRY_TOKENS : RETRY_TOKENS;
          truncadoPrevio = true;
          lastTruncationError = lastError;
        }
        else if (result.modoFallo === 'ABORTO_POR_TIEMPO') {
          // Corte por timeout de Edge → subir tokens o rotar de proveedor sólo
          // garantiza otro aborto: el muro de 24s es temporal, TODOS lo chocan
          // igual con esta carga. Con count > 1 se ROMPE la escalera de
          // inmediato y se propaga para que el llamador parta el lote en clases
          // individuales (menos carga = menos tiempo). NO se toca maxTokens ni
          // se alarga el prompt.
          truncadoPrevio = false;
          if (count > 1) throw lastError;
          // count === 1: ya es la carga mínima; sólo queda rotar de proveedor.
        }
        else { prefix = JSON_REMINDER; truncadoPrevio = false; }
        const fp = provider && provider !== 'desconocido' ? provider : providerIntento;
        proveedoresProbados.add(fp);
        anotarFallo(fp);
        continue;
      }

      const omitioClases = !Array.isArray(result.data?.clases);
      const soloMetaSemanal = omitioClases
        && (result.data?.adaptacionesSemana || result.data?.observacionesSemana);
      if (soloMetaSemanal) {
        const motivo = 'R1: falta clases[]; el modelo devolvió solo metadata semanal';
        await logParseError({ contexto: contextoLog, attempt, motivo, raw, provider, model, cupo: spec.cupoGeneracion });
        console.error(`[FaseA] ${contextoLog} intento ${attempt}: ${motivo}`,
          { inicio: raw.slice(0, 300), fin: raw.slice(-300) });
        lastError = new Error(motivo);
        prefix = buildMissingClassesRepairPrefix({ semanaNum, startDia, count });
        truncadoPrevio = false;
        const fp = provider && provider !== 'desconocido' ? provider : providerIntento;
        proveedoresProbados.add(fp);
        anotarFallo(fp);
        continue;
      }

      // Lo que devolvió la IA antes de tocarlo, por si la corrección dirigida no mejora nada.
      const crudaIA = spec.contratoFase?.mapaClases ? structuredClone(result.data) : null;
      aplicarSecuencias(result.data, spec.contratoFase, startDia);
      normalizarVozBatch(result.data);
      // Misma regla que la lista de precargados del prompt (listasIndicadoresPrompt)
      const indicadoresPermitidos = [...codigosIndicadoresPermitidos(spec)];
      const opcionesValidacion = {
        memoria,
        redaccionConAviso: REDACCION_YA_REINTENTADA.has(claveRedaccion),
        exigirNombreProducto: pedirNombreProducto,
        // Nombre del producto para subordinar aportes-fantasma (FASE 5 · Frente 1).
        // En lotes posteriores la IA ya no lo propone, viene fijado en spec.
        productoFinalNombre: spec.productoFinalNombre,
        productoFinal: spec.productoFinal,
        temaOficial: spec.temaOficial,
        temaTrabajoSemana: spec.temaTrabajoSemana,
        temasActivos: spec.temasActivos,
        contextoComunitario: spec.contextoComunitario,
        semanaNum,
        indicadoresPermitidos,
        // Días de APROPIACIÓN (Fase 1): eximidos de exigir técnica CLT rica (R12)
        // y de tener que trabajar una estructura gramatical — son de presentación
        // de la unidad, no de práctica. Con contrato: las fases de apertura.
        diasApropiacion: spec.contratoFase
          ? new Set(spec.contratoFase.esApertura ? Array.from({ length: count }, (_, i) => startDia + i) : [])
          : new Set(
            (Array.isArray(spec.secuenciaBase) ? spec.secuenciaBase : [])
              .filter((c) => Number(c?.fase) === 1)
              .map((c) => Number(c?.dia))
              .filter((n) => Number.isFinite(n)),
          ),
        contratoFase: spec.contratoFase || null,
        esIdioma: spec.esIdioma,
        startDia,
      };
      // Corrección dirigida (César, 2026-11-06): si al primer intento le falta una tarea o un
      // contenido, se recuerda; si el segundo no resuelve nada, queda el original y el aviso va al administrador.
      const filaMapa = spec.contratoFase?.mapaClases?.[startDia - 1];
      const faltanAhora = filaMapa ? pendientesDeClase(result.data.clases?.[0], filaMapa) : [];
      if (faltanAhora.length && !opcionesValidacion.redaccionConAviso) primerIntentoMapa = { data: crudaIA, faltaban: faltanAhora };
      validateBatch(result.data, durMin, count, focoGram, opcionesValidacion);
      if (opcionesValidacion.redaccionConAviso && primerIntentoMapa) {
        const { data: original, faltaban } = primerIntentoMapa;
        primerIntentoMapa = null;
        const resueltos = faltaban.filter((f) => !faltanAhora.includes(f));
        if (faltanAhora.length < faltaban.length) {
          result.data.clases[0].avisosRedaccion.push(`clase 1 — ℹ regeneración: se rehízo la clase porque faltaba ${resueltos.join(", ")}`);
        } else {
          try {
            aplicarSecuencias(original, spec.contratoFase, startDia);
            normalizarVozBatch(original);
            validateBatch(original, durMin, count, focoGram, opcionesValidacion);
            result.data = original;
          } catch (errorOriginal) {
            console.warn(`[FaseA] ${contextoLog}: el original no pasa otra regla; queda el segundo intento.`, errorOriginal?.message);
          }
        }
      }

      // Lo que la IA no hizo ni al segundo intento lo escribe el código (César, 2026-11-06: se pasa al código).
      if (filaMapa && opcionesValidacion.redaccionConAviso) {
        const clase = result.data.clases[0];
        const faltan = tareasSinActividad(clase, filaMapa);
        const desarrollo = (clase.momentos || []).find((m) => m?.nombre === 'Desarrollo');
        // La actividad del código va detrás de las de su tarea y de las anteriores, dentro de su fase (revisor de g56).
        const insertar = (texto, t) => {
          const k = filaMapa.tareas.indexOf(t);
          const ids = Array.isArray(clase.tareaIdsDesarrollo) && clase.tareaIdsDesarrollo.length === desarrollo.actividades.length ? clase.tareaIdsDesarrollo : null;
          let pos = desarrollo.actividades.length;
          if (ids) {
            const ultima = ids.reduce((acc, id, j) => ((Number(String(id).slice(1)) - 1) <= k ? j : acc), -1);
            pos = ultima + 1;
          }
          desarrollo.actividades.splice(pos, 0, texto);
          if (ids) ids.splice(pos, 0, `T${k + 1}`);
          else if (Array.isArray(clase.tareaIdsDesarrollo)) clase.tareaIdsDesarrollo.push(`T${k + 1}`);
        };
        // Ni la principal ni las secundarias las añade aquí el código: la principal se regenera y las secundarias las
        // escribe conSecundariasDelCodigo al guardar la clase (revisor de g57). Solo las tareas de toda la clase.
        const principalFila = seccionDelModelo(filaMapa);
        const deLaClase = faltan.filter((t) => !tareasSecundarias(filaMapa).includes(t) && !(principalFila && t.secciones.includes(principalFila)));
        if (deLaClase.length && desarrollo) {
          deLaClase.forEach((t) => insertar(actividadDeTarea(t), t));
          clase.avisosRedaccion = clase.avisosRedaccion.filter((m) => !/falta la tarea/.test(m));
          clase.avisosRedaccion.push(`clase 1 — ℹ código: se añadió la actividad que faltaba: ${deLaClase.map((t) => `«${t.nombre}»`).join(", ")}`);
        }
      }

      // 3A — fijar el nombre del producto propuesto por el primer lote
      if (pedirNombreProducto && result.data.productoFinalNombre) {
        spec.productoFinalNombre = String(result.data.productoFinalNombre).trim();
      }
      return result.data;

    } catch (err) {
      if (err?.cupoInvalido) throw err;
      const msg = String(err?.message || err || '');
      // Medición directa del muro (punto 2): tiempo real hasta el fallo y si el
      // fallo fue por un abort de signal (timeout de Edge 24s o del fetch 90s).
      const msHastaFallo = Date.now() - t0;
      const signalAbortado = err?.timeout === true
        || err?.name === 'AbortError'
        || err?.cause?.name === 'AbortError'
        || /tiempo de espera|timeout/i.test(msg);

      // Clasificación del modo de fallo en el catch: si el intento venía marcado
      // (throw lastError con .modoFallo) se respeta; si es un aborto de signal
      // se etiqueta ABORTO_POR_TIEMPO aunque no haya texto parcial. Antes esta
      // rama nunca clasificaba y todo aborto caía en "sinServicio".
      const modoFalloCatch = err?.modoFallo
        || (signalAbortado ? 'ABORTO_POR_TIEMPO' : null);

      if (truncadoPrevio && lastTruncationError && /No hay ningún servicio de Inteligencia Artificial|Todos los proveedores|503|tiempo de espera/i.test(msg)) {
        lastError = new Error(`${lastTruncationError.message}. Reintento no disponible: ${msg}`);
      } else {
        lastError = err;
      }
      if (modoFalloCatch) lastError.modoFallo = modoFalloCatch;
      const failedProvider = (err?.provider && err.provider !== 'desconocido')
        ? err.provider
        : (lastProvider !== 'desconocido' ? lastProvider : providerIntento);
      lastProvider = failedProvider;
      if (err?.model) lastModel = err.model;

      // Punto 3: ABORTO_POR_TIEMPO con count > 1 → NO rotar de proveedor (el
      // muro es temporal, todos lo chocan igual). Se rompe la escalera y se
      // propaga para que el llamador parta el lote en clases individuales.
      if (modoFalloCatch === 'ABORTO_POR_TIEMPO' && count > 1) {
        if (!err?.yaRegistrado) {
          await logParseError({
            contexto: contextoLog, attempt, motivo: msg,
            raw: lastRaw, provider: lastProvider, model: lastModel,
            modoFallo: 'ABORTO_POR_TIEMPO', msHastaFallo, signalAbortado,
            cupo: spec.cupoGeneracion,
          });
        }
        throw lastError;
      }

      // Saldo/billing agotado: ese proveedor queda fuera (también en las fases
      // siguientes, por el enfriamiento) y la escalera sigue con los demás.
      // Solo es definitivo si ningún proveedor tenía saldo (errorFinalEscalera).
      // Un 429/rate-limit temporal sigue usando la escalera normal.
      if (esErrorCreditosAgotados(err)) {
        cooldownProviderForBudget(failedProvider, msg);
        await logParseError({
          contexto: contextoLog, attempt, motivo: msg,
          raw: lastRaw, provider: lastProvider, model: lastModel,
          cupo: spec.cupoGeneracion,
        });
        sinSaldo.add(failedProvider);
        descartarProveedor(failedProvider);
        continue;
      }

      // Estructuralmente incompleto (R1: sin clases[] o menos de las esperadas):
      // el modelo respondió JSON válido pero no compuso — descartarlo ya.
      const estructuralIncompleto = /falta clases\[\]|se esperaban \d+ clases/.test(msg);
      // Sin servicio: sin clave, apagado, cola vacía, 503 o timeout — descartar
      // directo y seguir con otro proveedor fuerte disponible.
      const presupuestoAgotado = isProviderBudgetError(err);
      if (presupuestoAgotado) cooldownProviderForBudget(failedProvider, msg);
      const sinServicio = presupuestoAgotado
        || /No hay ningún servicio de Inteligencia Artificial|Todos los proveedores|Cola vacía|503|tiempo de espera|desactivad|apagado/i.test(msg)
        || err?.timeout === true;
      if (!sinServicio) {
        proveedoresProbados.add(failedProvider);
        ultimoRechazo = { err: lastError, provider: failedProvider, model: lastModel };
      } else if (!presupuestoAgotado && !esErrorCreditosAgotados(err)) {
        falloPasajero = { err: lastError, provider: failedProvider, model: lastModel };
      }
      if (estructuralIncompleto || sinServicio) descartarProveedor(failedProvider);
      else anotarFallo(failedProvider);
      if (err?.esRedaccionMapa) REDACCION_YA_REINTENTADA.add(claveRedaccion);
      // Etapa 5: el siguiente intento recibe el motivo del rechazo del validador.
      if (spec.contratoFase && !estructuralIncompleto && !sinServicio) {
        prefix = `UN INTENTO ANTERIOR DE ESTE LOTE FUE RECHAZADO POR EL VALIDADOR: «${msg.slice(0, 400)}». Corrige exactamente eso y respeta el contrato de la fase.\n\n`;
      }
      console.error(`[FaseA] ${contextoLog} intento ${attempt} (${lastProvider}/${lastModel}):`, err.message);
      await logParseError({
        contexto: contextoLog, attempt, motivo: err.message,
        raw: lastRaw, provider: lastProvider, model: lastModel,
        modoFallo: modoFalloCatch, msHastaFallo, signalAbortado,
        cupo: spec.cupoGeneracion,
      });
    }
  }

  // Escalera agotada → DETENER, nunca degradar a plantillas en silencio.
  // El detalle técnico completo de cada intento ya quedó en aiLogs.
  // FUTURO: cuando exista el Banco de Secuencias, el respaldo legítimo es
  // servir una secuencia cosechada y validada — nunca plantillas.
  const consejo = sinProveedorComposicion
    ? ' No hay proveedor apto para composición de planificaciones; activa o corrige OpenAI, Anthropic, Gemini o Abacus en Administración → Motor de IA.'
    : '';
  if (!ultimoRechazo && !falloPasajero && !sinSaldo.size) {
    throw new Error(
      `Ningún modelo disponible pudo componer la semana ${semanaNum} (${contextoLog}) — ` +
      `revisa la configuración de proveedores de IA en Administración.${consejo} ` +
      `Detalle: ${attemptsUsed} intentos, último ${lastProvider}/${lastModel} — ${lastError?.message}`,
    );
  }
  throw errorFinalEscalera({
    ultimoRechazo,
    falloPasajero,
    lastError: Object.assign(lastError || new Error("sin detalle"), { provider: lastProvider, model: lastModel }),
    sinSaldo,
    prefijo: `Ningún modelo disponible pudo componer la semana ${semanaNum} (${contextoLog}) en ${attemptsUsed} intentos. `,
  });
}

const esFalloRecuperablePorTamano = (err) => {
  if (isProviderBudgetError(err)) return false;
  // Fuente primaria: propiedad estructurada del Error (no se rompe si alguien
  // reescribe el texto del mensaje). El regex queda sólo como respaldo para
  // errores construidos en otras rutas que aún no propagan .modoFallo.
  if (err?.modoFallo === 'ABORTO_POR_TIEMPO' || err?.modoFallo === 'TRUNCADO_REAL') return true;
  return /JSON TRUNCADO|JSON incompleto|ABORTO_POR_TIEMPO|respuesta truncada|malformad|Unexpected end|respuesta vacía/i.test(String(err?.message || err || ''));
};

function agregarClasesAMemoria(clases = [], semanaNum, memoriaAcumulada) {
  clases.forEach(c => {
    const actividades = c.momentos?.find(m => m.nombre === 'Desarrollo')?.actividades || [];
    memoriaAcumulada.push({
      semana: semanaNum,
      dia:    c.dia,
      titulo: c.titulo || `Clase ${c.dia}`,
      desarrolloResumen: actividades[0] || '',
      // Texto COMPLETO y técnica para la anti-repetición GLOBAL (3C): cada
      // lote nuevo se valida contra todo lo ya generado, no solo lo adyacente
      desarrolloTexto: actividades.join(' '),
      actividadCLT: c.actividadCLT?.nombre || '',
      mecanicaCLT: c.actividadCLT?.mecanica || '',
      aporteProducto: c.aporteProducto || '',
      hechos: hechosDeClase(c),
    });
  });
}

function storageDisponible() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function hashString(input = '') {
  let h = 2166136261;
  const s = String(input || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function checkpointBaseKey(spec, semanaNum, durMin, numClases, numSemanas) {
  const firma = {
    schema: spec.outputSchemaVersion || '1.3',
    tema: spec.temaOficial,
    temaTrabajoSemana: spec.temaTrabajoSemana,
    temasSemana: spec.temasSemana,
    area: spec.area,
    grado: spec.grado,
    nivelMCERL: spec.nivelMCERL,
    productoFinal: spec.productoFinal,
    productoFinalNombre: spec.productoFinalNombre,
    contextoComunitario: spec.contextoComunitario,
    semanaNum,
    durMin,
    numClases,
    numSemanas,
    contenidosClaves: spec.contenidosClaves,
    indicadores: (spec.indicadores || []).map((i) => [i.id, i.descripcion, i.competenciaId]),
    indicadoresTrabajo: (spec.indicadoresTrabajo || []).map((i) => [i.id, i.descripcion, i.competenciaId]),
    // Etapa 5: un plan maestro distinto no reutiliza lotes de otro.
    contratoFase: spec.contratoFase || null,
    situacionTexto: spec.situacionTexto || '',
    // Cambiar el prompt por fase invalida los lotes guardados con el anterior.
    promptFase: spec.contratoFase ? PROMPT_FASE_VERSION : null,
  };
  return `${CHECKPOINT_PREFIX}:${hashString(JSON.stringify(firma))}`;
}

function checkpointKey(baseKey, startDia, count) {
  return `${baseKey}:C${startDia}-${startDia + count - 1}`;
}

function leerCheckpoint(key) {
  if (!storageDisponible()) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.createdAt || Date.now() - parsed.createdAt > CHECKPOINT_TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed.data || null;
  } catch {
    return null;
  }
}

function borrarCheckpoints(baseKey) {
  if (!storageDisponible()) return;
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith(`${baseKey}:`))
      .forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // No fatal: sin acceso al almacenamiento no hay caché que borrar.
  }
}

function guardarCheckpoint(key, data) {
  if (!storageDisponible() || !data) return;
  try {
    window.localStorage.setItem(key, JSON.stringify({
      createdAt: Date.now(),
      data,
    }));
  } catch {
    // No fatal: si el navegador no puede guardar, la generación sigue normal.
  }
}

function esBatchCacheValido(data, durMin, count, focoGram, opts) {
  if (!data || !Array.isArray(data.clases)) return false;
  // Etapa 5: los lotes guardados de una fase se revalidan con su contrato.
  const contrato = opts?.contratoFase;
  const startDia = Number(data.clases[0]?.dia) || 1;
  const optsEf = contrato
    // Con mapa, un lote guardado pudo aceptarse con aviso: no se descarta al leerlo.
    ? { ...opts, startDia, redaccionConAviso: Boolean(contrato.mapaClases), diasApropiacion: new Set(contrato.esApertura ? Array.from({ length: count }, (_, i) => startDia + i) : []) }
    : opts;
  try {
    validateBatch(data, durMin, count, focoGram, optsEf);
    return true;
  } catch {
    return false;
  }
}

const _normCurricular = (t) => String(t || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

function _textoIndicadorRef(item) {
  if (typeof item === 'string') return item;
  if (!item || typeof item !== 'object') return '';
  return item.id || item.codigo || item.codigoOficial || item.indicadorId || item.descripcion || item.texto || '';
}

function _recolectarRefsIndicadores(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    node.forEach((item) => _recolectarRefsIndicadores(item, out));
    return out;
  }
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (typeof node !== 'object') return out;
  const campos = [
    'indicadores', 'indicadoresLogro', 'indicadoresRelacionados',
    'indicadorIds', 'indicadoresIds', 'indicadoresTrabajados',
  ];
  campos.forEach((campo) => {
    if (node[campo]) _recolectarRefsIndicadores(node[campo], out);
  });
  const ref = _textoIndicadorRef(node);
  if (ref) out.push(ref);
  return out;
}

function _bloquesTemaCurricular(mallaPayload, titulo) {
  const objetivo = _normCurricular(titulo);
  if (!objetivo) return [];
  const objetivos = objetivo
    .split(/\s+(?:\+|\/|\|)\s+|\s*·\s*/i)
    .map((t) => t.trim())
    .filter((t) => t.length > 2);
  const objetivosFinales = objetivos.length ? objetivos : [objetivo];
  const coincide = (bloque) => {
    const nombre = _normCurricular(
      bloque?.tema || bloque?.temaOficial || bloque?.nombre || bloque?.topico || bloque?.conceptos?.temas?.[0],
    );
    return nombre && objetivosFinales.some((obj) => nombre === obj || nombre.includes(obj) || obj.includes(nombre));
  };
  return [
    ...(Array.isArray(mallaPayload?.temas) ? mallaPayload.temas.filter((t) => t && typeof t === 'object' && coincide(t)) : []),
    ...(Array.isArray(mallaPayload?.contenidosPorTema) ? mallaPayload.contenidosPorTema.filter(coincide) : []),
  ];
}

function _tokensCurriculares(texto) {
  const stop = new Set([
    'de', 'del', 'la', 'las', 'el', 'los', 'y', 'o', 'u', 'en', 'con', 'para', 'por', 'a', 'al',
    'the', 'and', 'or', 'of', 'to', 'in', 'at', 'on', 'my', 'our', 'your', 'is', 'are',
    'tema', 'unidad', 'actividad', 'actividades', 'informacion', 'expresar', 'solicitar', 'ofrecer',
  ]);
  return _normCurricular(texto)
    .split(/[^a-z0-9]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stop.has(t));
}

function _textoAfinidadBloque(bloques = []) {
  const piezas = [];
  const visitar = (node, profundidad = 0) => {
    if (!node || profundidad > 4) return;
    if (typeof node === 'string' || typeof node === 'number') {
      piezas.push(String(node));
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item) => visitar(item, profundidad + 1));
      return;
    }
    if (typeof node !== 'object') return;
    [
      'tema', 'temaOficial', 'nombre', 'topico', 'descripcion',
      'conceptos', 'conceptuales', 'procedimientos', 'procedimentales',
      'actitudes', 'actitudinales', 'vocabulario', 'gramatica',
      'funcionesComunicativas', 'frases', 'situaciones',
    ].forEach((campo) => visitar(node[campo], profundidad + 1));
  };
  bloques.forEach((bloque) => visitar(bloque));
  return textosUnicos(piezas).join(' ');
}

function _limitarYOrdenarIndicadoresTrabajo(items = [], max = MAX_INDICADORES_TRABAJO_UNIDAD) {
  const vistos = new Set();
  const unicos = [];
  items.forEach((item) => {
    const codigo = normalizarCodigo(item?.codigoOficial || item?.id || item?.codigo || item?.descripcion);
    if (!codigo || vistos.has(codigo)) return;
    vistos.add(codigo);
    unicos.push(item);
  });
  if (unicos.length <= max) return unicos;

  const porCompetencia = new Map();
  unicos.forEach((item) => {
    const comp = String(item?.competenciaId || item?.competencia || 'sin_competencia').trim() || 'sin_competencia';
    if (!porCompetencia.has(comp)) porCompetencia.set(comp, []);
    porCompetencia.get(comp).push(item);
  });

  const salida = [];
  let ronda = 0;
  while (salida.length < max) {
    let agrego = false;
    for (const grupo of porCompetencia.values()) {
      if (grupo[ronda] && salida.length < max) {
        salida.push(grupo[ronda]);
        agrego = true;
      }
    }
    if (!agrego) break;
    ronda += 1;
  }
  return salida;
}

function _seleccionarIndicadoresPorAfinidad({ indicadores = [], titulo = '', bloques = [] }) {
  const textoTema = `${titulo} ${_textoAfinidadBloque(bloques)}`;
  const tokensTema = new Set(_tokensCurriculares(textoTema));
  if (!tokensTema.size) return _limitarYOrdenarIndicadoresTrabajo(indicadores);

  const puntuados = indicadores
    .map((ind, index) => {
      const textoInd = `${ind?.descripcion || ind?.texto || ''} ${ind?.aspecto || ''}`;
      const tokensInd = new Set(_tokensCurriculares(textoInd));
      let score = 0;
      tokensInd.forEach((token) => {
        if (tokensTema.has(token)) score += 2;
      });
      const desc = _normCurricular(textoInd);
      const tema = _normCurricular(textoTema);
      if (desc && tema && (tema.includes(desc) || desc.includes(tema))) score += 6;
      return { ind, score, index };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const base = puntuados.length ? puntuados.map((item) => item.ind) : indicadores;
  return _limitarYOrdenarIndicadoresTrabajo(base);
}

function seleccionarIndicadoresTrabajo({ mallaPayload, titulo, indicadores }) {
  const bloques = _bloquesTemaCurricular(mallaPayload, titulo);
  const refs = textosUnicos(bloques.flatMap((bloque) => _recolectarRefsIndicadores(bloque)));
  if (!refs.length) {
    return {
      indicadoresTrabajo: _seleccionarIndicadoresPorAfinidad({ indicadores, titulo, bloques }),
      fuente: 'afinidad_tema_sin_relacion_explicita',
    };
  }
  const refsNorm = refs.map((r) => ({
    codigo: normalizarCodigo(r),
    texto: _normCurricular(r),
  })).filter((r) => r.codigo || r.texto);
  const seleccionados = indicadores.filter((ind) => {
    const codigo = normalizarCodigo(ind.codigoOficial || ind.id);
    const desc = _normCurricular(ind.descripcion || ind.texto);
    return refsNorm.some((ref) =>
      (ref.codigo && codigo && ref.codigo === codigo)
      || (ref.texto && desc && (ref.texto === desc || desc.includes(ref.texto) || ref.texto.includes(desc)))
    );
  });
  if (seleccionados.length) {
    return {
      indicadoresTrabajo: _limitarYOrdenarIndicadoresTrabajo(seleccionados),
      fuente: seleccionados.length > MAX_INDICADORES_TRABAJO_UNIDAD ? 'malla_relacion_tema_capada' : 'malla_relacion_tema',
    };
  }
  return {
    indicadoresTrabajo: _seleccionarIndicadoresPorAfinidad({ indicadores, titulo, bloques }),
    fuente: 'afinidad_tema_relacion_no_resuelta',
  };
}

// ─── generateWeekPlan — exportación principal ─────────────────────────────────

export const generateWeekPlan = async (
  spec, semanaNum, durMin, numClases, numSemanas = 4,
  memoriaAcumulada = [], onProgress = null,
) => {
  // Con mapa de clases, una clase por lote: los lotes de 2 se cortaban por tiempo y se pagaban dos veces.
  const tamLote    = spec.contratoFase?.mapaClases ? 1 : BATCH_SIZE;
  const batches    = Math.ceil(numClases / tamLote);
  const allClases  = [];
  let adaptacionesSemana = null;   // NEAE ligadas al foco (contrato R14)
  let observacionesSemana = '';
  const focoGram = spec.esIdioma && !spec.contratoFase ? getFocoGramatical(spec.contenidosClaves?.gramatica, semanaNum, numSemanas) : [];
  // Misma regla que la lista de precargados del prompt (listasIndicadoresPrompt)
  const indicadoresPermitidos = [...codigosIndicadoresPermitidos(spec)];
  const optsValidacionTema = {
    temaOficial: spec.temaOficial,
    temaTrabajoSemana: spec.temaTrabajoSemana,
    temasActivos: spec.temasActivos,
    contextoComunitario: spec.contextoComunitario,
    contratoFase: spec.contratoFase || null,
    esIdioma: spec.esIdioma,
  };
  const baseCheckpointKey = checkpointBaseKey(spec, semanaNum, durMin, numClases, numSemanas);

  for (let b = 0; b < batches; b++) {
    const startDia   = b * tamLote + 1;
    const count      = Math.min(tamLote, numClases - b * tamLote);
    const endDia     = startDia + count - 1;
    const contextoLog = `S${semanaNum}/C${startDia}-${endDia}`;

    onProgress?.(startDia, endDia);

    let nuevasClases = [];
    let memoriaActualizada = false;
    const batchKey = checkpointKey(baseCheckpointKey, startDia, count);
    const cachedBatch = leerCheckpoint(batchKey);
    if (esBatchCacheValido(cachedBatch, durMin, count, focoGram, {
      memoria: memoriaAcumulada,
      indicadoresPermitidos,
      ...optsValidacionTema,
      exigirNombreProducto: semanaNum === 1 && startDia === 1 && !spec.productoFinalNombre,
      semanaNum,
    })) {
      nuevasClases = cachedBatch.clases.slice(0, count).map((c, i) => ({ ...c, dia: startDia + i }));
      if (!adaptacionesSemana && cachedBatch.adaptacionesSemana) {
        adaptacionesSemana = cachedBatch.adaptacionesSemana;
        observacionesSemana = String(cachedBatch.observacionesSemana || '').trim();
      }
      if (!spec.productoFinalNombre && cachedBatch.productoFinalNombre) {
        spec.productoFinalNombre = String(cachedBatch.productoFinalNombre || '').trim();
      }
      allClases.push(...nuevasClases);
      agregarClasesAMemoria(nuevasClases, semanaNum, memoriaAcumulada);
      continue;
    }

    const singleKeys = Array.from({ length: count }, (_, i) => {
      const dia = startDia + i;
      return { dia, key: checkpointKey(baseCheckpointKey, dia, 1), data: leerCheckpoint(checkpointKey(baseCheckpointKey, dia, 1)) };
    });
    const hayCacheParcial = count > 1 && singleKeys.some((item) => item.data);
    if (hayCacheParcial) {
      for (const item of singleKeys) {
        onProgress?.(item.dia, item.dia);
        if (esBatchCacheValido(item.data, durMin, 1, focoGram, { memoria: memoriaAcumulada, indicadoresPermitidos, ...optsValidacionTema, exigirNombreProducto: false, semanaNum })) {
          const claseCache = { ...item.data.clases?.[0], dia: item.dia };
          nuevasClases.push(claseCache);
          agregarClasesAMemoria([claseCache], semanaNum, memoriaAcumulada);
          if (!adaptacionesSemana && item.data.adaptacionesSemana) {
            adaptacionesSemana = item.data.adaptacionesSemana;
            observacionesSemana = String(item.data.observacionesSemana || '').trim();
          }
          continue;
        }
        const singleData = await generateWeekBatch(
          spec, semanaNum, item.dia, 1, durMin, numSemanas, memoriaAcumulada, `S${semanaNum}/C${item.dia}`,
        );
        const clase = { ...singleData.clases?.[0], dia: item.dia };
        nuevasClases.push(clase);
        agregarClasesAMemoria([clase], semanaNum, memoriaAcumulada);
        if (!adaptacionesSemana && singleData.adaptacionesSemana) {
          adaptacionesSemana = singleData.adaptacionesSemana;
          observacionesSemana = String(singleData.observacionesSemana || '').trim();
        }
        guardarCheckpoint(item.key, {
          ...singleData,
          clases: [clase],
          productoFinalNombre: spec.productoFinalNombre || singleData.productoFinalNombre || '',
        });
      }
      allClases.push(...nuevasClases);
      continue;
    }

    try {
      const batchData = await generateWeekBatch(
        spec, semanaNum, startDia, count, durMin, numSemanas, memoriaAcumulada, contextoLog,
      );
      nuevasClases = batchData.clases.slice(0, count).map((c, i) => ({
        ...c, dia: startDia + i,
      }));
      if (!adaptacionesSemana && batchData.adaptacionesSemana) {
        adaptacionesSemana = batchData.adaptacionesSemana;
        observacionesSemana = String(batchData.observacionesSemana || '').trim();
      }
      guardarCheckpoint(batchKey, {
        ...batchData,
        clases: nuevasClases,
        productoFinalNombre: spec.productoFinalNombre || batchData.productoFinalNombre || '',
      });
    } catch (err) {
      if (count <= 1 || !esFalloRecuperablePorTamano(err)) throw err;
      console.warn(`[FaseA] ${contextoLog}: lote truncado; reintentando clase por clase.`);
      for (let dia = startDia; dia <= endDia; dia++) {
        onProgress?.(dia, dia);
        const singleKey = checkpointKey(baseCheckpointKey, dia, 1);
        const cachedSingle = leerCheckpoint(singleKey);
        if (esBatchCacheValido(cachedSingle, durMin, 1, focoGram, { memoria: memoriaAcumulada, indicadoresPermitidos, ...optsValidacionTema, exigirNombreProducto: false, semanaNum })) {
          const claseCache = { ...cachedSingle.clases?.[0], dia };
          nuevasClases.push(claseCache);
          agregarClasesAMemoria([claseCache], semanaNum, memoriaAcumulada);
          if (!adaptacionesSemana && cachedSingle.adaptacionesSemana) {
            adaptacionesSemana = cachedSingle.adaptacionesSemana;
            observacionesSemana = String(cachedSingle.observacionesSemana || '').trim();
          }
          continue;
        }
        const singleData = await generateWeekBatch(
          spec, semanaNum, dia, 1, durMin, numSemanas, memoriaAcumulada, `S${semanaNum}/C${dia}`,
        );
        const clase = singleData.clases?.[0];
        const claseNormalizada = { ...clase, dia };
        nuevasClases.push(claseNormalizada);
        agregarClasesAMemoria([claseNormalizada], semanaNum, memoriaAcumulada);
        if (!adaptacionesSemana && singleData.adaptacionesSemana) {
          adaptacionesSemana = singleData.adaptacionesSemana;
          observacionesSemana = String(singleData.observacionesSemana || '').trim();
        }
        guardarCheckpoint(singleKey, {
          ...singleData,
          clases: [claseNormalizada],
          productoFinalNombre: spec.productoFinalNombre || singleData.productoFinalNombre || '',
        });
      }
      memoriaActualizada = true;
    }

    allClases.push(...nuevasClases);
    if (nuevasClases.length && !memoriaActualizada) {
      agregarClasesAMemoria(nuevasClases, semanaNum, memoriaAcumulada);
    }
  }

  const combined = {
    outputSchemaVersion: '1.3',
    semana: semanaNum,
    clases: allClases,
    adaptacionesSemana,
    observacionesSemana,
    productoFinalNombre: spec.productoFinalNombre || '',
  };
  try {
    validateWeekPlan(combined, durMin, numClases);
    if (spec.contratoFase) validarFaseCompleta(combined.clases, spec.contratoFase);
  } catch (err) {
    // Único camino de fallo fuera del bucle de reintentos (lotes ya aceptados,
    // incluso de caché): sin registro aquí, el triaje en aiLogs queda ciego.
    await logParseError({
      contexto: `S${semanaNum}/semana-combinada`,
      attempt:  0,
      motivo:   err.message,
      raw:      '',
      provider: 'combinado',
      model:    'combinado',
      cupo: spec.cupoGeneracion,
    });
    // Etapa 5: los lotes de esta fase pasaron uno a uno pero no la fase entera;
    // se borran de la caché para que el reintento por fase los rehaga.
    if (spec.contratoFase) borrarCheckpoints(baseCheckpointKey);
    throw new Error(`S${semanaNum} (validación de semana combinada): ${err.message}`, { cause: err });
  }
  return combined;
};

// ─── FASE 5 · Frente 2 — Vocabulario desde la NECESIDAD, no desde el tema ─────
// El revisor notó que la unidad "Escuela y educación" gastaba 2 semanas en
// "high school, freshman, seventh grade" (vocabulario del TEMA en abstracto)
// cuando el producto "School Survival Guide" exige que el estudiante nuevo sepa
// ORIENTARSE (where is…?, can you help me?, schedule, classroom). La malla ya
// trae ese vocab (Lugares, Formas de interacción, modales can/may/could) pero
// `tomarVentana` lo reparte EN ORDEN DE APARICIÓN, así que el del índice 0 domina.
//
// Solución en DOS partes (autorizadas por el dueño 2026-10-21):
//   1. PRIORIZAR — reordenar el vocab de la malla poniendo primero el afín a la
//      situación/producto (la malla manda; solo cambia el ORDEN).
//   2. ENRIQUECER — añadir vocab de un BANCO CURADO por campo semántico, SOLO
//      cuando el producto/tema activa un campo con coherencia clara. La malla es
//      el piso, no el techo; pero la línea roja es COHERENCIA: nunca saltar de
//      tema. Si no hay señal clara, NO enriquece (solo prioriza).
//
// Banco de campos semánticos: cada campo se activa por palabras del PRODUCTO o
// TEMA y aporta vocab/funciones de ESE campo (coherente por construcción). Es
// multi-área: el campo "orientación/ayuda" sirve a guías escolares de cualquier
// idioma; "medición" a Matemática; "experimento" a Ciencias; etc.
const CAMPOS_SEMANTICOS = [
  {
    clave: 'orientacion_ayuda',
    // Guías de orientación, supervivencia, bienvenida, ayuda al recién llegado.
    activa: /gu[ií]a|guide|survival|orienta|bienvenid|welcome|recorrido|tour|ayuda|help|nuevo estudiante|new student|acogida/i,
    // Afinidad para PRIORIZAR vocab existente de la malla.
    afin: /lugar|place|library|cafeteria|office|classroom|gym|bathroom|where|d[oó]nde|ubicaci|help|ayuda|excuse|permiso|permission|can |may |could |schedule|horario|rule|norma|interacci|interaction|call|texting/i,
    // Afinidad para PRIORIZAR gramática de la malla: la que sirve a pedir ayuda,
    // ubicar, pedir permiso — no "pasado simple para narrar experiencias".
    afinGram: /can\b|may\b|could\b|should\b|imperativo|imperative|preposici[oó]n.*lugar|preposition.*place|in, on, at|sostener una conversaci|where|d[oó]nde/i,
    // Vocab/funciones curadas que la malla puede no traer (ENRIQUECER).
    enriquece: [
      'Where is…? (Where is the library?)',
      'Can you help me…? / Could you tell me…?',
      'Excuse me / Thank you / You\'re welcome',
      'It\'s on the first/second floor',
      'Turn left / Turn right / It\'s next to…',
    ],
    // Estructuras gramaticales de orientación que la malla puede no priorizar.
    enriqueceGram: [
      'Can / may / could para pedir ayuda y permiso: Can you help me? May I go to the library?',
      'Preposiciones de lugar: in, on, next to, between (The office is next to the library.)',
      'Imperativo para dar indicaciones: Turn left. Go straight. Take the stairs.',
    ],
  },
  {
    clave: 'rutina_habitos',
    activa: /rutina|routine|h[aá]bito|habit|d[ií]a a d[ií]a|daily|horario|schedule|agenda/i,
    afin: /always|usually|often|sometimes|never|every day|morning|afternoon|frecuencia|frequency|wake|get up|go to|take the/i,
    afinGram: /presente simple|present simple|adverbi.*frecuencia|adverb.*frequency|conector.*secuencia|first.*then|she always/i,
    enriquece: [
      'Adverbios de frecuencia: always, usually, often, sometimes, never',
      'I always… before school / I usually… after class',
      'First… then… after that… finally…',
    ],
    enriqueceGram: [
      'Presente simple para rutinas: I go to school at 7:00. She studies in the afternoon.',
      'Adverbios de frecuencia: I always do my homework. I never skip breakfast.',
      'Conectores de secuencia: First, then, after that, finally.',
    ],
  },
];

// Normaliza etiquetas de la malla ("Educación: high school…") a texto comparable.
const _vocabTexto = (v) => String(v || '').replace(/^[^:]+:\s*/, '').trim();

// Reordena + enriquece el vocabulario según el campo semántico del producto/tema.
// Devuelve la lista priorizada (afines primero) y, si hay campo activo, con el
// vocab curado AÑADIDO al frente (sin duplicar lo que la malla ya trae).
// Las listas curadas (enriquece / enriqueceGram) están en INGLÉS: solo se añaden a una
// unidad de Inglés. En otra asignatura (Francés) se reordena lo de la malla y no se
// añade nada (antes entraban «Can / may / could»… en unidades de Francés).
const _esIngles = (asignatura = '') => /ingl[eé]s|english/i.test(String(asignatura || ''));

export const priorizarYEnriquecerVocabulario = ({ vocabMalla = [], producto = '', tema = '', limite = 20, asignatura = '' }) => {
  const base = (Array.isArray(vocabMalla) ? vocabMalla : []).map((v) => String(v || '').trim()).filter(Boolean);
  // Malla vacía: NO enriquecer. Una malla sin vocabulario suele indicar un fallo
  // de carga, no una oportunidad de inventar; mejor devolver vacío y que el resto
  // del pipeline lo detecte, en vez de enmascararlo con vocab curado.
  if (!base.length) return [];
  const señal = _normTextoFoco(`${producto} ${tema}`);
  const campo = CAMPOS_SEMANTICOS.find((c) => c.activa.test(señal)) || null;
  if (!campo) return base.slice(0, limite); // sin campo claro: no toca (coherencia)

  // 1. PRIORIZAR: afines al campo primero, el resto después (orden estable).
  const afines = base.filter((v) => campo.afin.test(_vocabTexto(v)));
  const resto = base.filter((v) => !campo.afin.test(_vocabTexto(v)));

  // 2. ENRIQUECER: añade vocab curado que la malla NO trae ya (dedup laxo).
  const yaPresente = (item) => base.some((v) =>
    _normTextoFoco(_vocabTexto(v)).includes(_normTextoFoco(_vocabTexto(item)).slice(0, 12))
  );
  const nuevos = _esIngles(asignatura) ? campo.enriquece.filter((item) => !yaPresente(item)) : [];

  // Afines de la malla primero, luego el vocab enriquecido, luego el resto.
  // Así `tomarVentana` (que arranca en índice 0) sirve primero lo que el
  // producto necesita, sin perder nada de la malla.
  return [...afines, ...nuevos, ...resto].slice(0, limite);
};

// Igual que priorizarYEnriquecerVocabulario pero para la GRAMÁTICA (FASE 6 · P3).
// El tema "Escuela" trae 48 estructuras en la malla, pero las primeras son
// "pasado simple para narrar experiencias…" (ajenas a orientar). El día de clase
// toma las primeras del slice, así que sin reordenar, la gramática del día nunca
// es la que el producto necesita (Can/may/could, preposiciones de lugar). Esto
// sube al frente la gramática AFÍN al campo y la enriquece; sin campo claro, no toca.
export const priorizarYEnriquecerGramatica = ({ gramaticaMalla = [], producto = '', tema = '', limite = 6, asignatura = '' }) => {
  const base = (Array.isArray(gramaticaMalla) ? gramaticaMalla : []).map((g) => String(g || '').trim()).filter(Boolean);
  if (!base.length) return [];
  const señal = _normTextoFoco(`${producto} ${tema}`);
  const campo = CAMPOS_SEMANTICOS.find((c) => c.activa.test(señal)) || null;
  if (!campo || !campo.afinGram) return base.slice(0, limite);

  const afines = base.filter((g) => campo.afinGram.test(g));
  const resto = base.filter((g) => !campo.afinGram.test(g));
  const yaPresente = (item) => base.some((g) =>
    _normTextoFoco(g).includes(_normTextoFoco(item).slice(0, 14))
  );
  const nuevos = _esIngles(asignatura) ? (campo.enriqueceGram || []).filter((item) => !yaPresente(item)) : [];
  // Afines de la malla primero, luego las curadas, luego el resto. El slice final
  // garantiza que las primeras ~6 (que usa el día) sean las del producto.
  return [...afines, ...nuevos, ...resto].slice(0, limite);
};

// ─── buildEspecificacionCurricular — exportada para uso externo ───────────────

export const buildEspecificacionCurricular = ({
  mallaPayload, titulo, allInds, allComps, mallaContenidos, area, grado,
  producto = '', contextoComunitario = '',
}) => {
  // TODAS las competencias del grado (el registro oficial trae 7 con nombre y
  // específica). Antes se recortaba a 4 y la IA no veía el panorama completo
  // para asociar indicadores auténticamente al tema.
  const ces = (allComps || []).map(c => ({
    id:            c.id || c.codigo || '',
    codigoOficial: c.id || c.codigo || '',
    fundamental:   c.competenciaFundamental || c.fundamental || '',
    descripcion:   c.especificaGrado || c.especifica || c.descripcion || '',
  })).filter(c => c.descripcion || c.fundamental);

  // TODOS los indicadores del grado (el registro oficial trae 21: 3 por
  // competencia). La IA debe VER los 21 para elegir cuáles trabaja el tema —
  // ese es el "cerebro" que decide qué se resalta. Antes veía solo 9 y no podía
  // proponer con criterio real. Se conserva la competencia de cada indicador
  // para que el reparto y el resaltado sean fieles al registro.
  //
  // Numeración CORRIDA IL-1…IL-21: el registro oficial numera consecutivo, no
  // reiniciando por competencia. Si la malla trae "IL-N" REPETIDO (error de
  // conversión), la IA vería códigos duplicados y no podría elegir con criterio;
  // por eso se renumera corrido por posición global. Un código único no-IL
  // (genuino) se respeta. Debe coincidir con construirCompetenciasDetalle.
  const _esCodigoRegistroIL = (cod) => /^il[-\s]?\d+$/i.test(String(cod || '').trim());
  const indicadores = (allInds || [])
    .map(ind => ({
      _codOriginal:  ind.id || ind.codigo || '',
      descripcion:   ind.descripcion || ind.texto || '',
      competenciaId: ind.competenciaId || ind.competencia || '',
      aspecto:       '',
    }))
    .filter(i => i.descripcion)
    .map((ind, gi) => {
      const conservar = ind._codOriginal && !_esCodigoRegistroIL(ind._codOriginal);
      const cod = conservar ? ind._codOriginal : `IL-${gi + 1}`;
      return { id: cod, codigoOficial: cod, descripcion: ind.descripcion, competenciaId: ind.competenciaId, aspecto: '' };
    });
  const seleccionIndicadores = seleccionarIndicadoresTrabajo({ mallaPayload, titulo, indicadores });

  const esIdioma = area === 'Inglés' || area === 'Francés';
  const arquitecturaCurricular = construirArquitecturaUnidadMINERD({
    mallaPayload,
    titulo,
    area,
    asignatura: mallaPayload?.asignatura || mallaPayload?.metadata?.asignatura || area,
    grado,
    ciclo: mallaPayload?.ciclo || mallaPayload?.metadata?.ciclo || '',
    nivel: mallaPayload?.nivel || mallaPayload?.metadata?.nivel || '',
    producto,
    contextoComunitario,
    mallaContenidos,
    competencias: allComps || [],
    indicadores,
    indicadoresTrabajo: seleccionIndicadores.indicadoresTrabajo,
    estrategia: mallaPayload?.estrategiasSugeridas?.[0]?.nombre || mallaPayload?.estrategiasSugeridas?.[0] || '',
  });

  return {
    temaOficial: titulo,
    area,
    grado,
    nivelMCERL:  mallaPayload?.nivelMCERL || null,
    esIdioma,
    idiomaNombre: esIdioma ? (area === 'Francés' ? 'francés' : 'inglés') : null,
    ces,
    indicadores,
    indicadoresTrabajo: seleccionIndicadores.indicadoresTrabajo,
    indicadoresTrabajoFuente: seleccionIndicadores.fuente,
    arquitecturaCurricular,
    contenidosClaves: {
      // FASE 5 · Frente 2 — vocab priorizado por afinidad al producto/situación
      // y enriquecido (banco curado) con coherencia temática. La malla es el piso:
      // su contenido se conserva, solo se reordena (afín primero) y se añade vocab
      // del campo semántico del producto. Sin campo claro → solo el slice de malla.
      vocabulario: priorizarYEnriquecerVocabulario({
        vocabMalla: mallaContenidos?.vocabulario || [],
        producto,
        tema: titulo,
        limite: 20,
        asignatura: area,
      }),
      // FASE 6 · P3 — gramática priorizada por afinidad al producto (Can/may/could,
      // preposiciones de lugar para una guía de orientación) y enriquecida, en vez
      // del slice crudo que dejaba "pasado simple para narrar" como foco del día.
      gramatica:   priorizarYEnriquecerGramatica({
        gramaticaMalla: mallaContenidos?.gramatica || [],
        producto,
        tema: titulo,
        limite: 6,
        asignatura: area,
      }),
      // Procedimentales/funcionales AFINES al tema: todos los que trajo la
      // malla (hasta 10), no un recorte que pierda contenidos oficiales
      funcionales: mallaContenidos?.funcionales?.slice(0, 10) || [],
      // Expresiones oficiales del tema (Capa 2) — la IA las incrusta en las
      // situaciones comunicativas
      expresiones: mallaContenidos?.expresiones?.slice(0, 6) || [],
    },
    // 3A/5 — producto del docente (base para el nombre propio que propone la
    // IA en el primer lote) y contexto comunitario en SUS palabras (opcional)
    productoFinal: String(producto || '').trim(),
    productoFinalNombre: '',
    contextoComunitario: String(contextoComunitario || '').trim(),
    outputSchemaVersion: '1.3',
  };
};
