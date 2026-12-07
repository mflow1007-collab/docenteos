/**
 * Pieza 1 del bloqueante de la beta: lo que no llegó a la nube, con su dueño.
 *
 * - Cada pendiente se apunta con { id, uid, tipo, creadoEn, datos } en una sola
 *   clave (`docenteos_pendientes_v1`). Sin uid no se sabe de quién es.
 * - Un reintento por pendiente del uid actual, al entrar y al volver la conexión,
 *   con tiempo límite: sin conexión, Firestore no rechaza la escritura, se queda
 *   esperando (medido en R2, paso 3). Pasado el límite cuenta como fallo y se avisa;
 *   la escritura encolada puede llegar después (ids fijos y merge: sin duplicados).
 * - D3/D7/D13/D14: al entrar, con los cursos y planes del usuario ya leídos, cada
 *   clave vieja sin dueño que puede guardar algo que no llegó a la nube se clasifica:
 *   del usuario si su cursoId/planId es suyo; si no, CUARENTENA
 *   (`docenteos_cuarentena__<hash>`, con el nombre original dentro). Si la lectura
 *   falló, no se clasifica nada. La cuarentena no la usa ningún lector, no la borra
 *   «Cerrar sesión», se devuelve a su dueño si entra, y se borra a los 30 días.
 *
 * El almacén se inyecta (por defecto, localStorage) para poder probarlo sin navegador.
 * Verificación: scripts/test-pendientes-sesion.mjs
 */
import { CLAVES_LOCALES, CLAVE_PENDIENTES, PREFIJO_CUARENTENA, entradaDeClave, idDuenoDeClave } from "../utils/clavesLocales.js";

export const DIAS_CUARENTENA = 30;
export const TIEMPO_LIMITE_SUBIDA_MS = 10000;
const DIA_MS = 24 * 60 * 60 * 1000;

const almacenPorDefecto = () => (typeof localStorage !== "undefined" ? localStorage : null);

// ── Avisos a la interfaz ──────────────────────────────────────────────────────
const oyentes = new Set();
export const suscribirPendientes = (fn) => { oyentes.add(fn); return () => oyentes.delete(fn); };
const avisar = () => oyentes.forEach((fn) => { try { fn(); } catch { /* un oyente roto no para a los demás */ } });

/** Rechaza si la promesa no termina antes de `ms`. La promesa original sigue viva. */
export const conTiempoLimite = (promesa, ms = TIEMPO_LIMITE_SUBIDA_MS, mensaje = "sin respuesta de la nube") =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error(mensaje), { code: "tiempo-agotado" })), ms);
    Promise.resolve(promesa).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });

// ── Pendientes ────────────────────────────────────────────────────────────────
export const leerPendientes = ({ almacen = almacenPorDefecto() } = {}) => {
  try { const v = JSON.parse(almacen?.getItem(CLAVE_PENDIENTES) || "[]"); return Array.isArray(v) ? v : []; }
  catch { return []; }
};

const guardarPendientes = (lista, { almacen = almacenPorDefecto() } = {}) => {
  if (!almacen) return;
  if (lista.length) {
    almacen.setItem(CLAVE_PENDIENTES, JSON.stringify(lista));
  } else {
    almacen.removeItem(CLAVE_PENDIENTES);
  }
  avisar();
};

/** Apunta (o actualiza) un pendiente. Sin uid no se apunta: no se sabría de quién es. */
export const registrarPendiente = ({ uid, tipo, id, datos, descripcion = "", estado = "", conflicto = null, base }, { almacen = almacenPorDefecto(), ahora = Date.now() } = {}) => {
  if (!uid || !tipo || !id) return false;
  const lista = leerPendientes({ almacen });
  const clave = `${tipo}:${id}`;
  const previo = lista.find((p) => p.clave === clave && p.uid === uid);
  const nuevo = {
    clave, id: String(id), uid, tipo, descripcion, datos, creadoEn: previo?.creadoEn || ahora,
    intentos: previo?.intentos || 0, ultimoError: previo?.ultimoError || "",
    ...(estado ? { estado, conflicto } : {}),
    // Notas: el actualizadoEn de la nube leído al editar (src/utils/conflictoNota.js)
    ...(base !== undefined ? { base } : previo && previo.base !== undefined ? { base: previo.base } : {}),
  };
  guardarPendientes([...lista.filter((p) => !(p.clave === clave && p.uid === uid)), nuevo], { almacen });
  return true;
};

export const quitarPendiente = ({ uid, tipo, id }, { almacen = almacenPorDefecto() } = {}) => {
  const lista = leerPendientes({ almacen });
  const clave = `${tipo}:${id}`;
  const resto = lista.filter((p) => !(p.clave === clave && p.uid === uid));
  if (resto.length !== lista.length) guardarPendientes(resto, { almacen });
};

export const pendientesDe = (uid, opciones) => leerPendientes(opciones).filter((p) => uid && p.uid === uid);

/** Para el aviso: «N evidencias y M notas no están en la nube». */
export const resumenPendientes = (uid, opciones) => {
  const mios = pendientesDe(uid, opciones);
  return {
    total: mios.length,
    evidencias: mios.filter((p) => p.tipo.startsWith("evidencia")).length,
    notas: mios.filter((p) => p.tipo === "nota_indicador").length,
    lista: mios.map((p) => p.descripcion || `${p.tipo} ${p.id}`),
    conflictos: mios.filter((p) => p.estado === "conflicto"),
  };
};

/**
 * Un intento por cada pendiente del uid actual (nunca de otro). Los que suben se
 * quitan; los que no, se quedan con su error.
 * @param {Record<string, (datos) => Promise>} subidores  uno por tipo
 */
export const reintentarPendientes = async (uid, subidores = {}, { almacen = almacenPorDefecto(), tiempoLimiteMs = TIEMPO_LIMITE_SUBIDA_MS } = {}) => {
  const mios = pendientesDe(uid, { almacen });
  const subidos = [];
  const fallidos = [];
  for (const p of mios) {
    // PR b: una nota en conflicto (la nube tiene una más nueva) no se reintenta: elige el docente
    if (p.estado === "conflicto") {
      fallidos.push({ ...p, error: textoConflicto(p.conflicto) });
      continue;
    }
    const subir = subidores[p.tipo];
    try {
      if (!subir) throw new Error(`no sé subir «${p.tipo}»`);
      await conTiempoLimite(subir(p.datos, p), tiempoLimiteMs);
      quitarPendiente(p, { almacen });
      subidos.push(p);
    } catch (error) {
      const lista = leerPendientes({ almacen });
      const actual = lista.find((x) => x.clave === p.clave && x.uid === uid);
      if (actual) {
        actual.intentos = (actual.intentos || 0) + 1;
        actual.ultimoError = String(error?.code || error?.message || error);
        if (error?.code === "conflicto") {
          actual.estado = "conflicto";
          actual.conflicto = error.conflicto;
        }
        guardarPendientes(lista, { almacen });
      }
      fallidos.push({ ...p, error: error?.code === "conflicto" ? textoConflicto(error.conflicto) : String(error?.message || error) });
    }
  }
  return { subidos, fallidos };
};

/** Texto del conflicto para el aviso y para «Cerrar sesión». */
export const textoConflicto = (c = {}) =>
  `conflicto: la nube tiene ${c?.nube?.valorObtenido === "" ? "vacía" : c?.nube?.valorObtenido} (cambiada después) y este equipo ${c?.local?.valorObtenido === "" ? "vacía" : c?.local?.valorObtenido}. Elige cuál se queda en el aviso de pendientes.`;

/** Error de un subidor cuando la nube tiene un valor más nuevo. */
export const errorConflicto = (conflicto) =>
  Object.assign(new Error(textoConflicto(conflicto)), { code: "conflicto", conflicto });

// ── Cuarentena (D7, D14) ──────────────────────────────────────────────────────
/** FNV-1a de 32 bits en base 36: estable y sin dependencias. */
export const hashClave = (texto) => {
  let h = 0x811c9dc5;
  for (const c of String(texto)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
};

const ponerEnCuarentena = (registro, almacen) => {
  const base = `${PREFIJO_CUARENTENA}${hashClave(registro.claveOriginal)}`;
  let clave = base;
  for (let n = 1; almacen.getItem(clave) !== null; n += 1) {
    try { if (JSON.parse(almacen.getItem(clave)).claveOriginal === registro.claveOriginal && JSON.stringify(JSON.parse(almacen.getItem(clave)).valor) === JSON.stringify(registro.valor)) return clave; } catch { /* sigue */ }
    clave = `${base}${n.toString(36)}`;
  }
  almacen.setItem(clave, JSON.stringify(registro));
  return clave;
};

export const leerCuarentena = ({ almacen = almacenPorDefecto() } = {}) => {
  if (!almacen) return [];
  const claves = [];
  for (let i = 0; i < almacen.length; i += 1) {
    const k = almacen.key(i);
    if (k && k.startsWith(PREFIJO_CUARENTENA)) claves.push(k);
  }
  return claves.map((clave) => {
    try { return { clave, ...JSON.parse(almacen.getItem(clave)) }; } catch { return { clave, roto: true }; }
  });
};

const evidenciasPendientesDeClave = (valor) =>
  (Array.isArray(valor) ? valor : []).filter((ev) => ev?.pendienteSync && ev?.id);

const adoptarEvidenciasPendientes = (uid, valor, almacen, ahora) => {
  let n = 0;
  evidenciasPendientesDeClave(valor).forEach((ev) => {
    const datos = { ...ev };
    delete datos.pendienteSync;
    if (registrarPendiente({ uid, tipo: "evidencia", id: ev.id, datos, descripcion: descripcionEvidencia(datos) }, { almacen, ahora })) n += 1;
  });
  return n;
};

export const descripcionEvidencia = (ev = {}) =>
  `Evidencia de ${ev.estudianteNombre || "un estudiante"}${ev.claseTitulo ? ` (${ev.claseTitulo})` : ""}: «${String(ev.texto || ev.descripcion || "").slice(0, 60)}»`;

/**
 * Al entrar (D3, D7, D13, D14). PURO salvo el almacén.
 * @param {{ uid: string, cursosIds: string[], planesIds: string[], lecturaOk: boolean, ahora?: number }} args
 */
export const clasificarAlEntrar = ({ uid, cursosIds = [], planesIds = [], lecturaOk = false, ahora = Date.now() } = {}, { almacen = almacenPorDefecto() } = {}) => {
  const resultado = { clasificado: false, adoptadas: 0, enCuarentena: 0, devueltas: 0, borradas: 0 };
  if (!almacen || !uid) return resultado;
  const cursos = new Set(cursosIds.map(String));
  const planes = new Set(planesIds.map(String));
  const esMio = (dueno, id) => (dueno === "cursoId" ? cursos : planes).has(String(id));

  // Cuarentena: devolver a su dueño y caducar (por uid se puede siempre; por ids, solo con lectura)
  leerCuarentena({ almacen }).forEach((reg) => {
    if (reg.roto) { almacen.removeItem(reg.clave); resultado.borradas += 1; return; }
    const porUid = reg.uid && reg.uid === uid;
    const porIds = lecturaOk && !reg.uid && reg.dueno && (reg.ids || []).some((id) => esMio(reg.dueno, id));
    if (porUid || porIds) {
      if (reg.tipo === "pendiente") {
        const p = reg.valor || {};
        registrarPendiente({ uid, tipo: p.tipo, id: p.id, datos: p.datos, descripcion: p.descripcion }, { almacen, ahora });
      } else if (almacen.getItem(reg.claveOriginal) === null) {
        almacen.setItem(reg.claveOriginal, JSON.stringify(reg.valor));
        if (entradaDeClave(reg.claveOriginal)?.id === "evidencias_clase") resultado.adoptadas += adoptarEvidenciasPendientes(uid, reg.valor, almacen, ahora);
      } else {
        return; // ya hay una clave con ese nombre: se queda en cuarentena hasta la próxima vez
      }
      almacen.removeItem(reg.clave);
      resultado.devueltas += 1;
      return;
    }
    if (ahora - Number(reg.desde || 0) > DIAS_CUARENTENA * DIA_MS) {
      almacen.removeItem(reg.clave);
      resultado.borradas += 1;
    }
  });

  // D13: sin la lectura de cursos y planes, no se clasifica nada (todo espera)
  if (!lecturaOk) return resultado;
  resultado.clasificado = true;

  // Pendientes de otro uid → cuarentena
  const lista = leerPendientes({ almacen });
  const ajenos = lista.filter((p) => p.uid !== uid);
  if (ajenos.length) {
    ajenos.forEach((p) => {
      ponerEnCuarentena({ tipo: "pendiente", claveOriginal: `${CLAVE_PENDIENTES}#${p.uid}#${p.clave}`, uid: p.uid, desde: ahora, ids: [], valor: p }, almacen);
      resultado.enCuarentena += 1;
    });
    guardarPendientes(lista.filter((p) => p.uid === uid), { almacen });
  }

  // Claves viejas sin dueño que pueden guardar algo que no llegó a la nube
  const viejas = [];
  for (let i = 0; i < almacen.length; i += 1) {
    const k = almacen.key(i);
    const entrada = k && entradaDeClave(k);
    if (entrada?.clasificar) viejas.push({ clave: k, entrada });
  }
  viejas.forEach(({ clave, entrada }) => {
    const id = idDuenoDeClave(clave);
    let valor;
    try { valor = JSON.parse(almacen.getItem(clave)); } catch { valor = almacen.getItem(clave); }
    if (id && esMio(entrada.dueno, id)) {
      if (entrada.id === "evidencias_clase") resultado.adoptadas += adoptarEvidenciasPendientes(uid, valor, almacen, ahora);
      return;
    }
    ponerEnCuarentena({ tipo: "clave", claveOriginal: clave, uid: "", dueno: entrada.dueno, desde: ahora, ids: id ? [id] : [], valor }, almacen);
    almacen.removeItem(clave);
    resultado.enCuarentena += 1;
  });
  return resultado;
};

/** Las entradas de la pieza 0 que esta pieza clasifica (para el test). */
export const CLAVES_CLASIFICADAS = CLAVES_LOCALES.filter((e) => e.clasificar).map((e) => e.id);
