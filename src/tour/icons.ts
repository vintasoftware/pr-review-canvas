// The icons a scene may use, by Lucide name (https://lucide.dev, ISC license): the ones a picture of
// a code change reaches for, drawn into the scene when the page is built, since its frame loads
// nothing. They ship as one file of the skill, because the whole set weighs 130 MB as a dependency.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PACKAGE_ROOT } from '../paths.js'

const ICONS_FILE = path.join(PACKAGE_ROOT, 'skills', 'pr-tour', 'icons.json')

let icons: Record<string, string> | undefined

/** The icon's SVG, sized by the text around it and drawn in its color; null when there is none. */
export function iconSvg(name: string): string | null {
  icons ??= JSON.parse(readFileSync(ICONS_FILE, 'utf8')) as Record<string, string>
  if (!Object.hasOwn(icons, name)) return null
  return `<svg class="icon" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`
}
