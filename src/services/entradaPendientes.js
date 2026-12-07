/**
 * Pieza 1 al entrar: con los cursos (y, si hace falta, los planes) del usuario
 * leídos de la nube, clasifica lo viejo (D3/D7/D13) y hace un intento de subir lo
 * pendiente del uid actual. Se llama al cargar los cursos y al volver la conexión.
 */
import { obtenerPlanificacionesDetalladas } from "../firebase.js";
import { PREFIJO_CUARENTENA, entradaDeClave } from "../utils/clavesLocales.js";
import { clasificarAlEntrar, leerCuarentena, reintentarPendientes } from "./pendientesLocales.js";
import { subidoresPendientes } from "./subidaPendientes.js";

const leidaDeLaNube = (lectura) => Boolean(lectura) && lectura.success !== false && lectura.mode === "firebase";

/** ¿Hay algo que solo se puede clasificar por plan? Si no, no se leen los planes. */
const hacenFaltaPlanes = (almacen = localStorage) => {
  for (let i = 0; i < almacen.length; i += 1) {
    const k = almacen.key(i);
    if (k && !k.startsWith(PREFIJO_CUARENTENA) && entradaDeClave(k)?.clasificar && entradaDeClave(k)?.dueno === "planId") return true;
  }
  return leerCuarentena({ almacen }).some((r) => r.dueno === "planId");
};

let enCurso = null;

export const prepararPendientesAlEntrar = async ({ uid, lecturaCursos }) => {
  if (!uid) return null;
  if (enCurso) return enCurso;
  enCurso = (async () => {
    let lecturaOk = leidaDeLaNube(lecturaCursos);
    const cursosIds = lecturaOk ? (lecturaCursos.data || []).map((c) => String(c.id)) : [];
    let planesIds = [];
    if (lecturaOk && hacenFaltaPlanes()) {
      const planes = await obtenerPlanificacionesDetalladas().catch(() => null);
      lecturaOk = leidaDeLaNube(planes);
      planesIds = lecturaOk ? (planes.data || []).map((p) => String(p.id)) : [];
    }
    const clasificacion = clasificarAlEntrar({ uid, cursosIds, planesIds, lecturaOk });
    const reintento = await reintentarPendientes(uid, subidoresPendientes());
    return { clasificacion, reintento };
  })();
  try { return await enCurso; } finally { enCurso = null; }
};

/** Al volver la conexión: solo el reintento (la clasificación ya se hizo al entrar). */
export const reintentarAlVolverConexion = (uid) => (uid ? reintentarPendientes(uid, subidoresPendientes()) : null);
