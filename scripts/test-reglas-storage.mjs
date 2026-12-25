/**
 * test-reglas-storage.mjs — plan-panel-admin (dic 2026).
 *
 * Fija con el emulador de Storage que solo el admin sube PDFs oficiales, que
 * cada docente escribe solo en su carpeta de planificaciones y que una cuenta
 * sin correo verificado no lee lo compartido.
 *
 * Requiere Java. Ejecutar a mano (no está en package.json):
 *   npx firebase emulators:exec --only storage --project demo-docenteos "node scripts/test-reglas-storage.mjs"
 */
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { ref, uploadBytes, getBytes } from "firebase/storage";

let pasos = 0, fallos = 0;
const check = async (n, fn) => {
  try { await fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};

const env = await initializeTestEnvironment({
  projectId: "demo-docenteos",
  storage: { rules: readFileSync(new URL("../storage.rules", import.meta.url), "utf8") },
});

const docente = env.authenticatedContext("docente-1", { email: "docente@ejemplo.com", email_verified: true }).storage();
const dominioSinVerificar = env.authenticatedContext("dom-sv", { email: "intruso@docenteos.com", email_verified: false }).storage();
const admin = env.authenticatedContext("admin-1", { email: "admin@docenteos.com", email_verified: false }).storage();
const sinVerificar = env.authenticatedContext("sv-1", { email: "alguien@gmail.com", email_verified: false }).storage();

const PDF = new Uint8Array([37, 80, 68, 70]);
const IMG = new Uint8Array([1, 2, 3]);
await env.withSecurityRulesDisabled(async (ctx) => {
  const st = ctx.storage();
  await uploadBytes(ref(st, "bancoConocimiento/pdfs/m1.pdf"), PDF, { contentType: "application/pdf" });
  await uploadBytes(ref(st, "planificaciones/docente-2/tema.png"), IMG, { contentType: "image/png" });
});

console.log("PDFs oficiales (bancoConocimiento)");
await check("admin sube un PDF", () =>
  assertSucceeds(uploadBytes(ref(admin, "bancoConocimiento/pdfs/m2.pdf"), PDF, { contentType: "application/pdf" })));
await check("docente NO sube un PDF", () =>
  assertFails(uploadBytes(ref(docente, "bancoConocimiento/pdfs/m3.pdf"), PDF, { contentType: "application/pdf" })));
await check("@docenteos.com sin verificar NO sube un PDF", () =>
  assertFails(uploadBytes(ref(dominioSinVerificar, "bancoConocimiento/pdfs/m4.pdf"), PDF, { contentType: "application/pdf" })));
await check("docente verificado lee un PDF", () =>
  assertSucceeds(getBytes(ref(docente, "bancoConocimiento/pdfs/m1.pdf"))));
await check("sin verificar NO lee un PDF", () =>
  assertFails(getBytes(ref(sinVerificar, "bancoConocimiento/pdfs/m1.pdf"))));

console.log("\nImágenes de planificaciones");
await check("docente sube en su carpeta", () =>
  assertSucceeds(uploadBytes(ref(docente, "planificaciones/docente-1/tema.png"), IMG, { contentType: "image/png" })));
await check("docente NO sube en la carpeta de otro", () =>
  assertFails(uploadBytes(ref(docente, "planificaciones/docente-2/x.png"), IMG, { contentType: "image/png" })));
await check("sin verificar NO lee la imagen de otro", () =>
  assertFails(getBytes(ref(sinVerificar, "planificaciones/docente-2/tema.png"))));

console.log("\nResto");
await check("nadie escribe fuera de las rutas conocidas", () =>
  assertFails(uploadBytes(ref(docente, "otra/cosa.txt"), IMG)));

await env.cleanup();
console.log(`\n${pasos} ok, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
