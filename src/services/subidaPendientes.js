/**
 * Piezas 1 y 2: cómo se sube cada tipo de pendiente (src/services/pendientesLocales.js).
 * Todos exigen un usuario con sesión: sin él lanzan, y el pendiente se queda.
 * Las subidas usan ids fijos y merge: repetirlas no duplica.
 */
import { auth, guardarRegistroNota, puedeEscribirLocal } from "../firebase.js";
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

export const subidoresPendientes = () => ({
  evidencia: async (datos) => {
    exigirSesion();
    await crearEvidencia(datos);
    quitarMarcaPendiente(datos);
  },
  nota_indicador: async (nota) => {
    exigirSesion();
    const r = await guardarRegistroNota(nota);
    if (r?.mode !== "firebase") throw new Error("la nota no llegó a la nube");
  },
  evidencia_legacy: async (evidencia) => {
    exigirSesion();
    await guardarEvidenciaFirestore(evidencia);
  },
});
