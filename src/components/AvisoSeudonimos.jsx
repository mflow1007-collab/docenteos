/**
 * Línea junto a cada botón que manda datos de estudiantes a la IA (aviso de privacidad
 * de la beta). Los nombres van con seudónimo y los teléfonos, cédulas y correos se
 * quitan (src/utils/seudonimosIA.js); el resto del texto libre lo revisa el docente.
 */
export const TEXTO_AVISO_SEUDONIMOS = "Se enviará con seudónimos. Revisa que tus notas no incluyan otros datos personales.";

export default function AvisoSeudonimos({ style }) {
  return (
    <p className="aviso-seudonimos" style={{ margin: "4px 0 0", fontSize: 12, color: "#475569", flexBasis: "100%", ...style }}>
      🔒 {TEXTO_AVISO_SEUDONIMOS}
    </p>
  );
}
