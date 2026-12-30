/**
 * test-recuperar-contrasena.mjs — «¿Olvidó su contraseña?» del login.
 *
 * Fija que el mensaje no revela si una cuenta existe, que la cuenta admin no pide
 * el correo y que el login usa el envío real de Firebase.
 *
 * Ejecutar: node scripts/test-recuperar-contrasena.mjs
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  MENSAJE_CUENTA_ADMIN, MENSAJE_ENLACE_ENVIADO, MENSAJE_FALTA_CORREO,
  motivoParaNoEnviar, resultadoRecuperacion,
} from "../src/utils/recuperarContrasena.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => {
  try { fn(); pasos += 1; console.log(`  ✓ ${n}`); }
  catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); }
};

const login = readFileSync(new URL("../src/pages/LoginPage.jsx", import.meta.url), "utf8");

// La validación REAL del login, sacada del archivo: si cambia allí, cambia aquí
const trozo = login.match(/const DOMINIO = [\s\S]*?\nfunction validarCorreo[\s\S]*?\n}\n/)?.[0];
assert.ok(trozo, "no se encontró validarCorreo en LoginPage.jsx");
const { validarCorreo, ADMIN } = new Function(`${trozo}; return { validarCorreo, ADMIN }`)();
const motivo = (correo) => motivoParaNoEnviar(correo, { correoAdmin: ADMIN, validarCorreo });

console.log("\nAntes de enviar");
check("sin correo: pide escribirlo", () => assert.equal(motivo("  "), MENSAJE_FALTA_CORREO));
check("sin definir: pide escribirlo", () => assert.equal(motivo(undefined), MENSAJE_FALTA_CORREO));
check("correo mal escrito: no se envía", () => assert.match(motivo("docente@"), /inválido/));
check("otro dominio: no se envía", () => assert.match(motivo("docente@gmail.com"), /institucionales/));
check("cuenta admin: se remite a la consola", () => assert.equal(motivo(" Admin@DocenteOS.com "), MENSAJE_CUENTA_ADMIN));
check("correo institucional: se puede enviar", () => assert.equal(motivo(" Ana.Perez@docente.edu.do "), ""));

console.log("\nDespués de enviar");
check("enviado: mensaje neutro", () => assert.deepEqual(resultadoRecuperacion(), { enviado: true, texto: MENSAJE_ENLACE_ENVIADO }));
for (const codigo of ["auth/user-not-found", "auth/user-disabled"]) {
  check(`${codigo}: idéntico a enviado (no revela la cuenta)`, () =>
    assert.deepEqual(resultadoRecuperacion(codigo), resultadoRecuperacion()));
}
for (const [codigo, texto] of [
  ["auth/too-many-requests", /Demasiados intentos/],
  ["auth/quota-exceeded", /mañana/],
  ["auth/network-request-failed", /conexión/],
  ["auth/otro-error", /No se pudo enviar/],
]) {
  check(`${codigo}: error visible`, () => {
    const r = resultadoRecuperacion(codigo);
    assert.equal(r.enviado, false);
    assert.match(r.texto, texto);
  });
}

console.log("\nEl login lo usa");
check("envía con sendPasswordResetEmail", () => {
  assert.match(login, /return sendPasswordResetEmail\(auth, correo\)/);
  assert.match(login, /await enviarEnlaceContrasena\(correo\.trim\(\)\)/);
});
check("el enlace llama a la recuperación", () => assert.match(login, /onClick=\{recuperarContrasena\}/));
check("ya no remite al administrador del centro", () => assert.doesNotMatch(login, /contacte al administrador de su centro/));

console.log(`\n${pasos} ok, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
