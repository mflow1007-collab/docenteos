/**
 * Pieza 2 del bloqueante de la beta: lo que la sesión tiene sin subir.
 *
 * Las páginas registran una «fuente» y «Cerrar sesión» se la pide sin conocer cada
 * página. Una fuente es:
 *   {
 *     describir: () => string[]          // qué tiene sin subir; vacío = nada
 *     subir: () => Promise<void>         // lo sube; si no puede, lanza
 *     decision?: () => null | { titulo, texto, subir: string, omitir: string }
 *                                        // pide al docente elegir antes de salir (Modo Aula)
 *   }
 *
 * PURO salvo las fuentes que registran las páginas.
 * Verificación: scripts/test-pendientes-sesion.mjs
 */
import { conTiempoLimite, TIEMPO_LIMITE_SUBIDA_MS } from "./pendientesLocales.js";

const fuentes = new Map();

/** Registra una fuente; devuelve la función para quitarla (al desmontar). */
export const registrarFuentePendientes = (nombre, fuente) => {
  fuentes.set(nombre, fuente);
  return () => { if (fuentes.get(nombre) === fuente) fuentes.delete(nombre); };
};

const describir = (fuente) => {
  try { return (fuente.describir?.() || []).filter(Boolean); } catch { return []; }
};

/** Lo que hay sin subir, por fuente: [{ fuente, descripcion }]. */
export const describirPendientesSesion = () =>
  [...fuentes].flatMap(([nombre, f]) => describir(f).map((descripcion) => ({ fuente: nombre, descripcion })));

/** Decisiones que el docente tiene que tomar antes de salir: [{ fuente, titulo, texto, subir, omitir }]. */
export const decisionesAntesDeSalir = () =>
  [...fuentes].map(([nombre, f]) => {
    try { const d = f.decision?.(); return d ? { fuente: nombre, ...d } : null; } catch { return null; }
  }).filter(Boolean);

/**
 * Sube lo de cada fuente con algo pendiente (salvo las de `omitir`), con tiempo límite.
 * @returns {Promise<{ fallos: { fuente: string, descripciones: string[], error: string }[] }>}
 */
export const subirPendientesSesion = async ({ omitir = [], tiempoLimiteMs = TIEMPO_LIMITE_SUBIDA_MS } = {}) => {
  const fallos = [];
  for (const [nombre, f] of [...fuentes]) {
    if (omitir.includes(nombre)) continue;
    const descripciones = describir(f);
    if (!descripciones.length) continue;
    try {
      await conTiempoLimite(f.subir(), tiempoLimiteMs);
    } catch (error) {
      fallos.push({ fuente: nombre, descripciones, error: String(error?.message || error) });
    }
  }
  return { fallos };
};

/** Solo para los tests. */
export const _fuentesRegistradas = () => [...fuentes.keys()];
