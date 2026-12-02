import { afterEach, describe, expect, it } from 'vitest'
import { pt } from '../src/i18n/pt'
import { en } from '../src/i18n/en'
import { es } from '../src/i18n/es'
import { propKey, setLocale, t } from '../src/i18n'
import { buildGraph } from '../src/core/build'
import { emptyInventory, ingestValue } from '../src/core/ingest'
import { demoSnapshot } from '../src/demo/demo'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('i18n', () => {
  afterEach(() => setLocale('pt'))

  it('every language has the same keys and placeholders', () => {
    for (const dict of [en, es]) {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(pt).sort())
      for (const k of Object.keys(pt) as (keyof typeof pt)[]) {
        expect(placeholders(dict[k]), k).toEqual(placeholders(pt[k]))
        expect(dict[k].trim(), k).not.toBe('')
      }
    }
  })

  it('has a message for every insight, relationship and lane the graph produces', () => {
    const inv = emptyInventory()
    for (const id of ['gke', 'eks', 'aks'] as const) ingestValue(inv, demoSnapshot(id))
    const g = buildGraph(inv)
    for (const i of g.insights) {
      expect(`insight.${i.code}` in pt, i.code).toBe(true)
      for (const p of placeholders(pt[`insight.${i.code}` as keyof typeof pt])) expect(i.params, `${i.code}.${p}`).toHaveProperty(p)
    }
    for (const e of g.edges) expect(`rel.${e.rel}` in pt, e.rel).toBe(true)
    for (const n of g.nodes) expect(`lane.${n.lane}` in pt, n.lane).toBe(true)
  })

  it('translates property keys with a readable fallback', () => {
    setLocale('en')
    expect(propKey('p.replicas')).toBe('Ready replicas')
    expect(propKey('p.someCloudField')).toBe('someCloudField')
    expect(t('ov.podsReady', { ready: 1200, total: 1300 })).toBe('1,200 of 1,300 pods ready')
  })
})
