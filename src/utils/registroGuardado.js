/**
 * Guardado del Registro de calificaciones en Firestore.
 * Firestore rechaza el documento ENTERO si algún campo vale `undefined`; así el
 * Registro no se guardaba en la nube desde v0.6.0 (resumenEvaluacionesInstrumentos
 * llegaba vacío desde la página). PURO.
 */
import { conTiempoLimite, TIEMPO_LIMITE_SUBIDA_MS } from "../services/pendientesLocales.js";


const esObjetoPlano = (v) => v !== null && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;

/**
 * Quita los `undefined` de los mapas (con merge, lo que había se conserva) y los
 * cambia por null dentro de las listas. No toca Timestamps ni centinelas.
 */
export const sinIndefinidos = (valor) => {
  if (Array.isArray(valor)) return valor.map((v) => (v === undefined ? null : sinIndefinidos(v)));
  if (!esObjetoPlano(valor)) return valor;
  return Object.fromEntries(Object.entries(valor)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => [k, sinIndefinidos(v)]));
};

/**
 * Lo que la página del Registro sube a la nube: todo menos
 * evaluacionesInstrumentos, que solo escribe el puente de Modo Aula/Instrumentos
 * (la página solo lo lee; una copia vieja del navegador no debe pisarlo).
 */
export const payloadRemotoDePagina = ({ evaluacionesInstrumentos: _soloLectura, ...resto } = {}) => resto;

/**
 * Lectura del registro desde la nube para el curso abierto: «cargando», «error»
 * u «ok». Una lectura de OTRO curso cuenta como «cargando» (2026-12-01). PURO.
 */
export const estadoLecturaRegistro = (lectura, cursoId) => {
  if (!lectura || String(lectura.cursoId) !== String(cursoId)) return { estado: "cargando", motivo: "" };
  return { estado: lectura.estado === "ok" || lectura.estado === "error" ? lectura.estado : "cargando", motivo: lectura.motivo || "" };
};

/**
 * ¿Se puede escribir el registro (Firestore o borrador local)? Solo si la lectura
 * de la nube dio «ok». Si no, guardar subiría campos vacíos o un borrador encima
 * de lo que hay en la nube (setDoc con merge sustituye listas y mapas vacíos). PURO.
 */
export const escrituraRegistroPermitida = (lectura, cursoId) => estadoLecturaRegistro(lectura, cursoId).estado === "ok";

/**
 * Botón «Guardar»: desactivado mientras se lee el registro, si la lectura falló o
 * mientras se calcula la C.F. desde los indicadores. PURO.
 */
export const estadoBotonGuardar = ({ lectura, cursoId, estadoCalculo = "listo", guardando = false } = {}) => {
  const { estado } = estadoLecturaRegistro(lectura, cursoId);
  if (guardando) return { desactivado: true, texto: "⏳ Guardando..." };
  if (estado === "cargando") return { desactivado: true, texto: "⏳ Leyendo el registro…" };
  if (estado === "error") return { desactivado: true, texto: "🚫 Sin lectura: no se guarda" };
  if (estadoCalculo === "cargando") return { desactivado: true, texto: "⏳ Calculando notas…" };
  return { desactivado: false, texto: "💾 Guardar" };
};

/**
 * Notas por indicador pendientes que se guardan al desmontar la página (cambio de
 * curso con `key`, salir de Mi Registro). Solo con la lectura del registro «ok»
 * y solo las del curso que se desmonta (capturado al montar), nunca el actual. PURO.
 */
export const notasPendientesParaGuardar = (pendientes = [], { cursoId, lectura, lecturaNotas = "ok" } = {}) =>
  (escrituraRegistroPermitida(lectura, cursoId) && lecturaNotas === "ok"
    ? pendientes.filter((nota) => nota && String(nota.cursoId) === String(cursoId))
    : []);

/**
 * Lectura de las notas por indicador del hilo (aspectos, notas, instrumentos)
 * para el curso abierto: «error» si falló (la misma que estadoCalculoCF marca
 * como error), «ok» si se leyó, «cargando» mientras tanto. PURO.
 */
export const estadoLecturaNotasHilo = ({ cursoId, hiloListo, errorHilo } = {}) => {
  if (errorHilo && String(errorHilo.cursoId) === String(cursoId) && errorHilo.motivo) return "error";
  return cursoId && String(hiloListo) === String(cursoId) ? "ok" : "cargando";
};

/**
 * ¿Se puede escribir una nota por indicador? Solo con la lectura de las notas del
 * hilo «ok» (decisión de César, 2026-12-02). Sin ella, la nota previa de pantalla
 * es la copia local y el documento de la celda (observación, origen, instrumento)
 * podría volver a un valor viejo. La edición se queda en pantalla. PURO.
 */
export const escrituraNotasIndicadorPermitida = (lecturaNotas) => lecturaNotas === "ok";

/**
 * Sube las notas por indicador editadas (temporizador de 900 ms de Mi Registro y
 * «Cerrar sesión»). Sin lectura «ok» de las notas del hilo no llama a `guardar` y las
 * devuelve como bloqueadas: la página las deja en pendientes y en pantalla.
 * Pieza 1 del bloqueante: cada guardado lleva tiempo límite. Sin conexión, setDoc no
 * falla, se queda esperando (R2, paso 3); pasado el límite cuenta como fallo.
 * PURO salvo `guardar`.
 */
export const subirNotasIndicador = async (lote = [], { lecturaNotas, guardar, tiempoLimiteMs = TIEMPO_LIMITE_SUBIDA_MS } = {}) => {
  if (!lote.length) return { escritas: 0, bloqueadas: 0 };
  if (!escrituraNotasIndicadorPermitida(lecturaNotas)) return { escritas: 0, bloqueadas: lote.length };
  await Promise.all(lote.map((nota) => conTiempoLimite(guardar(nota), tiempoLimiteMs)));
  return { escritas: lote.length, bloqueadas: 0 };
};

/**
 * «Aceptar» el cálculo automático de una nota por indicador: la misma condición
 * que el guardado de 900 ms (lectura de notas del hilo «ok», 2026-12-02). Sin
 * ella no llama a `aceptar` y devuelve { aceptado: false }. PURO salvo `aceptar`.
 */
export const aceptarCalculoConLectura = async (args, { lecturaNotas, aceptar } = {}) => {
  if (!escrituraNotasIndicadorPermitida(lecturaNotas)) return { aceptado: false, motivo: "sin_lectura" };
  return { aceptado: true, ...(await aceptar(args)) };
};
