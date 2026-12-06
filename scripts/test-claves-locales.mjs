/**
 * Pieza 0 del bloqueante: el inventario de claves del navegador está CERRADO.
 *
 * Ejecutar:  node scripts/test-claves-locales.mjs
 *
 * Recorre src/ con git grep y falla si:
 *  - hay una escritura (localStorage/sessionStorage.setItem, o una llamada al helper
 *    compartido guardarMapaLocal) que no está en `escritores` de src/utils/clavesLocales.js;
 *  - un escritor apuntado ya no existe (la lista no se queda vieja);
 *  - una clave literal escrita no cumple el patrón de su entrada.
 * También fija las funciones que usan las piezas 1 y 2 (dueño de la clave, qué borra
 * «Cerrar sesión», la cuarentena).
 */
import { execSync } from "node:child_process";
import {
  CLAVES_LOCALES, CLAVE_PENDIENTES, PREFIJO_CUARENTENA, entradaDeClave, esClaveDeSesion, idDuenoDeClave,
} from "../src/utils/clavesLocales.js";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

const grep = (patron) => {
  try {
    return execSync(`git grep --untracked -n -E ${JSON.stringify(patron)} -- src ":!src/utils/clavesLocales.js"`, { encoding: "utf8" })
      .split("\n").filter(Boolean)
      .map((linea) => {
        const [archivo, num, ...resto] = linea.split(":");
        return { archivo, num: Number(num), codigo: resto.join(":").trim() };
      });
  } catch { return []; }
};

// Sitios que escriben: setItem directo, y las llamadas al helper compartido de firebase.js
const sitios = [
  ...grep("(localStorage|sessionStorage|almacen)\\.setItem\\("),
  ...grep("guardarMapaLocal\\(").filter((s) => !/const guardarMapaLocal = /.test(s.codigo)),
].filter((s) => !(s.archivo === "src/firebase.js" && /localStorage\.setItem\(clave, JSON\.stringify\(mapa\)\);/.test(s.codigo)));
const firma = (s) => `${s.archivo}|${s.codigo}`;
const apuntados = new Map();
CLAVES_LOCALES.forEach((e) => e.escritores.forEach((w) => apuntados.set(w, e)));

console.log("\nInventario cerrado de claves (pieza 0)\n");

check(`cada escritura de src/ está en la lista (${sitios.length} sitios)`, () => {
  const sinApuntar = sitios.filter((s) => !apuntados.has(firma(s)));
  assert(!sinApuntar.length, `escrituras sin apuntar en clavesLocales.js:\n      ${sinApuntar.map((s) => `${s.archivo}:${s.num}  ${s.codigo}`).join("\n      ")}`);
});
check("cada escritor apuntado sigue existiendo", () => {
  const existentes = new Set(sitios.map(firma));
  const viejos = [...apuntados.keys()].filter((w) => !existentes.has(w));
  assert(!viejos.length, `escritores que ya no están en src/:\n      ${viejos.join("\n      ")}`);
});
check("las claves literales escritas cumplen el patrón de su entrada", () => {
  const malas = [];
  sitios.forEach((s) => {
    const m = s.codigo.match(/setItem\(\s*["'`]([^"'`$]+)["'`]/);
    if (!m) return;
    const entrada = apuntados.get(firma(s));
    if (entrada && !new RegExp(entrada.patron).test(m[1])) malas.push(`${m[1]} (${entrada.id})`);
  });
  assert(!malas.length, malas.join(", "));
});
check("InstrumentosPage: su helper guardarLocal solo escribe docenteos_instrumentos_v2", () => {
  const llamadas = grep("guardarLocal\\(").filter((s) => s.archivo === "src/pages/InstrumentosPage.jsx" && !/const guardarLocal = /.test(s.codigo));
  assert(llamadas.length && llamadas.every((s) => /guardarLocal\("docenteos_instrumentos_v2"/.test(s.codigo)), llamadas.map((s) => s.codigo).join(" | "));
});
check("ids únicos y patrones válidos", () => {
  const ids = CLAVES_LOCALES.map((e) => e.id);
  assert(new Set(ids).size === ids.length, "ids repetidos");
  CLAVES_LOCALES.forEach((e) => { new RegExp(e.patron); });
});

console.log("\nFunciones para las piezas 1 y 2\n");

check("dueño de las claves que se clasifican: cursoId o planId", () => {
  assert(idDuenoDeClave("docenteos_registro_notas_v1:auto-1796223205486-0") === "auto-1796223205486-0", "notas");
  assert(idDuenoDeClave("docenteos_registro_borrador_v1:curso-9") === "curso-9", "borrador");
  assert(idDuenoDeClave("docenteos_evidencias_5IJrBW6lEnhuM3mzl6mw_1") === "5IJrBW6lEnhuM3mzl6mw", "evidencias de clase");
  assert(idDuenoDeClave("docenteos_modo_aula_5IJrBW6lEnhuM3mzl6mw_12") === "5IJrBW6lEnhuM3mzl6mw", "modo aula");
  assert(idDuenoDeClave("docenteos_evidencias_auto-1796223205486-0") === "auto-1796223205486-0", "legacy");
  assert(entradaDeClave("docenteos_evidencias_curso_v1:c1")?.id === "evidencias_curso", "evidencias del curso no es la de clase");
  assert(idDuenoDeClave("docenteos_cursos_v2") === "", "sin dueño");
});
check("las claves que se clasifican son justo las que pueden guardar algo que no llegó a la nube", () => {
  const clasificables = CLAVES_LOCALES.filter((e) => e.clasificar).map((e) => e.id).sort();
  assert(JSON.stringify(clasificables) === JSON.stringify(["evidencias_clase", "evidencias_legacy", "modo_aula", "registro_borrador", "registro_notas"]), clasificables.join(","));
  CLAVES_LOCALES.filter((e) => e.clasificar).forEach((e) => assert(e.dueno && e.soloLocal, e.id));
});
check("«Cerrar sesión» borra docenteos* y doe_*, pero no la cuarentena (D7)", () => {
  assert(esClaveDeSesion("docenteos_cursos_v2") && esClaveDeSesion("docenteos.detalle-estudiante.x") && esClaveDeSesion("doe_entrenar_visto"), "de la app");
  assert(esClaveDeSesion(CLAVE_PENDIENTES), "pendientes del usuario que sale");
  assert(!esClaveDeSesion(`${PREFIJO_CUARENTENA}abc123`), "cuarentena");
  assert(!esClaveDeSesion("firebase:authUser:x"), "ajena");
});
check("toda clave de docenteos* que se escribe tiene entrada (nada queda fuera del filtro de borrado)", () => {
  CLAVES_LOCALES.filter((e) => e.almacen === "local").forEach((e) => {
    const ejemplo = e.patron.replace(/^\^|\$$/g, "").replace(/\(\?![^)]*\)/g, "").replace(/\\\./g, ".").replace(/\([^)]*\)|\.\+|\[[^\]]*\]\+|\\d\+/g, "x1");
    assert(esClaveDeSesion(ejemplo) || e.id === "cuarentena", `${e.id}: ${ejemplo}`);
  });
});

console.log(`\nClaves locales: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
