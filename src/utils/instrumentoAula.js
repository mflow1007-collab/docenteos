/**
 * Instrumentos del día en Modo Aula: su id (con la clase), cuáles se muestran y
 * qué se ve al abrirlos. PURO.
 *
 * Verificación: scripts/test-instrumentos-aula.mjs
 */
import { escHtml } from "./html.js";

const texto = (v) => String(v ?? "").trim();

/**
 * Id de un instrumento que sale del plan. Lleva la clase: sin ella, «Lista de
 * cotejo oral (Anexo B)» era el mismo instrumento en todas las clases y la nota
 * de una borraba la de la otra. `idLegado` es el de antes, para reconocer lo guardado.
 */
export const idsInstrumentoAula = (idBase, claseId = "") => {
  const idLegado = texto(idBase).replace(/\s+/g, "-").toLowerCase();
  const clase = texto(claseId).replace(/[\s/]+/g, "-").toLowerCase();
  return { id: clase ? `${idLegado.replace(/\//g, "-")}--${clase}` : idLegado, idLegado };
};

/**
 * Lo guardado con el id viejo se queda en la clase que tiene escrita; en las demás
 * clases vale el instrumento nuevo. Si no tiene clase, no tapa al de ninguna.
 * @returns {{ guardados: object[], inferidos: object[] }}
 */
export const separarLegado = (guardados = [], inferidos = [], claseId = "") => {
  const clase = texto(claseId);
  const clave = (v) => texto(v).toLowerCase();
  const legados = new Map(inferidos.filter((i) => i.idLegado && i.idLegado !== i.id).map((i) => [clave(i.idLegado), i]));
  const deEstaClase = new Set();
  const visibles = guardados.filter((g) => {
    if (!legados.has(clave(g.id))) return true;
    const propio = Boolean(clase) && texto(g.claseId) === clase;
    if (propio) deEstaClase.add(clave(g.id));
    return propio;
  });
  return { guardados: visibles, inferidos: inferidos.filter((i) => !deEstaClase.has(clave(i.idLegado))) };
};

// ─── Ver: el instrumento hecho en la planificación ───────────────────────────

const ANEXOS = [
  ["A", /r[uú]brica/i], ["B", /lista de cotejo/i], ["C", /anecd[oó]tico/i], ["D", /coevaluaci/i],
  ["E", /autoevaluaci/i], ["E.2", /escala de valoraci/i], ["J", /diagn[oó]stica/i],
];

/** Letras de los anexos que nombra un instrumento («… (Anexo E.2) y … (Anexo B)»). */
export const anexosDeInstrumento = (nombre = "") => {
  const citados = [...texto(nombre).matchAll(/anexo\s+([A-L](?:\.\d)?)/gi)].map((m) => m[1].toUpperCase());
  // También los que nombra sin letra («Lista de cotejo; autoevaluación (Anexo E)…»)
  const porNombre = ANEXOS.filter(([, patron]) => patron.test(nombre)).map(([letra]) => letra);
  return [...new Set([...citados, ...porNombre])].filter((l) => ANEXOS.some(([letra]) => letra === l));
};

/** Criterios de un anexo que trabaja la clase («Anexo B, criterios 1, 3 y 4; …»). */
export const criteriosDeClase = (criterios = "", letra = "") => {
  const parte = texto(criterios).split(";").map((p) => p.trim())
    .find((p) => p.toLowerCase().startsWith(`anexo ${letra},`.toLowerCase()));
  return parte ? [...parte.slice(parte.indexOf(",")).matchAll(/\d+/g)].map((m) => Number(m[0])) : [];
};

const item = (i) => (typeof i === "string" ? i : texto(i?.criterio || i?.indicador || i?.item || i?.descripcion || i?.nombre));
const traza = (i) => (i && typeof i === "object"
  ? [[i.indicadorCodigo, i.indicadorDescripcion].filter(Boolean).join(" — ") && `Indicador: ${[i.indicadorCodigo, i.indicadorDescripcion].filter(Boolean).join(" — ")}`,
    i.evidencia && `Evidencia: ${i.evidencia}`].filter(Boolean).join(" · ")
  : "");
const filas = (lista, vacias) => (lista || []).map((i) => ({ celdas: [item(i), ...Array(vacias).fill("")], nota: traza(i) }));

const SECCION_ANEXO = {
  A: (ax) => ((ax.rubricaPlan || []).length
    ? {
      titulo: "Anexo A — Rúbrica analítica del producto final",
      columnas: ["Indicador o criterio", ...ax.rubricaPlan[0].niveles.map((n) => `${n.nombre} — ${n.porcentaje} %`), "Ponderación"],
      filas: ax.rubricaPlan.map((r) => ({ celdas: [`${r.indicadorCodigo} — ${r.indicador}`, ...r.niveles.map((n) => n.descriptor), String(r.ponderacion)], nota: r.competencia || "" })),
      // Los números de la clase son los de la rúbrica por criterios, no los de esta tabla
      sinNumeros: true,
    }
    : {
      titulo: "Anexo A — Rúbrica analítica del producto final",
      columnas: ["Criterio", "Nivel 4 — Excelente", "Nivel 3 — Satisfactorio", "Nivel 2 — En proceso", "Nivel 1 — Inicial"],
      filas: (ax.rubricaProducto || []).map((r) => ({ celdas: [item(r), texto(r.n4), texto(r.n3), texto(r.n2), texto(r.n1)], nota: traza(r) })),
    }),
  B: (ax) => ({ titulo: "Anexo B — Lista de cotejo para la producción oral", columnas: ["Indicador observable", "Sí", "En proceso", "No"], filas: filas(ax.listaCotejoOral, 3) }),
  C: (ax) => ({
    titulo: "Anexo C — Registro anecdótico",
    columnas: ax.registroAnecdotico?.columnas || [],
    filas: ax.registroAnecdotico ? [
      ...(ax.registroAnecdotico.ejemplo ? [{ celdas: ax.registroAnecdotico.ejemplo.map(texto), nota: "" }] : []),
      ...Array.from({ length: 3 }, () => ({ celdas: (ax.registroAnecdotico.columnas || []).map(() => ""), nota: "" })),
    ] : [],
    sinNumeros: true,
  }),
  D: (ax) => ({ titulo: "Anexo D — Coevaluación: Two Stars and a Wish", columnas: ["Evalúo a mi compañero/a", "Respuesta"], filas: filas(ax.coevaluacion, 1) }),
  E: (ax) => ({ titulo: "Anexo E — Autoevaluación: My Learning Journey", columnas: ["Now I can...", "Yes", "Almost", "Not yet"], filas: filas(ax.autoevaluacion, 3) }),
  "E.2": (ax) => ({ titulo: "Anexo E.2 — Escala de valoración del proceso y el producto", columnas: ["Criterio", "Logrado", "En proceso", "Requiere apoyo"], filas: filas(ax.escalaValoracion, 3) }),
  J: (ax) => ({
    titulo: "Anexo J — Evaluación diagnóstica inicial", columnas: ["Habilidad", "Tarea", "Criterio de interpretación"],
    filas: (ax.diagnostica || []).map((d) => ({ celdas: [texto(d.habilidad), texto(d.tarea), texto(d.criterio)], nota: "" })),
  }),
};

const NIVELES_ESCALA = [["excelente", "Excelente"], ["bueno", "Bueno"], ["regular", "Regular"], ["necesitaApoyo", "Necesita apoyo"]];

const seccionDeEstructura = (inst) => {
  const criterios = inst.estructura?.criterios || [];
  const indicadores = inst.estructura?.indicadores || [];
  if (criterios.length) {
    const niveles = [4, 3, 2, 1].map((n) => {
      const declarado = (inst.estructura.niveles || []).find((x) => x?.key === `nivel${n}`);
      return [`nivel${n}`, declarado?.label || `Nivel ${n}`];
    }).filter(([clave]) => criterios.some((c) => c?.[clave]));
    return {
      titulo: inst.nombre, columnas: ["Criterio", ...niveles.map(([, e]) => e)],
      filas: criterios.map((c) => ({
        celdas: [item(c), ...niveles.map(([clave]) => [texto(c?.[clave]), c?.puntajesNiveles?.[clave] ? `(${c.puntajesNiveles[clave]} pts)` : ""].filter(Boolean).join(" "))],
        nota: traza(c),
      })),
    };
  }
  if (!indicadores.length) return null;
  const escala = NIVELES_ESCALA.filter(([clave]) => indicadores.some((i) => texto(i?.[clave])));
  return escala.length
    ? { titulo: inst.nombre, columnas: ["Indicador", ...escala.map(([, e]) => e)], filas: indicadores.map((i) => ({ celdas: [item(i), ...escala.map(([clave]) => texto(i?.[clave]))], nota: traza(i) })) }
    : { titulo: inst.nombre, columnas: ["Indicador", "Sí", "No"], filas: filas(indicadores, 2) };
};

/**
 * Lo que muestra «Ver»: los anexos del plan que nombra el instrumento o, si no
 * nombra ninguno, su propia tabla. Nunca inventa uno: si el plan no lo trae, lo dice.
 * @returns {{ titulo, secciones: [{ titulo, columnas, filas: [{ celdas, nota, deLaClase }] }], aviso }}
 */
export const vistaDeInstrumento = (inst = {}, anexos = null) => {
  const titulo = texto(inst.nombre || inst.titulo) || "Instrumento";
  const deAnexos = (letras) => letras.map((letra) => {
    const seccion = anexos && SECCION_ANEXO[letra]?.(anexos);
    if (!seccion?.filas?.length) return null;
    const numeros = seccion.sinNumeros ? [] : criteriosDeClase(inst.criteriosClase, letra);
    return { ...seccion, filas: seccion.filas.map((f, i) => ({ ...f, deLaClase: numeros.includes(i + 1) })) };
  });
  const propia = seccionDeEstructura({ ...inst, nombre: titulo });
  const letras = anexosDeInstrumento(titulo);
  // Con tabla propia y sin citar un anexo, manda la suya («Lista de cotejo — Clase 4»)
  if (propia && !/anexo\s+[A-L]/i.test(titulo)) return { titulo, secciones: [propia], aviso: "" };
  const encontrados = deAnexos(letras);
  const secciones = encontrados.filter(Boolean);
  const faltan = letras.filter((_, i) => !encontrados[i]);
  if (secciones.length) return { titulo, secciones, aviso: faltan.length ? `Este plan no trae el Anexo ${faltan.join(" ni el ")}.` : "" };
  if (propia) return { titulo, secciones: [propia], aviso: "" };
  return {
    titulo, secciones: [],
    aviso: "Esta planificación no trae hecho este instrumento. Puedes crearlo con el botón + de Instrumentos.",
  };
};

/** Documento imprimible de la vista (todo el texto va escapado). */
export const htmlDeInstrumento = ({ titulo, secciones = [], aviso = "" }, subtitulo = "") => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(titulo)}</title><style>
body{font-family:Georgia,"Times New Roman",serif;margin:24px;color:#0f172a}h1{font-size:18pt;margin:0 0 4px}h2{font-size:13pt;color:#1d4ed8;margin:22px 0 6px}
p{color:#475569;font-size:11pt;margin:0 0 8px}table{width:100%;border-collapse:collapse;font-size:10.5pt}th,td{border:1px solid #94a3b8;padding:6px;text-align:left;vertical-align:top}
th{background:#eef2ff}tr.clase td:first-child{border-left:4px solid #4f46e5}small{display:block;color:#475569;margin-top:3px}</style></head><body>
<h1>${escHtml(titulo)}</h1>${subtitulo ? `<p>${escHtml(subtitulo)}</p>` : ""}${aviso ? `<p>${escHtml(aviso)}</p>` : ""}
${secciones.map((s) => `<h2>${escHtml(s.titulo)}</h2>${s.filas.some((f) => f.deLaClase) ? "<p>Con línea morada: los criterios de esta clase.</p>" : ""}
<table><tr>${s.columnas.map((c) => `<th>${escHtml(c)}</th>`).join("")}</tr>${s.filas.map((f) => `<tr${f.deLaClase ? ' class="clase"' : ""}>${f.celdas.map((c, i) => `<td>${escHtml(c) || "&nbsp;"}${i === 0 && f.nota ? `<small>${escHtml(f.nota)}</small>` : ""}</td>`).join("")}</tr>`).join("")}</table>`).join("")}
<script>window.onload=()=>window.print()</script></body></html>`;
