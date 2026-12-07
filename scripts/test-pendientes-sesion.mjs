/**
 * Piezas 1 y 2 del bloqueante de la beta (PR b).
 *
 * Ejecutar:  node scripts/test-pendientes-sesion.mjs
 *
 * Pieza 1 (src/services/pendientesLocales.js): pendientes con dueño, un reintento
 * solo del uid actual, tiempo límite, clasificación al entrar (D3/D13) y cuarentena
 * (D7/D14). Pieza 2 (src/services/pendientesSesion.js y src/auth.js): «Cerrar sesión»
 * sube antes de borrar; si algo falla, no borra ni sale; «Salir sin guardar» borra;
 * nada vuelve a escribir en local después del cierre; la cuarentena no se borra.
 * Sin navegador: almacén falso en memoria; el código de las páginas se comprueba leyendo.
 * NO cubre la pantalla montada: eso es R2 en el emulador (pr-b-r2-emulador.md).
 */
import { readFileSync } from "node:fs";
import {
  CLAVE_PENDIENTES, PREFIJO_CUARENTENA, esClaveDeSesion,
} from "../src/utils/clavesLocales.js";
import {
  DIAS_CUARENTENA, clasificarAlEntrar, conTiempoLimite, leerCuarentena, leerPendientes, pendientesDe,
  registrarPendiente, reintentarPendientes, resumenPendientes, quitarPendiente,
} from "../src/services/pendientesLocales.js";
import {
  decisionesAntesDeSalir, describirPendientesSesion, registrarFuentePendientes, subirPendientesSesion,
} from "../src/services/pendientesSesion.js";
import { decidirReintentoNota, detalleConflictoNota } from "../src/utils/conflictoNota.js";
import { errorConflicto } from "../src/services/pendientesLocales.js";

let pasos = 0, fallos = 0;
const check = async (n, fn) => { try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

class AlmacenFalso {
  constructor(datos = {}) { this.m = new Map(Object.entries(datos)); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  claves() { return [...this.m.keys()].sort(); }
}
const A = "uid-docente-a", B = "uid-docente-b";
const DIA = 24 * 60 * 60 * 1000;
const nunca = () => new Promise(() => {});

console.log("\nPieza 1 — pendientes con dueño\n");

await check("sin uid no se apunta nada (no se sabría de quién es)", () => {
  const almacen = new AlmacenFalso();
  assert(registrarPendiente({ uid: "", tipo: "evidencia", id: "e1", datos: {} }, { almacen }) === false, "apuntó sin uid");
  assert(!almacen.getItem(CLAVE_PENDIENTES), "escribió");
});
await check("apuntar dos veces el mismo pendiente no lo duplica; el resumen cuenta evidencias y notas", () => {
  const almacen = new AlmacenFalso();
  registrarPendiente({ uid: A, tipo: "evidencia", id: "e1", datos: { v: 1 }, descripcion: "Evidencia 1" }, { almacen });
  registrarPendiente({ uid: A, tipo: "evidencia", id: "e1", datos: { v: 2 }, descripcion: "Evidencia 1" }, { almacen });
  registrarPendiente({ uid: A, tipo: "nota_indicador", id: "n1", datos: {}, descripcion: "Nota 1" }, { almacen });
  const r = resumenPendientes(A, { almacen });
  assert(r.total === 2 && r.evidencias === 1 && r.notas === 1, JSON.stringify(r));
  assert(leerPendientes({ almacen }).find((p) => p.id === "e1").datos.v === 2, "no actualizó");
  quitarPendiente({ uid: A, tipo: "nota_indicador", id: "n1" }, { almacen });
  assert(resumenPendientes(A, { almacen }).total === 1, "no quitó");
});
await check("reintento: solo los del uid actual; el que sube se quita, el que falla se queda con su error", async () => {
  const almacen = new AlmacenFalso();
  registrarPendiente({ uid: A, tipo: "evidencia", id: "ok", datos: { id: "ok" } }, { almacen });
  registrarPendiente({ uid: A, tipo: "evidencia", id: "mal", datos: { id: "mal" } }, { almacen });
  registrarPendiente({ uid: B, tipo: "evidencia", id: "deB", datos: { id: "deB" } }, { almacen });
  const subidos = [];
  const r = await reintentarPendientes(A, { evidencia: async (d) => { if (d.id === "mal") throw new Error("red"); subidos.push(d.id); } }, { almacen });
  assert(JSON.stringify(subidos) === '["ok"]', `subió ${subidos}`);
  assert(r.subidos.length === 1 && r.fallidos.length === 1, JSON.stringify(r));
  const quedan = leerPendientes({ almacen });
  assert(quedan.some((p) => p.id === "mal" && p.intentos === 1 && p.ultimoError === "red"), "el fallido no quedó con su error");
  assert(quedan.some((p) => p.id === "deB" && p.intentos === 0), "tocó el de B");
});
await check("tiempo límite: una subida que se queda esperando (sin conexión) cuenta como fallo", async () => {
  let error = null;
  try { await conTiempoLimite(nunca(), 30); } catch (e) { error = e; }
  assert(error?.code === "tiempo-agotado", String(error));
  const almacen = new AlmacenFalso();
  registrarPendiente({ uid: A, tipo: "evidencia", id: "e1", datos: {} }, { almacen });
  const r = await reintentarPendientes(A, { evidencia: nunca }, { almacen, tiempoLimiteMs: 30 });
  assert(r.fallidos.length === 1 && pendientesDe(A, { almacen }).length === 1, "no se quedó");
});

console.log("\nPieza 1 — al entrar: clasificación y cuarentena (D3, D7, D13, D14)\n");

const viejas = () => new AlmacenFalso({
  "docenteos_registro_notas_v1:curso-a": JSON.stringify({ n1: { valorObtenido: 21 } }),
  "docenteos_registro_borrador_v1:curso-x": JSON.stringify({ notasEstudiantes: { e: 1 } }),
  "docenteos_evidencias_plan-a_1": JSON.stringify([{ id: "ev1", texto: "sin subir", pendienteSync: true }, { id: "ev2", texto: "subida" }]),
  "docenteos_modo_aula_plan-x_2": JSON.stringify({ estadoClase: "iniciada", notas: "de otro" }),
  "docenteos_cursos_v2": "[]",
});

await check("D13: si falla la lectura de cursos y planes no se clasifica nada", () => {
  const almacen = viejas();
  const antes = almacen.claves().join();
  const r = clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: false }, { almacen });
  assert(!r.clasificado && almacen.claves().join() === antes, `cambió: ${almacen.claves()}`);
  assert(!pendientesDe(A, { almacen }).length, "adoptó pendientes sin lectura");
});
await check("D3: lo de cursos/planes del usuario se queda (y su evidencia pendienteSync se apunta para subir); lo demás, a cuarentena", () => {
  const almacen = viejas();
  const r = clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: true, ahora: 1000 }, { almacen });
  assert(almacen.getItem("docenteos_registro_notas_v1:curso-a") && almacen.getItem("docenteos_evidencias_plan-a_1"), "quitó lo suyo");
  assert(!almacen.getItem("docenteos_registro_borrador_v1:curso-x") && !almacen.getItem("docenteos_modo_aula_plan-x_2"), "dejó lo ajeno a la vista");
  assert(almacen.getItem("docenteos_cursos_v2") === "[]", "tocó una caché que es de la pieza 3");
  const p = pendientesDe(A, { almacen });
  assert(p.length === 1 && p[0].id === "ev1" && p[0].tipo === "evidencia" && p[0].datos.pendienteSync === undefined, JSON.stringify(p));
  const cuarentena = leerCuarentena({ almacen });
  assert(cuarentena.length === 2 && r.enCuarentena === 2, JSON.stringify(r));
  const borrador = cuarentena.find((c) => c.claveOriginal === "docenteos_registro_borrador_v1:curso-x");
  assert(borrador && borrador.desde === 1000 && borrador.ids[0] === "curso-x" && borrador.dueno === "cursoId" && borrador.valor.notasEstudiantes, "D14: nombre original y valor dentro");
  assert(cuarentena.every((c) => c.clave.startsWith(PREFIJO_CUARENTENA)), "prefijo");
});
await check("pendientes de otro uid → cuarentena; vuelven a su dueño cuando entra (por uid)", () => {
  const almacen = new AlmacenFalso();
  registrarPendiente({ uid: B, tipo: "evidencia", id: "deB", datos: { id: "deB" }, descripcion: "de B" }, { almacen });
  clasificarAlEntrar({ uid: A, lecturaOk: true, ahora: 5 }, { almacen });
  assert(!leerPendientes({ almacen }).length, "A ve los pendientes de B");
  assert(leerCuarentena({ almacen }).length === 1, "no fue a cuarentena");
  const r = clasificarAlEntrar({ uid: B, lecturaOk: false, ahora: 6 }, { almacen });
  assert(r.devueltas === 1 && pendientesDe(B, { almacen })[0]?.id === "deB" && !leerCuarentena({ almacen }).length, JSON.stringify(r));
});
await check("D7: la clave en cuarentena vuelve a su dueño si entra con ese curso o plan (y sus pendientes se apuntan)", () => {
  const almacen = viejas();
  clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: true, ahora: 1000 }, { almacen });
  almacen.setItem("docenteos_evidencias_plan-x_3", JSON.stringify([{ id: "evx", texto: "x", pendienteSync: true }]));
  clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: true, ahora: 2000 }, { almacen });
  const r = clasificarAlEntrar({ uid: B, cursosIds: ["curso-x"], planesIds: ["plan-x"], lecturaOk: true, ahora: 3000 }, { almacen });
  assert(almacen.getItem("docenteos_registro_borrador_v1:curso-x") && almacen.getItem("docenteos_modo_aula_plan-x_2"), "no volvieron");
  assert(pendientesDe(B, { almacen }).some((p) => p.id === "evx"), "la evidencia pendiente de B no se apuntó");
  assert(r.devueltas === 3, JSON.stringify(r));
  assert(almacen.getItem("docenteos_registro_notas_v1:curso-a") === null, "lo de A tenía que ir a cuarentena al entrar B");
});
await check("D7: sin dueño, la cuarentena se borra a los 30 días de la clasificación (D14), no antes", () => {
  const almacen = viejas();
  clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: true, ahora: 0 }, { almacen });
  clasificarAlEntrar({ uid: A, cursosIds: ["curso-a"], planesIds: ["plan-a"], lecturaOk: false, ahora: DIAS_CUARENTENA * DIA - 1 }, { almacen });
  assert(leerCuarentena({ almacen }).length === 2, "borró antes de tiempo");
  const r = clasificarAlEntrar({ uid: A, lecturaOk: false, ahora: DIAS_CUARENTENA * DIA + 1 }, { almacen });
  assert(r.borradas === 2 && !leerCuarentena({ almacen }).length, JSON.stringify(r));
});
await check("D7: «Cerrar sesión» no borra la cuarentena; sí los pendientes del que sale", () => {
  assert(!esClaveDeSesion(`${PREFIJO_CUARENTENA}abc`) && esClaveDeSesion(CLAVE_PENDIENTES), "filtro");
  const t = fuente("auth.js");
  assert(/filter\(esClaveDeSesion\)/.test(t), "auth.js no usa esClaveDeSesion para borrar");
});

console.log("\nPieza 2 — «Cerrar sesión»\n");

await check("las fuentes describen lo pendiente y suben con tiempo límite; si una falla, se informa cuál", async () => {
  const subidas = [];
  const q1 = registrarFuentePendientes("registro:c1", { describir: () => ["Nota de Ana: 21"], subir: async () => { subidas.push("registro"); } });
  const q2 = registrarFuentePendientes("modo-aula", { describir: () => ["Clase en curso"], subir: nunca });
  const q3 = registrarFuentePendientes("vacia", { describir: () => [], subir: async () => { subidas.push("vacia"); } });
  try {
    assert(describirPendientesSesion().length === 2, "describir");
    const { fallos: f } = await subirPendientesSesion({ tiempoLimiteMs: 30 });
    assert(JSON.stringify(subidas) === '["registro"]', `subió ${subidas}`);
    assert(f.length === 1 && f[0].fuente === "modo-aula" && f[0].descripciones[0] === "Clase en curso", JSON.stringify(f));
    const { fallos: f2 } = await subirPendientesSesion({ omitir: ["modo-aula"], tiempoLimiteMs: 30 });
    assert(!f2.length, "omitir no omitió");
  } finally { q1(); q2(); q3(); }
  assert(!describirPendientesSesion().length, "las fuentes no se quitaron al desmontar");
});
await check("Modo Aula con una clase en curso pide decidir antes de salir", () => {
  const q = registrarFuentePendientes("modo-aula", { describir: () => ["x"], subir: async () => {}, decision: () => ({ titulo: "Tienes una clase en curso", texto: "…", subir: "Finalizar la clase y salir", omitir: "Salir sin guardar la clase" }) });
  try {
    const d = decisionesAntesDeSalir();
    assert(d.length === 1 && d[0].fuente === "modo-aula" && d[0].omitir === "Salir sin guardar la clase", JSON.stringify(d));
  } finally { q(); }
});
await check("auth.js: sube antes de borrar; si falla lanza sin borrar ni salir; marca el cierre antes del signOut", () => {
  const t = fuente("auth.js");
  const iSubir = t.indexOf("await subirPendientesSesion(");
  const iReintento = t.indexOf("reintentarPendientes(uid");
  const iLanza = t.indexOf("throw new ErrorCierreConPendientes(unicos)");
  const iMarca = t.indexOf("marcarCierreSesion(true)");
  const iBorra = t.indexOf("borrarClavesDeSesion();");
  const iSalir = t.indexOf("await signOut(auth)");
  assert(iSubir > 0 && iReintento > iSubir && iLanza > iReintento && iMarca > iLanza && iBorra > iMarca && iSalir > iBorra, "orden");
  assert(/if \(!sinGuardar\)/.test(t), "sin la salida explícita");
});
await check("después del cierre no se escribe en local: helper de firebase, borrador del Registro y Modo Aula", () => {
  const f = fuente("firebase.js");
  assert(/const guardarMapaLocal = \(clave, mapa\) => \{\s*\/\/[^\n]*\n\s*if \(!puedeEscribirLocal\(\)\) return;/.test(f), "guardarMapaLocal");
  assert(/export const puedeEscribirLocal = \(\) =>\s*!cierreSesionEnCurso/.test(f), "puedeEscribirLocal");
  const r = fuente("pages/RegistroCalificacionesPage.jsx");
  assert(/const guardarBorradorLocal = useCallback\(\(\) => \{[\s\S]{0,300}if \(!puedeEscribirLocal\(\)\) return;/.test(r), "borrador");
  const m = fuente("pages/ModoAulaPage.jsx");
  assert((m.match(/if \(!puedeEscribirLocal\(\)\) return \/\/ pieza 2/g) || []).length === 2, "Modo Aula");
  assert(/if \(firebaseUser\) marcarCierreSesion\(false\)/.test(fuente("context/AuthContext.jsx")), "AuthContext no quita la marca al entrar");
});
await check("Registro y Modo Aula registran su fuente; las subidas llevan tiempo límite y apuntan el pendiente con dueño", () => {
  const r = fuente("pages/RegistroCalificacionesPage.jsx");
  assert(/registrarFuentePendientes\(`registro:\$\{cursoId\}`/.test(r), "fuente del Registro");
  assert(/conTiempoLimite\(guardar\(nota\), tiempoLimiteMs\)/.test(fuente("utils/registroGuardado.js")), "tiempo límite en notas");
  assert((r.match(/guardarRegistroNota\(nota\)/g) || []).length === 1, "una sola llamada directa (la de desmontar)");
  assert(/registrarPendiente\(\{\s*uid, tipo: "nota_indicador"/.test(r), "nota pendiente");
  const m = fuente("pages/ModoAulaPage.jsx");
  assert(/registrarFuentePendientes\('modo-aula'/.test(m) && /decision: \(\) =>/.test(m), "fuente de Modo Aula");
  assert(/await conTiempoLimite\(crearEvidencia\(ev\)\)/.test(m), "tiempo límite en evidencias");
  assert(/registrarPendiente\(\{ uid: auth\?\.currentUser\?\.uid \|\| '', tipo: 'evidencia'/.test(m), "evidencia pendiente");
  assert(/registrarPendiente\(\{\s*uid: auth\?\.currentUser\?\.uid \|\| "", tipo: "evidencia_legacy"/.test(fuente("services/nucleoPedagogicoService.js")), "legacy");
});
await check("App: clasifica y reintenta al entrar, reintenta al volver la conexión, avisa y enseña el diálogo de cierre", () => {
  const t = fuente("App.jsx");
  assert(/prepararPendientesAlEntrar\(\{ uid: user\?\.uid, lecturaCursos: resultado \}\)/.test(t), "al entrar");
  assert(/addEventListener\('online', alVolver\)/.test(t), "al volver la conexión");
  assert(/pendientesNube\.total > 0 &&/.test(t), "aviso");
  assert(/error instanceof ErrorCierreConPendientes/.test(t) && /<DialogoCierreSesion/.test(t), "diálogo");
});

console.log("\nPR b — reintentos idempotentes (mismo id de documento)\n");

await check("TODOS los reintentos escriben en un id fijo; ninguno usa addDoc", () => {
  const f = fuente("firebase.js");
  const cuerpo = (nombre) => { const i = f.indexOf(`export const ${nombre} =`); return f.slice(i, f.indexOf("\nexport const ", i + 10)); };
  const nota = cuerpo("guardarRegistroNota");
  assert(/doc\(db, "usuarios", uid, "cursos", String\(payload\.cursoId\), "registroNotas", notaId\)/.test(nota) && /setDoc\(\s*ref,[\s\S]*\{ merge: true \}/.test(nota) && !/addDoc/.test(nota), "notas: registroNotas/{notaId}");
  const ev = cuerpo("prepararEvidenciaEstudiante");
  assert(/"evidencias", evidenciaId\)/.test(ev) && /"evidenciasPedagogicas", evidenciaId\)/.test(ev) && !/addDoc/.test(ev), "evidencias: …/{evidenciaId}");
  assert(/String\(evidencia\.evidenciaId \|\| evidencia\.id/.test(ev), "el id de la evidencia viene de sus datos (el pendiente guarda el mismo)");
  const ses = cuerpo("guardarSesionAula");
  assert(!/addDoc/.test(ses) && /doc\(db, "sesiones-aula", String\(id\)\)/.test(ses) && /\{ merge: true \}/.test(ses), "sesiones-aula: id fijo");
  const reg = cuerpo("guardarRegistroCalificaciones");
  assert(/`\$\{user\.uid\}_\$\{cursoId\}`/.test(reg) && !/addDoc/.test(reg), "registro: {uid}_{curso}");
  const legacy = fuente("services/nucleoPedagogicoService.js");
  assert(/doc\(db, "usuarios", uid, "evidenciasPedagogicas", evidencia\.id\)/.test(legacy), "legacy: evidenciasPedagogicas/{evidencia.id}");
  const m = fuente("pages/ModoAulaPage.jsx");
  assert(/\}, \{ id: idSesionRef\.current\.id \}\)/.test(m), "Modo Aula pasa el id fijo de la sesión");
  assert(/if \(idSesionRef\.current\.clave !== claveSesion\)/.test(m), "el id se reutiliza en cada reintento de la misma clase");
});
await check("la escritura original llega DESPUÉS del tiempo límite, el reintento corre: queda UN documento", async () => {
  const almacen = new AlmacenFalso();
  const nube = new Map(); // ruta → datos
  const escribir = (ruta, datos) => { nube.set(ruta, datos); };
  const ev = { id: "modo-aula-1796571271265", texto: "sin conexión" };
  const ruta = (e) => `usuarios/${A}/evidenciasPedagogicas/${e.id}`; // misma forma que prepararEvidenciaEstudiante
  // 1) La página escribe; sin conexión la escritura se queda en cola y llega tarde (60 ms)
  let soltarOriginal;
  const original = new Promise((r) => { soltarOriginal = r; }).then(() => escribir(ruta(ev), { ...ev, de: "original" }));
  let error = null;
  try { await conTiempoLimite(original, 20); } catch (e) { error = e; }
  assert(error?.code === "tiempo-agotado", "no venció el tiempo límite");
  registrarPendiente({ uid: A, tipo: "evidencia", id: ev.id, datos: ev }, { almacen });
  // 2) Vuelve la conexión: corre el reintento, y después llega la original
  const r = await reintentarPendientes(A, { evidencia: async (d) => escribir(ruta(d), { ...d, de: "reintento" }) }, { almacen });
  soltarOriginal(); await original;
  assert(r.subidos.length === 1 && !pendientesDe(A, { almacen }).length, "el pendiente no se quitó");
  assert(nube.size === 1 && nube.has(ruta(ev)), `documentos: ${[...nube.keys()].join(", ")}`);
});

console.log("\nPR b — sin pisar una nota más nueva\n");

const BASE = Date.parse("2026-12-06T15:00:00Z"); // actualizadoEn de la nube leído al editar
const ts = (ms) => ({ toMillis: () => ms }); // como un Timestamp de Firestore
const local = { notaId: "e1_a1", valorObtenido: 12, observacion: "", fechaActualizacion: "2026-12-06T15:05:00Z" };
await check("decisión con la base: mismo valor → quitar sin escribir; nube = base → escribir; distinta de la base y otro valor → conflicto", () => {
  assert(decidirReintentoNota(local, { valorObtenido: 12, actualizadoEn: ts(BASE + 999) }, BASE) === "ya_esta", "mismo valor");
  assert(decidirReintentoNota(local, { valorObtenido: 30, actualizadoEn: ts(BASE) }, BASE) === "subir", "nube = base");
  assert(decidirReintentoNota(local, { valorObtenido: 30, actualizadoEn: ts(BASE + 1) }, BASE) === "conflicto", "nube más nueva");
  assert(decidirReintentoNota(local, { valorObtenido: 30, actualizadoEn: ts(BASE - 1) }, BASE) === "conflicto", "nube distinta (aunque «más vieja»)");
  assert(decidirReintentoNota(local, null, null) === "subir", "no existía y sigue sin existir");
  assert(decidirReintentoNota(local, { valorObtenido: 30, actualizadoEn: ts(BASE) }, undefined) === "conflicto", "base desconocida: no se pisa");
});
await check("el reloj del equipo adelantado o atrasado no cambia el resultado", () => {
  const casos = [
    [{ valorObtenido: 12, actualizadoEn: ts(BASE + 5) }, "ya_esta"],
    [{ valorObtenido: 30, actualizadoEn: ts(BASE) }, "subir"],
    [{ valorObtenido: 30, actualizadoEn: ts(BASE + 60000) }, "conflicto"],
  ];
  const realNow = Date.now;
  try {
    for (const desfase of [0, 3 * 3600_000, -3 * 3600_000, 400 * 86400_000, -400 * 86400_000]) {
      Date.now = () => realNow() + desfase;
      // La edición también lleva la hora del equipo desfasada: no debe importar
      const editada = { ...local, fechaActualizacion: new Date(Date.parse(local.fechaActualizacion) + desfase).toISOString() };
      for (const [nube, esperado] of casos) {
        const r = decidirReintentoNota(editada, nube, BASE);
        assert(r === esperado, `reloj ${desfase / 3600_000} h: ${r} en vez de ${esperado}`);
      }
    }
  } finally { Date.now = realNow; }
});
const subidorFalso = (nube, escritas) => async (nota, p = {}) => {
  const doc = nube.get(nota.notaId) || null;
  const decision = decidirReintentoNota(nota, doc, p.base);
  if (decision === "ya_esta") return;
  if (decision === "conflicto") throw errorConflicto(detalleConflictoNota(nota, doc));
  escritas.push(nota.notaId); nube.set(nota.notaId, { ...nota, actualizadoEn: ts(BASE + 100000) });
};
await check("caso 1 — otro cambió la nota en la nube: NO se sobrescribe; queda «conflicto» con los dos valores y no se reintenta sola", async () => {
  const almacen = new AlmacenFalso();
  const nube = new Map([["e1_a1", { valorObtenido: 30, actualizadoEn: ts(BASE + 60000) }]]);
  const escritas = [];
  registrarPendiente({ uid: A, tipo: "nota_indicador", id: "e1_a1", datos: local, base: BASE, descripcion: "Nota de Andrea: 12" }, { almacen });
  const r1 = await reintentarPendientes(A, { nota_indicador: subidorFalso(nube, escritas) }, { almacen });
  assert(!escritas.length && nube.get("e1_a1").valorObtenido === 30, "pisó la nota más nueva");
  const p = pendientesDe(A, { almacen })[0];
  assert(p?.estado === "conflicto" && p.conflicto.nube.valorObtenido === 30 && p.conflicto.local.valorObtenido === 12 && p.base === BASE, JSON.stringify(p));
  assert(r1.fallidos[0]?.error.startsWith("conflicto:"), r1.fallidos[0]?.error);
  assert(resumenPendientes(A, { almacen }).conflictos.length === 1, "el aviso no lo ve");
  let llamado = false;
  const r2 = await reintentarPendientes(A, { nota_indicador: async () => { llamado = true; } }, { almacen });
  assert(!llamado && r2.fallidos.length === 1, "se reintentó solo un conflicto");
});
await check("caso 2 — nadie la tocó (nube = base): se escribe; si la nube ya tenía ese valor, se quita sin escribir", async () => {
  const almacen = new AlmacenFalso();
  const nube = new Map([["e1_a1", { valorObtenido: 30, actualizadoEn: ts(BASE) }], ["e2_a1", { valorObtenido: 7, actualizadoEn: ts(BASE + 60000) }]]);
  const escritas = [];
  registrarPendiente({ uid: A, tipo: "nota_indicador", id: "e1_a1", datos: local, base: BASE }, { almacen });
  registrarPendiente({ uid: A, tipo: "nota_indicador", id: "e2_a1", datos: { ...local, notaId: "e2_a1", valorObtenido: 7 }, base: BASE }, { almacen });
  const r = await reintentarPendientes(A, { nota_indicador: subidorFalso(nube, escritas) }, { almacen });
  assert(JSON.stringify(escritas) === '["e1_a1"]' && nube.get("e1_a1").valorObtenido === 12, `escritas ${escritas}`);
  assert(r.subidos.length === 2 && !pendientesDe(A, { almacen }).length, JSON.stringify(r));
});
await check("el subidor real de notas mira la nube antes de escribir, y el docente elige en el aviso", () => {
  const s = fuente("services/subidaPendientes.js");
  const i = s.indexOf("export const subirNotaSinPisar");
  const cuerpo = s.slice(i, s.indexOf("\n};", i));
  assert(cuerpo.indexOf("leerRegistroNotaNube(") > 0 && cuerpo.indexOf("decidirReintentoNota(") > cuerpo.indexOf("leerRegistroNotaNube(") && cuerpo.indexOf("guardarRegistroNota(nota)") > cuerpo.indexOf('decision === "conflicto"'), "orden: leer → decidir → escribir");
  assert(/nota_indicador: \(nota, pendiente = \{\}\) => subirNotaSinPisar\(nota, pendiente\.base\)/.test(s), "el reintento usa subirNotaSinPisar con la base");
  const reg = fuente("pages/RegistroCalificacionesPage.jsx");
  assert(/await subirNotaSinPisar\(nota, baseNubeRef\.current\[nota\.notaId\]\);/.test(reg), "«Cerrar sesión» del Registro también");
  assert(/datos: nota, base: baseNubeRef\.current\[nota\.notaId\]/.test(reg), "el pendiente guarda la base leída");
  assert(/baseNubeRef\.current = notasRes\?\.mode === "firebase"/.test(reg), "la base sale de la lectura de la nube");
  assert(!/Date\.now|fechaActualizacion/.test(fuente("utils/conflictoNota.js").split("export const decidirReintentoNota")[1].split("export const detalleConflictoNota")[0]), "la decisión no usa la hora del equipo");
  const app = fuente("App.jsx");
  assert(/resolverConflictoNota\(p, "nube"\)/.test(app) && /resolverConflictoNota\(p, "local"\)/.test(app), "faltan las dos opciones");
});

console.log(`\nPendientes y cierre de sesión: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
