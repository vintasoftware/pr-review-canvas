// @ts-check
// The values of the `toastCorner` setting, and the attribute on <html> that review-actions.css places
// the page's notifications by. The server imports this file too, to validate the settings file.

export const TOAST_CORNERS = /** @type {const} */ (['top-right', 'bottom-left'])
/** @typedef {(typeof TOAST_CORNERS)[number]} ToastCorner */

export const DEFAULT_TOAST_CORNER = /** @type {ToastCorner} */ ('top-right')

/**
 * What the settings dialog calls each corner.
 * @type {Readonly<Record<ToastCorner, string>>}
 */
export const TOAST_CORNER_LABELS = {
  'top-right': 'top right',
  'bottom-left': 'bottom left',
}

/**
 * @param {string} value
 * @returns {value is ToastCorner}
 */
export function isToastCorner(value) {
  return /** @type {readonly string[]} */ (TOAST_CORNERS).includes(value)
}

/**
 * Moves the page's notifications, and one that is already on screen.
 * @param {ToastCorner} corner
 */
export function applyToastCorner(corner) {
  document.documentElement.setAttribute('data-toast-corner', corner)
}
