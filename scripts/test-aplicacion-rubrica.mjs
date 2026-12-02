// Nota al aplicar una rúbrica (InstrumentosPage › Aplicar) — prueba del 30/11:
// la rúbrica 4 × 25 quedaba sobre 50 y la nota pasaba por tres redondeos.
//
// Alcance: un solo redondeo EN LA APLICACIÓN (lo que calcula y muestra el
// modal). Después, construirResultadoInstrumento (src/services/hiloPedagogico.js)
// vuelve a redondear el porcentaje a entero (92.5 → 93 en el resultado y en el
// Registro). Pendiente de la 2.ª entrega; esta prueba no lo cubre.
//
// También cubre, sin React: la confirmación antes de «No entregó» sobre una
// nota ya puesta y el bloqueo de la calificación libre vacía (las funciones
// puras y que la página las use antes de escribir).
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  aplicacionEvaluadaPrevia,
  calificacionLibreVacia,
  confirmacionNoEntrego,
  criteriosConPuntajeNumerico,
  filasSinMarcar,
  textoGuardadoAplicacion,
  textoReemplazoNoEntrego,
  maximoDeCriterios,
  resultadoCriteriosPonderados,
} from "../src/utils/calculoAplicacion.js";

let fallos = 0;
const prueba = (nombre, fn) => {
  try { fn(); console.log(`  ✓ ${nombre}`); } catch (error) { fallos += 1; console.log(`  ✗ ${nombre}\n    ${error.message}`); }
};

// Factores MINERD de los niveles: 55 / 70 / 85 / 100 %
const niveles = (max) => ({ nivel1: max * 0.55, nivel2: max * 0.7, nivel3: max * 0.85, nivel4: max });
// Como la guardaba el constructor: puntajeMaximo como texto
const rubrica = {
  totalPuntos: 50,
  criterios: ["C1", "C2", "C3", "C4"].map((id) => ({ id, criterio: id, puntajeMaximo: "25", puntajesNiveles: niveles(25) })),
};
const aplicar = (patron) => Object.fromEntries(patron.split("-").map((n, i) => [`C${i + 1}`, Number(n)]));

console.log("\nAplicación de rúbrica — máximo y nota");

prueba("el máximo es la suma de los criterios (100), no el total de la plantilla (50)", () => {
  assert.equal(maximoDeCriterios(rubrica), 100);
});

prueba("puntajeMaximo se guarda como número", () => {
  const estructura = criteriosConPuntajeNumerico(rubrica);
  assert.ok(estructura.criterios.every((c) => c.puntajeMaximo === 25));
});

const esperados = {
  "4-4-4-3": 96.25, "4-4-4-1": 88.75, "1-1-1-4": 66.25,
  "4-1-4-1": 77.5, "1-4-1-4": 77.5, "4-4-1-1": 77.5,
  "3-3-3-3": 85, "2-2-2-2": 70,
  // prueba anterior (Ana, Gabriela, Carla, Félix)
  "4-3-4-3": 92.5, "3-4-3-4": 92.5, "2-2-3-2": 73.75, "2-1-2-1": 62.5,
};
for (const [patron, suma] of Object.entries(esperados)) {
  prueba(`${patron} → ${suma} puntos y ${suma} % (un solo redondeo en la aplicación)`, () => {
    const r = resultadoCriteriosPonderados(rubrica, aplicar(patron));
    assert.equal(r.obtenido, suma);
    assert.equal(r.maximo, 100);
    assert.equal(r.porcentaje, suma);
  });
}

prueba("con máximo distinto de 100 el porcentaje sale de la suma real (15/17/18 = 50)", () => {
  const r50 = { criterios: [15, 17, 18].map((m, i) => ({ id: `K${i}`, puntajeMaximo: m, puntajesNiveles: niveles(m) })) };
  const r = resultadoCriteriosPonderados(r50, { K0: 4, K1: 3, K2: 1 });
  assert.equal(r.maximo, 50);
  assert.equal(r.obtenido, 39.35);
  assert.equal(r.porcentaje, 78.7);
});

prueba("una rúbrica sin puntos por criterio no es ponderada", () => {
  assert.equal(resultadoCriteriosPonderados({ criterios: [{ id: "a" }] }, { a: 4 }), null);
});

console.log("\nAplicación — nada empieza marcado");

prueba("rúbrica: los criterios sin nivel se reportan", () => {
  assert.deepEqual(filasSinMarcar("criterios", rubrica, { C1: 4, C3: 2 }), ["C2", "C4"]);
  assert.deepEqual(filasSinMarcar("criterios", rubrica, aplicar("4-3-2-1")), []);
});

prueba("lista de cotejo: sin marcar no es «No»; «No» sí está marcado", () => {
  const lista = { indicadores: [{ id: "i1", indicador: "Saluda" }, { id: "i2", indicador: "Pregunta" }] };
  assert.deepEqual(filasSinMarcar("binario", lista, {}), ["Saluda", "Pregunta"]);
  assert.deepEqual(filasSinMarcar("binario", lista, { i1: false, i2: true }), []);
});

prueba("escala: «Seleccionar» (vacío) cuenta como sin marcar", () => {
  const escala = { indicadores: [{ id: "e1", indicador: "Fluidez" }] };
  assert.deepEqual(filasSinMarcar("escala", escala, { e1: "" }), ["Fluidez"]);
  assert.deepEqual(filasSinMarcar("escala", escala, { e1: "2" }), []);
});

console.log("\nAplicación — «No entregó» sobre una nota ya puesta");

const fuente = readFileSync(new URL("../src/pages/InstrumentosPage.jsx", import.meta.url), "utf8");
const guardar = fuente.slice(fuente.indexOf("const guardarAplicacion"), fuente.indexOf("const filasConstructor"));

prueba("con una aplicación evaluada previa, pide confirmación con su nota", () => {
  const aplicaciones = [{ estudianteId: "e1", estado: "evaluado", calificacionObtenida: 92.5, valorMaximo: 100 }];
  const previa = aplicacionEvaluadaPrevia(aplicaciones, "e1");
  assert.deepEqual(previa, { obtenido: 92.5, maximo: 100 });
  assert.equal(textoReemplazoNoEntrego(previa), "Ya tiene 92.5/100. ¿Reemplazar por «No entregó»?");
});

prueba("aplicación antigua sin estado y con nota: también cuenta como evaluada", () => {
  assert.deepEqual(aplicacionEvaluadaPrevia([{ estudianteId: "e1", calificacionObtenida: 47, valorMaximo: 50 }], "e1"), { obtenido: 47, maximo: 50 });
});

prueba("un 0 real previo también pide confirmación", () => {
  assert.deepEqual(aplicacionEvaluadaPrevia([{ estudianteId: "e1", estado: "evaluado", calificacionObtenida: 0, valorMaximo: 25 }], "e1"), { obtenido: 0, maximo: 25 });
});

prueba("sin nota previa, otro estudiante o ya «No entregó»: no pregunta", () => {
  assert.equal(aplicacionEvaluadaPrevia([], "e1"), null);
  assert.equal(aplicacionEvaluadaPrevia([{ estudianteId: "e2", estado: "evaluado", calificacionObtenida: 80 }], "e1"), null);
  assert.equal(aplicacionEvaluadaPrevia([{ estudianteId: "e1", estado: "no_entrego", calificacionObtenida: null }], "e1"), null);
  assert.equal(aplicacionEvaluadaPrevia([{ estudianteId: "e1", calificacionObtenida: null }], "e1"), null);
});

prueba("Modo Aula: el resultado evaluado en la nube pide confirmación con su puntaje", () => {
  const resultado = { estado: "evaluado", puntajeObtenido: 92.5, puntajeMaximo: 100 };
  assert.deepEqual(confirmacionNoEntrego({ resultado, aplicaciones: [], estudianteId: "e1" }),
    { mensaje: "Ya tiene 92.5/100. ¿Reemplazar por «No entregó»?" });
});

prueba("el resultado manda sobre las aplicaciones (si ya es «No entregó», no pregunta)", () => {
  const aplicaciones = [{ estudianteId: "e1", estado: "evaluado", calificacionObtenida: 80, valorMaximo: 100 }];
  assert.equal(confirmacionNoEntrego({ resultado: { estado: "no_entrego", puntajeObtenido: null }, aplicaciones, estudianteId: "e1" }), null);
  assert.equal(confirmacionNoEntrego({ resultado: { estado: "pendiente", puntajeObtenido: null }, aplicaciones, estudianteId: "e1" }), null);
});

prueba("sin resultado en la nube: usa las aplicaciones del instrumento", () => {
  const aplicaciones = [{ estudianteId: "e1", estado: "evaluado", calificacionObtenida: 47, valorMaximo: 50 }];
  assert.deepEqual(confirmacionNoEntrego({ resultado: null, aplicaciones, estudianteId: "e1" }),
    { mensaje: "Ya tiene 47/50. ¿Reemplazar por «No entregó»?" });
  assert.equal(confirmacionNoEntrego({ resultado: null, aplicaciones: [], estudianteId: "e1" }), null);
});

prueba("si la lectura falla, pregunta igual (no se guarda a ciegas)", () => {
  const r = confirmacionNoEntrego({ lecturaFallida: true, aplicaciones: [], estudianteId: "e1" });
  assert.match(r.mensaje, /No se pudo comprobar/);
});

prueba("la página lee el resultado y pregunta antes de escribir (y «Reemplazar» vuelve con confirmado)", () => {
  const leer = guardar.indexOf("obtenerResultado(crearResultadoId(");
  assert.ok(leer > -1, "no lee instrumentoResultados/{instrumentoId}__{estudianteId}");
  const i = guardar.indexOf("confirmacionNoEntrego(");
  assert.ok(i > -1, "guardarAplicacion no busca la nota previa");
  assert.ok(i < guardar.indexOf("guardarInstrumentoFirestore"), "pregunta después de escribir");
  assert.ok(guardar.slice(i, i + 300).includes("return;"), "no se detiene a preguntar");
  assert.ok(fuente.includes("guardarAplicacion({ noEntrego: true, confirmado: true })"));
});

console.log("\nAplicación — calificación libre vacía");

prueba("vacío, espacios o texto no son una nota; 0 sí lo es", () => {
  for (const v of ["", "   ", null, undefined, "abc"]) assert.equal(calificacionLibreVacia(v), true, JSON.stringify(v));
  for (const v of ["0", 0, "85", 92.5]) assert.equal(calificacionLibreVacia(v), false, JSON.stringify(v));
});

prueba("la página no guarda la calificación libre vacía", () => {
  const i = guardar.indexOf("calificacionLibreVacia(");
  assert.ok(i > -1, "guardarAplicacion no revisa la calificación libre");
  assert.ok(i < guardar.indexOf("guardarInstrumentoFirestore"));
  assert.ok(guardar.slice(i, i + 300).includes("return;"));
});

prueba("al cambiar de estudiante se borran las marcas", () => {
  const i = fuente.indexOf("setEstudianteAplicar(estudiante.id)");
  assert.ok(fuente.slice(i - 400, i).includes("setEvaluacionAplicar(crearValorInicial(leerTipo(instrumentoAplicar)))"));
});

prueba("el valor inicial usa leerTipo", () => {
  assert.ok(fuente.includes("crearValorInicial(leerTipo(instrumento))"));
  assert.ok(!fuente.includes("crearValorInicial(instrumento.tipo)"));
});

console.log("\nAplicación — avisos y mensajes");

prueba("sin indicador ligado: dice que el Registro no cambia", () => {
  assert.equal(textoGuardadoAplicacion({ aspectoRegistroIds: [] }),
    "Guardado en el instrumento. No está ligado a ningún indicador: el Registro no cambia.");
  assert.match(textoGuardadoAplicacion({ noEntrego: true, aspectoRegistroIds: [] }), /No está ligado a ningún indicador: el Registro no cambia\./);
});

prueba("con indicador ligado (o por el puente legacy): «Registro actualizado»", () => {
  assert.equal(textoGuardadoAplicacion({ aspectoRegistroIds: ["a1"] }), "Evaluación guardada, evidencia creada y Registro actualizado.");
  assert.equal(textoGuardadoAplicacion({ aspectoRegistroIds: [], viaLegacy: true }), "Evaluación guardada, evidencia creada y Registro actualizado.");
  assert.match(textoGuardadoAplicacion({ noEntrego: true, aspectoRegistroIds: ["a1"] }), /no cuenta en la nota/);
});

prueba("la línea en vivo nombra lo que falta (no «1 de 4»)", () => {
  assert.ok(fuente.includes("`Falta marcar: ${sinMarcar.join(\", \")}`"));
  assert.ok(!/Falta marcar \$\{sinMarcar\.length\} de/.test(fuente));
});

prueba("el aviso se muestra dentro del pie fijo del modal de Aplicar", () => {
  const pie = fuente.slice(fuente.indexOf('className="aplicar-pie"'), fuente.indexOf("Guardar resultado"));
  assert.ok(pie.includes("instrumentos-alert"), "el aviso no está en el pie del modal");
  assert.ok(pie.includes("aplicar-total") && pie.includes("evaluacion-actions"));
  assert.ok(fuente.includes('{mensaje && modal !== "aplicar" && ('), "el aviso de la página se duplica detrás del modal");
  const css = readFileSync(new URL("../src/pages/InstrumentosPage.css", import.meta.url), "utf8");
  assert.match(css, /\.aplicar-pie \{[^}]*position: sticky/);
});

prueba("un error de guardado deja el modal abierto (no se cierra ni se borra solo)", () => {
  const errores = guardar.slice(guardar.indexOf("resultadoHilo?.errores?.length"), guardar.indexOf("if (avisosHilo.length)"));
  assert.ok(errores.includes("return;"), "con errores el modal se cierra");
  const captura = guardar.slice(guardar.lastIndexOf("} catch (error) {"), guardar.lastIndexOf("} finally {"));
  assert.ok(!captura.includes("setModal(null)") && !captura.includes("setTimeout"));
});

prueba("criterios sin marcar: sin aviso aparte, la línea en vivo se pone en rojo", () => {
  const bloque = guardar.slice(guardar.indexOf("if (sinMarcar.length) {"), guardar.indexOf("calificacionLibreVacia("));
  assert.ok(bloque.includes("setIntentoSinMarcar(true)") && bloque.includes("return;"));
  assert.ok(!bloque.includes("setMensaje("), "sigue el aviso duplicado");
  assert.ok(fuente.includes('"aplicar-total falta"'));
});

prueba("el aviso de la página flota fijo abajo a la derecha; éxito dura 5 s", () => {
  const css = readFileSync(new URL("../src/pages/InstrumentosPage.css", import.meta.url), "utf8");
  assert.match(css, /\.instrumentos-page > \.instrumentos-alert \{[^}]*position: fixed;[^}]*bottom:[^}]*z-index: 1500/);
  assert.ok(!/setMensaje\(null\), (2000|2500|3500)\)/.test(fuente), "queda un éxito con menos de 5 s");
});

prueba("máximo con notas: Aplicar pregunta antes de escribir y no lo cambia en silencio", () => {
  const i = guardar.indexOf("conflictoMaximo(");
  assert.ok(i > -1 && i < guardar.indexOf("guardarInstrumentoFirestore"));
  assert.ok(guardar.includes("setConflictoAplicar(conflicto);\n      return;"));
  assert.ok(fuente.includes(">Corregir máximo</button>") && fuente.includes("`Dejar en ${conflictoAplicar.guardado}`"));
});

prueba("editar un instrumento: pregunta si cambia el máximo con notas y conserva aplicaciones y usos", () => {
  const editar = fuente.slice(fuente.indexOf("const guardarInstrumento = async"), fuente.indexOf("const duplicarInstrumento"));
  assert.ok(editar.includes("conflictoMaximo(") && editar.includes("setConfirmMaximoEdicion(conflicto);\n      return;"));
  assert.ok(editar.includes("aplicaciones: draft.aplicaciones || original?.aplicaciones || []"));
  assert.ok(editar.includes("usos: draft.usos ?? original?.usos ?? 0"));
});

prueba("«Editar» abre el formulario con el instrumento cargado", () => {
  assert.ok(fuente.includes('setModal("editar")'), "abrirEdicion ya no pone el estado editar");
  assert.ok(fuente.includes('{(modal === "crear" || modal === "editar") && ('), "el estado editar no dibuja el formulario");
  assert.ok(fuente.includes('modal === "editar" ? "Editar instrumento" : "Nuevo instrumento"'));
});

prueba("la página usa textoGuardadoAplicacion con los aspectos del instrumento", () => {
  assert.ok(guardar.includes("textoGuardadoAplicacion({") && guardar.includes("aspectoRegistroIds: instrumentoHilo.aspectoRegistroIds"));
});

console.log(`\nAplicación de rúbrica: ${fallos} fallo(s)`);
if (fallos) process.exit(1);
