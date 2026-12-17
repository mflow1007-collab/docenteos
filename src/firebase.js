import { initializeApp } from "firebase/app";
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  serverTimestamp,
  query,
  where,
  getDocs,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  runTransaction,
  writeBatch,
  arrayUnion,
  arrayRemove,
  increment,
  onSnapshot,
  documentId,
  limit,
  orderBy,
  Timestamp,
} from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { esUsuarioDocenteOS } from "./utils/permisos.js";
import { claveCupoGrado, calcularDesbloqueo, evaluarCupo, parcheDescuentoCredito } from "./utils/cupoGrado.js";
import { COMP_CODIGOS, resolverCI, resolverPI } from "./constants/registroCodigos.js";
import { aplicarNotaEnCelda } from "./services/hiloPedagogico.js";
import { verificarTamanoDocumento, fusionarComoFirestore, quitarDuplicadosUnidad, rellenarDuplicadosUnidad } from "./utils/tamanoDocumento.js";
import { payloadRemotoDePagina, sinIndefinidos } from "./utils/registroGuardado.js";
import { aplicarHorariosACursos } from "./utils/horarioSemanal.js";
import { aplicarListaACurso } from "./utils/horaExtra.js";
import { construirPayloadNota } from "./utils/notaRegistro.js";

// import.meta.env solo existe bajo Vite; en Node (tests) queda {} y
// isFirebaseConfigured=false — mismo comportamiento que sin credenciales.
const ENV = (typeof import.meta !== "undefined" && import.meta.env) || {};

const firebaseConfig = {
  apiKey: ENV.VITE_FIREBASE_API_KEY,
  authDomain: ENV.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: ENV.VITE_FIREBASE_PROJECT_ID,
  storageBucket: ENV.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: ENV.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: ENV.VITE_FIREBASE_APP_ID,
};

const isFirebaseConfigured =
  Boolean(firebaseConfig.apiKey) &&
  Boolean(firebaseConfig.authDomain) &&
  Boolean(firebaseConfig.projectId) &&
  Boolean(firebaseConfig.appId) &&
  !String(firebaseConfig.apiKey).toLowerCase().includes("your_") &&
  !String(firebaseConfig.apiKey).toLowerCase().includes("replace");

let db = null;
let auth = null;
let storage = null;

if (isFirebaseConfigured) {
  const app = initializeApp(firebaseConfig);

  // App Check (anti-bots/abuso): protege el backend de peticiones que no vienen
  // de tu app real. Se activa SOLO si definiste la clave de sitio de reCAPTCHA
  // en VITE_RECAPTCHA_SITE_KEY. Si no, la app funciona igual (sin protección).
  // Requiere, en consola: Firebase → App Check → registrar la app con reCAPTCHA
  // v3 (o Enterprise) y pegar aquí la clave de sitio. Ver docs/SEGURIDAD.md.
  const recaptchaKey = ENV.VITE_RECAPTCHA_SITE_KEY;
  if (recaptchaKey && !String(recaptchaKey).toLowerCase().includes("your_")) {
    // Import dinámico: no cargar el SDK de App Check si no se usa.
    import("firebase/app-check").then(({ initializeAppCheck, ReCaptchaV3Provider }) => {
      try {
        if (ENV.DEV && ENV.VITE_APPCHECK_DEBUG_TOKEN) {
           
          self.FIREBASE_APPCHECK_DEBUG_TOKEN = ENV.VITE_APPCHECK_DEBUG_TOKEN;
        }
        initializeAppCheck(app, {
          provider: new ReCaptchaV3Provider(recaptchaKey),
          isTokenAutoRefreshEnabled: true,
        });
      } catch (e) {
        console.warn("[DocenteOS] App Check no se pudo inicializar:", e?.message);
      }
    }).catch((e) => console.warn("[DocenteOS] App Check no disponible:", e?.message));
  }

  db = getFirestore(app);
  auth = getAuth(app);
  storage = getStorage(app);
} else {
  console.warn("[DocenteOS] Firebase no configurado. Variables recibidas:", {
    apiKey:            Boolean(firebaseConfig.apiKey),
    authDomain:        Boolean(firebaseConfig.authDomain),
    projectId:         Boolean(firebaseConfig.projectId),
    storageBucket:     Boolean(firebaseConfig.storageBucket),
    messagingSenderId: Boolean(firebaseConfig.messagingSenderId),
    appId:             Boolean(firebaseConfig.appId),
  });
}

export { db, auth, storage };

export const subirImagenPlanificacion = async (uid, archivo) => {
  if (!storage || !uid || !archivo) return null;
  const ext = archivo.name.split(".").pop() || "jpg";
  const path = `planificaciones/${uid}/${Date.now()}_${archivo.name.replace(/[^a-z0-9._-]/gi, "_")}`;
  const ref = storageRef(storage, path);
  await uploadBytes(ref, archivo);
  return await getDownloadURL(ref);
};

const buildMetaBase = (uid) => ({
  ownerUid: uid,
  createdBy: uid,
});

const getCurrentUserOrThrow = () => {
  if (!isFirebaseConfigured || !auth || !db) {
    throw new Error("Firebase no configurado");
  }
  const user = auth.currentUser;
  if (!user) throw new Error("Usuario no autenticado");
  return user;
};

const HORARIOS_KEY = "docenteos_horarios_cursos";
const PLANIFICACIONES_KEY = "docenteos_planificaciones_guardadas";

const obtenerHorariosLocales = () => {
  try {
    const guardado = localStorage.getItem(HORARIOS_KEY);
    return guardado ? JSON.parse(guardado) : {};
  } catch {
    return {};
  }
};

const guardarHorariosLocales = (horarios) => {
  localStorage.setItem(HORARIOS_KEY, JSON.stringify(horarios));
};

const obtenerPlanificacionesLocales = () => {
  try {
    const guardado = localStorage.getItem(PLANIFICACIONES_KEY);
    return guardado ? JSON.parse(guardado) : [];
  } catch {
    return [];
  }
};

const guardarPlanificacionesLocales = (planificaciones) => {
  localStorage.setItem(PLANIFICACIONES_KEY, JSON.stringify(planificaciones));
};

const eliminarPlanificacionesLocalesPorUsuario = (userId) => {
  const existentes = obtenerPlanificacionesLocales();
  const filtradas = existentes.filter((item) => item.usuario !== userId);
  const eliminadas = existentes.length - filtradas.length;
  guardarPlanificacionesLocales(filtradas);
  return eliminadas;
};

export const guardarHorarioCurso = async ({ cursoId, horario }) => {
  if (!cursoId) throw new Error("cursoId es obligatorio");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const ref = doc(db, "horariosCursos", `${user.uid}_${cursoId}`);
      await setDoc(ref, {
        cursoId,
        usuario: user.uid,
        horario,
        ...buildMetaBase(user.uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }

    const locales = obtenerHorariosLocales();
    locales[cursoId] = horario;
    guardarHorariosLocales(locales);
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar horario:", error);
    throw error;
  }
};

export const obtenerHorarioCurso = async (cursoId) => {
  if (!cursoId) throw new Error("cursoId es obligatorio");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const ref = doc(db, "horariosCursos", `${user.uid}_${cursoId}`);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        return snap.data()?.horario || null;
      }
    }

    const locales = obtenerHorariosLocales();
    return locales[cursoId] || null;
  } catch (error) {
    console.error("Error al obtener horario:", error);
    throw error;
  }
};

export const guardarPlanificacionDetallada = async (planificacion, opciones = {}) => {
  if (!planificacion) throw new Error("La planificación es obligatoria");

  const createdAt = new Date().toISOString();
  const meta = planificacion.metadatos || {};
  const curso = [meta.grado, meta.seccion].filter(Boolean).join(" ").trim() || meta.curso || "Curso no definido";
  const area = meta.area || planificacion?.datosGenerales?.area || "Área no definida";
  // Hilo pedagógico (Fase 1): capa curricular normalizada a nivel de documento
  // para poder consultar por cursoId/estado sin cargar el contenido completo.
  const camposHilo = {};
  if (opciones.capaCurricular) camposHilo.capaCurricular = opciones.capaCurricular;
  if (opciones.cursoId) camposHilo.cursoId = String(opciones.cursoId);

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const datosDoc = {
        tipo: meta.tipoPlanificacion || "Planificación Semanal",
        curso,
        area,
        periodo: meta.periodo || "Período no definido",
        tema: meta.tema || meta.titulo || "Tema no definido",
        competencia: meta.competenciaSeleccionada || "Competencia no definida",
        // Sin las copias repetidas de la unidad; se rellenan al leer.
        contenido: quitarDuplicadosUnidad(planificacion),
        ...camposHilo,
        usuario: user.uid,
        usuarioEmail: user.email,
        ...buildMetaBase(user.uid),
        fecha: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      // A4: medir el documento completo antes de escribir; si no cabe, error
      // visible y nada se pierde (la unidad sigue en pantalla y en sesión).
      verificarTamanoDocumento(datosDoc);
      const docRef = await addDoc(collection(db, "planificaciones"), datosDoc);

      return { success: true, mode: "firebase", id: docRef.id };
    }

    const userId = auth?.currentUser?.uid || "local-anon";
    const existentes = obtenerPlanificacionesLocales();
    const nuevoRegistro = {
      id: `local_${Date.now()}`,
      usuario: userId,
      usuarioEmail: auth?.currentUser?.email || "local@offline",
      curso,
      area,
      periodo: meta.periodo || "Período no definido",
      tema: meta.tema || "Tema no definido",
      competencia: meta.competenciaSeleccionada || "Competencia no definida",
      contenido: planificacion,
      ...camposHilo,
      createdAt,
    };

    guardarPlanificacionesLocales([nuevoRegistro, ...existentes]);
    return { success: true, mode: "local", id: nuevoRegistro.id };
  } catch (error) {
    console.error("Error al guardar planificación detallada:", error);
    throw error;
  }
};

export const obtenerPlanificacionesDetalladas = async () => {
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const q = query(
        collection(db, "planificaciones"),
        where("usuario", "==", user.uid),
        limit(200)
      );
      const querySnapshot = await getDocs(q);
      const planificaciones = [];

      querySnapshot.forEach((registro) => {
        const datos = registro.data();
        planificaciones.push({
          id: registro.id,
          ...datos,
          ...(datos.contenido ? { contenido: rellenarDuplicadosUnidad(datos.contenido) } : {}),
        });
      });

      const toMs = (ts) => ts?.toMillis?.() ?? new Date(ts || 0).getTime();
      planificaciones.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

      return { success: true, mode: "firebase", data: planificaciones };
    }

    const userId = auth?.currentUser?.uid || "local-anon";
    const planificacionesLocales = obtenerPlanificacionesLocales().filter(
      (item) => item.usuario === userId
    );

    return { success: true, mode: "local", data: planificacionesLocales };
  } catch (error) {
    console.error("Error al obtener planificaciones detalladas:", error);
    throw error;
  }
};

export const actualizarPlanificacionDetallada = async (planificacionId, patch = {}) => {
  if (!planificacionId) throw new Error("El id de planificación es obligatorio");
  if (!patch || typeof patch !== "object") throw new Error("Los datos de actualización son obligatorios");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser && !String(planificacionId).startsWith("local_")) {
      const user = auth.currentUser;
      const ref = doc(db, "planificaciones", String(planificacionId));
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error("La planificación no existe");
      if (snap.data()?.usuario !== user.uid) {
        throw new Error("No tienes permiso para modificar esta planificación");
      }
      const parche = {
        ...patch,
        ...(patch.contenido ? { contenido: quitarDuplicadosUnidad(patch.contenido) } : {}),
        updatedAt: serverTimestamp(),
      };
      // A4: con merge, el documento final = lo existente fusionado con el parche.
      verificarTamanoDocumento(fusionarComoFirestore(snap.data(), parche), {
        que: "La planificación actualizada",
        idDocumento: String(planificacionId),
      });
      await setDoc(ref, parche, { merge: true });
      return { success: true, mode: "firebase", id: planificacionId };
    }

    const userId = auth?.currentUser?.uid || "local-anon";
    const existentes = obtenerPlanificacionesLocales();
    let actualizado = false;
    const siguientes = existentes.map((item) => {
      if (String(item.id) !== String(planificacionId) || item.usuario !== userId) return item;
      actualizado = true;
      return {
        ...item,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
    });
    if (!actualizado) throw new Error("La planificación local no existe");
    guardarPlanificacionesLocales(siguientes);
    return { success: true, mode: "local", id: planificacionId };
  } catch (error) {
    console.error("Error al actualizar planificación detallada:", error);
    throw error;
  }
};

export const eliminarPlanificacionDetallada = async (planificacionId) => {
  if (!planificacionId) throw new Error("El id de planificación es obligatorio");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const ref = doc(db, "planificaciones", String(planificacionId));
      const snap = await getDoc(ref);
      if (!snap.exists()) return { success: true, mode: "firebase", id: planificacionId };
      if (snap.data()?.usuario !== user.uid) {
        throw new Error("No tienes permiso para eliminar esta planificación");
      }
      await deleteDoc(ref);
      return { success: true, mode: "firebase", id: planificacionId };
    }

    const userId = auth?.currentUser?.uid || "local-anon";
    const existentes = obtenerPlanificacionesLocales();
    const filtradas = existentes.filter(
      (item) => !(String(item.id) === String(planificacionId) && item.usuario === userId)
    );

    guardarPlanificacionesLocales(filtradas);
    return { success: true, mode: "local", id: planificacionId };
  } catch (error) {
    console.error("Error al eliminar planificación detallada:", error);
    throw error;
  }
};

// ─── Registro de Calificaciones (Secundaria) ────────────────────────────────

const REGISTRO_KEY = "docenteos_registros_calificaciones";
const REGISTRO_DRAFT_PREFIX = "docenteos_registro_borrador_v1";

const obtenerRegistrosLocales = () => {
  try {
    const guardado = localStorage.getItem(REGISTRO_KEY);
    return guardado ? JSON.parse(guardado) : {};
  } catch {
    return {};
  }
};

const obtenerRegistroDraftLocal = (cursoId) => {
  try {
    const guardado = localStorage.getItem(`${REGISTRO_DRAFT_PREFIX}:${cursoId}`);
    return guardado ? JSON.parse(guardado) : null;
  } catch {
    return null;
  }
};

const fechaRegistroMs = (registro) => {
  const valor = registro?.updatedAt || registro?.actualizadoEn || registro?.createdAt;
  if (!valor) return 0;
  if (typeof valor.toDate === "function") return valor.toDate().getTime();
  const fecha = Date.parse(valor);
  return Number.isNaN(fecha) ? 0 : fecha;
};

const registroMasReciente = (...registros) =>
  registros
    .filter(Boolean)
    .sort((a, b) => fechaRegistroMs(b) - fechaRegistroMs(a))[0] || null;

const guardarRegistrosLocales = (registros) => {
  localStorage.setItem(REGISTRO_KEY, JSON.stringify(registros));
};

const guardarRegistroLocal = (cursoId, payload) => {
  const locales = obtenerRegistrosLocales();
  locales[cursoId] = payload;
  guardarRegistrosLocales(locales);
};

const serializarAsistenciaFirestore = (asistencia = []) =>
  asistencia.map((estudiante) => ({
    ...estudiante,
    meses: Object.fromEntries(
      Object.entries(estudiante.meses || {}).map(([mes, semanas]) => [
        mes,
        Object.fromEntries(
          (semanas || []).map((dias, semanaIdx) => [
            `semana_${semanaIdx}`,
            Object.fromEntries((dias || []).map((valor, diaIdx) => [`dia_${diaIdx}`, valor])),
          ])
        ),
      ])
    ),
  }));

const normalizarMesAsistencia = (mes) => {
  if (Array.isArray(mes)) return mes;
  if (!mes || typeof mes !== "object") return [];

  return Object.entries(mes)
    .sort(([a], [b]) => Number(a.replace("semana_", "")) - Number(b.replace("semana_", "")))
    .map(([, dias]) => {
      if (Array.isArray(dias)) return dias;
      return Object.entries(dias || {})
        .sort(([a], [b]) => Number(a.replace("dia_", "")) - Number(b.replace("dia_", "")))
        .map(([, valor]) => valor);
    });
};

const normalizarRegistroCalificaciones = (registro) => {
  if (!registro) return null;
  return {
    ...registro,
    asistencia: (registro.asistencia || []).map((estudiante) => ({
      ...estudiante,
      meses: Object.fromEntries(
        Object.entries(estudiante.meses || {}).map(([mes, valor]) => [mes, normalizarMesAsistencia(valor)])
      ),
    })),
  };
};

export const guardarRegistroCalificaciones = async ({
  cursoId,
  area,
  grado,
  seccion,
  anioEscolar,
  nivel = "secundaria",
  notasEstudiantes,
  asistencia,
  observaciones,
  evaluacionesInstrumentos,
  resumenEvaluacionesInstrumentos,
  desdePagina = false, // la página del Registro no sube evaluacionesInstrumentos (solo las lee)
}) => {
  if (!cursoId) throw new Error("cursoId es obligatorio");

  const updatedAt = new Date().toISOString();
  const payload = {
    cursoId,
    area,
    grado,
    seccion,
    anioEscolar,
    nivel,
    notasEstudiantes,
    asistencia,
    observaciones,
    evaluacionesInstrumentos,
    resumenEvaluacionesInstrumentos,
    updatedAt,
  };
  // Sin `undefined` (Firestore rechazaría todo el documento)
  const payloadFirestore = sinIndefinidos({
    ...(desdePagina ? payloadRemotoDePagina(payload) : payload),
    asistencia: serializarAsistenciaFirestore(asistencia || []),
  });

  try {
    guardarRegistroLocal(cursoId, payload);

    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const idDocumento = `${user.uid}_${cursoId}`;
      const ref = doc(db, "registrosCalificaciones", idDocumento);
      const datos = {
        ...payloadFirestore,
        usuario: user.uid,
        usuarioEmail: user.email,
        ...buildMetaBase(user.uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      };
      // A4: con merge, el documento final = lo existente fusionado con lo nuevo
      const previo = await getDoc(ref);
      verificarTamanoDocumento(fusionarComoFirestore(previo.exists() ? previo.data() : {}, datos), {
        que: "El Registro de calificaciones",
        coleccion: "registrosCalificaciones",
        idDocumento,
      });
      await setDoc(ref, datos, { merge: true });
      return { success: true, mode: "firebase" };
    }

    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar registro de calificaciones:", error);
    throw error;
  }
};

export const obtenerRegistroCalificaciones = async (cursoId) => {
  if (!cursoId) throw new Error("cursoId es obligatorio");

  try {
    const locales = obtenerRegistrosLocales();
    const local = normalizarRegistroCalificaciones(locales[cursoId] || null);
    const draft = normalizarRegistroCalificaciones(obtenerRegistroDraftLocal(cursoId));

    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const ref = doc(db, "registrosCalificaciones", `${user.uid}_${cursoId}`);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        return {
          success: true,
          mode: "firebase",
          data: registroMasReciente(normalizarRegistroCalificaciones(snap.data()), local, draft),
        };
      }
      return { success: true, mode: "local", data: registroMasReciente(local, draft) };
    }

    return { success: true, mode: "local", data: registroMasReciente(local, draft) };
  } catch (error) {
    console.error("Error al obtener registro de calificaciones:", error);
    throw error;
  }
};

export const eliminarTodasPlanificacionesDetalladas = async (alcance = "source") => {
  const userId = auth?.currentUser?.uid || "local-anon";
  const puedeFirebase = Boolean(isFirebaseConfigured && auth && db && auth.currentUser);

  const hacerFirebase = alcance === "firebase" || alcance === "all" || (alcance === "source" && puedeFirebase);
  const hacerLocal = alcance === "local" || alcance === "all" || (alcance === "source" && !puedeFirebase);

  let eliminadasFirebase = 0;
  let eliminadasLocal = 0;

  try {
    if (hacerFirebase) {
      if (!puedeFirebase) {
        throw new Error("No hay sesión activa en Firebase para borrar historial remoto");
      }

      const q = query(
        collection(db, "planificaciones"),
        where("usuario", "==", auth.currentUser.uid)
      );
      const querySnapshot = await getDocs(q);

      const tareas = [];
      querySnapshot.forEach((registro) => {
        tareas.push(deleteDoc(doc(db, "planificaciones", registro.id)));
      });

      await Promise.all(tareas);
      eliminadasFirebase = tareas.length;
    }

    if (hacerLocal) {
      eliminadasLocal = eliminarPlanificacionesLocalesPorUsuario(userId);
    }

    return {
      success: true,
      mode: alcance,
      eliminadasFirebase,
      eliminadasLocal,
      eliminadasTotales: eliminadasFirebase + eliminadasLocal,
    };
  } catch (error) {
    console.error("Error al eliminar todas las planificaciones:", error);
    throw error;
  }
};

// ─── Cursos por usuario ──────────────────────────────────────────────────────

const CURSOS_KEY = "docenteos_cursos_v2";

const obtenerCursosLocales = () => {
  try {
    const g = localStorage.getItem(CURSOS_KEY);
    return g ? JSON.parse(g) : [];
  } catch { return []; }
};

const guardarCursosLocales = (cursos) => {
  try { localStorage.setItem(CURSOS_KEY, JSON.stringify(cursos)); }
  catch { /* fallback silencioso para storage no disponible */ }
};

export const guardarCurso = async (curso) => {
  if (!curso?.id) throw new Error("El curso requiere un id");
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "cursos", String(curso.id));
      await setDoc(ref, {
        ...curso,
        uid,
        ...buildMetaBase(uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }
    const locales = obtenerCursosLocales();
    const idx = locales.findIndex((c) => c.id === curso.id);
    if (idx >= 0) locales[idx] = { ...curso, fechaActualizacion: new Date().toISOString() };
    else locales.unshift({ ...curso, fechaActualizacion: new Date().toISOString() });
    guardarCursosLocales(locales);
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar curso:", error);
    throw error;
  }
};

/**
 * Horario por selección: guarda SOLO `horarioSemanal` de cada curso, todos a la
 * vez o ninguno (mover una hora de un curso a otro toca dos). Usa update: si un
 * curso no existe en Firestore falla con error visible en vez de crear uno a medias.
 */
export const guardarHorariosSemanales = async (lista = []) => {
  if (!lista.length) return { success: true };
  if (isFirebaseConfigured && auth && db && auth.currentUser) {
    const uid = auth.currentUser.uid;
    const lote = writeBatch(db);
    lista.forEach(({ cursoId, horarioSemanal }) => {
      lote.update(doc(db, "usuarios", uid, "cursos", String(cursoId)), { horarioSemanal, updatedAt: serverTimestamp() });
    });
    await lote.commit();
    return { success: true, mode: "firebase" };
  }
  guardarCursosLocales(aplicarHorariosACursos(obtenerCursosLocales(), lista));
  return { success: true, mode: "local" };
};

/**
 * Pone o quita un registro de `horasExtra` o `clasesDadas` del curso sin tocar
 * nada más. Lanza el error: quien llama lo muestra.
 */
export const cambiarListaCurso = async (cursoId, campo, { agregar, quitar } = {}) => {
  if (!["horasExtra", "clasesDadas"].includes(campo)) throw new Error(`Lista de curso no válida: ${campo}`);
  if (isFirebaseConfigured && auth && db && auth.currentUser) {
    await updateDoc(doc(db, "usuarios", auth.currentUser.uid, "cursos", String(cursoId)), {
      [campo]: quitar ? arrayRemove(quitar) : arrayUnion(agregar),
      updatedAt: serverTimestamp(),
    });
    return { success: true, mode: "firebase" };
  }
  guardarCursosLocales(aplicarListaACurso(obtenerCursosLocales(), cursoId, campo, { agregar, quitar }));
  return { success: true, mode: "local" };
};

export const obtenerCursos = async () => {
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const snap = await getDocs(query(collection(db, "usuarios", uid, "cursos"), limit(200)));
      const cursos = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      return { success: true, mode: "firebase", data: cursos };
    }
    return { success: true, mode: "local", data: obtenerCursosLocales() };
  } catch (error) {
    console.error("Error al obtener cursos:", error);
    return { success: false, mode: "local", data: obtenerCursosLocales() };
  }
};

export const eliminarCurso = async (cursoId) => {
  if (!cursoId) throw new Error("cursoId es obligatorio");
  const idStr = String(cursoId);
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;

      // Paso 1: eliminar docs de colecciones raíz con clave conocida (en paralelo)
      await Promise.all([
        deleteDoc(doc(db, "usuarios", uid, "cursos", idStr)),
        deleteDoc(doc(db, "horariosCursos", `${uid}_${idStr}`)).catch(() => {}),
        deleteDoc(doc(db, "registrosCalificaciones", `${uid}_${idStr}`)).catch(() => {}),
      ]);

      // Paso 2: query de subcollections que apuntan a este curso
      const [instrSnap, estSnap, expSnap] = await Promise.all([
        getDocs(query(
          collection(db, "usuarios", uid, "instrumentos"),
          where("cursoId", "==", idStr)
        )).catch(() => ({ docs: [] })),
        getDocs(query(
          collection(db, "usuarios", uid, "estudiantes"),
          where("cursoId", "==", idStr)
        )).catch(() => ({ docs: [] })),
        getDocs(query(
          collection(db, "usuarios", uid, "expedientesEstudiantes"),
          where("cursoId", "==", idStr)
        )).catch(() => ({ docs: [] })),
      ]);

      // Paso 3: borrar todos los docs encontrados en paralelo
      await Promise.all([
        ...instrSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})),
        ...estSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})),
        ...expSnap.docs.map(d => deleteDoc(d.ref).catch(() => {})),
      ]);

      return { success: true, mode: "firebase" };
    }
    guardarCursosLocales(obtenerCursosLocales().filter((c) => c.id !== cursoId));
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al eliminar curso:", error);
    throw error;
  }
};

// ─── Instrumentos por usuario ────────────────────────────────────────────────

const INSTRUMENTOS_KEY = "docenteos_instrumentos_v2";

const obtenerInstrumentosLocales = () => {
  try {
    const v2 = localStorage.getItem(INSTRUMENTOS_KEY);
    if (v2) return JSON.parse(v2);
    const v1 = localStorage.getItem("docenteos_instrumentos_v1");
    return v1 ? JSON.parse(v1) : [];
  } catch { return []; }
};

export const guardarInstrumentoFirestore = async (instrumento) => {
  if (!instrumento?.id) throw new Error("El instrumento requiere un id");
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "instrumentos", String(instrumento.id));
      await setDoc(ref, {
        ...instrumento,
        uid,
        ...buildMetaBase(uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }
    const locales = obtenerInstrumentosLocales();
    const idx = locales.findIndex((i) => i.id === instrumento.id);
    if (idx >= 0) locales[idx] = instrumento;
    else locales.unshift(instrumento);
    localStorage.setItem(INSTRUMENTOS_KEY, JSON.stringify(locales));
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar instrumento:", error);
    throw error;
  }
};

export const obtenerInstrumentosFirestore = async () => {
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const snap = await getDocs(query(collection(db, "usuarios", uid, "instrumentos"), limit(500)));
      const instrumentos = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      return { success: true, mode: "firebase", data: instrumentos };
    }
    return { success: true, mode: "local", data: obtenerInstrumentosLocales() };
  } catch (error) {
    console.error("Error al obtener instrumentos:", error);
    return { success: false, mode: "local", data: obtenerInstrumentosLocales() };
  }
};

export const eliminarInstrumentoFirestore = async (id) => {
  if (!id) throw new Error("id es obligatorio");
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      await deleteDoc(doc(db, "usuarios", uid, "instrumentos", String(id)));
      return { success: true, mode: "firebase" };
    }
    const locales = obtenerInstrumentosLocales().filter((i) => i.id !== id);
    localStorage.setItem(INSTRUMENTOS_KEY, JSON.stringify(locales));
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al eliminar instrumento:", error);
    throw error;
  }
};

// ─── Aspectos, notas y evidencias del Registro por curso ─────────────────────

const REGISTRO_ASPECTOS_PREFIX = "docenteos_registro_aspectos_v1";
const REGISTRO_NOTAS_PREFIX = "docenteos_registro_notas_v1";
const EVIDENCIAS_CURSO_PREFIX = "docenteos_evidencias_curso_v1";

const normalizarTextoClave = (texto = "") =>
  String(texto || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

// ─── Pieza 2 del bloqueante: nada se escribe en local después de «Cerrar sesión» ──
// cerrarSesion lo marca justo antes de borrar las claves; AuthContext lo quita al
// entrar un usuario. Sin Firebase configurado (modo local) se escribe como antes.
let cierreSesionEnCurso = false;
export const marcarCierreSesion = (valor) => { cierreSesionEnCurso = Boolean(valor); };
export const cierreSesionActivo = () => cierreSesionEnCurso;
export const puedeEscribirLocal = () =>
  !cierreSesionEnCurso && (!isFirebaseConfigured || Boolean(auth?.currentUser));

const leerMapaLocal = (clave) => {
  try {
    return JSON.parse(localStorage.getItem(clave) || "{}");
  } catch {
    return {};
  }
};

const guardarMapaLocal = (clave, mapa) => {
  // Pieza 2: después de «Cerrar sesión» (o sin usuario) no se escribe nada en local
  if (!puedeEscribirLocal()) return;
  try {
    localStorage.setItem(clave, JSON.stringify(mapa));
  } catch {
    // localStorage es respaldo, no debe bloquear la app.
  }
};

const registroAspectosKey = (cursoId) => `${REGISTRO_ASPECTOS_PREFIX}:${cursoId}`;
const registroNotasKey = (cursoId) => `${REGISTRO_NOTAS_PREFIX}:${cursoId}`;
const evidenciasCursoKey = (cursoId) => `${EVIDENCIAS_CURSO_PREFIX}:${cursoId}`;

export const crearAspectoIdDesdeInstrumento = (instrumento = {}) =>
  String(instrumento.aspectoId || instrumento.instrumentoId || instrumento.id || normalizarTextoClave(instrumento.nombre || instrumento.tipo || Date.now()));

export const guardarRegistroAspecto = async (aspecto) => {
  if (!aspecto?.cursoId) throw new Error("cursoId es obligatorio");
  const aspectoId = String(aspecto.aspectoId || aspecto.id || normalizarTextoClave(aspecto.nombre || Date.now()));
  const ahora = new Date().toISOString();
  const payload = {
    ...aspecto,
    aspectoId,
    id: aspectoId,
    estado: aspecto.estado || "activo",
    origen: aspecto.origen || "manual",
    editable: aspecto.editable ?? true,
    modificadoManual: Boolean(aspecto.modificadoManual),
    fechaCreacion: aspecto.fechaCreacion || ahora,
    fechaActualizacion: ahora,
  };

  const localKey = registroAspectosKey(payload.cursoId);
  const locales = leerMapaLocal(localKey);
  guardarMapaLocal(localKey, { ...locales, [aspectoId]: payload });

  if (isFirebaseConfigured && auth && db && auth.currentUser) {
    const uid = auth.currentUser.uid;
    const ref = doc(db, "usuarios", uid, "cursos", String(payload.cursoId), "registroAspectos", aspectoId);
    await setDoc(
      ref,
      {
        ...payload,
        uid,
        actualizadoEn: serverTimestamp(),
      },
      { merge: true }
    );
    return { success: true, mode: "firebase", data: payload };
  }

  return { success: true, mode: "local", data: payload };
};

export const guardarRegistroAspectoDesdeInstrumento = async (instrumento) => {
  const cursoId = instrumento?.cursoId || instrumento?.vinculacion?.cursoId;
  if (!cursoId) throw new Error("cursoId es obligatorio");
  const aspectoId = crearAspectoIdDesdeInstrumento(instrumento);
  return guardarRegistroAspecto({
    aspectoId,
    cursoId,
    planificacionId: instrumento.planificacionId || instrumento.vinculacion?.planificacionId || "",
    instrumentoId: instrumento.id || instrumento.instrumentoId || aspectoId,
    nombre: instrumento.nombre || instrumento.tipo || "Instrumento",
    tipoInstrumento: instrumento.tipo || "",
    puntajeMaximo: Number(instrumento.puntajeMaximo || instrumento.valorMaximo) || 100,
    pesoPorcentaje: instrumento.pesoPorcentaje || null,
    origen: "instrumento",
    indicadores: instrumento.indicadores || instrumento.vinculacion?.indicadoresLogro || [instrumento.indicador].filter(Boolean),
    estado: instrumento.estado === "Inactivo" ? "inactivo" : "activo",
    editable: true,
    modificadoManual: false,
    orden: Number(instrumento.orden) || 0,
    competencia: instrumento.competencia || instrumento.vinculacion?.competenciaEspecifica || "",
    periodo: instrumento.periodo || instrumento.vinculacion?.periodo || "",
  });
};

export const obtenerRegistroAspectos = async (cursoId) => {
  if (!cursoId) return { success: true, mode: "local", data: [] };
  const locales = Object.values(leerMapaLocal(registroAspectosKey(cursoId)));
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const snap = await getDocs(collection(db, "usuarios", uid, "cursos", String(cursoId), "registroAspectos"));
      const data = snap.docs.map((d) => ({ ...d.data(), id: d.id, aspectoId: d.id }));
      return { success: true, mode: "firebase", data: data.length ? data : locales };
    }
    return { success: true, mode: "local", data: locales };
  } catch (error) {
    console.error("Error al obtener aspectos del registro:", error);
    return { success: false, mode: "local", data: locales };
  }
};

/** E2e: guarda solo la copia local de una nota (payload ya construido). */
export const guardarRegistroNotaLocal = (payload) => {
  const localKey = registroNotasKey(payload.cursoId);
  guardarMapaLocal(localKey, { ...leerMapaLocal(localKey), [payload.notaId]: payload });
};

export const guardarRegistroNota = async (nota) => {
  if (!nota?.cursoId) throw new Error("cursoId es obligatorio");
  if (!nota?.estudianteId) throw new Error("estudianteId es obligatorio");
  if (!nota?.aspectoId) throw new Error("aspectoId es obligatorio");
  // E2e: mismo cálculo que antes, en src/utils/notaRegistro.js (lo usa también la ruta de instrumentos)
  const payload = construirPayloadNota(nota);
  const { notaId } = payload;

  guardarRegistroNotaLocal(payload);

  if (isFirebaseConfigured && auth && db && auth.currentUser) {
    const uid = auth.currentUser.uid;
    const ref = doc(db, "usuarios", uid, "cursos", String(payload.cursoId), "registroNotas", notaId);
    await setDoc(
      ref,
      {
        ...payload,
        uid,
        actualizadoPor: uid,
        actualizadoEn: serverTimestamp(),
      },
      { merge: true }
    );
    return { success: true, mode: "firebase", data: payload };
  }

  return { success: true, mode: "local", data: payload };
};

/**
 * Lee una nota por indicador en la nube (PR b: antes de reintentar una nota pendiente,
 * saber si la nube tiene una más nueva). null si no existe. Lanza si no se puede leer.
 */
export const leerRegistroNotaNube = async (cursoId, notaId) => {
  if (!(isFirebaseConfigured && auth && db && auth.currentUser)) throw new Error("sin sesión");
  const snap = await getDoc(doc(db, "usuarios", auth.currentUser.uid, "cursos", String(cursoId), "registroNotas", String(notaId)));
  return snap.exists() ? snap.data() : null;
};

export const obtenerRegistroNotas = async (cursoId) => {
  if (!cursoId) return { success: true, mode: "local", data: [] };
  const locales = Object.values(leerMapaLocal(registroNotasKey(cursoId)));
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const snap = await getDocs(collection(db, "usuarios", uid, "cursos", String(cursoId), "registroNotas"));
      const data = snap.docs.map((d) => ({ ...d.data(), id: d.id, notaId: d.id }));
      return { success: true, mode: "firebase", data: data.length ? data : locales };
    }
    return { success: true, mode: "local", data: locales };
  } catch (error) {
    console.error("Error al obtener notas por aspecto:", error);
    return { success: false, mode: "local", data: locales };
  }
};

/** Evidencia lista para guardar (dos documentos), sin escribirla: la usan el guardado suelto y el de curso completo. */
export const prepararEvidenciaEstudiante = (evidencia) => {
  if (!evidencia?.cursoId) throw new Error("cursoId es obligatorio");
  if (!evidencia?.estudianteId) throw new Error("estudianteId es obligatorio");
  const evidenciaId = String(evidencia.evidenciaId || evidencia.id || normalizarTextoClave([
    evidencia.estudianteId,
    evidencia.instrumentoId,
    evidencia.aspectoId,
    evidencia.fecha || Date.now(),
  ].filter(Boolean).join("-")));
  const ahora = new Date().toISOString();
  const payload = {
    ...evidencia,
    evidenciaId,
    id: evidenciaId,
    origen: evidencia.origen || "manual",
    creadoEn: evidencia.creadoEn || ahora,
    actualizadoEn: ahora,
  };

  if (!(isFirebaseConfigured && auth && db && auth.currentUser)) return { payload, escrituras: [] };
  const uid = auth.currentUser.uid;
  const refs = [
    doc(db, "usuarios", uid, "cursos", String(payload.cursoId), "estudiantes", String(payload.estudianteId), "evidencias", evidenciaId),
    doc(db, "usuarios", uid, "evidenciasPedagogicas", evidenciaId),
  ];
  return {
    payload,
    escrituras: refs.map((ref) => [
      ref,
      {
        ...payload,
        creadoPor: payload.creadoPor || uid,
        uid,
        actualizadoEn: serverTimestamp(),
      },
      { merge: true },
    ]),
  };
};

/** Copia local de varias evidencias: una sola lectura y escritura por curso. */
export const guardarEvidenciasLocales = (payloads = []) => {
  for (const cursoId of new Set(payloads.map((p) => String(p.cursoId)))) {
    const localKey = evidenciasCursoKey(cursoId);
    const nuevas = payloads.filter((p) => String(p.cursoId) === cursoId).map((p) => [p.evidenciaId, p]);
    guardarMapaLocal(localKey, { ...leerMapaLocal(localKey), ...Object.fromEntries(nuevas) });
  }
};

export const guardarEvidenciaEstudiante = async (evidencia) => {
  const { payload, escrituras } = prepararEvidenciaEstudiante(evidencia);
  guardarEvidenciasLocales([payload]);

  if (escrituras.length) {
    await Promise.all(escrituras.map(([ref, datos, opciones]) => setDoc(ref, datos, opciones)));
    return { success: true, mode: "firebase", data: payload };
  }

  return { success: true, mode: "local", data: payload };
};

export const obtenerEvidenciasCurso = async (cursoId) => {
  if (!cursoId) return { success: true, mode: "local", data: [] };
  const locales = Object.values(leerMapaLocal(evidenciasCursoKey(cursoId)));
  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const snap = await getDocs(query(
        collection(db, "usuarios", uid, "evidenciasPedagogicas"),
        where("cursoId", "==", String(cursoId)),
        limit(500)
      ));
      const data = snap.docs.map((d) => ({ ...d.data(), id: d.id, evidenciaId: d.id }));
      return { success: true, mode: "firebase", data: data.length ? data : locales };
    }
    return { success: true, mode: "local", data: locales };
  } catch (error) {
    console.error("Error al obtener evidencias del curso:", error);
    return { success: false, mode: "local", data: locales };
  }
};

// ─── Persistencia definitiva por usuario (preferencias/estado IA/auditoría) ─

const PREFERENCIAS_KEY = "docenteos_preferencias_v1";

const obtenerPreferenciasLocales = () => {
  try {
    const raw = localStorage.getItem(PREFERENCIAS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const guardarPreferenciasLocales = (data) => {
  try {
    localStorage.setItem(PREFERENCIAS_KEY, JSON.stringify(data));
  } catch {
    // noop
  }
};

export const guardarPreferenciaUsuario = async ({ clave, valor }) => {
  if (!clave) throw new Error("La clave de preferencia es obligatoria");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "preferencias", String(clave));
      await setDoc(ref, {
        clave,
        valor,
        ...buildMetaBase(uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }

    const locales = obtenerPreferenciasLocales();
    locales[clave] = valor;
    guardarPreferenciasLocales(locales);
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar preferencia de usuario:", error);
    throw error;
  }
};

export const obtenerPreferenciaUsuario = async (clave) => {
  if (!clave) throw new Error("La clave de preferencia es obligatoria");

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "preferencias", String(clave));
      const snap = await getDoc(ref);
      return { success: true, mode: "firebase", data: snap.exists() ? snap.data()?.valor : null };
    }

    const locales = obtenerPreferenciasLocales();
    return { success: true, mode: "local", data: locales[clave] ?? null };
  } catch (error) {
    console.error("Error al obtener preferencia de usuario:", error);
    return { success: false, mode: "local", data: null };
  }
};

export const guardarEstadoDetalleEstudiante = async ({ estudianteId, payload }) => {
  if (!estudianteId) throw new Error("estudianteId es obligatorio");
  if (!payload || typeof payload !== "object") throw new Error("payload inválido");

  const claveLocal = `docenteos.detalle-estudiante.${estudianteId}`;

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "detalleEstudiantes", String(estudianteId));
      await setDoc(ref, {
        estudianteId,
        estado: payload,
        ...buildMetaBase(uid),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }

    localStorage.setItem(claveLocal, JSON.stringify(payload));
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar estado de detalle de estudiante:", error);
    throw error;
  }
};

export const obtenerEstadoDetalleEstudiante = async (estudianteId) => {
  if (!estudianteId) throw new Error("estudianteId es obligatorio");
  const claveLocal = `docenteos.detalle-estudiante.${estudianteId}`;

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const uid = auth.currentUser.uid;
      const ref = doc(db, "usuarios", uid, "detalleEstudiantes", String(estudianteId));
      const snap = await getDoc(ref);
      return { success: true, mode: "firebase", data: snap.exists() ? snap.data()?.estado || null : null };
    }

    const raw = localStorage.getItem(claveLocal);
    return { success: true, mode: "local", data: raw ? JSON.parse(raw) : null };
  } catch (error) {
    console.error("Error al obtener estado de detalle de estudiante:", error);
    return { success: false, mode: "local", data: null };
  }
};

export const registrarEventoIA = async ({ modulo, accion, prompt, respuesta, tokens, estado = "exito", meta = {} }) => {
  try {
    if (!(isFirebaseConfigured && auth && db && auth.currentUser)) {
      return { success: true, mode: "local" };
    }
    const user = auth.currentUser;
    await addDoc(collection(db, "historialIA"), {
      usuario: user.email || "",
      usuarioUid: user.uid,
      modulo: modulo || "ia",
      accion: accion || "interaccion",
      prompt: prompt || "",
      respuesta: respuesta || "",
      tokens: Number(tokens) || 0,
      estado,
      meta,
      ...buildMetaBase(user.uid),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      fecha: serverTimestamp(),
    });
    return { success: true, mode: "firebase" };
  } catch (error) {
    console.error("Error al registrar historial IA:", error);
    return { success: false, mode: "firebase" };
  }
};

export const registrarEventoAuditoria = async ({ tipo, evento, modulo, detalle = {} }) => {
  try {
    if (!(isFirebaseConfigured && auth && db && auth.currentUser)) {
      return { success: true, mode: "local" };
    }
    const user = auth.currentUser;
    await addDoc(collection(db, "auditoria"), {
      tipo: tipo || "acceso",
      evento: evento || "evento",
      modulo: modulo || "sistema",
      detalle,
      usuario: user.email || "",
      usuarioUid: user.uid,
      ...buildMetaBase(user.uid),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      fecha: serverTimestamp(),
    });
    return { success: true, mode: "firebase" };
  } catch (error) {
    console.error("Error al registrar auditoría:", error);
    return { success: false, mode: "firebase" };
  }
};

// ─── Política de temas de planificación (Activo / Secundario) ──────────────


export const normalizarTema = (titulo = "") => {
  return String(titulo || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
};

const resolverCreditosDisponibles = (usuarioData = {}) => {
  const candidatos = [
    usuarioData?.creditosPlanificacionDisponibles,
    usuarioData?.creditosDisponibles,
    usuarioData?.creditos,
    usuarioData?.usoMensual?.creditosDisponibles,
  ];

  const numero = candidatos.find((valor) => Number.isFinite(Number(valor)));
  return Number.isFinite(Number(numero)) ? Number(numero) : 0;
};

const temaKey = (titulo) => {
  const base = normalizarTema(titulo);
  return base || "sin-tema";
};

const refHistorialTema = (uid, titulo) =>
  doc(db, "usuarios", uid, "historialTemas", temaKey(titulo));

const upsertHistorialTema = async ({ uid, titulo, estado = "activo", activo = true, incrementarEdiciones = false }) => {
  if (!uid || !titulo) return;

  const ref = refHistorialTema(uid, titulo);
  const snap = await getDoc(ref);
  const payloadBase = {
    titulo,
    fechaUltimaEdicion: serverTimestamp(),
    estado,
    activo,
    actualizadoEn: serverTimestamp(),
  };

  if (snap.exists()) {
    await updateDoc(ref, {
      ...payloadBase,
      ...(incrementarEdiciones ? { cantidadEdiciones: increment(1) } : {}),
    });
    return;
  }

  await setDoc(
    ref,
    {
      titulo,
      fechaInicio: serverTimestamp(),
      fechaUltimaEdicion: serverTimestamp(),
      cantidadEdiciones: incrementarEdiciones ? 1 : 0,
      cantidadPDF: 0,
      cantidadInstrumentos: 0,
      estado,
      activo,
      createdAt: serverTimestamp(),
      actualizadoEn: serverTimestamp(),
    },
    { merge: true }
  );
};

const desactivarTemaEnHistorial = async ({ uid, titulo, estado = "archivado" }) => {
  if (!uid || !titulo) return;
  const ref = refHistorialTema(uid, titulo);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  await updateDoc(ref, {
    activo: false,
    estado,
    fechaUltimaEdicion: serverTimestamp(),
    actualizadoEn: serverTimestamp(),
  });
};

const crearTemaFirestore = (titulo, slot = "activo") => ({
  titulo,
  tituloNormalizado: normalizarTema(titulo),
  creado: serverTimestamp(),
  ultimaEdicion: serverTimestamp(),
  estado: slot,
});

const actualizarTemaFirestore = (titulo, slot = "activo") => ({
  titulo,
  tituloNormalizado: normalizarTema(titulo),
  ultimaEdicion: serverTimestamp(),
  estado: slot,
});

const TEMA_PLANIFICACION_SLOTS = [
  { key: "temaActivo", estado: "activo", label: "Tema 1" },
  { key: "temaSecundario", estado: "secundario", label: "Tema 2" },
  { key: "temaTercero", estado: "tercero", label: "Tema 3" },
  { key: "temaCuarto", estado: "cuarto", label: "Tema 4" },
];

const limiteTemasPlanificacion = (email) => (esUsuarioDocenteOS(email) ? 4 : 2);

const temasPlanificacionDesdeData = (data = {}, email = "") => {
  const limite = limiteTemasPlanificacion(email);
  return TEMA_PLANIFICACION_SLOTS
    .slice(0, limite)
    .map((slot) => {
      const value = data?.[slot.key] || null;
      const titulo = value?.titulo || value || "";
      return { ...slot, value, titulo, normalizado: normalizarTema(titulo) };
    });
};

export const obtenerEstadoTemasPlanificacion = async () => {
  try {
    const user = getCurrentUserOrThrow();
    const userRef = doc(db, "usuarios", user.uid);
    const snap = await getDoc(userRef);
    const data = snap.exists() ? snap.data() : {};
    return {
      success: true,
      data: {
        temaActivo: data?.temaActivo || null,
        temaSecundario: data?.temaSecundario || null,
        temaTercero: data?.temaTercero || null,
        temaCuarto: data?.temaCuarto || null,
        suscripcion: data?.suscripcion ?? "Pendiente de completar",
        usoMensual: data?.usoMensual ?? "Pendiente de completar",
        creditosDisponibles: resolverCreditosDisponibles(data),
      },
    };
  } catch (error) {
    console.error("Error al obtener estado de temas:", error);
    return {
      success: false,
      data: {
        temaActivo: null,
        temaSecundario: null,
        temaTercero: null,
        temaCuarto: null,
        suscripcion: "Pendiente de completar",
        usoMensual: "Pendiente de completar",
        creditosDisponibles: 0,
      },
    };
  }
};

export const suscribirseEstadoTemasPlanificacion = (onChange, onError) => {
  try {
    const user = getCurrentUserOrThrow();
    const ref = doc(db, "usuarios", user.uid);

    return onSnapshot(
      ref,
      (snap) => {
        const data = snap.exists() ? snap.data() : {};
        onChange?.({
          temaActivo: data?.temaActivo || null,
          temaSecundario: data?.temaSecundario || null,
          temaTercero: data?.temaTercero || null,
          temaCuarto: data?.temaCuarto || null,
          suscripcion: data?.suscripcion ?? "Pendiente de completar",
          usoMensual: data?.usoMensual ?? "Pendiente de completar",
          creditosDisponibles: resolverCreditosDisponibles(data),
        });
      },
      (error) => {
        console.error("Error en suscripción de temas:", error);
        onError?.(error);
      }
    );
  } catch (error) {
    console.error("No se pudo abrir suscripción de temas:", error);
    return () => {};
  }
};

export const verificarTemaAntesDeGenerar = async ({ tituloTema, contexto = "generacion" }) => {
  if (!tituloTema || !String(tituloTema).trim()) {
    return {
      success: false,
      permitido: false,
      motivo: "tema_requerido",
      mensaje: "Debes indicar un tema para continuar.",
    };
  }

  try {
    const user = getCurrentUserOrThrow();
    const ref = doc(db, "usuarios", user.uid);
    const snap = await getDoc(ref);
    const data = snap.exists() ? snap.data() : {};

    const normalizado = normalizarTema(tituloTema);
    const isAdmin = esUsuarioDocenteOS(user.email);
    if (isAdmin) {
      return {
        success: true,
        permitido: true,
        tipoCoincidencia: "admin_ilimitado",
        requiereCredito: false,
        puedeCrearNuevoTema: true,
        creditosDisponibles: resolverCreditosDisponibles(data),
        temas: {
          temaActivo: data?.temaActivo || null,
          temaSecundario: data?.temaSecundario || null,
          temaTercero: data?.temaTercero || null,
          temaCuarto: data?.temaCuarto || null,
        },
      };
    }
    const limite = limiteTemasPlanificacion(user.email);
    const creditos = resolverCreditosDisponibles(data);
    const slots = temasPlanificacionDesdeData(data, user.email);
    const usados = slots.filter((slot) => slot.normalizado);
    const coincidencia = slots.find((slot) => normalizado && normalizado === slot.normalizado);

    if (coincidencia) {
      if (!isAdmin && contexto === "generacion") {
        return {
          success: true,
          permitido: false,
          motivo: "tema_repetido_reusar_banco",
          mensaje:
            "Este tema ya fue generado antes. Para evitar consumo repetido de IA, reutiliza la planificación guardada o una secuencia validada del Banco de Aprendizaje.",
          tipoCoincidencia: coincidencia.estado,
          requiereCredito: false,
          temas: {
            temaActivo: data?.temaActivo || null,
            temaSecundario: data?.temaSecundario || null,
            temaTercero: data?.temaTercero || null,
            temaCuarto: data?.temaCuarto || null,
          },
          puedeCrearNuevoTema: false,
          creditosDisponibles: creditos,
        };
      }
      return { success: true, permitido: true, tipoCoincidencia: coincidencia.estado, requiereCredito: false };
    }

    if (usados.length < limite) {
      return { success: true, permitido: true, tipoCoincidencia: "nuevo", requiereCredito: false };
    }

    if (!isAdmin && creditos > 0) {
      return {
        success: true,
        permitido: true,
        tipoCoincidencia: "nuevo",
        requiereCredito: true,
        puedeCrearNuevoTema: true,
        creditosDisponibles: creditos,
        temas: {
          temaActivo: data?.temaActivo || null,
          temaSecundario: data?.temaSecundario || null,
        },
      };
    }

    return {
      success: true,
      permitido: false,
      motivo: "tercer_tema_sin_credito",
      mensaje:
        isAdmin
          ? "El administrador ya tiene cuatro temas activos. Para controlar consumo, reutiliza o actualiza uno de esos temas antes de iniciar otro."
          : "Ya tienes dos temas activos. Para iniciar otro tema debes comprar un crédito; también puedes reutilizar una planificación guardada o una secuencia validada del Banco de Aprendizaje.",
      temas: {
        temaActivo: data?.temaActivo || null,
        temaSecundario: data?.temaSecundario || null,
        temaTercero: data?.temaTercero || null,
        temaCuarto: data?.temaCuarto || null,
      },
      puedeCrearNuevoTema: false,
      creditosDisponibles: creditos,
    };
  } catch (error) {
    console.error("Error al verificar tema:", error);
    if (!isFirebaseConfigured || !auth) {
      return {
        success: false,
        permitido: false,
        motivo: "firebase_no_disponible",
        mensaje: "El servicio no está disponible. Verifica tu conexión e intenta de nuevo.",
      };
    }
    // Error de red transitorio — permitir para no bloquear al docente innecesariamente
    return { success: false, permitido: true, tipoCoincidencia: "desconocido", requiereCredito: false };
  }
};

export const registrarUsoTemaPlanificacion = async ({
  tituloTema,
  forzarNuevoTema = false,
  contexto = "edicion",
}) => {
  if (!tituloTema || !String(tituloTema).trim()) {
    throw new Error("El tema es obligatorio");
  }

  const user = getCurrentUserOrThrow();
  const userRef = doc(db, "usuarios", user.uid);
  const titulo = String(tituloTema).trim();
  const normalizado = normalizarTema(titulo);
  const isAdmin = esUsuarioDocenteOS(user.email);

  if (isAdmin) {
    try {
      await upsertHistorialTema({
        uid: user.uid,
        titulo,
        estado: "admin_ilimitado",
        activo: true,
        incrementarEdiciones: contexto === "edicion" || contexto === "generacion",
      });
    } catch (err) {
      console.warn("[registrarUsoTemaPlanificacion] Error actualizando historial admin (no crítico):", err?.message);
    }

    await registrarEventoAuditoria({
      tipo: "planificacion",
      evento: "uso_tema_planificacion",
      modulo: "planificacion",
      detalle: {
        tema: titulo,
        slot: "admin_ilimitado",
        contexto,
        consumioCredito: false,
      },
    });

    return {
      success: true,
      slot: "admin_ilimitado",
      consumioCredito: false,
      reemplazo: false,
      adminIlimitado: true,
    };
  }

  const resultado = await runTransaction(db, async (tx) => {
    const userSnap = await tx.get(userRef);
    const userData = userSnap.exists() ? userSnap.data() : {};

    const slots = temasPlanificacionDesdeData(userData, user.email);
    const coincidencia = slots.find((slot) => normalizado && normalizado === slot.normalizado);
    const libre = slots.find((slot) => !slot.normalizado);

    if (coincidencia) {
      if (!isAdmin && contexto === "generacion") {
        throw new Error("Este tema ya fue generado antes. Reutiliza la planificación guardada o el Banco de Aprendizaje para evitar consumo repetido de IA.");
      }
      tx.update(userRef, {
        [coincidencia.key]: {
          ...(coincidencia.value || {}),
          ...actualizarTemaFirestore(titulo, coincidencia.estado),
        },
        actualizadoEn: serverTimestamp(),
      });
      return { slot: coincidencia.estado, consumioCredito: false, reemplazo: false };
    }

    if (libre) {
      tx.set(
        userRef,
        {
          [libre.key]: crearTemaFirestore(titulo, libre.estado),
          actualizadoEn: serverTimestamp(),
        },
        { merge: true }
      );
      return { slot: libre.estado, consumioCredito: false, reemplazo: false };
    }

    if (!forzarNuevoTema) {
      throw new Error(isAdmin
        ? "Ya tienes cuatro temas activos. Reutiliza o actualiza uno antes de iniciar otro."
        : "Ya tienes dos temas activos. Reutiliza una planificación guardada o el Banco de Aprendizaje.");
    }

    const creditos = resolverCreditosDisponibles(userData);
    if (!isAdmin && creditos > 0) {
      const temaActivo = userData?.temaActivo || null;
      const temaSecundario = userData?.temaSecundario || null;
      const patch = {
        temaActivo: crearTemaFirestore(titulo, "activo"),
        temaSecundario: {
          ...(temaActivo || {}),
          ...actualizarTemaFirestore(temaActivo?.titulo || temaActivo || "", "secundario"),
        },
        actualizadoEn: serverTimestamp(),
      };

      if (Number.isFinite(Number(userData?.creditosPlanificacionDisponibles))) {
        patch.creditosPlanificacionDisponibles = Math.max(0, Number(userData.creditosPlanificacionDisponibles) - 1);
      } else if (Number.isFinite(Number(userData?.creditosDisponibles))) {
        patch.creditosDisponibles = Math.max(0, Number(userData.creditosDisponibles) - 1);
      } else if (Number.isFinite(Number(userData?.creditos))) {
        patch.creditos = Math.max(0, Number(userData.creditos) - 1);
      }

      tx.set(userRef, patch, { merge: true });
      return {
        slot: "activo",
        consumioCredito: true,
        reemplazo: true,
        temaReemplazado: temaSecundario?.titulo || null,
        temaMovidoSecundario: temaActivo?.titulo || null,
      };
    }

    throw new Error(isAdmin
      ? "Límite administrativo alcanzado: cuatro temas activos."
      : "No tienes créditos disponibles. Compra un crédito para iniciar otro tema o reutiliza una planificación guardada.");
  });

  // Historial fuera de transacción (fire-and-forget). try-catch para que un
  // fallo de red no revierta el débito de créditos ya completado.
  try {
    await upsertHistorialTema({
      uid: user.uid,
      titulo,
      estado: "activo",
      activo: true,
      incrementarEdiciones: contexto === "edicion" || contexto === "generacion",
    });

    if (resultado?.reemplazo && resultado?.temaReemplazado) {
      await desactivarTemaEnHistorial({ uid: user.uid, titulo: resultado.temaReemplazado, estado: "historial" });
    }

    if (resultado?.reemplazo && resultado?.temaMovidoSecundario) {
      await upsertHistorialTema({
        uid: user.uid,
        titulo: resultado.temaMovidoSecundario,
        estado: "secundario",
        activo: true,
        incrementarEdiciones: false,
      });
    }
  } catch (err) {
    console.warn("[registrarUsoTemaPlanificacion] Error actualizando historial (no crítico):", err?.message);
  }

  await registrarEventoAuditoria({
    tipo: "planificacion",
    evento: "uso_tema_planificacion",
    modulo: "planificacion",
    detalle: {
      tema: titulo,
      slot: resultado?.slot || "activo",
      contexto,
      consumioCredito: Boolean(resultado?.consumioCredito),
    },
  });

  return { success: true, ...resultado };
};

// ─── Etapa E: cupo de unidades por grado + asignatura ──────────────────────
// Un documento por cupo: usuarios/{uid}/cuposGrado/{nivel__grado__asignatura}.
// firestore.rules impide reemplazarlo antes de desbloqueoEn salvo con un
// crédito (que baja en la misma transacción) o con un correo ilimitado.

const refCupoGrado = (uid, clave) => doc(db, "usuarios", uid, "cuposGrado", clave);

const esIlimitadoPlanes = async (user) => {
  if (esUsuarioDocenteOS(user?.email)) return true;
  const correo = String(user?.email || "").trim().toLowerCase();
  if (!correo) return false;
  const snap = await getDoc(doc(db, "limitesIlimitados", correo));
  return snap.exists();
};

/** Estado del cupo antes de generar. Lanza si falta la clave o Firestore falla. */
export const consultarCupoGrado = async ({ nivel, grado, asignatura, tema }) => {
  const clave = claveCupoGrado({ nivel, grado, asignatura });
  if (!clave.ok) throw new Error(clave.error);
  const user = getCurrentUserOrThrow();
  const [cupoSnap, userSnap, ilimitado] = await Promise.all([
    getDoc(refCupoGrado(user.uid, clave.clave)),
    getDoc(doc(db, "usuarios", user.uid)),
    esIlimitadoPlanes(user),
  ]);
  const cupo = cupoSnap.exists() ? cupoSnap.data() : null;
  const evaluacion = evaluarCupo({ cupo, ilimitado, tituloNormalizado: normalizarTema(tema) });
  return {
    clave: clave.clave,
    ...evaluacion,
    ilimitado,
    cupo,
    creditosDisponibles: resolverCreditosDisponibles(userSnap.exists() ? userSnap.data() : {}),
  };
};

/**
 * Reserva el cupo para un plan nuevo. Con usarCredito descuenta 1 crédito en la
 * misma transacción. Devuelve { planId, clave } para el permiso del gateway.
 */
export const reservarCupoGrado = async ({
  nivel, grado, asignatura, seccion = "", tema = "", fechaInicio = "", numSemanas, usarCredito = false,
}) => {
  const clave = claveCupoGrado({ nivel, grado, asignatura });
  if (!clave.ok) throw new Error(clave.error);
  const user = getCurrentUserOrThrow();
  const ilimitado = await esIlimitadoPlanes(user);
  const userRef = doc(db, "usuarios", user.uid);
  const cupoRef = refCupoGrado(user.uid, clave.clave);
  const tituloNormalizado = normalizarTema(tema);

  const resultado = await runTransaction(db, async (tx) => {
    const [cupoSnap, userSnap] = [await tx.get(cupoRef), await tx.get(userRef)];
    const estado = evaluarCupo({ cupo: cupoSnap.exists() ? cupoSnap.data() : null, ilimitado, tituloNormalizado });
    if (estado.estado === "reintento") return { planId: estado.planId, via: "reintento" };

    let via = ilimitado ? "ilimitado" : "cupo";
    if (estado.estado === "bloqueado") {
      if (!usarCredito) {
        throw new Error("Ya tienes un plan activo para este grado y asignatura. Se libera al empezar su penúltima semana o con 1 crédito.");
      }
      const parche = parcheDescuentoCredito(userSnap.exists() ? userSnap.data() : {});
      if (!parche) throw new Error("No tienes créditos disponibles para liberar este grado antes de tiempo.");
      tx.update(userRef, { ...parche, actualizadoEn: serverTimestamp() });
      via = "credito";
    }

    const planId = globalThis.crypto?.randomUUID?.() || `plan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    tx.set(cupoRef, {
      planId,
      tema: String(tema || "").trim(),
      tituloNormalizado,
      nivel: String(nivel || ""),
      grado: String(grado || ""),
      asignatura: String(asignatura || ""),
      seccion: String(seccion || ""),
      fechaInicio: String(fechaInicio || ""),
      numSemanas: Math.max(Math.floor(Number(numSemanas) || 0), 1),
      generadoEn: serverTimestamp(),
      desbloqueoEn: Timestamp.fromDate(calcularDesbloqueo({ generadoEn: new Date(), fechaInicio, numSemanas })),
      via,
    }, { merge: true });
    return { planId, via };
  });

  if (resultado.via !== "reintento") {
    await registrarEventoAuditoria({
      tipo: "planificacion",
      evento: "reserva_cupo_grado",
      modulo: "planificacion",
      detalle: { clave: clave.clave, tema, via: resultado.via, consumioCredito: resultado.via === "credito" },
    });
  }
  return { ...resultado, clave: clave.clave };
};

/** ¿El docente ya trabajó este tema? Solo informa (aviso, no bloqueo). */
export const consultarTemaEnHistorial = async (titulo) => {
  if (!String(titulo || "").trim()) return { existe: false };
  const user = getCurrentUserOrThrow();
  const snap = await getDoc(refHistorialTema(user.uid, titulo));
  return snap.exists() ? { existe: true, ...snap.data() } : { existe: false };
};

/** Historial del tema (no crítico: nunca bloquea la generación ni el guardado). */
export const registrarTemaEnHistorial = async (titulo) => {
  try {
    const user = getCurrentUserOrThrow();
    await upsertHistorialTema({ uid: user.uid, titulo, estado: "activo", activo: true, incrementarEdiciones: true });
  } catch (err) {
    console.warn("[registrarTemaEnHistorial] no crítico:", err?.message);
  }
};

export const registrarUsoPDFTema = async ({ tituloTema }) => {
  if (!tituloTema) return { success: true };
  try {
    const user = getCurrentUserOrThrow();
    const ref = refHistorialTema(user.uid, tituloTema);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        cantidadPDF: increment(1),
        fechaUltimaEdicion: serverTimestamp(),
        actualizadoEn: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          titulo: tituloTema,
          fechaInicio: serverTimestamp(),
          fechaUltimaEdicion: serverTimestamp(),
          cantidadEdiciones: 0,
          cantidadPDF: 1,
          cantidadInstrumentos: 0,
          estado: "activo",
          activo: true,
          actualizadoEn: serverTimestamp(),
        },
        { merge: true }
      );
    }
    return { success: true };
  } catch (error) {
    console.error("Error al registrar uso PDF por tema:", error);
    return { success: false };
  }
};

export const registrarUsoInstrumentoTema = async ({ tituloTema }) => {
  if (!tituloTema) return { success: true };
  try {
    const user = getCurrentUserOrThrow();
    const ref = refHistorialTema(user.uid, tituloTema);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        cantidadInstrumentos: increment(1),
        fechaUltimaEdicion: serverTimestamp(),
        actualizadoEn: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          titulo: tituloTema,
          fechaInicio: serverTimestamp(),
          fechaUltimaEdicion: serverTimestamp(),
          cantidadEdiciones: 0,
          cantidadPDF: 0,
          cantidadInstrumentos: 1,
          estado: "activo",
          activo: true,
          actualizadoEn: serverTimestamp(),
        },
        { merge: true }
      );
    }
    return { success: true };
  } catch (error) {
    console.error("Error al registrar uso de instrumentos por tema:", error);
    return { success: false };
  }
};

// ─── Modo Aula — sesiones ─────────────────────────────────────────────────────

/**
 * Guarda la sesión de una clase. Con `id` escribe SIEMPRE en ese documento (setDoc con
 * merge): un reintento, o la escritura original que Firestore envía tarde tras un tiempo
 * límite, no crea una segunda sesión (PR b). Sin `id`, un documento nuevo como antes.
 */
export const guardarSesionAula = async (sesion, { id = "" } = {}) => {
  try {
    const user = auth?.currentUser;
    if (isFirebaseConfigured && user && db) {
      const ref = id ? doc(db, "sesiones-aula", String(id)) : doc(collection(db, "sesiones-aula"));
      await setDoc(ref, {
        ...sinIndefinidos(sesion), // un `undefined` hace que Firestore rechace todo el documento
        usuario: user.uid,
        usuarioEmail: user.email,
        fecha: serverTimestamp(),
        createdAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase" };
    }
    // Fallback local
    const KEY = "docenteos_sesiones_aula";
    const existentes = JSON.parse(localStorage.getItem(KEY) || "[]");
    const nueva = { ...sesion, id: `local_${Date.now()}`, fecha: new Date().toISOString() };
    localStorage.setItem(KEY, JSON.stringify([nueva, ...existentes].slice(0, 100)));
    return { success: true, mode: "local" };
  } catch (error) {
    console.error("Error al guardar sesión de aula:", error);
    return { success: false };
  }
};

export const obtenerSesionesPlan = async (planId = null) => {
  try {
    if (isFirebaseConfigured && auth?.currentUser && db) {
      const user = auth.currentUser;
      // Sin orderBy para evitar requerir índice compuesto en colección nueva
      const constraints = [where("usuario", "==", user.uid), limit(200)];
      if (planId) constraints.push(where("planId", "==", planId));
      const q = query(collection(db, "sesiones-aula"), ...constraints);
      const snap = await getDocs(q);
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      return { success: true, data };
    }
    const KEY = "docenteos_sesiones_aula";
    const local = JSON.parse(localStorage.getItem(KEY) || "[]");
    return { success: true, data: planId ? local.filter(s => s.planId === planId) : local };
  } catch (error) {
    console.error("Error al obtener sesiones de aula:", error);
    return { success: false, data: [] };
  }
};

// ─── Bridge 2: Instrumento → Registro de Calificaciones ──────────────────────
// Escribe la nota de un estudiante en la celda correcta del registro
// cuando el docente guarda una evaluación desde InstrumentosPage.
export const enviarNotaAlRegistro = async ({ cursoId, area, estId, estNombre, competencia, periodoStr, nota }) => {
  if (!cursoId || !estId || nota === undefined || nota === null) return;

  const ci = resolverCI(area, competencia);
  const pi = resolverPI(periodoStr);
  if (ci < 0 || pi < 0) {
    console.warn("[Bridge2] No se pudo resolver ci/pi:", { area, competencia, periodoStr });
    return;
  }

  const notaNum = Number(nota);
  if (!Number.isFinite(notaNum)) return;

  try {
    if (isFirebaseConfigured && auth && db && auth.currentUser) {
      const user = auth.currentUser;
      const ref = doc(db, "registrosCalificaciones", `${user.uid}_${cursoId}`);
      const snap = await getDoc(ref);
      const actual = snap.exists() ? (snap.data().notasEstudiantes || {}) : {};

      const estActual = actual[estId] || {};
      const comps = Array.isArray(estActual.competencias)
        ? estActual.competencias.map(c => ({ ...c, periodos: [...(c.periodos || [])] }))
        : [];

      const totalCodigos = (COMP_CODIGOS[area] || []).length;
      while (comps.length < Math.max(totalCodigos, ci + 1)) {
        comps.push({ periodos: [{ p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }] });
      }
      if (!comps[ci]) comps[ci] = { periodos: [] };
      const periodos = comps[ci].periodos || [];
      while (periodos.length < 4) periodos.push({ p: "", rp: "" });
      // Regla 12: una celda con valor manual/ajustado nunca se pisa; solo se
      // actualiza valorCalculado y se marca desactualizado.
      periodos[pi] = aplicarNotaEnCelda(periodos[pi], notaNum);
      comps[ci] = { ...comps[ci], periodos };

      await setDoc(ref, {
        notasEstudiantes: {
          ...actual,
          [estId]: { ...estActual, nombre: estNombre || estActual.nombre || "", competencias: comps },
        },
        updatedAt: serverTimestamp(),
      }, { merge: true });
      return { success: true, mode: "firebase", ci, pi };
    }

    // Fallback local
    const locales = obtenerRegistrosLocales();
    const local = locales[cursoId];
    if (local?.notasEstudiantes?.[estId]) {
      const est = local.notasEstudiantes[estId];
      if (!Array.isArray(est.competencias)) est.competencias = [];
      while (est.competencias.length < ci + 1) {
        est.competencias.push({ periodos: [{ p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }, { p: "", rp: "" }] });
      }
      const per = est.competencias[ci].periodos || [];
      while (per.length < 4) per.push({ p: "", rp: "" });
      per[pi] = aplicarNotaEnCelda(per[pi], notaNum);
      est.competencias[ci].periodos = per;
      locales[cursoId] = local;
      guardarRegistroLocal(cursoId, local);
    }
    return { success: true, mode: "local", ci, pi };
  } catch (error) {
    console.error("[Bridge2] Error al enviar nota al registro:", error);
  }
};

// Reemplazada por crearInstrumentosPlaneadosDesdePlan (Fase 10).
