/**
 * DocenteOS no se presenta como oficial del MINERD ni respaldado por él (aviso de
 * privacidad de la beta: «No es una plataforma oficial del MINERD ni cuenta con su
 * respaldo»). Describir la alineación curricular o el dominio @docente.edu.do, sí.
 *
 * Ejecutar:  node scripts/test-sin-oficialidad.mjs
 *
 * Falla si en src/, index.html, public/ o api/ aparece:
 *  - «oficial(es) del MINERD», salvo las menciones apuntadas abajo, que hablan de
 *    DOCUMENTOS del MINERD (sus pruebas, formatos, competencias, calendario), y la frase
 *    del aviso que lo niega («No es una plataforma oficial del MINERD»);
 *  - «Plataforma oficial», «Segura · Confiable», «DocenteOS MINERD» o «Plataforma
 *    pedagógica MINERD».
 * Si añades una mención legítima a un documento del MINERD, apúntala en PERMITIDAS.
 */
import { execSync } from "node:child_process";

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

const grep = (patron) => {
  try {
    return execSync(`git grep --untracked -n -i -I -E ${JSON.stringify(patron)} -- src index.html public api`, { encoding: "utf8" })
      .split("\n").filter(Boolean)
      .map((l) => { const [archivo, num, ...r] = l.split(":"); return { archivo, num: Number(num), texto: r.join(":") }; });
  } catch { return []; }
};

// Menciones que hablan de documentos del MINERD, no de DocenteOS: archivo + fragmento exacto
const PERMITIDAS = [
  ["src/admin/pages/AdminSecuenciasOficiales.jsx", "Banco de secuencias oficiales del MINERD"],
  ["src/components/CoachIA.jsx", "competencias y estándares oficiales del MINERD"],
  ["src/data/calendarioEscolarMINERD.js", "afiche oficial del MINERD"],
  ["src/pages/DiagnosticoPage.jsx", "estructura de la prueba oficial del MINERD"],
  ["src/pages/DiagnosticoPage.jsx", "conforme al formato oficial del MINERD"],
  ["src/services/bancoConocimientoService.js", "SOLO los temas oficiales del MINERD"],
  ["src/services/diagnosticoClaveService.js", "El PDF oficial del MINERD"],
  ["src/services/diagnosticoGeneracionService.js", "MOLDE oficial del MINERD"],
  ["src/services/diagnosticoMoldeService.js", "banco de pruebas oficiales del MINERD"],
  ["src/services/diagnosticoService.js", "informe oficial del MINERD"],
  ["src/services/unidadAprendizajeService.js", "el registro OFICIAL del MINERD"],
];
const NEGACION = /no es una plataforma oficial del minerd/i;

console.log("\nSin oficialidad del MINERD\n");

check("«oficial del MINERD» solo para documentos del MINERD (lista apuntada) o para negarlo", () => {
  const nuevas = grep("oficial(es)? del minerd").filter((m) =>
    !NEGACION.test(m.texto) && !PERMITIDAS.some(([a, frag]) => a === m.archivo && m.texto.includes(frag)));
  assert(!nuevas.length, `DocenteOS no puede presentarse como oficial del MINERD:\n      ${nuevas.map((m) => `${m.archivo}:${m.num}  ${m.texto.trim().slice(0, 120)}`).join("\n      ")}`);
});
check("las menciones permitidas siguen existiendo (la lista no se queda vieja)", () => {
  const todas = grep("oficial(es)? del minerd");
  const viejas = PERMITIDAS.filter(([a, frag]) => !todas.some((m) => m.archivo === a && m.texto.includes(frag)));
  assert(!viejas.length, `ya no están: ${viejas.map(([a, f]) => `${a} «${f}»`).join("; ")}`);
});
check("ni «Plataforma oficial», ni «Segura · Confiable», ni «DocenteOS MINERD», ni «Plataforma pedagógica MINERD»", () => {
  const malas = [
    ...grep("plataforma oficial").filter((m) => !NEGACION.test(m.texto)),
    ...grep("segura ?· ?confiable"),
    ...grep("docenteos minerd"),
    ...grep("plataforma pedag[oó]gica minerd"),
  ];
  assert(!malas.length, malas.map((m) => `${m.archivo}:${m.num}  ${m.texto.trim().slice(0, 100)}`).join("\n      "));
});
check("el lema de la entrada es el nuevo", () => {
  const login = execSync("git grep -n -e 'Hecha por un docente, para docentes' -e 'Alineada con el currículo del MINERD' -- src/pages/LoginPage.jsx", { encoding: "utf8" });
  assert(/Hecha por un docente, para docentes/.test(login) && /Alineada con el currículo del MINERD/.test(login), login);
});

console.log(`\nSin oficialidad del MINERD: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
