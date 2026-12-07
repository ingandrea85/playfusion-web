import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const html = readFileSync(resolve(__dirname, '../tornei-giovanili/index.html'), 'utf-8')
const visible = html.replace(/<!--[\s\S]*?-->/g, '')
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8')

describe('segment page /tornei-giovanili', () => {
  it('is a real page: canonical, headline, shared nav + mobile toggle', () => {
    expect(html).toContain('<link rel="canonical" href="https://playfusion.it/tornei-giovanili" />')
    expect(visible).toMatch(/<h1>Il torneo giovanile,<br \/>con un link per tutti i genitori\.<\/h1>/)
    expect(html).toMatch(/<button class="site-nav__toggle"[^>]*aria-controls="site-nav-links"/)
    expect(html).toContain('<script type="module" src="/src/main.ts"></script>')
  })

  it('is built, in the sitemap and cross-linked from home and the rugby page', () => {
    expect(read('vite.config.ts')).toContain("'tornei-giovanili/index.html'")
    expect(read('public/sitemap.xml')).toContain('<loc>https://playfusion.it/tornei-giovanili</loc>')
    expect(read('index.html')).toContain('href="/tornei-giovanili"')
    expect(read('tornei-rugby/index.html')).toContain('href="/tornei-giovanili"')
  })

  it('privacy claim stays within what the product does (no rosters), no indexing promise', () => {
    expect(visible).toContain('PlayFusion non chiede le rose')
    expect(visible).not.toMatch(/non (è|viene) indicizzat|noindex|motori di ricerca/i)
    expect(visible).not.toMatch(/edizione successiva|playfusion\.example/i)
  })

  it('does not claim to handle the federation authorization', () => {
    expect(visible).toMatch(/autorizzazione del torneo e il regolamento restano a cura tua/i)
  })

  it('keeps visible FAQ in sync with the JSON-LD FAQPage', () => {
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1])
    const faq = ld['@graph'].find((n: { '@type': string }) => n['@type'] === 'FAQPage')
    const shown = [...visible.matchAll(/site-faq__item"><h3>([^<]+)<\/h3><p>([^<]+)<\/p>/g)]
    expect(shown.map((m) => m[1])).toEqual(faq.mainEntity.map((q: { name: string }) => q.name))
    expect(shown.map((m) => m[2])).toEqual(faq.mainEntity.map((q: { acceptedAnswer: { text: string } }) => q.acceptedAnswer.text))
  })
})
