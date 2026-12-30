/**
 * test-borrado-cuenta.mjs — borrado de los datos de un docente desde el panel admin.
 *
 * Fija con el emulador, y con las reglas del repo, que se borra TODO lo del docente
 * elegido fuera de usuarios/{uid}, que lo de otro docente queda intacto, que pagos y
 * auditoría se conservan, y que un docente no puede borrar a otro.
 *
 * Requiere Java (lo usa el emulador). Ejecutar: npm run test:rules
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { initializeTestEnvironment, assertFails } from "@firebase/rules-unit-testing";
import { collection, doc, getDoc, getDocs, setDoc } from "firebase/firestore";
import {
  borrarDatosDocente, confirmacionCorrecta, contarDatosDocente, esCuentaSinLimite, motivoNoBorrable,
} from "../src/services/borradoCuentaService.js";

const A = "docenteAAA";
const B = "docenteAAAB"; // empieza igual que A a propósito: el prefijo no debe alcanzarlo

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};

const env = await initializeTestEnvironment({
  projectId: "demo-docenteos",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") },
});
await env.clearFirestore();

const admin = env.authenticatedContext("admin-1", { email: "admin@docenteos.com", email_verified: true }).firestore();
const docenteB = env.authenticatedContext(B, { email: "b@docente.edu.do", email_verified: true }).firestore();

// Rutas de cada docente fuera de usuarios/{uid}, por grupo del panel
const PLANES = 30; // más de una página (25)
const rutasDe = (u) => ({
  planificaciones: Array.from({ length: PLANES }, (_, i) => [`planificaciones/plan-${u}-${i}`, { usuario: u }]),
  registros: [[`registrosCalificaciones/${u}_c1`, {}], [`registrosCalificaciones/${u}_c2`, {}]],
  horarios: [[`horariosCursos/${u}_c1`, {}]],
  sesiones: [[`sesiones-aula/ses-${u}`, { usuario: u }]],
  ia: [
    [`aiLogs/log-${u}`, { uid: u }], [`historialIA/his-${u}`, { usuarioUid: u }],
    [`le_eventos/ev-${u}`, { userId: u }], [`aiCache/${u}:modulo:clave`, {}],
  ],
  bancos: [
    ...["bic_planes", "bic_versiones", "bic_actividades", "bic_instrumentos",
      "bp_temas", "bp_actividades", "bp_instrumentos", "bp_recursos", "bp_neae"]
      .map((c) => [`${c}/x-${u}`, { creadoPor: u }]),
    [`bic_auditorias/x-${u}`, { auditadoPor: u }],
    [`bancoAprendizaje/x-${u}`, { procedencia: { docenteUid: u } }],
    [`ke_estilos/x-${u}`, { uid: u }],
  ],
  asistente: [
    [`chat_personal/${u}/conversaciones/k1`, {}],
    [`chat_personal/${u}/conversaciones/k1/mensajes/m1`, {}],
    [`chat_personal/${u}/conversaciones/k1/mensajes/m2`, {}],
    [`chat_personal/${u}/uso/2026-12`, {}], [`chat_memoria/${u}/hechos/h1`, {}],
  ],
});
// Lo que se conserva o se borra desde la consola
const conservadosDe = (u) => [
  [`usuarios/${u}`, { email: `${u}@docente.edu.do` }], [`usuarios/${u}/cursos/c1`, {}],
  [`payments/pago-${u}`, { uid: u }], [`paymentReports/rep-${u}`, { uid: u }], [`auditoria/aud-${u}`, { usuarioUid: u }],
];

const sembrar = (u) => env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  const todo = [...Object.values(rutasDe(u)).flat(), ...conservadosDe(u)];
  await Promise.all(todo.map(([ruta, datos]) => setDoc(doc(db, ruta), datos)));
});
const existen = async (rutas) => {
  let n = 0;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const snaps = await Promise.all(rutas.map(([ruta]) => getDoc(doc(db, ruta))));
    n = snaps.filter((s) => s.exists()).length;
  });
  return n;
};
const deGrupos = (u) => Object.values(rutasDe(u)).flat();

await sembrar(A);
await sembrar(B);

console.log("\nQué cuentas se pueden borrar");
await check("un docente normal, sí", () => assert.equal(motivoNoBorrable({ id: A, email: "a@docente.edu.do" }, { uidActual: "admin-1" }), ""));
await check("la cuenta con la que se ha entrado, NO", () => assert.match(motivoNoBorrable({ id: A, email: "a@docente.edu.do" }, { uidActual: A }), /has entrado/));
await check("@docenteos.com, NO", () => assert.match(motivoNoBorrable({ id: A, email: "Admin@DocenteOS.com" }), /docenteos\.com/));
await check("sin correo, NO", () => assert.match(motivoNoBorrable({ id: A }), /correo/));
await check("en la lista sin límite, NO", () => assert.match(motivoNoBorrable({ id: A, email: "a@docente.edu.do" }, { sinLimite: true }), /sin límite/));
await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "limitesIlimitados", "duena@docente.edu.do"), {}));
await check("detecta la lista sin límite aunque cambien las mayúsculas", async () => {
  assert.equal(await esCuentaSinLimite(admin, " Duena@docente.edu.do "), true);
  assert.equal(await esCuentaSinLimite(admin, "a@docente.edu.do"), false);
});
await check("hay que escribir el correo completo", () => {
  const u = { email: "Ana@docente.edu.do" };
  assert.equal(confirmacionCorrecta(" ana@docente.edu.do ", u), true);
  assert.equal(confirmacionCorrecta("ana", u), false);
  assert.equal(confirmacionCorrecta("", {}), false);
});

console.log("\nuid no válido");
for (const malo of ["", undefined, "a/b", "a_b_c_d", "abc"]) {
  await check(`${JSON.stringify(malo)} se rechaza`, async () => {
    await assert.rejects(contarDatosDocente(admin, malo), /uid/);
    await assert.rejects(borrarDatosDocente(admin, malo), /uid/);
  });
}

console.log("\nContar");
await check("cuenta cada grupo y no borra nada", async () => {
  const esperado = Object.fromEntries(Object.entries(rutasDe(A)).map(([k, v]) => [k, v.length]));
  const grupos = await contarDatosDocente(admin, A);
  assert.deepEqual(Object.fromEntries(grupos.map((g) => [g.clave, g.cantidad])), esperado);
  assert.equal(await existen(deGrupos(A)), deGrupos(A).length);
});

console.log("\nPermisos");
await check("un docente NO puede contar ni borrar lo de otro", async () => {
  await assertFails(contarDatosDocente(docenteB, A));
  const r = await borrarDatosDocente(docenteB, A);
  assert.equal(r.borrados, 0);
  assert.ok(r.fallos.length > 0);
  assert.equal(await existen(deGrupos(A)), deGrupos(A).length);
});

console.log("\nBorrar");
await check("el admin borra todo lo del docente, sin fallos", async () => {
  const r = await borrarDatosDocente(admin, A);
  assert.deepEqual(r.fallos, []);
  assert.equal(r.borrados, deGrupos(A).length);
  assert.equal(await existen(deGrupos(A)), 0);
});
await check("lo del otro docente queda intacto", async () =>
  assert.equal(await existen([...deGrupos(B), ...conservadosDe(B)]), deGrupos(B).length + conservadosDe(B).length));
await check("se conservan el perfil, los cursos, los pagos y la auditoría", async () =>
  assert.equal(await existen(conservadosDe(A)), conservadosDe(A).length));
await check("después, contar da cero y repetir no falla", async () => {
  assert.ok((await contarDatosDocente(admin, A)).every((g) => g.cantidad === 0));
  assert.deepEqual(await borrarDatosDocente(admin, A), { borrados: 0, fallos: [] });
});
await check("no queda ningún documento suelto en planificaciones", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const snap = await getDocs(collection(ctx.firestore(), "planificaciones"));
    assert.equal(snap.size, PLANES);
  });
});

await env.cleanup();
console.log(`\n${pasos} ok, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
