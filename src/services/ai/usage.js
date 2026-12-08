/**
 * Registro de uso del AI Gateway — colección aiLogs/
 *
 * Guarda: usuario, fecha, módulo, proveedor, modelo, tokens,
 * costo estimado, tiempo de respuesta y si vino del cache.
 */

import { db } from "../../firebase.js";
import { collection, addDoc, serverTimestamp } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { camposCupo } from "../../utils/costoPorPlan.js";

// Tarifas aproximadas en USD por 1M tokens (actualizar según cambien)
const COST_RATES = {
  "claude-sonnet-5":                         { in: 3.0,  out: 15.0 },
  "claude-fable-5":                          { in: 0.80, out: 4.0  },
  "claude-opus-4-8":                         { in: 15.0, out: 75.0 },
  "claude-haiku-4-5-20251001":               { in: 0.80, out: 4.0  },
  "claude-sonnet-4-6":                       { in: 3.0,  out: 15.0 },
  "gpt-4o":                                  { in: 2.5,  out: 10.0 },
  "route-llm":                               { in: 1.0,  out: 3.0  },
  // NVIDIA NIM — Free Endpoint disponible en build.nvidia.com (dentro del free tier: $0)
  "nvidia/nemotron-3-ultra-550b-a55b": { in: 2.0,  out: 8.0  },
  "moonshotai/kimi-k2.6":              { in: 2.0,  out: 6.0  },
  "deepseek-ai/deepseek-v4-pro":       { in: 1.5,  out: 6.0  },
  "z-ai/glm5.1":                       { in: 1.0,  out: 4.0  },
  "meta/llama-3.3-70b-instruct":       { in: 0.80, out: 0.80 },
  "meta/llama-3.1-8b-instruct":        { in: 0.20, out: 0.20 },
};

function estimateCost(model, tokensIn, tokensOut) {
  const rate = COST_RATES[model] || { in: 2.0, out: 8.0 };
  return ((tokensIn * rate.in + tokensOut * rate.out) / 1_000_000).toFixed(6);
}

/**
 * Registra una llamada al AI Gateway en Firestore (aiLogs/).
 *
 * @param {Object} opts
 * @param {string} opts.module          - Módulo que hizo la llamada
 * @param {string} opts.provider        - Proveedor usado ('anthropic' | 'openai' | 'abacus' | 'cache')
 * @param {string} opts.model           - Modelo usado
 * @param {number} [opts.tokensIn]      - Tokens de entrada (estimado)
 * @param {number} [opts.tokensOut]     - Tokens de salida (estimado)
 * @param {number} [opts.ms]            - Tiempo de respuesta en ms
 * @param {boolean} [opts.fromCache]    - Si la respuesta vino del cache
 * @param {string|null} [opts.error]    - Mensaje de error si falló
 * @param {Object|null} [opts.cupo]     - { planId, clave } del plan (Etapa E), si lo hay
 * @param {string|null} [opts.modeloRetirado] - Modelo de config/ia-gateway que ya está
 *   retirado; el gateway usó `model` en su lugar (cabecera X-AI-Model-Retirado)
 */
export async function logUsage({
  module,
  provider,
  model,
  tokensIn  = 0,
  tokensOut = 0,
  ms        = 0,
  fromCache = false,
  exact     = false, // true = tokens EXACTOS reportados por el proveedor
  error     = null,
  stopReason = null, // motivo de parada del proveedor (max_tokens/length/end_turn…)
  cupo      = null, // Etapa E: { planId, clave } del plan que hizo la llamada
  modeloRetirado = null,
}) {
  try {
    const uid = getAuth().currentUser?.uid || null;

    await addDoc(collection(db, "aiLogs"), {
      uid,
      fecha:           serverTimestamp(),
      modulo:          module,
      proveedor:       provider,
      modelo:          model,
      tokensEntrada:   tokensIn,
      tokensSalida:    tokensOut,
      costoEstimado:   fromCache ? "0.000000" : estimateCost(model, tokensIn, tokensOut),
      tiempoRespuesta: ms,
      cache:           fromCache,
      tokensExactos:   exact,
      stopReason:      stopReason || null,
      error:           error || null,
      ...camposCupo(cupo),
      // Solo cuando pasa: el admin pidió un modelo retirado y se usó el de por defecto
      ...(modeloRetirado ? { modeloRetirado: String(modeloRetirado) } : {}),
    });
  } catch {
    // logging no-fatal — nunca romper la experiencia de usuario
  }
}

/**
 * Etapa 5: una fase del plan maestro que la IA no pudo redactar tras sus
 * reintentos. La generación se detiene con error visible (sin plantilla) y
 * queda este registro en aiLogs (etiqueta "fase_redaccion_fallida").
 * Las reglas exigen uid == request.auth.uid: sin sesión no se registra.
 */
export async function logFaseRedaccionFallida({
  module = "planificacion",
  fase = null,
  nombre = "",
  motivo = "",
  creditosAgotados = false,
  cupo = null,
}) {
  try {
    const uid = getAuth().currentUser?.uid || null;
    if (!uid) return;
    const motivoLimpio = String(motivo || "").replace(/\s+/g, " ").trim().slice(0, 500);

    await addDoc(collection(db, "aiLogs"), {
      uid,
      fecha:             serverTimestamp(),
      modulo:            module,
      etiqueta:          "fase_redaccion_fallida",
      proveedor:         "plan_maestro",
      modelo:            "sin_ia",
      fase,
      nombreFase:        String(nombre || "").slice(0, 120),
      creditosAgotados,
      motivo:            motivoLimpio,
      tokensEntrada:     0,
      tokensSalida:      0,
      costoEstimado:     "0.000000",
      tiempoRespuesta:   0,
      cache:             false,
      error:             `Fase sin redactar: ${motivoLimpio}`.slice(0, 500),
      ...camposCupo(cupo),
    });
  } catch {
    // logging no-fatal — el error visible ya lo recibe el docente
  }
}

/**
 * Caída de una fase a la base curricular (A5): la IA no completó la fase y
 * DocenteOS la armó desde la malla oficial. Deja un registro propio en aiLogs
 * (etiqueta "fase_base_curricular") para ver cuántas caídas hay y por qué.
 * Las reglas exigen uid == request.auth.uid: sin sesión no se registra.
 */
export async function logCaidaBaseCurricular({
  module = "planificacion",
  semana = null,
  fase = null,
  motivo = "",
  contingenciaSinIA = false,
  cupo = null,
}) {
  try {
    const uid = getAuth().currentUser?.uid || null;
    if (!uid) return;
    const motivoLimpio = String(motivo || "").replace(/\s+/g, " ").trim().slice(0, 500);

    await addDoc(collection(db, "aiLogs"), {
      uid,
      fecha:             serverTimestamp(),
      modulo:            module,
      etiqueta:          "fase_base_curricular",
      proveedor:         "base_curricular",
      modelo:            "sin_ia",
      semana,
      fase,
      contingenciaSinIA,
      motivo:            motivoLimpio,
      tokensEntrada:     0,
      tokensSalida:      0,
      costoEstimado:     "0.000000",
      tiempoRespuesta:   0,
      cache:             false,
      error:             `Fase a base curricular: ${motivoLimpio}`.slice(0, 500),
      ...camposCupo(cupo),
    });
  } catch {
    // logging no-fatal — nunca romper la experiencia de usuario
  }
}
