/**
 * Período en curso para abrir la ficha del estudiante (antes, fijo en P3).
 * Índice 0-3 (P1-P4) según el calendario escolar y el nivel, con la misma regla que Mi
 * Registro (periodoDeFecha: el período es el del próximo corte de Reportes). Si ya pasó
 * el último corte cargado, el último período (P4).
 * PURO. Verificación: scripts/test-fecha-rd.mjs
 */
import { periodoDeFecha } from "../services/informesSeguimiento.js";

export const indicePeriodoActual = (nivel, hoyISO) => {
  const n = periodoDeFecha(nivel || "", hoyISO);
  return n ? n - 1 : 3;
};
