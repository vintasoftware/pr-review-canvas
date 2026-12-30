// @ts-check
// The values of the `toastCorner` setting, and the attribute on <html> that places the page's
// notifications. The values live here, apart from the styles, because the server validates the
// settings file against this list.

export const TOAST_CORNERS = /** @type {const} */ (['top-right', 'bottom-left'])
/** @typedef {(typeof TOAST_CORNERS)[number]} ToastCorner */

export const DEFAULT_TOAST_CORNER = /** @type {ToastCorner} */ ('top-right')

/** What the settings dialog calls each corner. */
export const TOAST_CORNER_LABELS = /** @type {Readonly<Record<ToastCorner, string>>} */ ({
  'top-right': 'top right',
  'bottom-left': 'bottom left',
})

/**
 * @param {unknown} value
 * @returns {value is ToastCorner}
 */
export function isToastCorner(value) {
  return typeof value === 'string' && /** @type {readonly string[]} */ (TOAST_CORNERS).includes(value)
}

/**
 * Moves the page's notifications, one on screen included.
 * @param {ToastCorner} corner
 * @param {HTMLElement} root usually document.documentElement
 */
export function applyToastCorner(corner, root) {
  root.setAttribute('data-toast-corner', corner)
}
