import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const html = readFileSync(resolve(__dirname, '../tornei-rugby/index.html'), 'utf-8')
const visible = html.replace(/<!--[\s\S]*?-->/g, '')
const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf-8')

describe('segment page /tornei-rugby', () => {
  it('is a real page: canonical, headline, shared nav + mobile toggle', () => {
    expect(html).toContain('<link rel="canonical" href="https://playfusion.it/tornei-rugby" />')
    expect(visible).toMatch(/<h1>Il torneo di rugby,<br \/>dal calcio d'inizio al terzo tempo\.<\/h1>/)
    expect(html).toMatch(/<button class="site-nav__toggle"[^>]*aria-controls="site-nav-links"/)
    expect(html).toContain('<script type="module" src="/src/main.ts"></script>')
  })

  it('is built, listed in the sitemap and linked from the home page', () => {
    expect(read('vite.config.ts')).toContain("'tornei-rugby/index.html'")
    expect(read('public/sitemap.xml')).toContain('<loc>https://playfusion.it/tornei-rugby</loc>')
    expect(read('index.html')).toContain('href="/tornei-rugby"')
  })

  it('is honest about current limits (no bonus points) and sells the format per category (#156)', () => {
    expect(visible).toMatch(/Gestite i punti bonus e le mete\?<\/h3><p>Non ancora\./)
    expect(visible).toMatch(/scegli il formato di ogni categoria/i)
    expect(visible).not.toMatch(/crei (un evento|due eventi)/)
    expect(visible).not.toMatch(/edizione successiva|playfusion\.example/i)
  })

  it('keeps visible FAQ in sync with the JSON-LD FAQPage', () => {
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1])
    const faq = ld['@graph'].find((n: { '@type': string }) => n['@type'] === 'FAQPage')
    const shown = [...visible.matchAll(/site-faq__item"><h3>([^<]+)<\/h3><p>([^<]+)<\/p>/g)]
    expect(shown.map((m) => m[1])).toEqual(faq.mainEntity.map((q: { name: string }) => q.name))
    expect(shown.map((m) => m[2])).toEqual(faq.mainEntity.map((q: { acceptedAnswer: { text: string } }) => q.acceptedAnswer.text))
  })
})
