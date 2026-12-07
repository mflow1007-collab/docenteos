/**
 * «Redactar con IA» del informe a la familia (ficha del estudiante) SIN datos del
 * estudiante: su nombre (y el de los compañeros que aparezcan en las anotaciones) va
 * como seudónimo, y los teléfonos, cédulas y correos como «[dato omitido]». La página
 * repone los nombres en el borrador al recibirlo.
 * PURO. Verificación: scripts/test-ia-sin-estudiantes.mjs
 */
import { crearSeudonimos, limpiarTextoParaIA } from "./seudonimosIA.js";

export const construirPeticionInformeFamilia = ({ texto = "", estudiante = {}, companeros = [] } = {}) => {
  const seudonimos = crearSeudonimos([estudiante, ...companeros]);
  const limpio = limpiarTextoParaIA(texto, seudonimos);
  const prompt = [
    "Redacta este informe para la familia, sin añadir datos.",
    "El estudiante va con un seudónimo («Estudiante 1»): úsalo tal cual; el nombre real se pone después.",
    "",
    limpio,
  ].join("\n");
  return { prompt, seudonimos };
};
