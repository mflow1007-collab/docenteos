import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "firebase/auth";

import { auth, marcarCierreSesion, cierreSesionActivo } from "./firebase";
import { limpiarSesionPlanificacion } from "./services/planificacionSesionCache.js";
import { esClaveDeSesion } from "./utils/clavesLocales.js";
import { reintentarPendientes } from "./services/pendientesLocales.js";
import { subirPendientesSesion } from "./services/pendientesSesion.js";
import { subidoresPendientes } from "./services/subidaPendientes.js";

export const register = (email, pass) =>
  createUserWithEmailAndPassword(auth, email, pass);

export const login = (email, pass) =>
  signInWithEmailAndPassword(auth, email, pass);

/** «Cerrar sesión» no pudo subir algo: no se borró nada y la sesión sigue abierta (D4). */
export class ErrorCierreConPendientes extends Error {
  constructor(fallos) {
    super("Hay datos que no se pudieron subir a la nube.");
    this.name = "ErrorCierreConPendientes";
    this.fallos = fallos;
  }
}

/**
 * Borra las claves de la app (prefijo «docenteos», con o sin guion, y «doe_»).
 * La cuarentena NO se borra (D7): son datos de otra cuenta, con sus 30 días.
 */
export const borrarClavesDeSesion = (almacen = localStorage) => {
  Object.keys(almacen).filter(esClaveDeSesion).forEach((k) => almacen.removeItem(k));
};

/**
 * Pieza 2 del bloqueante: cerrar sesión en dos fases.
 *  1. Con el usuario todavía autenticado, sube lo pendiente: lo de las páginas
 *     abiertas (notas por indicador, el Registro, la clase de Modo Aula si el
 *     docente eligió finalizarla) y los pendientes guardados de la pieza 1.
 *  2. Solo si todo subió: marca el cierre (nada vuelve a escribir en local),
 *     borra las claves y hace signOut.
 * Si algo falla, lanza ErrorCierreConPendientes y NO borra ni sale (D4).
 * `sinGuardar` es la salida explícita «Salir sin guardar»: borra lo pendiente igual.
 * `omitir`: fuentes que el docente decidió no subir (p. ej. «Salir sin guardar la clase»).
 */
export const cerrarSesion = async ({ sinGuardar = false, omitir = [] } = {}) => {
  const uid = auth?.currentUser?.uid || "";
  if (!sinGuardar) {
    const { fallos } = await subirPendientesSesion({ omitir });
    const { fallidos } = uid ? await reintentarPendientes(uid, subidoresPendientes()) : { fallidos: [] };
    const todos = [
      ...fallos,
      ...fallidos.map((p) => ({ fuente: "pendientes", descripciones: [p.descripcion || `${p.tipo} ${p.id}`], error: p.error })),
    ];
    // La misma nota puede estar en la página abierta y en los pendientes guardados: se lista una vez
    const vistas = new Set();
    const unicos = todos
      .map((f) => ({ ...f, descripciones: f.descripciones.filter((d) => !vistas.has(d) && vistas.add(d)) }))
      .filter((f) => f.descripciones.length);
    if (unicos.length) throw new ErrorCierreConPendientes(unicos);
  }

  marcarCierreSesion(true);
  borrarClavesDeSesion();
  limpiarSesionPlanificacion();
  try {
    await signOut(auth);
  } catch (error) {
    marcarCierreSesion(false);
    throw error;
  }
  // Por si algo ya en vuelo escribió al desmontarse la app: un barrido más.
  setTimeout(() => { if (cierreSesionActivo()) borrarClavesDeSesion(); }, 1500);
};
