// The gallery teaches a tour's writer how a picture looks, so its own words stay readable: none under
// 12 px, and none past the edge, in the room a desktop and a phone give a picture. Measured at rest.
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { galleryEntries } from '../src/tour/gallery.js'
import { sceneKit } from '../src/tour/page.js'
import { FIGURE_PHONE_VIEWPORT, FIGURE_VIEWPORT } from '../src/tour/preview.js'
import { inlineIcons } from '../src/tour/scene.js'
import { sceneDocument } from '../static/tour/frame.js'

for (const [device, viewport] of [
  ['a desktop', FIGURE_VIEWPORT],
  ['a phone', FIGURE_PHONE_VIEWPORT],
] as const) {
  test(`the gallery's words are readable on ${device}`, async ({ page }, { project }) => {
    test.skip(project.name !== 'desktop', 'a picture has the width of its frame, whatever the window')
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    page.on('pageerror', error => {
      throw error
    })
    const kit = await sceneKit()
    for (const { slug, file } of await galleryEntries()) {
      const scene = inlineIcons(await readFile(file, 'utf8'))
      // A page of its own, as in the tour: the script of one picture would stop the next one's.
      await page.goto('about:blank')
      await page.setContent(sceneDocument({ scene, theme: 'light', ...kit }))
      const unreadable = await page.evaluate(() => {
        const found: string[] = []
        const texts = document.createTreeWalker(document.querySelector('.scene-fit')!, NodeFilter.SHOW_TEXT)
        while (texts.nextNode()) {
          const text = texts.currentNode
          const parent = text.parentElement!
          const range = document.createRange()
          range.selectNodeContents(text)
          const box = range.getBoundingClientRect()
          if (box.width === 0 || text.textContent!.trim() === '' || parent.closest('option')) continue
          // The words of an SVG are drawn at its scale.
          const scale = parent instanceof SVGGraphicsElement ? parent.getScreenCTM()!.a : 1
          const px = parseFloat(getComputedStyle(parent).fontSize) * scale
          if (px < 11.9) found.push(`${px.toFixed(1)} px: ${text.textContent}`)
          if (box.left < 0 || box.right > innerWidth) found.push(`past the edge: ${text.textContent}`)
        }
        return found
      })
      expect.soft(unreadable, slug).toEqual([])
    }
  })
}
