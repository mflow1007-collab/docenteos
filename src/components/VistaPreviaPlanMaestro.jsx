/**
 * Vista previa del plan maestro (Etapa 3 de docs/DISENO_CORAZON_DOCENTEOS.md).
 * El docente ve y ajusta situación (SituacionAprendizajePanel, Etapa 4),
 * producto, estrategia, secciones del producto, fases, sesiones,
 * competencias, indicadores y aspectos antes de generar. Sin IA: el plan se
 * calcula con construirPlanMaestro sobre la malla oficial que ya cargó el
 * formulario. Los ajustes se guardan en datos.planMaestro (solo en la sesión).
 * Desde la Etapa 5 es obligatoria donde existe: la generación redacta cada
 * fase de este plan con la IA.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ESTRATEGIAS_FASES_GUIA_2025 } from "../data/estrategiasFasesGuia2025.js";
import { ROLES_FASES_POR_ESTRATEGIA, rolesDeFaseGuia, TIPO_TRABAJO_FASES_POR_ESTRATEGIA, MODALIDADES_VISITA, MODALIDAD_VISITA_POR_DEFECTO } from "../data/rolesFasesEstrategias.js";
import {
  PLAN_MAESTRO_INICIAL, calcularVistaPrevia, resolverIndicadoresEstructurados, competenciasDeMalla,
  temasDeLaUnidad, alternarUnionConSiguiente, fijarPartes, fijarSesiones, repartirDeNuevo,
  alternarCompetencia, alternarIndicador, alternarAspecto, prellenarSinPisar, debePrellenarPlanMaestro, competenciasDelFormulario, conIndicadoresSugeridos,
  avisosIndicadores, historialNormalizado, textoHistorialIndicador,
} from "../services/vistaPreviaPlanMaestroService.js";
import { fallosMapaAntesDeGenerar } from "../services/unidadAprendizajeService.js";
import SituacionAprendizajePanel from "./SituacionAprendizajePanel.jsx";
import { obtenerHistorialIndicadores } from "../services/planificacionDataService.js";

const NOMBRE_CATEGORIA = {
  vocabulario: "Vocabulario", gramatica: "Gramática", expresiones: "Expresiones", funcionales: "Funcionales",
};
const NOMBRE_ROL = {
  apertura: "apertura", conocimiento: "conocimiento", modelado: "modelado",
  aplicacion: "aplicación", evaluacion: "evaluación", socializacion: "socialización",
};
const NOMBRE_ACCION = { responde: "responde", produce: "produce", interactua: "interactúa" };

const cajaError = { background: "#fff1f2", border: "1px solid #fda4af", borderRadius: 8, padding: "8px 10px", color: "#7f1d1d", fontSize: 13, margin: "8px 0" };
const cajaAviso = { background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 8, padding: "8px 10px", color: "#78350f", fontSize: 13, margin: "6px 0" };
const cajaFase = { border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 12px", marginTop: 8 };
const chip = (activo) => ({
  border: `1px solid ${activo ? "#7c3aed" : "#cbd5e1"}`, background: activo ? "#ede9fe" : "#fff",
  color: activo ? "#4c1d95" : "#334155", borderRadius: 999, padding: "2px 9px", fontSize: 12,
  fontWeight: activo ? 700 : 400, cursor: "pointer", margin: "2px 4px 2px 0",
});

// Indicador completo con los aspectos marcados en negrita.
function TextoIndicador({ indicador, marcados = [] }) {
  return (
    <span>
      {indicador.tronco}
      {indicador.listas.map((lista, l) => (
        <span key={l}>
          {lista.aspectos.map((a, j) => (
            <span key={a}>
              {(marcados[l] || []).includes(a) ? <strong>{a}</strong> : a}
              {lista.enlaces[j] ?? ""}
            </span>
          ))}
          {indicador.entre[l] ?? ""}
        </span>
      ))}
      {indicador.cierre}
    </span>
  );
}

export default function VistaPreviaPlanMaestro({ datos, onChange, mallaPayload, estadoMalla, horario }) {
  const pm = { ...PLAN_MAESTRO_INICIAL, ...(datos.planMaestro || {}) };
  const actualizar = (siguiente) => onChange({ ...datos, planMaestro: siguiente });
  // Horario tal como lo muestra el formulario (con sus valores por defecto).
  const datosPlan = { ...datos, ...horario };

  const estructura = useMemo(() => {
    if (!mallaPayload) return { indicadores: null, error: null };
    try {
      return { indicadores: resolverIndicadoresEstructurados(mallaPayload)?.indicadores || null, error: null };
    } catch (e) {
      return { indicadores: null, error: e.message };
    }
  }, [mallaPayload]);

  // Modo rápido: con el título basta. DocenteOS prellena el plan (sin IA) y el
  // docente lo ajusta solo si quiere; nunca pisa lo que el docente cambió.
  // Siempre con los datos más recientes (el prellenado espera a que termine el título).
  const datosActuales = useRef(datos);
  useEffect(() => { datosActuales.current = datos; });
  // Historial de los indicadores en planes anteriores del mismo curso (grado + sección) y asignatura: cuántas veces y
  // cuándo. Es información, no exclusión (César, 2026-12-01): ordena la sugerencia, no tacha ni quita nada.
  // Si no se puede leer, el historial queda vacío.
  const [trabajados, setTrabajados] = useState({});
  const trabajadosRef = useRef({});
  useEffect(() => {
    let vivo = true;
    if (!datos.grado || !datos.asignatura || !datos.seccion) { setTrabajados({}); trabajadosRef.current = {}; return undefined; }
    obtenerHistorialIndicadores(datos.grado, datos.asignatura, { seccion: datos.seccion })
      .then((h) => { if (vivo) { setTrabajados(h || {}); trabajadosRef.current = h || {}; } })
      .catch(() => { if (vivo) { setTrabajados({}); trabajadosRef.current = {}; } });
    return () => { vivo = false; };
  }, [datos.grado, datos.asignatura, datos.seccion]);
  // El historial llega después del prellenado: si el docente no ha cambiado los indicadores que DocenteOS sugirió sin
  // historial, se vuelven a sugerir con él (cambia el orden, no la regla).
  useEffect(() => {
    const actual = datosActuales.current.planMaestro;
    if (!Object.keys(trabajados).length || !estructura.indicadores || !actual?.prellenado) return;
    const pmActual = { ...PLAN_MAESTRO_INICIAL, ...actual };
    const opciones = { indicadores: estructura.indicadores, datos: datosActuales.current };
    const sinHistorial = conIndicadoresSugeridos(pmActual, { ...opciones, trabajados: {} }).indicadoresElegidos;
    if (sinHistorial.join() !== (pmActual.indicadoresElegidos || []).join()) return;
    const conHistorial = conIndicadoresSugeridos(pmActual, { ...opciones, trabajados });
    if (conHistorial.indicadoresElegidos.join() === sinHistorial.join()) return;
    onChange({ ...datosActuales.current, planMaestro: conHistorial });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trabajados, estructura.indicadores]);
  // Sin pisar lo que el docente ya eligió (si tocó el plan antes de que DocenteOS lo prellenara).
  const prellenar = () => onChange({
    ...datosActuales.current,
    ...prellenarSinPisar({
      datos: datosActuales.current,
      indicadores: estructura.indicadores,
      competencias: competenciasDeMalla(mallaPayload, estructura.indicadores),
      trabajados: trabajadosRef.current,
    }),
  });
  useEffect(() => {
    if (!estructura.indicadores) return undefined;
    if (!debePrellenarPlanMaestro({ planMaestro: datos.planMaestro, titulo: datos.titulo, productoFinalTexto: datos.productoFinalTexto })) return undefined;
    // Espera a que el docente termine de escribir el título.
    const t = setTimeout(prellenar, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos.titulo, datos.planMaestro, datos.productoFinalTexto, estructura.indicadores]);

  // Las casillas «Competencias Fundamentales» del formulario mandan sobre las del plan: marcar o desmarcar una
  // después del prellenado la añade o la quita aquí (César, 2026-11-16). Siempre queda al menos una.
  const seleccionPrevia = useRef(datos.competenciasFundamentalesSeleccionadas);
  useEffect(() => {
    const antes = seleccionPrevia.current || [];
    const ahora = datos.competenciasFundamentalesSeleccionadas || [];
    seleccionPrevia.current = ahora;
    if (!estructura.indicadores || antes === ahora || !(datosActuales.current.planMaestro?.competenciasElegidas || []).length) return;
    const competencias = competenciasDeMalla(mallaPayload, estructura.indicadores);
    const entran = competenciasDelFormulario(competencias, ahora.filter((c) => !antes.includes(c)));
    const salen = competenciasDelFormulario(competencias, antes.filter((c) => !ahora.includes(c)));
    let siguiente = { ...PLAN_MAESTRO_INICIAL, ...datosActuales.current.planMaestro };
    entran.forEach((c) => { if (!siguiente.competenciasElegidas.includes(c.id)) siguiente = alternarCompetencia(siguiente, c.id, estructura.indicadores); });
    salen.forEach((c) => { if (siguiente.competenciasElegidas.includes(c.id) && siguiente.competenciasElegidas.length > 1) siguiente = alternarCompetencia(siguiente, c.id, estructura.indicadores); });
    if (siguiente.competenciasElegidas.join() !== (datosActuales.current.planMaestro?.competenciasElegidas || []).join()) {
      siguiente = conIndicadoresSugeridos(siguiente, { indicadores: estructura.indicadores, datos: datosActuales.current, trabajados: trabajadosRef.current });
      onChange({ ...datosActuales.current, planMaestro: siguiente });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos.competenciasFundamentalesSeleccionadas, estructura.indicadores]);

  const vista = calcularVistaPrevia({ datos: datosPlan, mallaPayload });
  // Lo que detendría la generación en el mapa de clases (p. ej. indicadores que no caben): se ve aquí, antes de Generar.
  const fallosMapa = useMemo(
    () => (vista.plan && !vista.error
      ? fallosMapaAntesDeGenerar({ datos: datosPlan, mallaPayload, numSemanas: datosPlan.numSemanas, diasClase: datosPlan.diasClase, horasPorDia: datosPlan.horasPorDia, duracionMin: datosPlan.duracionHoraClase })
      : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [datos, mallaPayload, horario?.numSemanas, horario?.diasClase, horario?.horasPorDia, Boolean(vista.plan), vista.error],
  );
  // Si las sesiones fijadas no cuadran, se muestran las fases del reparto
  // automático para que el docente pueda corregirlas junto al error.
  const base = !vista.plan && pm.sesionesPorFase
    ? calcularVistaPrevia({ datos: { ...datosPlan, planMaestro: repartirDeNuevo(pm) }, mallaPayload })
    : null;
  const plan = vista.plan || base?.plan || null;
  const sesionesMostradas = plan ? (pm.sesionesPorFase || plan.fases.map((f) => f.sesiones)) : [];
  const sumaSesiones = sesionesMostradas.reduce((s, n) => s + (Number(n) || 0), 0);

  const estrategiaGuia = ESTRATEGIAS_FASES_GUIA_2025.find((e) => e.clave === pm.estrategia);
  const gruposUnion = pm.unir || [];
  const unidaConSiguiente = (num) => gruposUnion.some((g) => g.includes(num) && g.includes(num + 1));
  const enUnion = (num) => gruposUnion.some((g) => g.includes(num));
  // Fase de la Guía con varios papeles: se divide sola, una parte por papel.
  const partesFijas = (num) => {
    const roles = ROLES_FASES_POR_ESTRATEGIA[pm.estrategia];
    const papeles = roles ? rolesDeFaseGuia(roles, num) : [];
    return papeles.length > 1 ? papeles.length : 0;
  };
  const indicadoresPorId = new Map((estructura.indicadores || []).map((ind) => [ind.id, ind]));

  let cuerpo;
  if (!mallaPayload) {
    cuerpo = (
      <p className="pd-hint">
        {estadoMalla === "loading"
          ? "Verificando la malla curricular oficial…"
          : "Elige grado, área y asignatura con malla oficial para ver el plan maestro."}
      </p>
    );
  } else if (estructura.error) {
    cuerpo = <div style={cajaError} role="alert">{estructura.error}</div>;
  } else if (!estructura.indicadores) {
    cuerpo = (
      <p className="pd-hint">
        La vista previa del plan maestro todavía solo está disponible para Inglés.
        Puedes generar la unidad con el motor anterior (por semanas).
      </p>
    );
  } else {
    const competencias = competenciasDeMalla(mallaPayload, estructura.indicadores);
    const avisos = avisosIndicadores(pm, { indicadores: estructura.indicadores, datos, trabajados });
    const historial = historialNormalizado(trabajados);
    cuerpo = (
      <>
        <SituacionAprendizajePanel datos={datos} onChange={onChange} pm={pm} temas={temasDeLaUnidad(datos)} />

        {(TIPO_TRABAJO_FASES_POR_ESTRATEGIA[pm.estrategia] || []).includes("visitar") && (
          <label style={{ display: "block", fontSize: 13, marginTop: 10 }}>
            ¿Cómo ocurre la visita?
            <select
              style={{ marginLeft: 8 }}
              value={pm.modalidadVisita || MODALIDAD_VISITA_POR_DEFECTO}
              onChange={(e) => actualizar({ ...pm, modalidadVisita: e.target.value })}
            >
              {MODALIDADES_VISITA.map((m) => <option key={m.clave} value={m.clave}>{m.nombre}</option>)}
            </select>
          </label>
        )}

        {estrategiaGuia && (
          <>
            <div className="pd-section-title" style={{ marginTop: 12 }}>Fases de la Guía (p. 22)</div>
            <ol style={{ margin: "4px 0 0", paddingLeft: 20, fontSize: 13 }}>
              {estrategiaGuia.fases.map((nombre, i) => {
                const num = i + 1;
                const ultima = num === estrategiaGuia.fases.length;
                return (
                  <li key={nombre} style={{ marginBottom: 4 }}>
                    {nombre}
                    {" "}
                    {partesFijas(num) ? (
                      <span className="pd-hint" style={{ marginLeft: 8 }}>
                        se divide sola en {partesFijas(num)} partes, una por papel
                      </span>
                    ) : (
                    <label style={{ fontSize: 12, marginLeft: 8, display: "inline-flex", gap: 4, alignItems: "center" }}>
                      partes
                      <select
                        value={pm.subdividir?.[num] || 1}
                        disabled={enUnion(num)}
                        onChange={(e) => actualizar(fijarPartes(pm, num, Number(e.target.value)))}
                      >
                        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </label>
                    )}
                    {!ultima && !partesFijas(num) && !partesFijas(num + 1) && (
                      <label style={{ fontSize: 12, marginLeft: 10, display: "inline-flex", gap: 4, alignItems: "center" }}>
                        <input
                          type="checkbox"
                          checked={unidaConSiguiente(num)}
                          disabled={Boolean(pm.subdividir?.[num] || pm.subdividir?.[num + 1])}
                          onChange={() => actualizar(alternarUnionConSiguiente(pm, num))}
                        />
                        unir con la siguiente
                      </label>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}

        <div className="pd-section-title" style={{ marginTop: 12 }}>Competencias e indicadores</div>
        <p className="pd-hint" style={{ margin: "0 0 6px" }}>
          Elige las competencias de la unidad. DocenteOS marca los indicadores que van con el tema y caben en la
          unidad; delante, los menos trabajados con este curso. Puedes marcar o quitar los que quieras.
        </p>
        {avisos.general.map((a) => <div key={a} style={cajaAviso} role="status">⚠ {a}</div>)}
        <div className="pd-comp-fund-grid">
          {competencias.map((c) => {
            const activa = pm.competenciasElegidas.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                className={`pd-comp-cb ${activa ? "pd-comp-cb--on" : ""}`}
                onClick={() => actualizar(alternarCompetencia(pm, c.id, estructura.indicadores))}
              >
                <span>{activa ? "☑" : "☐"}</span> {c.nombre}
              </button>
            );
          })}
        </div>
        {competencias.filter((c) => pm.competenciasElegidas.includes(c.id)).map((c) => (
          <div key={c.id} style={cajaFase}>
            <strong style={{ fontSize: 13 }}>{c.nombre}</strong>
            {avisos.porCompetencia[c.id] && <div style={cajaAviso} role="status">⚠ {avisos.porCompetencia[c.id]}</div>}
            {!avisos.porCompetencia[c.id] && !estructura.indicadores.some((ind) => ind.competenciaId === c.id && pm.indicadoresElegidos.includes(ind.id)) && (
              <div style={cajaError} role="alert">
                Esta competencia no tiene ningún indicador marcado. Marca uno o quita la competencia.
              </div>
            )}
            {estructura.indicadores.filter((ind) => ind.competenciaId === c.id).map((ind) => {
              const elegido = pm.indicadoresElegidos.includes(ind.id);
              const historialInd = textoHistorialIndicador(historial.get(String(ind.id).toUpperCase()));
              const marcados = pm.aspectosElegidos[ind.id] || [];
              return (
                <div key={ind.id} style={{ marginTop: 6, fontSize: 13 }}>
                  <label style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <input type="checkbox" checked={elegido} onChange={() => actualizar(alternarIndicador(pm, ind.id))} />
                    <span>
                      <em>{NOMBRE_ACCION[ind.accion]}</em> · <TextoIndicador indicador={ind} marcados={marcados} />
                      {historialInd && <span className="pd-hint" style={{ display: "block" }}>{historialInd}</span>}
                    </span>
                  </label>
                  {elegido && ind.listas.map((lista, l) => (
                    <div key={l} style={{ marginLeft: 22, marginTop: 2 }}>
                      {ind.listas.length > 1 && <span className="pd-hint">Lista {l + 1}: </span>}
                      {lista.aspectos.map((a) => (
                        <button
                          key={a}
                          type="button"
                          style={chip((marcados[l] || []).includes(a))}
                          aria-pressed={(marcados[l] || []).includes(a)}
                          onClick={() => actualizar(alternarAspecto(pm, ind, l, a))}
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        ))}

        {vista.error && <div style={cajaError} role="alert">{vista.error}</div>}
        {fallosMapa.length > 0 && (
          <div style={cajaError} role="alert">
            Así la unidad no se puede generar: {fallosMapa.join("; ")}.
          </div>
        )}

        {plan && (
          <>
            <div className="pd-section-title" style={{ marginTop: 12 }}>
              Plan maestro · {plan.estrategia.nombre}
            </div>
            <p style={{ fontSize: 13, margin: "4px 0" }}>
              Sesiones: <strong>{sumaSesiones} de {plan.horario.totalSesiones}</strong>
              {" "}({plan.horario.semanas} semanas × {plan.horario.diasClase.length} días × {plan.horario.horasPorDia} h)
              {pm.sesionesPorFase && (
                <button type="button" style={{ ...chip(false), marginLeft: 8 }} onClick={() => actualizar(repartirDeNuevo(pm))}>
                  Repartir de nuevo
                </button>
              )}
            </p>
            {plan.fases.map((f, i) => (
              <div key={f.nombre} style={cajaFase}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                  <strong style={{ fontSize: 14 }}>Fase {f.numero}. {f.nombre}</strong>
                  <label style={{ fontSize: 12, display: "inline-flex", gap: 4, alignItems: "center" }}>
                    sesiones
                    <input
                      type="number"
                      min={1}
                      value={sesionesMostradas[i]}
                      style={{ width: 56 }}
                      onChange={(e) => actualizar(fijarSesiones(pm, plan, i, Number(e.target.value)))}
                    />
                  </label>
                </div>
                <div className="pd-hint" style={{ marginTop: 2 }}>
                  {vista.plan && `Sesiones ${f.rangoSesiones.desde}-${f.rangoSesiones.hasta} · `}
                  Papel: {f.roles.map((r) => NOMBRE_ROL[r] || r).join(" + ")}
                </div>
                <div style={{ fontSize: 13, marginTop: 4 }}>Entrega: <strong>{f.entrega.texto}</strong></div>
                {f.entrega.secciones.length > 0 && (
                  <div style={{ fontSize: 13 }}>Secciones: {f.entrega.secciones.join(" · ")}</div>
                )}
                {f.indicadores.length > 0 && (
                  <ul style={{ fontSize: 13, margin: "4px 0 0", paddingLeft: 18 }}>
                    {f.indicadores.map((ind) => (
                      <li key={ind.id}>
                        <em>{NOMBRE_ACCION[ind.accion]}</em> ·{" "}
                        <TextoIndicador indicador={indicadoresPorId.get(ind.id)} marcados={ind.aspectosElegidos} />
                      </li>
                    ))}
                  </ul>
                )}
                {Object.entries(f.contenidos).some(([, items]) => items.length) && (
                  <details style={{ marginTop: 4, fontSize: 13 }}>
                    <summary>
                      Contenidos: {Object.entries(f.contenidos).filter(([, items]) => items.length)
                        .map(([cat, items]) => `${NOMBRE_CATEGORIA[cat] || cat} ${items.length}`).join(" · ")}
                    </summary>
                    {Object.entries(f.contenidos).filter(([, items]) => items.length).map(([cat, items]) => (
                      <div key={cat} style={{ marginTop: 4 }}>
                        <strong>{NOMBRE_CATEGORIA[cat] || cat}:</strong>
                        <ul style={{ margin: "2px 0 0", paddingLeft: 18 }}>
                          {items.map((x) => (
                            <li key={x.texto}>{x.texto} <span className="pd-hint">[{x.temas.join(" · ")}]</span></li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))}
            {vista.plan?.avisos?.length > 0 && (
              <ul className="pd-hint" style={{ marginTop: 8 }}>
                {vista.plan.avisos.map((a) => <li key={a}>{a}</li>)}
              </ul>
            )}
          </>
        )}
      </>
    );
  }

  const listo = Boolean(vista.plan) && !vista.error && !fallosMapa.length;
  const resumen = listo
    ? `${vista.plan.estrategia.nombre} · ${vista.plan.fases.length} fases · ${vista.plan.horario.totalSesiones} clases${datos.productoFinalTexto ? ` · «${datos.productoFinalTexto}»` : ""}`
    : "";

  return (
    <details className="pd-detalles" id="vista-previa-plan-maestro">
      <summary>
        {estructura.indicadores
          ? <>Plan de la unidad{resumen ? <> · <strong>{resumen}</strong></> : ""}{fallosMapa.length > 0 && <> · <strong style={{ color: "#b91c1c" }}>así no se puede generar: ábrelo para ver por qué</strong></>} · <span style={{ fontWeight: 400 }}>revisar y ajustar (opcional)</span></>
          : "Vista previa del plan maestro (sin IA · no gasta créditos)"}
      </summary>
      {estructura.indicadores ? (
        <p className="pd-hint" style={{ margin: "6px 0 8px" }}>
          {pm.prellenado
            ? "DocenteOS ya preparó este plan con la malla oficial y una situación sugerida. Puedes generar así; cambia solo lo que quieras adaptar a tu grupo."
            : "Este es el plan con el que la IA redacta la unidad, fase por fase, sobre la malla oficial."}
          {estructura.indicadores && String(datos.titulo || "").trim() && (
            <>
              {" "}
              <button type="button" className="pd-link-btn" onClick={prellenar}>
                {pm.prellenado ? "Volver a sugerir" : "Sugerir un plan completo"}
              </button>
            </>
          )}
        </p>
      ) : (
        <p className="pd-hint" style={{ margin: "6px 0 8px" }}>
          Revisa y ajusta la estructura de la unidad.
        </p>
      )}
      {cuerpo}
    </details>
  );
}
