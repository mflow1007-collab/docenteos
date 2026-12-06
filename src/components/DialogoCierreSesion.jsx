/**
 * Pieza 2 del bloqueante: los avisos de «Cerrar sesión».
 *  - decision: una página pide elegir antes de salir (Modo Aula: clase en curso).
 *  - subiendo: se está subiendo lo pendiente; bloquea la pantalla mientras tanto.
 *  - fallos: algo no subió. No se borró nada y la sesión sigue: Reintentar o Salir sin guardar (D4).
 *  - confirmar: «Salir sin guardar» con la lista de lo que se borra de este equipo.
 * Se pinta en document.body (portal): el botón vive en la barra lateral, que en
 * pantallas estrechas está fuera de la vista y crearía un marco para position: fixed.
 */
import { createPortal } from "react-dom";
const capa = {
  position: "fixed", inset: 0, zIndex: 3000, background: "rgba(15, 23, 42, 0.55)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const caja = {
  background: "#fff", color: "#0f172a", borderRadius: 14, maxWidth: 520, width: "100%",
  padding: "20px 22px", boxShadow: "0 18px 48px rgba(15, 23, 42, 0.35)", textAlign: "left",
};
const fila = { display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16, justifyContent: "flex-end" };
const boton = (tono) => ({
  border: "1px solid #cbd5e1", borderRadius: 10, padding: "9px 14px", fontWeight: 700, cursor: "pointer",
  background: tono === "primario" ? "#2563eb" : tono === "peligro" ? "#dc2626" : "#fff",
  color: tono === "primario" || tono === "peligro" ? "#fff" : "#0f172a",
});

const Lista = ({ fallos }) => (
  <ul style={{ margin: "10px 0 0", paddingLeft: 20 }}>
    {fallos.flatMap((f, i) => f.descripciones.map((d, j) => (
      <li key={`${i}-${j}`} style={{ marginBottom: 4 }}>
        {d}
        {f.error ? <small style={{ display: "block", color: "#64748b" }}>Motivo: {f.error}</small> : null}
      </li>
    )))}
  </ul>
);

export default function DialogoCierreSesion({ dialogo, onCerrar, onSalir, onConfirmarSinGuardar }) {
  if (!dialogo) return null;
  const { tipo } = dialogo;

  return createPortal((
    <div style={capa} role="dialog" aria-modal="true" aria-labelledby="dialogo-cierre-titulo">
      <div style={caja}>
        {tipo === "subiendo" && (
          <>
            <h2 id="dialogo-cierre-titulo" style={{ margin: 0, fontSize: 18 }}>Subiendo lo pendiente…</h2>
            <p style={{ margin: "8px 0 0" }}>Antes de cerrar sesión se guarda en la nube lo que tienes sin subir. No cierres la ventana.</p>
          </>
        )}

        {tipo === "decision" && dialogo.decisiones.map((d) => (
          <div key={d.fuente}>
            <h2 id="dialogo-cierre-titulo" style={{ margin: 0, fontSize: 18 }}>{d.titulo}</h2>
            <p style={{ margin: "8px 0 0" }}>{d.texto}</p>
            <div style={fila}>
              <button type="button" style={boton()} onClick={onCerrar}>Cancelar</button>
              <button type="button" style={boton("peligro")} onClick={() => onSalir({ decidido: true, omitir: [d.fuente] })}>{d.omitir}</button>
              <button type="button" style={boton("primario")} onClick={() => onSalir({ decidido: true })}>{d.subir}</button>
            </div>
          </div>
        ))}

        {tipo === "fallos" && (
          <>
            <h2 id="dialogo-cierre-titulo" style={{ margin: 0, fontSize: 18 }}>No se pudo subir todo a la nube</h2>
            <p style={{ margin: "8px 0 0" }}>
              No se cerró la sesión y no se borró nada: tus datos siguen en este equipo. Revisa la conexión y reintenta.
            </p>
            <Lista fallos={dialogo.fallos} />
            <div style={fila}>
              <button type="button" style={boton()} onClick={onCerrar}>Seguir en la app</button>
              <button type="button" style={boton("peligro")} onClick={() => onConfirmarSinGuardar(dialogo.fallos)}>Salir sin guardar</button>
              <button type="button" style={boton("primario")} onClick={() => onSalir({ decidido: true, omitir: dialogo.omitir || [] })}>Reintentar</button>
            </div>
          </>
        )}

        {tipo === "confirmar" && (
          <>
            <h2 id="dialogo-cierre-titulo" style={{ margin: 0, fontSize: 18 }}>¿Salir sin guardar?</h2>
            <p style={{ margin: "8px 0 0" }}>
              Esto se borra de este equipo y <strong>no llegó a la nube</strong>. No se puede deshacer.
            </p>
            <Lista fallos={dialogo.fallos} />
            <div style={fila}>
              <button type="button" style={boton()} onClick={onCerrar}>Volver</button>
              <button type="button" style={boton("peligro")} onClick={() => onSalir({ decidido: true, sinGuardar: true })}>Sí, salir sin guardar</button>
            </div>
          </>
        )}
      </div>
    </div>
  ), document.body);
}
