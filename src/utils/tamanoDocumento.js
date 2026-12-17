// Control del límite de tamaño de Firestore (A4).
//
// Firestore rechaza cualquier documento de más de 1 MiB (1.048.576 bytes), y lo
// hace DESPUÉS de que la generación ya gastó créditos. Aquí se mide antes de
// escribir y, si el documento no cabe, se falla con un error visible en vez de
// intentar el guardado. Lo generado no se pierde: sigue en pantalla y en la
// sesión del navegador.
//
// La medida sigue la fórmula oficial de Firestore (docs "Storage size
// calculations"): string = bytes UTF-8 + 1 (también los nombres de campo);
// número, fecha y timestamp = 8; booleano y null = 1; array = suma de sus
// valores; mapa = suma de nombres + valores; documento = nombre del documento
// (colección + id + 16) + campos + 32. Comprobado con planificaciones reales ya
// aceptadas: los mapas anidados NO suman los 32 bytes del documento.
// El margen de 8 KB cubre lo que se añade al escribir (timestamps del servidor).

export const LIMITE_DOCUMENTO_FIRESTORE = 1024 * 1024;
export const UMBRAL_SEGURO_DOCUMENTO = LIMITE_DOCUMENTO_FIRESTORE - 8 * 1024;

const encoder = new TextEncoder();
const tamanoString = (s) => encoder.encode(s).length + 1;

// Valores que Firestore guarda como hoja de 8 bytes: Date, Timestamp y los
// centinelas de FieldValue (serverTimestamp()).
const esHoja8 = (v) => v instanceof Date || typeof v?.toMillis === "function" || typeof v?._methodName === "string";

const tamanoValor = (v) => {
  if (v === null || v === undefined) return 1;
  if (typeof v === "string") return tamanoString(v);
  if (typeof v === "number" || typeof v === "bigint") return 8;
  if (typeof v === "boolean") return 1;
  if (Array.isArray(v)) return v.reduce((suma, x) => suma + tamanoValor(x), 0);
  if (esHoja8(v)) return 8;
  if (v instanceof Uint8Array) return v.length;
  if (typeof v === "object") return tamanoCampos(v);
  return 0;
};

const tamanoCampos = (obj) => Object.entries(obj).reduce(
  (suma, [clave, valor]) => (valor === undefined ? suma : suma + tamanoString(clave) + tamanoValor(valor)),
  0,
);

/**
 * Tamaño de un documento según Firestore. `idDocumento` por defecto tiene la
 * longitud de un id automático (20 caracteres).
 */
export const medirTamanoDocumento = (datos, { coleccion = "planificaciones", idDocumento = "x".repeat(20) } = {}) =>
  tamanoString(coleccion) + tamanoString(idDocumento) + 16 + tamanoCampos(datos ?? {}) + 32;

const esMapaPlano = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !esHoja8(v) && !(v instanceof Uint8Array);

/**
 * Documento resultante de setDoc(..., { merge: true }): los mapas se fusionan
 * campo a campo; arrays y demás valores se reemplazan.
 */
export const fusionarComoFirestore = (existente = {}, parche = {}) => {
  const resultado = { ...existente };
  for (const [clave, valor] of Object.entries(parche)) {
    resultado[clave] = esMapaPlano(valor) && esMapaPlano(existente[clave])
      ? fusionarComoFirestore(existente[clave], valor)
      : valor;
  }
  return resultado;
};

const kb = (bytes) => `${Math.round(bytes / 1024).toLocaleString("es-DO")} KB`;

// Nombres legibles de las partes de una unidad, para el aviso de tamaño.
const NOMBRE_PARTE = {
  fasesSemanales: "las clases",
  matrizCurricularInterna: "la matriz curricular interna",
  anexos: "los anexos",
  especificacionCurricular: "la especificación curricular",
  modeloCurricularSuperior: "el modelo curricular",
  guiaMaestro: "la guía del maestro",
  competenciasDetalle: "las competencias",
  planMaestro: "el plan maestro",
  contenidos: "los contenidos",
};

/**
 * Las partes que más pesan: los campos de `contenido` (la unidad) si el
 * documento lo trae; si no, los campos del documento. De mayor a menor.
 */
export const partesMasPesadas = (datos, cuantas = 3) => {
  const base = esMapaPlano(datos?.contenido) ? datos.contenido : (datos ?? {});
  return Object.entries(base)
    .filter(([, valor]) => valor !== undefined)
    .map(([campo, valor]) => ({ campo, nombre: NOMBRE_PARTE[campo] || campo, bytes: tamanoString(campo) + tamanoValor(valor) }))
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, cuantas);
};

const listaEnTexto = (partes) => {
  const textos = partes.map((p) => `${p.nombre} (${kb(p.bytes)})`);
  return textos.length > 1 ? `${textos.slice(0, -1).join(", ")} y ${textos.at(-1)}` : textos[0] || "";
};

/**
 * Lanza un error visible si el documento no cabe en Firestore con margen.
 * Devuelve los bytes medidos si cabe.
 * @param {object} datos - el documento completo tal como se va a escribir.
 * @param {object} [opciones] - { que, coleccion, idDocumento }.
 */
export const verificarTamanoDocumento = (datos, { que = "La planificación", ...ruta } = {}) => {
  const bytes = medirTamanoDocumento(datos, ruta);
  if (bytes > UMBRAL_SEGURO_DOCUMENTO) {
    const partes = partesMasPesadas(datos);
    const error = new Error(
      `${que} pesa ${kb(bytes)} y no cabe en un documento de Firestore ` +
      `(máximo 1 MiB; límite seguro ${kb(UMBRAL_SEGURO_DOCUMENTO)}). No se guardó. ` +
      (partes.length ? `Lo que más pesa: ${listaEnTexto(partes)}. ` : "") +
      `Lo generado sigue en pantalla: descárgalo como PDF para no perderlo.`
    );
    error.code = "documento-demasiado-grande";
    error.bytes = bytes;
    error.partes = partes;
    throw error;
  }
  return bytes;
};

// ── Copias repetidas dentro de la unidad ─────────────────────────────────────
// La unidad generada guarda cinco partes dos veces: matrizCurricularInterna
// repite las competencias (competenciasDetalle), los contenidos que van al PDF
// (contenidos), la ruta curricular (metadatos.rutaCurricular), la arquitectura
// (especificacionCurricular.arquitecturaCurricular) y la progresión
// (modeloCurricularSuperior.progresion). Al guardar en
// Firestore se quita la copia SOLO si es idéntica a su fuente, y se anota en
// matrizCurricularInterna.duplicadosOmitidos. Al leer, rellenarDuplicadosUnidad
// la reconstruye desde la fuente, así que las pantallas ven la unidad igual que
// antes. Las unidades ya guardadas no traen la marca y se leen como están.

const elegirContenidosPDF = (contenidos) => ({
  conceptuales: contenidos.conceptuales,
  procedimentales: contenidos.procedimentales,
  actitudinales: contenidos.actitudinales,
});

const DUPLICADOS_MATRIZ = {
  competencias: (u) => ("competenciasDetalle" in u ? { valor: u.competenciasDetalle } : null),
  contenidosSeleccionadosPDF: (u) => (esMapaPlano(u.contenidos) ? { valor: elegirContenidosPDF(u.contenidos) } : null),
  rutaCurricular: (u) => (esMapaPlano(u.metadatos) && "rutaCurricular" in u.metadatos ? { valor: u.metadatos.rutaCurricular } : null),
  arquitecturaCurricular: (u) => (esMapaPlano(u.especificacionCurricular) && "arquitecturaCurricular" in u.especificacionCurricular
    ? { valor: u.especificacionCurricular.arquitecturaCurricular } : null),
  progresionCurricular: (u) => (esMapaPlano(u.modeloCurricularSuperior) && "progresion" in u.modeloCurricularSuperior
    ? { valor: u.modeloCurricularSuperior.progresion } : null),
};

// Igualdad como la ve Firestore: el orden de las claves no cuenta y un campo
// undefined es un campo ausente.
const mismoValor = (a, b) => {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  if (esHoja8(a) || esHoja8(b)) {
    const ms = (v) => (v instanceof Date ? v.getTime() : typeof v?.toMillis === "function" ? v.toMillis() : NaN);
    return ms(a) === ms(b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => mismoValor(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const claves = (o) => Object.keys(o).filter((k) => o[k] !== undefined);
    const ka = claves(a);
    const kb2 = claves(b);
    return ka.length === kb2.length && ka.every((k) => Object.hasOwn(b, k) && mismoValor(a[k], b[k]));
  }
  return false;
};

/** Quita de la unidad las copias idénticas antes de escribirla en Firestore. */
export const quitarDuplicadosUnidad = (unidad) => {
  const matriz = unidad?.matrizCurricularInterna;
  if (!esMapaPlano(unidad) || !esMapaPlano(matriz)) return unidad;
  const omitidos = Object.entries(DUPLICADOS_MATRIZ)
    .filter(([campo, fuente]) => {
      const origen = fuente(unidad);
      return origen && matriz[campo] !== undefined && mismoValor(matriz[campo], origen.valor);
    })
    .map(([campo]) => campo);
  if (!omitidos.length) return unidad;
  const sinCopias = { ...matriz };
  for (const campo of omitidos) delete sinCopias[campo];
  return { ...unidad, matrizCurricularInterna: { ...sinCopias, duplicadosOmitidos: omitidos } };
};

/** Devuelve la unidad leída de Firestore con las copias quitadas al guardar. */
export const rellenarDuplicadosUnidad = (unidad) => {
  const matriz = unidad?.matrizCurricularInterna;
  if (!esMapaPlano(unidad) || !esMapaPlano(matriz) || !Array.isArray(matriz.duplicadosOmitidos)) return unidad;
  const { duplicadosOmitidos, ...resto } = matriz;
  for (const campo of duplicadosOmitidos) {
    const origen = DUPLICADOS_MATRIZ[campo]?.(unidad);
    if (origen && resto[campo] === undefined) resto[campo] = origen.valor;
  }
  return { ...unidad, matrizCurricularInterna: resto };
};
