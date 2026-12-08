/**
 * «Hoy» en hora de República Dominicana, no en UTC, y la ficha en el período en curso.
 *
 * Ejecutar:  node scripts/test-fecha-rd.mjs
 *
 * Con el reloj del equipo en UTC y a las 9:00 p. m. de RD (01:00 UTC del día siguiente),
 * «hoy» tiene que ser el día de RD. Antes, seis sitios usaban toISOString().slice(0, 10)
 * y desde las 8:00 p. m. daban «mañana». También: la ficha abre en el período en curso.
 */
process.env.TZ = "UTC"; // el equipo en UTC: lo peor posible para un «hoy» mal calculado
import { readFileSync } from "node:fs";

const { diaSemanaRD, fechaRD } = await import("../src/utils/fechaRD.js");
const { proximaEntregaReportes } = await import("../src/data/calendarioEscolarMINERD.js");
const { indicePeriodoActual } = await import("../src/utils/periodoActual.js");

let pasos = 0, fallos = 0;
const check = (n, fn) => { try { fn(); pasos += 1; console.log(`  ✓ ${n}`); } catch (e) { fallos += 1; console.log(`  ✗ ${n}: ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const fuente = (ruta) => readFileSync(new URL(`../src/${ruta}`, import.meta.url), "utf8");

// Congela el reloj en un instante (las funciones con «ahora» por defecto lo leen aquí)
const RealDate = Date;
const congelar = (iso) => {
  const fijo = new RealDate(iso).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(fijo); }
    static now() { return fijo; }
  };
};
const soltar = () => { globalThis.Date = RealDate; };

console.log("\n«Hoy» en República Dominicana\n");

check("a las 9:00 p. m. del jueves 29 de oct (01:00 UTC del 30) hoy es el 29 y es jueves", () => {
  congelar("2026-10-30T01:00:00Z");
  try {
    assert(fechaRD() === "2026-10-29", fechaRD());
    assert(diaSemanaRD() === 4, `día ${diaSemanaRD()}`);
    assert(new Date().toISOString().slice(0, 10) === "2026-10-30", "la prueba no simula el desfase");
  } finally { soltar(); }
});
check("a las 7:59 p. m. y a medianoche de RD, el día correcto", () => {
  assert(fechaRD(new RealDate("2026-10-29T23:59:00Z")) === "2026-10-29", "7:59 p. m.");
  assert(fechaRD(new RealDate("2026-10-30T04:00:00Z")) === "2026-10-30", "medianoche");
  assert(fechaRD(new RealDate("2026-10-30T03:59:00Z")) === "2026-10-29", "11:59 p. m.");
});
check("aviso de Reportes: el viernes 30 de oct a las 9:00 p. m. sigue siendo el día de la entrega de P1", () => {
  congelar("2026-10-31T01:00:00Z"); // 30 oct, 21:00 en RD; 31 oct en UTC
  try {
    const e = proximaEntregaReportes("Secundaria");
    assert(e && String(e.periodo).includes("1") && e.fecha === "2026-10-30", JSON.stringify(e));
  } finally { soltar(); }
});
check("ninguno de los seis sitios calcula «hoy» en UTC", () => {
  const sitios = ["pages/ModoAulaPage.jsx", "pages/RegistroCalificacionesPage.jsx", "pages/PlanificacionPage.jsx", "hooks/usePlanDiario.js", "hooks/useUnidadAprendizaje.js", "data/calendarioEscolarMINERD.js"];
  for (const s of sitios) {
    const t = fuente(s);
    assert(!/new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/.test(t), `${s} todavía usa el día UTC`);
    assert(/fechaRD\(\)/.test(t), `${s} no usa fechaRD()`);
  }
  assert(/const diaSemanaHoy = diasSemana\[diaSemanaRD\(\)\]/.test(fuente("pages/ModoAulaPage.jsx")), "Modo Aula: día de la semana");
});
check("los formularios de plan diario y de unidad calculan la fecha al abrirse, no al cargar el módulo", () => {
  for (const s of ["hooks/usePlanDiario.js", "hooks/useUnidadAprendizaje.js"]) {
    const t = fuente(s);
    assert(/const datosIniciales = \(\) => \(\{/.test(t) && !/const hoyISO = /.test(t), s);
  }
});

console.log("\nFicha: período en curso\n");

check("el período en curso según el calendario (Secundaria)", () => {
  assert(indicePeriodoActual("Secundaria", "2026-09-15") === 0, "septiembre → P1");
  assert(indicePeriodoActual("Secundaria", "2026-10-30") === 0, "día de la entrega de P1 → P1");
  assert(indicePeriodoActual("Secundaria", "2026-11-02") === 1, "noviembre → P2");
  assert(indicePeriodoActual("Secundaria", "2027-07-10") === 3, "después del último corte → P4");
});
check("la ficha abre en el período en curso (antes, fijo en P3)", () => {
  const t = fuente("pages/EstudianteDetallePage.jsx");
  assert(/useState\(\(\) => indicePeriodoActual\(estudiante\?\.nivel \|\| "", fechaRD\(\)\)\)/.test(t), "no usa indicePeriodoActual");
  assert(!/const \[periodoActual, setPeriodoActual\] = useState\(2\)/.test(t), "sigue fijo en P3");
});

console.log(`\nFecha de RD: ${pasos} pasos, ${fallos} fallos`);
if (fallos) process.exit(1);
