/**
 * Perfil al entrar (bloqueante de la beta, decisión D2): un fallo al leer el perfil
 * NO es «sin perfil». No manda a la bienvenida, y la bienvenida no crea cursos si el
 * docente ya tiene o si no se pudieron leer.
 *
 * Ejecutar:  node scripts/test-perfil-estado.mjs
 *
 * Cubre: estados del perfil (documento inexistente, completo, incompleto, error),
 * destino del router, qué cursos crea la bienvenida, y el código del router, del
 * AuthContext y de la bienvenida (el proyecto no tiene jsdom).
 * NO cubre: la pantalla montada. Eso se comprueba en el emulador (R4 en
 * bloqueante-diseno.md), con una cuenta de prueba cuya lectura del perfil está denegada.
 */
import { readFileSync } from "node:fs";
import {
  MOTIVO_SIN_CONEXION, MOTIVO_SIN_CONFIRMAR, TIEMPO_CONFIRMAR_PERFIL_MS,
  AVISO_CURSOS_EXISTENTES, avisoBienvenidaCursos, cursosParaAutocrear, destinoDelUsuario, estadoPerfilDesdeDocumento, estadoPerfilDesdeError,
} from "../src/utils/estadoPerfil.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const igual = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado: ${JSON.stringify(b)}\n      obtenido: ${JSON.stringify(a)}`); };
const verdad = (v, m) => { if (!v) throw new Error(m); };
const snap = (datos, fromCache = false) => ({ exists: () => datos !== null, data: () => datos ?? undefined, metadata: { fromCache } });
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

console.log("\nPerfil al entrar (D2)\n");

check("documento inexistente → «sin_perfil» (docente nuevo: bienvenida)", () => {
  igual(estadoPerfilDesdeDocumento(snap(null)), { estado: "sin_perfil", completo: false, motivo: "" }, "inexistente");
  igual(estadoPerfilDesdeDocumento(null), { estado: "sin_perfil", completo: false, motivo: "" }, "null");
});
check("documento con perfil completo → «listo», completo", () => {
  igual(estadoPerfilDesdeDocumento(snap({ perfilInstitucionalCompleto: true })), { estado: "listo", completo: true, motivo: "" }, "completo");
});
check("documento sin perfil completo → «listo», incompleto (bienvenida, como antes)", () => {
  igual(estadoPerfilDesdeDocumento(snap({ email: "x" })), { estado: "listo", completo: false, motivo: "" }, "incompleto");
});
check("fallo de lectura → «error» con su motivo (NO «sin_perfil»)", () => {
  igual(estadoPerfilDesdeError({ code: "permission-denied" }), { estado: "error", completo: false, motivo: "permission-denied" }, "error");
  igual(estadoPerfilDesdeError(undefined).estado, "error", "sin objeto");
});

check("sin conexión: «no existe» sacado de la caché NO es «sin_perfil»: se espera al servidor (cargando)", () => {
  igual(estadoPerfilDesdeDocumento(snap(null, true)), { estado: "cargando", completo: false, motivo: MOTIVO_SIN_CONFIRMAR }, "caché");
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "cargando", perfilCompleto: false }), "cargando", "no va a la bienvenida");
  igual(estadoPerfilDesdeDocumento(snap(null, false)).estado, "sin_perfil", "del servidor sí es «sin perfil»");
  igual(estadoPerfilDesdeDocumento(snap({ perfilInstitucionalCompleto: true }, true)), { estado: "listo", completo: true, motivo: "" }, "existe en la caché: sirve");
});
check("sin conexión: si el servidor no confirma a tiempo, error con «Reintentar» (no bienvenida)", () => {
  verdad(TIEMPO_CONFIRMAR_PERFIL_MS > 0 && TIEMPO_CONFIRMAR_PERFIL_MS <= 15000, `tiempo ${TIEMPO_CONFIRMAR_PERFIL_MS}`);
  verdad(/sin conexión/.test(MOTIVO_SIN_CONEXION), MOTIVO_SIN_CONEXION);
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "error", perfilCompleto: false }), "error", "pantalla de error");
});
check("destino: error → pantalla de error; nunca la bienvenida", () => {
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "error", perfilCompleto: false }), "error", "error");
});
check("destino: el resto como antes (login, inicio, bienvenida, cargando)", () => {
  igual(destinoDelUsuario({ user: null }), "/login", "sin usuario");
  igual(destinoDelUsuario({ user: undefined }), "cargando", "auth sin resolver");
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "cargando" }), "cargando", "perfil cargando");
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "listo", perfilCompleto: true }), "/", "completo");
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "listo", perfilCompleto: false }), "/bienvenida", "incompleto");
  igual(destinoDelUsuario({ user: { uid: "a" }, perfilEstado: "sin_perfil", perfilCompleto: false }), "/bienvenida", "sin perfil");
});

check("bienvenida: crea un curso por grado solo si la nube dice que no hay ninguno", () => {
  igual(cursosParaAutocrear({ success: true, mode: "firebase", data: [] }, ["1ro Secundaria", "2do Secundaria"]),
    { crear: ["1ro Secundaria", "2do Secundaria"], motivo: "" }, "sin cursos");
});
check("bienvenida: si ya tiene cursos, no crea ninguno (no duplica)", () => {
  igual(cursosParaAutocrear({ success: true, mode: "firebase", data: [{ id: "c1" }] }, ["1ro Secundaria"]),
    { crear: [], motivo: "ya_tiene_cursos" }, "con cursos");
});
check("bienvenida: si la lectura falló o no fue de la nube, no crea ninguno", () => {
  for (const lectura of [null, { success: false, mode: "local", data: [] }, { success: true, mode: "local", data: [] }, { success: false, error: new Error("x") }]) {
    igual(cursosParaAutocrear(lectura, ["1ro Secundaria"]), { crear: [], motivo: "sin_lectura" }, JSON.stringify(lectura));
  }
});

check("bienvenida: con cursos enseña «Ya tienes cursos; los nuevos se crean desde Cursos»; si no, nada", () => {
  igual(AVISO_CURSOS_EXISTENTES, "Ya tienes cursos; los nuevos se crean desde Cursos.", "texto");
  igual(avisoBienvenidaCursos({ success: true, mode: "firebase", data: [{ id: "c1" }] }), AVISO_CURSOS_EXISTENTES, "con cursos");
  igual(avisoBienvenidaCursos({ success: true, mode: "firebase", data: [] }), "", "sin cursos");
  igual(avisoBienvenidaCursos({ success: false }), "", "sin lectura");
});

console.log("\nCódigo (sin jsdom)\n");
check("AuthContext: el error del onSnapshot pone «error», no «sin_perfil»", () => {
  const t = fuente("context/AuthContext.jsx");
  const i = t.indexOf("(err) => {");
  verdad(i > 0, "no hay manejador de error");
  const bloque = t.slice(i, t.indexOf("},", i));
  verdad(/estadoPerfilDesdeError\(err\)/.test(bloque) && /setPerfilEstado\(estado\.estado\)/.test(bloque), bloque);
  verdad(/reintentarPerfil/.test(t) && /intentoPerfil/.test(t), "falta «Reintentar»");
});
check("AuthContext: el snapshot sin confirmar no toca el perfil ni la suscripción, espera y pasa a error; el siguiente lo cancela", () => {
  const t = fuente("context/AuthContext.jsx");
  const i = t.indexOf("if (estado.motivo === MOTIVO_SIN_CONFIRMAR) {");
  verdad(i > 0, "no distingue el snapshot sin confirmar");
  const bloque = t.slice(i, t.indexOf("dejarDeEsperar()\n", i));
  verdad(/setTimeout\(/.test(bloque) && /TIEMPO_CONFIRMAR_PERFIL_MS/.test(bloque), "sin tiempo de espera");
  verdad(/setPerfilEstado\('error'\)/.test(bloque) && /setMotivoPerfil\(MOTIVO_SIN_CONEXION\)/.test(bloque), "no pasa a error");
  verdad(/\n\s*return\n/.test(bloque), "no sale antes de tocar el perfil");
  verdad(t.indexOf("checkAndSyncExpiration(uid, datos)") > i + bloque.length, "la suscripción se revisa con un documento sin confirmar");
  verdad((t.match(/dejarDeEsperar\(\)/g) || []).length >= 3, "no se cancela la espera (snapshot, error, limpieza)");
  verdad(/return \(\) => \{ dejarDeEsperar\(\); unsubFirestore\(\) \}/.test(t), "la limpieza no cancela la espera");
});
check("Router: con perfil en error enseña la pantalla de error (con «Reintentar» y «Cerrar sesión»)", () => {
  const t = fuente("main.jsx");
  verdad(/destinoDelUsuario\(/.test(t), "no usa destinoDelUsuario");
  verdad(/salida === 'error'[\s\S]{0,120}PantallaErrorPerfil/.test(t), "no corta en la pantalla de error");
  verdad(/Reintentar/.test(t) && /cerrarSesion\(\)/.test(t), "faltan botones");
});
check("Bienvenida: lee los cursos ANTES de guardar el perfil y crea solo los que decide cursosParaAutocrear", () => {
  const t = fuente("pages/BienvenidaPage.jsx");
  const lee = t.indexOf("await obtenerCursos()");
  const guarda = t.indexOf("await guardarPerfilInstitucional(");
  verdad(lee > 0 && guarda > lee, "la lectura de cursos no va antes de guardar el perfil");
  verdad(/cursosParaAutocrear\(lecturaCursos, gradosDocente\)/.test(t), "no decide con cursosParaAutocrear");
  verdad(/for \(let idx = 0; idx < gradosACrear\.length; idx\+\+\)/.test(t), "crea con gradosDocente en vez de gradosACrear");
  verdad(/avisoBienvenidaCursos\(lectura\)/.test(t) && /\{avisoCursos && \(/.test(t), "no enseña el aviso de cursos existentes");
});

console.log(`\nPerfil al entrar: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
