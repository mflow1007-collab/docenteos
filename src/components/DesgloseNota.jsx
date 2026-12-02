/**
 * «Ver la nota por dentro» (Etapa 1): pinta el desglose de UNA casilla tal como lo
 * arma desgloseCelda (src/utils/desgloseNota.js). Solo lectura: no calcula ni guarda.
 */
const caja = { border: "1px solid #e5e7eb", borderRadius: 10, padding: "10px 12px", background: "#fff" };
const gris = { color: "#64748b", fontSize: 12 };
const fila = { display: "flex", justifyContent: "space-between", gap: 12, alignItems: "baseline" };

const ETIQUETA_ORIGEN = {
  calculada: { texto: "calculada", color: "#15803d", fondo: "#f0fdf4" },
  instrumentos: { texto: "instrumentos", color: "#15803d", fondo: "#f0fdf4" },
  a_mano: { texto: "a mano", color: "#1d4ed8", fondo: "#eff6ff" },
  a_mano_distinta: { texto: "a mano ≠ cálculo", color: "#b45309", fondo: "#fffbeb" },
  vacia: { texto: "sin nota", color: "#64748b", fondo: "#f8fafc" },
};

function Origen({ origen }) {
  const e = ETIQUETA_ORIGEN[origen] || ETIQUETA_ORIGEN.vacia;
  return <span style={{ fontSize: 11, fontWeight: 800, color: e.color, background: e.fondo, borderRadius: 999, padding: "1px 8px" }}>{e.texto}</span>;
}

function NoCuenta({ lista = [], titulo = "No cuenta" }) {
  if (!lista.length) return null;
  return (
    <div style={{ marginTop: 8, padding: "6px 10px", borderRadius: 8, background: "#fef2f2", border: "1px solid #fecaca" }}>
      <div style={{ fontSize: 11, fontWeight: 900, color: "#b91c1c", textTransform: "uppercase" }}>{titulo}</div>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12, color: "#7f1d1d" }}>
        {lista.map((n, i) => (
          <li key={`${n.motivo}-${n.aspectoId || ""}-${n.resultadoId || ""}-${i}`}>
            <strong>{n.indicadorId || "—"}</strong>
            {n.instrumentoId ? ` · ${n.instrumentoId}` : ""}: {n.texto}
            {n.motivo === "ajuste_manual_varios_periodos" && n.valorManual !== undefined ? ` (nota a mano: ${n.valorManual})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Competencia({ c }) {
  return (
    <div style={{ ...caja, marginTop: 8 }}>
      <div style={fila}>
        <div>
          <strong style={{ color: "#0f172a" }}>{c.codigo}</strong>
          {c.nombre ? <span style={{ ...gris, marginLeft: 6 }}>{c.nombre.length > 90 ? `${c.nombre.slice(0, 90)}…` : c.nombre}</span> : null}
        </div>
        <div style={{ whiteSpace: "nowrap" }}>
          <Origen origen={c.origen} /> <strong style={{ fontSize: 16 }}>{c.valor || "—"}</strong>
        </div>
      </div>
      <div style={gris}>{c.origenTexto}</div>
      {c.rp && (
        <div style={{ ...gris, color: c.rpNoCuenta ? "#b91c1c" : "#475569" }}>
          RP {c.rp}{c.rpNoCuenta ? " · no cuenta: es menor que P (Art. 48)" : ""} · final del período {c.final}
        </div>
      )}
      {c.indicadores.length > 0 && c.calculoAplicado === false && (
        <div style={{ ...gris, marginTop: 6, fontWeight: 700 }}>Cálculo desde los indicadores (la casilla no lo usa: manda la nota a mano):</div>
      )}
      {c.indicadores.map((ind) => (
        <div key={ind.aspectoId} style={{ marginTop: 8, paddingLeft: 10, borderLeft: "3px solid #c7d2fe" }}>
          <div style={fila}>
            <span><strong>{ind.codigo}</strong>{ind.texto ? ` · ${ind.texto}` : ""}</span>
            <span style={{ whiteSpace: "nowrap", fontWeight: 800 }}>{ind.puntos} / {ind.maximo}{ind.porcentaje ? <span style={gris}> ({ind.porcentaje} %)</span> : null}</span>
          </div>
          {ind.nota && <div style={{ ...gris, color: "#1d4ed8" }}>{ind.nota}</div>}
          {ind.ponderacion && <div style={{ ...gris, color: "#92400e" }}>{ind.ponderacion}</div>}
          {ind.parcial && <div style={{ ...gris, color: "#92400e" }}>{ind.parcial}</div>}
          {ind.resultados.map((r) => (
            <div key={r.resultadoId || r.instrumento} style={{ ...gris, marginTop: 3, paddingLeft: 8 }}>
              <div>
                {r.tipo ? `${r.tipo} ` : ""}«{r.instrumento}» · {r.fecha}
                {r.puntos ? <> · <strong style={{ color: "#334155" }}>{r.puntos}</strong></> : null}
                {r.peso ? ` · ${r.peso}` : ""}
              </div>
              <div>
                {r.plan}{r.evidencia ? ` · ${r.evidencia}` : ""}
                {r.puntos ? ` · ${r.detalleFilas}` : ""}
              </div>
            </div>
          ))}
        </div>
      ))}
      {c.total && (
        <div style={{ ...fila, marginTop: 8, borderTop: "1px dashed #e5e7eb", paddingTop: 6 }}>
          <span style={gris}>Total de la competencia</span>
          <strong>{c.total.puntos} / {c.total.maximo} → {c.total.porcentaje} %</strong>
        </div>
      )}
      <NoCuenta lista={c.noCuenta} />
    </div>
  );
}

export default function DesgloseNota({ desglose, titulo = "" }) {
  if (!desglose) return null;
  const d = desglose;
  const aviso = (texto, color = "#475569", fondo = "#f8fafc") => (
    <div role={color === "#b91c1c" ? "alert" : undefined} style={{ ...caja, color, background: fondo, fontWeight: 700, fontSize: 13 }}>{texto}</div>
  );
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {(titulo || d.columna) && (
        <div style={fila}>
          <strong style={{ color: "#0f172a" }}>{titulo || d.columna} · {d.periodo}</strong>
          {d.casilla && (
            <span style={{ whiteSpace: "nowrap" }}>
              casilla <strong style={{ fontSize: 18 }}>{d.casilla.valor || "—"}</strong>
              {d.casilla.exacto && d.casilla.exacto !== d.casilla.valor ? <span style={gris}> (exacto {d.casilla.exacto})</span> : null}
              {d.casilla.rp ? <span style={gris}> · RP {d.casilla.rp}{d.casilla.rpNoCuenta ? " (no cuenta)" : ""} · final {d.casilla.final}</span> : null}
            </span>
          )}
        </div>
      )}
      {d.estado === "cargando" && aviso(d.mensaje)}
      {d.estado === "error" && aviso(d.mensaje, "#b91c1c", "#fef2f2")}
      {d.estado === "calculando" && aviso(d.mensaje)}
      {d.estado === "error_calculo" && aviso(d.mensaje, "#b91c1c", "#fef2f2")}
      {d.estado === "sin_malla" && aviso(d.mensaje, "#92400e", "#fffbeb")}
      {(d.competencias || []).map((c) => <Competencia key={c.indice} c={c} />)}
      {d.union && <div style={{ ...gris, fontWeight: 700 }}>Casilla del bloque: {d.union.texto}.</div>}
      <NoCuenta lista={d.fueraDeMalla || []} titulo="No entra en ninguna columna" />
      {d.estado === "listo" && (
        <div style={{ ...gris, fontStyle: "italic" }}>
          La fecha es la del día en que se guardó la evaluación, no la de la clase. El momento de la clase no se guarda.
        </div>
      )}
    </div>
  );
}
