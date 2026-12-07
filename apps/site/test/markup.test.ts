import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf-8')

describe('site marketing markup', () => {
  it('P8: has an accessible mobile menu toggle controlling the nav links', () => {
    // button with aria-expanded + aria-controls pointing at the nav links container
    expect(html).toMatch(/<button class="site-nav__toggle"[^>]*aria-expanded="false"[^>]*aria-controls="site-nav-links"/)
    expect(html).toContain('id="site-nav-links"')
    // section anchors stay in the DOM (revealed via the toggle on mobile)
    expect(html).toContain('href="#prezzi"')
  })

  it('P9: shows a product image (lazy, sized, alt) and an honest social-proof line', () => {
    expect(html).toMatch(/<img src="\/og-image\.png"[^>]*width="1200"[^>]*height="630"[^>]*loading="lazy"/)
    expect(html).toMatch(/<img[^>]*alt="[^"]+"/)
    expect(html).toContain('site-proof')
    // honest/generic copy — no fabricated numbers or company names
    expect(html).toContain('organizzatori di tornei')
  })

  it('P10: Club plan carries a recommended ribbon and stays the featured tier', () => {
    expect(html).toContain('site-plan__ribbon')
    expect(html).toMatch(/site-plan site-plan--featured/)
    // keeps the 4 tiers
    for (const tier of ['Free', 'Starter', 'Club', 'Enterprise']) expect(html).toContain(tier)
  })
})

describe('site positioning landing', () => {
  const visible = html.replace(/<!--[\s\S]*?-->/g, '')

  it('leads with the WhatsApp-link positioning and a broad (multi-sport) eyebrow', () => {
    expect(visible).toMatch(/<h1>Un link nel gruppo WhatsApp\.<br \/>Sempre aggiornato\.<\/h1>/)
    expect(visible).toMatch(/site-eyebrow">Per chi organizza tornei:[^<]*rugby/)
  })

  it('uses the real contact address, no placeholder domains', () => {
    expect(visible).toContain('mailto:info@playfusion.it')
    expect(visible).not.toMatch(/playfusion\.example/)
  })

  it('does not advertise unverified claims (next-edition copy, demo event)', () => {
    expect(visible).not.toMatch(/edizione successiva/i)
    expect(visible).not.toMatch(/torneo d'esempio/i)
  })

  it('keeps visible FAQ questions in sync with the JSON-LD FAQPage', () => {
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1])
    const faq = ld['@graph'].find((n: { '@type': string }) => n['@type'] === 'FAQPage')
    const ldQuestions = faq.mainEntity.map((q: { name: string }) => q.name)
    const shown = [...visible.matchAll(/site-faq__item"><h3>([^<]+)<\/h3>/g)].map((m) => m[1])
    expect(shown).toEqual(ldQuestions)
  })
})
