/**
 * Recuperar la contraseña desde el login: qué se le dice al docente. PURO.
 *
 * El mensaje es el mismo exista o no la cuenta: así nadie puede averiguar desde
 * fuera quién está registrado.
 *
 * Verificación: scripts/test-recuperar-contrasena.mjs
 */

export const MENSAJE_ENLACE_ENVIADO =
  'Si ese correo tiene una cuenta, te llegará un enlace para crear otra contraseña. Revisa también la carpeta de spam.'

export const MENSAJE_FALTA_CORREO =
  'Escribe tu correo institucional arriba y vuelve a tocar «¿Olvidó su contraseña?».'

// La cuenta administradora no tiene buzón real (docs/SEGURIDAD.md)
export const MENSAJE_CUENTA_ADMIN =
  'La contraseña de la cuenta administrativa se restablece desde la consola de Firebase.'

/**
 * Lo que impide pedir el enlace, o '' si se puede pedir.
 * @param {string} correo
 * @param {{ correoAdmin: string, validarCorreo: (correo: string) => string|null }} opciones
 *   validarCorreo: la misma validación del login
 */
export function motivoParaNoEnviar(correo, { correoAdmin, validarCorreo }) {
  const c = String(correo || '').trim().toLowerCase()
  if (!c) return MENSAJE_FALTA_CORREO
  if (c === correoAdmin) return MENSAJE_CUENTA_ADMIN
  return validarCorreo(c) || ''
}

const ERRORES = {
  'auth/invalid-email':          'El formato del correo no es válido.',
  'auth/too-many-requests':      'Demasiados intentos. Espera unos minutos y vuelve a probar.',
  'auth/quota-exceeded':         'Hoy ya no se pueden enviar más enlaces. Intenta mañana o contacta al administrador.',
  'auth/network-request-failed': 'Problema de conexión. Verifique su internet.',
}

/**
 * Mensaje según la respuesta de Firebase (sin código = enviado).
 * @param {string} [codigo] err.code
 * @returns {{ enviado: boolean, texto: string }}
 */
export function resultadoRecuperacion(codigo = '') {
  // Cuenta inexistente o deshabilitada: el mismo mensaje que si se envió
  if (!codigo || codigo === 'auth/user-not-found' || codigo === 'auth/user-disabled') {
    return { enviado: true, texto: MENSAJE_ENLACE_ENVIADO }
  }
  return { enviado: false, texto: ERRORES[codigo] ?? 'No se pudo enviar el enlace. Intente más tarde.' }
}
