/**
 * Estado del perfil del docente al entrar (bloqueante de la beta, decisión D2).
 *
 * Antes, «no existe el documento usuarios/{uid}» y «no se pudo leer» daban lo mismo
 * (perfilCompleto = false) y las dos llevaban a la bienvenida, que crea un curso por
 * grado al enviarse: con un fallo de lectura, un docente con cursos podía duplicarlos.
 * Ahora son tres estados distintos y la bienvenida solo crea cursos si sabe que no hay.
 * PURO.
 *
 * Verificación: scripts/test-perfil-estado.mjs
 */

/** Estados: «cargando» (aún no se sabe), «sin_perfil», «listo» y «error». */
export const ESTADOS_PERFIL = ["cargando", "sin_perfil", "listo", "error"];

/**
 * Sin conexión, Firestore entrega el documento como «inexistente» sacado de la caché
 * (metadata.fromCache), no como un error (medido en el emulador, 2026-12-07). Eso NO
 * es «sin perfil»: se espera la respuesta del servidor y, si no llega en este tiempo,
 * es un error de conexión (pantalla con «Reintentar», nunca la bienvenida).
 */
export const TIEMPO_CONFIRMAR_PERFIL_MS = 8000;
export const MOTIVO_SIN_CONFIRMAR = "sin_confirmar";
export const MOTIVO_SIN_CONEXION = "sin conexión: no se pudo confirmar tu perfil con el servidor";

/**
 * Estado a partir de lo que devolvió el documento usuarios/{uid}.
 * @param {{ exists: () => boolean, data: () => object }|null} snap
 */
export const estadoPerfilDesdeDocumento = (snap) => {
  if (!snap || typeof snap.exists !== "function" || !snap.exists()) {
    // «No existe» según la caché (sin conexión): aún no se sabe; nunca «sin_perfil»
    if (snap?.metadata?.fromCache) return { estado: "cargando", completo: false, motivo: MOTIVO_SIN_CONFIRMAR };
    return { estado: "sin_perfil", completo: false, motivo: "" };
  }
  const datos = snap.data() || {};
  return { estado: "listo", completo: datos.perfilInstitucionalCompleto === true, motivo: "" };
};

/** Estado cuando la lectura del perfil falló (permisos, red, reglas…). */
export const estadoPerfilDesdeError = (error) => ({
  estado: "error",
  completo: false,
  motivo: String(error?.code || error?.message || "error de lectura"),
});

/**
 * Adónde va el router. «error» no es una ruta: es la pantalla de error con
 * «Reintentar». Nunca la bienvenida por un fallo de lectura.
 * @returns {"/login"|"/"|"/bienvenida"|"error"|"cargando"}
 */
export const destinoDelUsuario = ({ user, perfilEstado, perfilCompleto } = {}) => {
  if (user === undefined) return "cargando";
  if (!user) return "/login";
  if (perfilEstado === "cargando" || perfilEstado === undefined) return "cargando";
  if (perfilEstado === "error") return "error";
  if (perfilEstado === "listo" && perfilCompleto) return "/";
  return "/bienvenida";
};

/**
 * Qué cursos crea la bienvenida (uno por grado) según la lectura previa de los
 * cursos del docente. Solo crea si la lectura fue de la nube y no hay ninguno.
 * @param {{ success?: boolean, mode?: string, data?: object[] }|null} lectura  resultado de obtenerCursos()
 * @param {string[]} grados
 * @returns {{ crear: string[], motivo: "" | "ya_tiene_cursos" | "sin_lectura" }}
 */
export const cursosParaAutocrear = (lectura, grados = []) => {
  const leida = Boolean(lectura) && lectura.success !== false && lectura.mode === "firebase";
  if (!leida) return { crear: [], motivo: "sin_lectura" };
  if ((lectura.data || []).length > 0) return { crear: [], motivo: "ya_tiene_cursos" };
  return { crear: [...grados], motivo: "" };
};

/** Aviso de la bienvenida a un docente que ya tiene cursos (no se le crea ninguno). */
export const AVISO_CURSOS_EXISTENTES = "Ya tienes cursos; los nuevos se crean desde Cursos.";

/**
 * Texto que la bienvenida enseña según la lectura de cursos: el aviso si ya tiene
 * cursos, y nada en otro caso (el fallo de lectura se avisa al guardar).
 */
export const avisoBienvenidaCursos = (lectura) =>
  cursosParaAutocrear(lectura).motivo === "ya_tiene_cursos" ? AVISO_CURSOS_EXISTENTES : "";
