/**
 * Mi Registro: sin lectura «ok» del registro de la nube no se escribe nada
 * (2026-12-01). Antes, si la lectura fallaba, la página quedaba «cargada» con el
 * estado vacío o con el borrador, y el siguiente guardado subía con merge
 * observaciones {}, una asistencia vacía o notas parciales encima de la nube.
 *
 * Ejecutar:  node scripts/test-registro-sin-lectura.mjs
 *
 * Cubre las reglas puras (registroGuardado.js) y que la página las use en los
 * tres sitios que escriben (autoguardado, «Guardar» y borrador local).
 * NO cubre: la página montada en un navegador (eso se comprueba en 2do B).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estadoBotonGuardar, estadoLecturaRegistro, escrituraRegistroPermitida } from "../src/utils/registroGuardado.js";

let pasos = 0;
const paso = (n, fn) => { fn(); pasos += 1; console.log(`  ✓ ${n}`); };
const ok = { cursoId: "B", estado: "ok" }, error = { cursoId: "B", estado: "error", motivo: "unavailable" };

paso("lectura fallida → no se escribe nada, aunque el cálculo esté listo", () => {
  assert.equal(escrituraRegistroPermitida(error, "B"), false);
  assert.equal(estadoLecturaRegistro(error, "B").estado, "error");
  const b = estadoBotonGuardar({ lectura: error, cursoId: "B", estadoCalculo: "listo" });
  assert.equal(b.desactivado, true);
});

paso("lectura en curso → «Guardar» desactivado", () => {
  const cargando = { cursoId: "B", estado: "cargando" };
  assert.equal(escrituraRegistroPermitida(cargando, "B"), false);
  const b = estadoBotonGuardar({ lectura: cargando, cursoId: "B", estadoCalculo: "listo" });
  assert.deepEqual(b, { desactivado: true, texto: "⏳ Leyendo el registro…" });
});

paso("la lectura «ok» de OTRO curso no vale para este (cuenta como cargando)", () => {
  assert.equal(escrituraRegistroPermitida({ cursoId: "A", estado: "ok" }, "B"), false);
  assert.equal(estadoLecturaRegistro({ cursoId: "A", estado: "ok" }, "B").estado, "cargando");
});

paso("con lectura «ok» y cálculo listo se puede guardar; con el cálculo cargando, no", () => {
  assert.equal(escrituraRegistroPermitida(ok, "B"), true);
  assert.deepEqual(estadoBotonGuardar({ lectura: ok, cursoId: "B", estadoCalculo: "listo" }), { desactivado: false, texto: "💾 Guardar" });
  assert.equal(estadoBotonGuardar({ lectura: ok, cursoId: "B", estadoCalculo: "cargando" }).desactivado, true);
});

paso("la página aplica la regla en los tres sitios que escriben (autoguardado, Guardar y borrador local)", () => {
  const p = readFileSync(new URL("../src/pages/RegistroCalificacionesPage.jsx", import.meta.url), "utf8");
  // Borrador local: sin lectura «ok» no se guarda (luego podría ganarle a la nube)
  assert.match(p, /const guardarBorradorLocal = useCallback\(\(\) => \{[^}]*!puedeEscribirRegistro\) return;/);
  // Autoguardado en la nube
  assert.match(p, /if \(!cursoId \|\| !registroCargadoRef\.current \|\| !cambioDocente \|\| !puedeEscribirRegistro\) return;\s*\n\s*const timer = setTimeout/);
  // «Guardar»
  assert.match(p, /const handleGuardar = async \(\) => \{[\s\S]{0,300}if \(!puedeEscribirRegistro \|\| estadoCF\.estado === "cargando"\) return;/);
  // La lectura fallida se marca como error (antes: .catch(() => {}))
  assert.match(p, /setLecturaRegistro\(\{ cursoId, estado: "error"/);
  assert.ok(!/obtenerRegistroCalificaciones\(cursoId\)[\s\S]{0,200}\.catch\(\(\) => \{\}\)/.test(p), "la lectura del registro no puede tragarse el error");
});

console.log(`\nRegistro sin lectura: ${pasos} pasos, 0 fallos`);
