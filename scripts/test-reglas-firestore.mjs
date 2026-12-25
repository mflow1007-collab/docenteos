/**
 * test-reglas-firestore.mjs — Etapa S+ de la hoja de ruta (paso S+.1).
 *
 * Fija con el emulador de Firestore que los bancos compartidos (bp_*, bic_*,
 * ke_estilos) solo admiten creaciones de docentes en su estado inicial y a su
 * propio nombre; promover (approved/official/activo/global) es del admin.
 * S+.2: aiCache es por docente (la clave empieza por su uid).
 * Los payloads de "creación legítima" replican lo que escribe hoy el cliente
 * (metaCrear, KnowledgeBank.guardar, StyleEngine.extractStyle, VersionManager).
 *
 * Requiere Java (lo usa el emulador). Ejecutar: npm run test:rules
 * (envuelve este script en `firebase emulators:exec --only firestore`).
 */
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, runTransaction, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const PROJECT_ID = "demo-docenteos";
const DOCENTE = "docente-1";
const OTRO = "docente-2";

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};

const env = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
});

const docente = env.authenticatedContext(DOCENTE, { email: "docente@ejemplo.com", email_verified: true }).firestore();
const admin = env.authenticatedContext("admin-1", { email: "admin@docenteos.com", email_verified: true }).firestore();
const anonimo = env.unauthenticatedContext().firestore();

let n = 0;
const nuevo = (db, col) => doc(db, col, `t${++n}`);

// ── Payloads que escribe hoy el cliente ──────────────────────────────────────
const bpBorrador = (uid = DOCENTE, extra = {}) => ({
  titulo: "Actividad", area: "Lenguas Extranjeras",
  estado: "draft", creadoPor: uid, creadoEn: new Date(), actualizadoEn: new Date(),
  aprobadoPor: null, aprobadoEn: null, ...extra,
});
const bicItem = (uid = DOCENTE, extra = {}) => ({
  nivel: "Secundario", grado: "2do", area: "Lenguas Extranjeras", tema: "School",
  contenido: { semanas: [1] }, fingerprint: "x", calidad: 71,
  vecesUsada: 0, vecesModificada: 0, eliminadoRapido: false, origen: "ia",
  creadoPor: uid, fechaCreacion: new Date(), fechaActualizacion: new Date(),
  archivado: false, ...extra,
});
const estilo = (uid = DOCENTE, extra = {}) => ({
  uid, nombre: "Plantilla", asignatura: "Inglés", grado: "2do", temaOriginal: null,
  estilo: {}, estado: "pendiente", visibilidad: "privada",
  creadoEn: new Date(), actualizadoEn: new Date(), ...extra,
});

const BP = ["bp_temas", "bp_actividades", "bp_instrumentos", "bp_recursos", "bp_neae"];
const BIC = ["bic_planes", "bic_actividades", "bic_instrumentos"];

console.log("\nbp_* (Banco Pedagógico)");
for (const col of BP) {
  await check(`${col}: docente crea borrador propio`, () =>
    assertSucceeds(setDoc(nuevo(docente, col), bpBorrador())));
  await check(`${col}: docente NO crea con estado approved`, () =>
    assertFails(setDoc(nuevo(docente, col), bpBorrador(DOCENTE, { estado: "approved" }))));
}
await check("bp_actividades: docente NO crea official", () =>
  assertFails(setDoc(nuevo(docente, "bp_actividades"), bpBorrador(DOCENTE, { estado: "official" }))));
await check("bp_actividades: docente NO crea sin estado", () => {
  const { estado, ...sinEstado } = bpBorrador();
  return assertFails(setDoc(nuevo(docente, "bp_actividades"), sinEstado));
});
await check("bp_actividades: docente NO crea a nombre de otro", () =>
  assertFails(setDoc(nuevo(docente, "bp_actividades"), bpBorrador(OTRO))));
await check("bp_actividades: anónimo NO crea", () =>
  assertFails(setDoc(nuevo(anonimo, "bp_actividades"), bpBorrador())));
await check("bp_actividades: admin crea official (semilla del modelo)", () =>
  assertSucceeds(setDoc(nuevo(admin, "bp_actividades"), bpBorrador("admin-1", { estado: "official" }))));

console.log("\nbic_* (Banco Inteligente de Conocimiento)");
for (const col of BIC) {
  await check(`${col}: docente crea ítem inicial propio`, () =>
    assertSucceeds(setDoc(nuevo(docente, col), bicItem())));
  await check(`${col}: docente NO infla calidad`, () =>
    assertFails(setDoc(nuevo(docente, col), bicItem(DOCENTE, { calidad: 95 }))));
}
await check("bic_planes: calidad inicial máxima (75) aceptada", () =>
  assertSucceeds(setDoc(nuevo(docente, "bic_planes"), bicItem(DOCENTE, { calidad: 75 }))));
await check("bic_planes: docente NO infla usos", () =>
  assertFails(setDoc(nuevo(docente, "bic_planes"), bicItem(DOCENTE, { vecesUsada: 50 }))));
await check("bic_planes: docente NO crea con calidad no entera", () =>
  assertFails(setDoc(nuevo(docente, "bic_planes"), bicItem(DOCENTE, { calidad: "95" }))));
await check("bic_planes: docente NO crea a nombre de otro", () =>
  assertFails(setDoc(nuevo(docente, "bic_planes"), bicItem(OTRO))));
await check("bic_versiones: docente crea versión propia", () =>
  assertSucceeds(setDoc(nuevo(docente, "bic_versiones"), { planId: "p", tipo: "planes", version: 2, cambios: [], motivoEstimado: "x", creadoPor: DOCENTE, fecha: new Date() })));
await check("bic_versiones: docente NO crea a nombre de otro", () =>
  assertFails(setDoc(nuevo(docente, "bic_versiones"), { planId: "p", creadoPor: OTRO })));
await check("bic_auditorias: docente crea auditoría propia", () =>
  assertSucceeds(setDoc(nuevo(docente, "bic_auditorias"), { planId: "p", resultado: {}, calidad: 70, auditadoPor: DOCENTE, fecha: new Date() })));
await check("bic_auditorias: docente NO crea a nombre de otro", () =>
  assertFails(setDoc(nuevo(docente, "bic_auditorias"), { planId: "p", auditadoPor: OTRO })));

console.log("\nke_estilos");
await check("docente crea estilo pendiente y privado", () =>
  assertSucceeds(setDoc(nuevo(docente, "ke_estilos"), estilo())));
await check("docente NO crea estilo activo", () =>
  assertFails(setDoc(nuevo(docente, "ke_estilos"), estilo(DOCENTE, { estado: "activo" }))));
await check("docente NO crea estilo global", () =>
  assertFails(setDoc(nuevo(docente, "ke_estilos"), estilo(DOCENTE, { visibilidad: "global" }))));
await check("docente NO crea estilo a nombre de otro", () =>
  assertFails(setDoc(nuevo(docente, "ke_estilos"), estilo(OTRO))));
await check("admin crea estilo activo global", () =>
  assertSucceeds(setDoc(nuevo(admin, "ke_estilos"), estilo("admin-1", { estado: "activo", visibilidad: "global" }))));

console.log("\nPromover sigue siendo solo del admin");
const refBp = nuevo(docente, "bp_actividades");
await check("docente crea borrador", () => assertSucceeds(setDoc(refBp, bpBorrador())));
await check("docente NO lo pasa a approved", () =>
  assertFails(updateDoc(refBp, { estado: "approved" })));
await check("admin lo pasa a approved", () =>
  assertSucceeds(updateDoc(doc(admin, "bp_actividades", refBp.id), { estado: "approved" })));

console.log("\naiCache (por docente)");
const cache = (uid, resto = "planificacion:abc.def") => `${uid}:${resto}`;
const entrada = { module: "planificacion", response: "ok", createdAt: new Date(), expiresAt: new Date(), ttlHours: 24 };
await check("docente escribe su propia entrada", () =>
  assertSucceeds(setDoc(doc(docente, "aiCache", cache(DOCENTE)), entrada)));
await check("docente lee su propia entrada", () =>
  assertSucceeds(getDoc(doc(docente, "aiCache", cache(DOCENTE)))));
await check("docente lee su clave semántica aún inexistente (miss)", () =>
  assertSucceeds(getDoc(doc(docente, "aiCache", cache(DOCENTE, "planificacion:sem:x.y")))));
await check("docente NO escribe en la caché de otro", () =>
  assertFails(setDoc(doc(docente, "aiCache", cache(OTRO)), entrada)));
await check("docente NO lee la caché de otro", () =>
  assertFails(getDoc(doc(docente, "aiCache", cache(OTRO)))));
await check("docente NO escribe claves sin uid (formato anterior)", () =>
  assertFails(setDoc(doc(docente, "aiCache", "planificacion:sem:x.y"), entrada)));
await check("docente NO usa su uid como prefijo parcial", () =>
  assertFails(setDoc(doc(docente, "aiCache", `${DOCENTE}x:planificacion:a.b`), entrada)));
await check("docente NO borra su entrada", () =>
  assertFails(deleteDoc(doc(docente, "aiCache", cache(DOCENTE)))));
await check("anónimo NO lee", () =>
  assertFails(getDoc(doc(anonimo, "aiCache", cache(DOCENTE)))));
await check("admin lista toda la caché", () =>
  assertSucceeds(getDocs(collection(admin, "aiCache"))));
await check("docente NO lista toda la caché", () =>
  assertFails(getDocs(collection(docente, "aiCache"))));
await check("admin purga una entrada", () =>
  assertSucceeds(deleteDoc(doc(admin, "aiCache", cache(DOCENTE)))));

console.log("\ndiseñoCurricular (comodín: el compilador no admite ñ en la ruta)");
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "diseñoCurricular", "malla-1"), { area: "Lenguas Extranjeras" });
});
await check("docente lee diseñoCurricular", () =>
  assertSucceeds(getDoc(doc(docente, "diseñoCurricular", "malla-1"))));
await check("anónimo NO lee diseñoCurricular", () =>
  assertFails(getDoc(doc(anonimo, "diseñoCurricular", "malla-1"))));
await check("docente NO escribe diseñoCurricular", () =>
  assertFails(setDoc(doc(docente, "diseñoCurricular", "malla-2"), { area: "x" })));
await check("admin escribe diseñoCurricular", () =>
  assertSucceeds(setDoc(doc(admin, "diseñoCurricular", "malla-2"), { area: "x" })));
await check("el comodín no abre colecciones sin regla (lectura)", () =>
  assertFails(getDoc(doc(docente, "coleccionSinRegla", "x"))));
await check("el comodín no abre colecciones sin regla (escritura)", () =>
  assertFails(setDoc(doc(docente, "coleccionSinRegla", "x"), { a: 1 })));
await check("el comodín no abre colecciones con regla propia (config)", () =>
  assertFails(setDoc(doc(docente, "config", "ia-gateway"), { priority: ["openai"] })));
await check("el comodín no abre la colección sin tilde (disenoCurricular)", () =>
  assertFails(getDoc(doc(docente, "disenoCurricular", "malla-1"))));

console.log("\nsecuenciasOficiales (solo admin)");
await check("admin escribe y lee una secuencia oficial", async () => {
  await assertSucceeds(setDoc(doc(admin, "secuenciasOficiales", "s1"), { nivel: "Primaria", grado: "4to" }));
  await assertSucceeds(getDoc(doc(admin, "secuenciasOficiales", "s1")));
});
await check("docente NO lee secuencias oficiales", () =>
  assertFails(getDoc(doc(docente, "secuenciasOficiales", "s1"))));
await check("docente NO escribe secuencias oficiales", () =>
  assertFails(setDoc(doc(docente, "secuenciasOficiales", "s2"), { nivel: "Primaria" })));
await check("anónimo NO lee secuencias oficiales", () =>
  assertFails(getDoc(doc(anonimo, "secuenciasOficiales", "s1"))));

console.log("\nSin cambios: bancoAprendizaje");
await check("docente crea secuencia cosechada propia", () =>
  assertSucceeds(setDoc(nuevo(docente, "bancoAprendizaje"), { estado: "cosechada", procedencia: { docenteUid: DOCENTE } })));
await check("docente NO crea secuencia validada", () =>
  assertFails(setDoc(nuevo(docente, "bancoAprendizaje"), { estado: "validada", procedencia: { docenteUid: DOCENTE } })));

console.log("\nEtapa E: créditos y cupo por grado + asignatura");
const CLAVE = "secundaria__2do-secundaria__ingles";
const DIA = 24 * 60 * 60 * 1000;
const cupo = (extra = {}) => ({
  planId: `p-${++n}`, tema: "My Family", tituloNormalizado: "my family",
  nivel: "Secundaria", grado: "2do Secundaria", asignatura: "Inglés", seccion: "A",
  fechaInicio: "2026-11-02", numSemanas: 4,
  generadoEn: serverTimestamp(), desbloqueoEn: Timestamp.fromMillis(Date.now() + 15 * DIA),
  via: "cupo", ...extra,
});
const sembrarCupo = (uid, datos) => env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "usuarios", uid, "cuposGrado", CLAVE), datos);
});
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "usuarios", DOCENTE), { nombre: "Docente", creditosPlanificacionDisponibles: 2 });
});
await check("docente NO se sube créditos", () =>
  assertFails(updateDoc(doc(docente, "usuarios", DOCENTE), { creditosPlanificacionDisponibles: 99 })));
await check("docente NO se crea un campo de créditos con saldo", () =>
  assertFails(updateDoc(doc(docente, "usuarios", DOCENTE), { creditos: 5 })));
await check("docente sigue editando su perfil institucional", () =>
  assertSucceeds(setDoc(doc(docente, "usuarios", DOCENTE), {
    perfilInstitucional: { nombreCentro: "Liceo X", perfilCompletado: true },
    perfilInstitucionalCompleto: true, perfilActualizadoEn: serverTimestamp(), centroId: "12345",
  }, { merge: true })));
await check("docente NO crea su perfil con créditos", () =>
  assertFails(setDoc(doc(env.authenticatedContext("nuevo-1", { email: "n@ejemplo.com", email_verified: true }).firestore(), "usuarios", "nuevo-1"), { creditos: 10 })));
await check("registro normal (sin créditos) sigue funcionando", () =>
  assertSucceeds(setDoc(doc(env.authenticatedContext("nuevo-2", { email: "m@ejemplo.com", email_verified: true }).firestore(), "usuarios", "nuevo-2"), { nombre: "M", usoMensual: "Pendiente de completar" }, { merge: true })));
await check("admin sí asigna créditos", () =>
  assertSucceeds(updateDoc(doc(admin, "usuarios", DOCENTE), { creditosPlanificacionDisponibles: 2 })));

console.log("\nS1: suscripción y campos protegidos del perfil");
const FUTURO = Timestamp.fromMillis(Date.now() + 365 * DIA);
const ctxDe = (uid) => env.authenticatedContext(uid, { email: `${uid}@ejemplo.com`, email_verified: true }).firestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "usuarios", "susc-1"), { nombre: "S", rol: "docente", subscriptionStatus: "suspended", creditos: 1 });
  await setDoc(doc(ctx.firestore(), "usuarios", "susc-2"), { nombre: "T", subscriptionStatus: "active" });
  await setDoc(doc(ctx.firestore(), "usuarios", "susc-3"), { nombre: "U", subscriptionStatus: "active" });
});
const s1 = ctxDe("susc-1");
await check("docente NO se activa la suscripción", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { subscriptionStatus: "active" })));
await check("docente NO extiende subscriptionEndAt", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { subscriptionEndAt: FUTURO })));
await check("docente NO extiende graceEndsAt", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { graceEndsAt: FUTURO })));
await check("docente NO borra subscriptionStatus", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { subscriptionStatus: deleteField() })));
await check("docente NO sube créditos", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { creditos: 5 })));
await check("docente NO se da créditos vía usoMensual", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { usoMensual: { creditosDisponibles: 99 } })));
await check("docente NO cambia su rol", () =>
  assertFails(updateDoc(doc(s1, "usuarios", "susc-1"), { rol: "director" })));
// Payloads exactos de checkAndSyncExpiration (subscriptionService.js:93-94)
const s2 = ctxDe("susc-2");
await check("vencimiento: active → grace_period", () =>
  assertSucceeds(updateDoc(doc(s2, "usuarios", "susc-2"), { subscriptionStatus: "grace_period" })));
await check("vencimiento: grace_period → suspended", () =>
  assertSucceeds(updateDoc(doc(s2, "usuarios", "susc-2"), { subscriptionStatus: "suspended", suspendedAt: serverTimestamp() })));
await check("vencimiento: active → suspended", () =>
  assertSucceeds(updateDoc(doc(ctxDe("susc-3"), "usuarios", "susc-3"), { subscriptionStatus: "suspended", suspendedAt: serverTimestamp() })));
await check("admin sí activa la suscripción", () =>
  assertSucceeds(updateDoc(doc(admin, "usuarios", "susc-1"), { subscriptionStatus: "active", subscriptionEndAt: FUTURO, activatedBy: "admin-1" })));

const registro = (uid, extra = {}) => ({
  uid, nombre: "Nuevo", email: `${uid}@ejemplo.com`, rol: "docente", cargo: "Docente",
  estado: "pendiente", fechaCreacion: serverTimestamp(), actualizadoEn: serverTimestamp(),
  suscripcion: "Pendiente de completar", temaActivo: "Pendiente de completar",
  usoMensual: "Pendiente de completar", ...extra,
});
await check("registro completo (RegistroPage) funciona", () =>
  assertSucceeds(setDoc(doc(ctxDe("nuevo-3"), "usuarios", "nuevo-3"), registro("nuevo-3"), { merge: true })));
await check("NO crea perfil con estado alterado", () =>
  assertFails(setDoc(doc(ctxDe("nuevo-4"), "usuarios", "nuevo-4"), registro("nuevo-4", { estado: "activo" }))));
await check("NO crea perfil con suscripcion alterada", () =>
  assertFails(setDoc(doc(ctxDe("nuevo-5"), "usuarios", "nuevo-5"), registro("nuevo-5", { suscripcion: "Premium" }))));
await check("NO crea perfil con subscriptionStatus", () =>
  assertFails(setDoc(doc(ctxDe("nuevo-6"), "usuarios", "nuevo-6"), registro("nuevo-6", { subscriptionStatus: "active" }))));
await check("NO crea perfil con rol fuera de la lista", () =>
  assertFails(setDoc(doc(ctxDe("nuevo-7"), "usuarios", "nuevo-7"), registro("nuevo-7", { rol: "admin" }))));

await check("docente reserva cupo libre", () =>
  assertSucceeds(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE), cupo(), { merge: true })));
await check("NO reemplaza el cupo antes del desbloqueo", () =>
  assertFails(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE), cupo(), { merge: true })));
await check("NO borra el cupo para liberar el grado", () =>
  assertFails(deleteDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE))));
await check("NO reserva con desbloqueo a menos de 13 días", () =>
  assertFails(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", "secundaria__3ro-secundaria__ingles"),
    cupo({ desbloqueoEn: Timestamp.fromMillis(Date.now() + 3 * DIA) }))));
await check("NO reserva con clave inventada", () =>
  assertFails(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", "secundaria__2do-secundaria__ingles-b"), cupo())));
await check("NO reserva con campos extra", () =>
  assertFails(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", "secundaria__4to-secundaria__ingles"), cupo({ extra: 1 }))));
await check("otro docente NO lee el cupo ajeno", () =>
  assertFails(getDoc(doc(env.authenticatedContext(OTRO, { email: "o@ejemplo.com", email_verified: true }).firestore(), "usuarios", DOCENTE, "cuposGrado", CLAVE))));
await check("con 1 crédito (baja en la misma transacción) sí reemplaza", () =>
  assertSucceeds(runTransaction(docente, async (tx) => {
    tx.update(doc(docente, "usuarios", DOCENTE), { creditosPlanificacionDisponibles: 1 });
    tx.set(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE), cupo({ via: "credito" }), { merge: true });
  })));
await check("NO reemplaza diciendo 'credito' sin descontarlo", () =>
  assertFails(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE), cupo({ via: "credito" }), { merge: true })));
await sembrarCupo(DOCENTE, { ...cupo(), generadoEn: Timestamp.fromMillis(Date.now() - 20 * DIA), desbloqueoEn: Timestamp.fromMillis(Date.now() - DIA) });
await check("pasado el desbloqueo, sí reemplaza", () =>
  assertSucceeds(setDoc(doc(docente, "usuarios", DOCENTE, "cuposGrado", CLAVE), cupo(), { merge: true })));

const ilimitado = env.authenticatedContext("ilim-1", { email: "Cesar.Baez@docente.edu.do", email_verified: true }).firestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  await setDoc(doc(ctx.firestore(), "limitesIlimitados", "cesar.baez@docente.edu.do"), { correo: "cesar.baez@docente.edu.do" });
});
await sembrarCupo("ilim-1", { ...cupo(), generadoEn: Timestamp.fromMillis(Date.now()), desbloqueoEn: Timestamp.fromMillis(Date.now() + 15 * DIA) });
await check("correo de la lista: reemplaza sin esperar", () =>
  assertSucceeds(setDoc(doc(ilimitado, "usuarios", "ilim-1", "cuposGrado", CLAVE), cupo({ via: "ilimitado" }), { merge: true })));
await check("correo de la lista lee su propia entrada", () =>
  assertSucceeds(getDoc(doc(ilimitado, "limitesIlimitados", "cesar.baez@docente.edu.do"))));
await check("docente NO lee la entrada de otro", () =>
  assertFails(getDoc(doc(docente, "limitesIlimitados", "cesar.baez@docente.edu.do"))));
await check("docente NO se agrega a la lista", () =>
  assertFails(setDoc(doc(docente, "limitesIlimitados", "docente@ejemplo.com"), { correo: "docente@ejemplo.com" })));
await check("admin edita la lista", () =>
  assertSucceeds(setDoc(doc(admin, "limitesIlimitados", "otro@ejemplo.com"), { correo: "otro@ejemplo.com" })));

// ── Panel de admin cerrado (plan-panel-admin, dic 2026) ─────────────────────
// Un docente (verificado o no) y una cuenta @docenteos.com SIN verificar no
// leen ni escriben lo que usa el panel. @docenteos.com verificado sí entra.
console.log("\nPanel de admin cerrado");
const dominioSinVerificar = env.authenticatedContext("dom-sv", { email: "intruso@docenteos.com", email_verified: false }).firestore();
const dominioVerificado = env.authenticatedContext("dom-v", { email: "equipo@docenteos.com", email_verified: true }).firestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const col of ["configuracionGlobal", "promptsIA", "admin_potente_ia_trabajos", "aiLogs", "le_insights", "paymentReports", "payments", "auditoria"]) {
    await setDoc(doc(db, col, "p1"), { x: 1 });
  }
  await setDoc(doc(db, "usuarios", OTRO), { nombre: "Otro" });
});
const PANEL_SOLO_ADMIN = ["configuracionGlobal", "promptsIA", "admin_potente_ia_trabajos", "aiLogs", "le_insights", "paymentReports", "payments", "auditoria"];
for (const [quien, db] of [["docente", docente], ["@docenteos.com sin verificar", dominioSinVerificar]]) {
  for (const col of PANEL_SOLO_ADMIN) {
    await check(`${quien} NO lee ${col}`, () => assertFails(getDoc(doc(db, col, "p1"))));
  }
  await check(`${quien} NO escribe configuracionGlobal`, () =>
    assertFails(setDoc(doc(db, "configuracionGlobal", "seguridad"), { x: 1 })));
  await check(`${quien} NO escribe config/ia-gateway`, () =>
    assertFails(setDoc(doc(db, "config", "ia-gateway"), { priority: ["openai"] })));
  await check(`${quien} NO escribe curricularContent`, () =>
    assertFails(setDoc(doc(db, "curricularContent", "m1"), { area: "x" })));
  await check(`${quien} NO lee el perfil de otro docente`, () =>
    assertFails(getDoc(doc(db, "usuarios", OTRO))));
}
await check("docente NO se agrega a admins/", () =>
  assertFails(setDoc(doc(docente, "admins", DOCENTE), { activo: true })));
await check("@docenteos.com sin verificar NO se agrega a admins/", () =>
  assertFails(setDoc(doc(dominioSinVerificar, "admins", "dom-sv"), { activo: true })));
await check("docente NO se cambia el rol a admin", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "usuarios", "rol-1"), { nombre: "R", rol: "docente" });
  });
  await assertFails(updateDoc(doc(ctxDe("rol-1"), "usuarios", "rol-1"), { rol: "admin" }));
});
await check("@docenteos.com verificado lee configuracionGlobal", () =>
  assertSucceeds(getDoc(doc(dominioVerificado, "configuracionGlobal", "p1"))));
await check("admin@docenteos.com lee aiLogs", () =>
  assertSucceeds(getDoc(doc(admin, "aiLogs", "p1"))));

// ── Cuenta sin correo verificado (alta por la API de Firebase Auth) ──────────
// La pantalla de registro filtra el dominio, pero Firebase Auth acepta altas
// por su API con cualquier correo. Sin verificar no lee ni crea en lo
// compartido; su propio perfil (usuarios/{uid}) sigue igual.
console.log("\nCuenta sin correo verificado");
const sinVerificar = env.authenticatedContext("sv-1", { email: "alguien@gmail.com", email_verified: false }).firestore();
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for (const col of ["curricularContent", "knowledgeSources", "bic_planes", "ke_estilos", "bancoAprendizaje", "bp_temas", "config", "centros", "materiales", "fuentesOficiales", "curriculos"]) {
    await setDoc(doc(db, col, "c1"), { x: 1 });
  }
});
for (const col of ["curricularContent", "knowledgeSources", "bic_planes", "ke_estilos", "bancoAprendizaje", "bp_temas", "config", "centros", "materiales", "fuentesOficiales", "curriculos"]) {
  await check(`sin verificar NO lee ${col}`, () => assertFails(getDoc(doc(sinVerificar, col, "c1"))));
}
await check("sin verificar NO crea centros", () =>
  assertFails(setDoc(nuevo(sinVerificar, "centros"), { nombre: "X" })));
await check("sin verificar NO crea payments", () =>
  assertFails(setDoc(nuevo(sinVerificar, "payments"), { monto: 1 })));
await check("sin verificar NO crea auditoria", () =>
  assertFails(setDoc(nuevo(sinVerificar, "auditoria"), { accion: "x" })));
await check("sin verificar NO crea en bic_planes", () =>
  assertFails(setDoc(nuevo(sinVerificar, "bic_planes"), bicItem("sv-1"))));
await check("sin verificar NO crea borrador en bp_temas", () =>
  assertFails(setDoc(nuevo(sinVerificar, "bp_temas"), bpBorrador("sv-1"))));
await check("sin verificar SÍ crea su propio perfil (registro)", () =>
  assertSucceeds(setDoc(doc(sinVerificar, "usuarios", "sv-1"), { uid: "sv-1", nombre: "S", estado: "pendiente" })));
await check("docente verificado sigue leyendo curricularContent", () =>
  assertSucceeds(getDoc(doc(docente, "curricularContent", "c1"))));
await check("docente verificado sigue creando centros", () =>
  assertSucceeds(setDoc(nuevo(docente, "centros"), { nombre: "Liceo" })));

await env.cleanup();
console.log(`\n${pasos} ok, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
