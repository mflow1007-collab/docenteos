/**
 * Piezas 1 y 2: cómo se sube cada tipo de pendiente (src/services/pendientesLocales.js).
 * Todos exigen un usuario con sesión: sin él lanzan, y el pendiente se queda.
 * Las subidas usan ids fijos y merge: repetirlas no duplica.
 */
import { auth, guardarRegistroNota, leerRegistroNotaNube, puedeEscribirLocal } from "../firebase.js";
import { construirPayloadNota } from "../utils/notaRegistro.js";
import { decidirReintentoNota, detalleConflictoNota } from "../utils/conflictoNota.js";
import { conTiempoLimite, errorConflicto, quitarPendiente } from "./pendientesLocales.js";
import { crearEvidencia } from "./evidenciasService.js";
import { guardarEvidenciaFirestore } from "./nucleoPedagogicoService.js";

const exigirSesion = () => {
  if (!auth?.currentUser) throw new Error("sin sesión");
};

/** Tras subir una evidencia de Modo Aula, quitar su marca «pendiente» de la copia de la clase. */
const quitarMarcaPendiente = (ev) => {
  if (!ev?.planId || ev?.diaNum == null || !puedeEscribirLocal()) return;
  const clave = `docenteos_evidencias_${ev.planId}_${ev.diaNum}`;
  try {
    const arr = JSON.parse(localStorage.getItem(clave) || "null");
    if (!Array.isArray(arr) || !arr.some((e) => e?.id === ev.id && e.pendienteSync)) return;
    localStorage.setItem(clave, JSON.stringify(arr.map((e) => (e?.id === ev.id ? { ...e, pendienteSync: false } : e))));
  } catch { /* la copia local es respaldo */ }
};

/** Sube una nota mirando antes la nube (ver src/utils/conflictoNota.js). */
export const subirNotaSinPisar = async (nota, base) => {
  exigirSesion();
  const { notaId } = construirPayloadNota(nota);
  const nube = await leerRegistroNotaNube(nota.cursoId, notaId);
  const decision = decidirReintentoNota(nota, nube, base);
  if (decision === "ya_esta") return { decision };
  if (decision === "conflicto") throw errorConflicto(detalleConflictoNota(nota, nube));
  const r = await guardarRegistroNota(nota);
  if (r?.mode !== "firebase") throw new Error("la nota no llegó a la nube");
  return { decision };
};

/**
 * El docente elige en un conflicto: «nube» deja la de la nube (se quita el pendiente);
 * «local» escribe la de este equipo encima (con tiempo límite) y quita el pendiente.
 */
export const resolverConflictoNota = async (pendiente, eleccion) => {
  exigirSesion();
  if (eleccion === "local") {
    const r = await conTiempoLimite(guardarRegistroNota(pendiente.datos));
    if (r?.mode !== "firebase") throw new Error("la nota no llegó a la nube");
  }
  quitarPendiente(pendiente);
};

export const subidoresPendientes = () => ({
  // Ids fijos: evidenciasPedagogicas/{evidenciaId} y …/estudiantes/{e}/evidencias/{evidenciaId}
  // (firebase.js, prepararEvidenciaEstudiante) — repetir no duplica.
  evidencia: async (datos) => {
    exigirSesion();
    await crearEvidencia(datos);
    quitarMarcaPendiente(datos);
  },
  // PR b: sin pisar una nota más nueva. Si la nube la cambió después de esta edición,
  // no se escribe: lanza «conflicto» y el pendiente queda marcado para que elija el docente.
  nota_indicador: (nota, pendiente = {}) => subirNotaSinPisar(nota, pendiente.base),
  // Id fijo: evidenciasPedagogicas/{evidencia.id} (nucleoPedagogicoService.js, guardarEvidenciaFirestore)
  evidencia_legacy: async (evidencia) => {
    exigirSesion();
    await guardarEvidenciaFirestore(evidencia);
  },
});
