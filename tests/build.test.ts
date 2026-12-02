import { describe, expect, it } from 'vitest'
import { buildGraph } from '../src/core/build'
import { emptyInventory, ingestValue } from '../src/core/ingest'
import { demoSnapshot, type DemoId } from '../src/demo/demo'

const NOW = Date.parse('2026-12-01T12:00:00Z')

function graphFor(id: DemoId) {
  const inv = emptyInventory()
  ingestValue(inv, demoSnapshot(id, NOW))
  return buildGraph(inv)
}

describe.each(['gke', 'eks', 'aks'] as DemoId[])('demo %s', (id) => {
  const g = graphFor(id)
  const byKind = (k: string) => g.nodes.filter((n) => n.kind === k)

  it('builds every lane', () => {
    const lanes = new Set(g.nodes.map((n) => n.lane))
    for (const l of ['source', 'delivery', 'artifact', 'workload', 'pod', 'config', 'identity', 'cloud', 'network', 'edge', 'entry', 'node', 'pool']) expect(lanes, l).toContain(l)
    expect(g.cluster.provider).toBe(id)
  })

  it('traces api from commit to traffic', () => {
    const api = g.byId.get('k8s:Deployment:storefront/api')!
    expect(api.health).toBe('ok')
    const inbound = (g.in.get(api.id) ?? []).map((e) => g.byId.get(e.from)!)
    const image = inbound.find((n) => n.kind === 'Image')!
    expect(image).toBeTruthy()
    expect((image.data as { build?: unknown }).build).toBeTruthy()
    const pipe = (g.in.get(image.id) ?? []).map((e) => g.byId.get(e.from)!).find((n) => n.kind === 'Pipeline')!
    expect(pipe).toBeTruthy()
    expect((g.in.get(pipe.id) ?? []).some((e) => e.from === 'repo:aurora-labs/api')).toBe(true)
    expect(inbound.some((n) => n.kind === 'Service')).toBe(true)
    expect(inbound.some((n) => n.kind === 'Argo CD')).toBe(true)
    const out = (g.out.get(api.id) ?? []).map((e) => g.byId.get(e.to)!)
    expect(out.filter((n) => n.kind === 'Pod')).toHaveLength(4)
    expect(out.some((n) => n.lane === 'cloud' && n.data?.cloudType === 'database')).toBe(true)
    expect(out.some((n) => n.lane === 'cloud' && n.data?.cloudType === 'bucket')).toBe(true)
    const sa = out.find((n) => n.kind === 'ServiceAccount')!
    expect((g.out.get(sa.id) ?? []).some((e) => e.rel === 'impersonates')).toBe(true)
  })

  it('links services, ingress and hosts', () => {
    const ing = g.byId.get('k8s:Ingress:storefront/storefront')!
    expect((g.out.get(ing.id) ?? []).map((e) => e.to).sort()).toEqual(['k8s:Service:storefront/api', 'k8s:Service:storefront/search', 'k8s:Service:storefront/web'])
    expect(g.byId.get('host:aurora.shop')).toBeTruthy()
    expect(byKind('Gateway')).toHaveLength(1)
    expect(byKind('HTTPRoute')).toHaveLength(1)
  })

  it('flags the expected insights', () => {
    const codes = new Set(g.insights.map((i) => i.code))
    for (const c of ['pod-crash', 'image-drift', 'pipeline-failed', 'route-missing-backend', 'ref-missing', 'no-resources', 'image-latest', 'image-public', 'lb-public', 'no-identity', 'gitops-drift', 'privileged']) expect(codes, c).toContain(c)
    expect(g.insights[0].severity).toBe('critical')
  })

  it('never keeps secret values', () => {
    const secret = g.nodes.find((n) => n.kind === 'Secret' && n.raw)!
    expect(JSON.stringify(secret.raw)).not.toContain('cmVkYWN0ZWQ=')
  })

  it('groups nodes into pools', () => {
    expect(byKind('NodePool')).toHaveLength(3)
    expect(byKind('Node')).toHaveLength(6)
  })
})
