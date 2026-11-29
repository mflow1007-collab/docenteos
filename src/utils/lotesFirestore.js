/**
 * Escrituras por lotes (writeBatch). Cada grupo son las escrituras de UN estudiante
 * ([ref, datos, opciones]) y nunca se parte: o queda todo lo suyo o nada. PURO.
 * Firestore admite 500 escrituras por lote; se deja margen.
 */
export const MAX_ESCRITURAS_POR_LOTE = 400;

/** Reparte los grupos en lotes; `reservadas` = escrituras comunes de cada lote. */
export const repartirEnLotes = (grupos = [], { maximo = MAX_ESCRITURAS_POR_LOTE, reservadas = 0 } = {}) => {
  const lotes = [];
  let cuenta = 0;
  for (const grupo of grupos) {
    const n = (grupo.escrituras || []).length;
    if (!lotes.length || cuenta + n + reservadas > maximo) {
      lotes.push([]);
      cuenta = 0;
    }
    lotes[lotes.length - 1].push(grupo);
    cuenta += n;
  }
  return lotes;
};

/** Pone las escrituras en el lote (lanza si alguna no es válida para Firestore). */
export const ponerEnLote = (lote, escrituras = []) => {
  for (const [ref, datos, opciones] of escrituras) lote.set(ref, datos, opciones);
  return lote;
};
