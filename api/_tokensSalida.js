/**
 * Parámetro del tope de tokens de salida según a quién se llama.
 *
 * OpenAI (api.openai.com) recibe `max_completion_tokens`: sus modelos nuevos
 * (gpt-6-luna, gpt-6.1-terra…) rechazan `max_tokens` con HTTP 400, y los
 * anteriores (gpt-4o) aceptan los dos. Se manda a TODOS los modelos de OpenAI,
 * sin lista de modelos.
 * Los demás proveedores con API compatible (Abacus, NVIDIA, Gemini) y Anthropic
 * siguen con `max_tokens`, que es lo que documentan.
 *
 * El prefijo "_" hace que Vercel no lo publique como función.
 * Verificación: scripts/test-tokens-salida-openai.mjs
 */
export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export const parametroTokensSalida = (baseURL, maxTokens) =>
  (String(baseURL || "").replace(/\/+$/, "") === OPENAI_BASE_URL
    ? { max_completion_tokens: maxTokens }
    : { max_tokens: maxTokens });
