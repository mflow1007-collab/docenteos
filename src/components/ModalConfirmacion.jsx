export default function ModalConfirmacion({ mensaje, onConfirmar, onCancelar, textoConfirmar = "Eliminar", textoCancelar = "Cancelar" }) {
  return (
    <div className="modal-overlay-instrumentos" role="dialog" aria-modal="true">
      <div className="modal-card-instrumentos" style={{ maxWidth: 420, padding: "2rem" }}>
        <p style={{ margin: "0 0 1.5rem", lineHeight: 1.5 }}>{mensaje}</p>
        <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
          <button className="ghost-btn" onClick={onCancelar}>{textoCancelar}</button>
          <button className="ghost-btn danger-btn" onClick={onConfirmar}>{textoConfirmar}</button>
        </div>
      </div>
    </div>
  );
}
