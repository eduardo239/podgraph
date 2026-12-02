import { describe, expect, it } from 'vitest'
import { buildGraph } from '../src/core/build'
import { emptyInventory, ingestFiles, ingestValue, normalizeRepo, parseText } from '../src/core/ingest'
import { parseImage, parseQuantity } from '../src/core/k8s'
import { isotonic, layout, LENSES, NODE_H, NODE_W } from '../src/core/layout'
import { demoSnapshot } from '../src/demo/demo'

const MANIFESTS = `
apiVersion: apps/v1
kind: Deployment
metadata: { name: api, namespace: shop }
spec:
  replicas: 2
  template:
    metadata: { labels: { app: api } }
    spec:
      serviceAccountName: api
      containers:
        - name: api
          image: ghcr.io/acme/api:abc1234
          env:
            - { name: DB, value: "postgres://u@shop.c9akqx2lw0ht.us-east-1.rds.amazonaws.com:5432/shop" }
            - { name: BUCKET, value: "s3://acme-media" }
status: { readyReplicas: 2 }
---
apiVersion: v1
kind: Service
metadata: { name: api, namespace: shop }
spec: { selector: { app: api }, ports: [{ port: 80 }] }
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: api
  namespace: shop
  annotations: { eks.amazonaws.com/role-arn: "arn:aws:iam::1:role/api" }
---
apiVersion: v1
kind: Secret
metadata:
  name: creds
  namespace: shop
  annotations: { kubectl.kubernetes.io/last-applied-configuration: '{"data":{"pw":"c2VjcmV0"}}' }
data: { pw: c2VjcmV0 }
`

describe('ingest', () => {
  it('reads multi-document YAML and strips secret values', () => {
    const inv = ingestFiles([{ name: 'm.yaml', text: MANIFESTS }])
    expect(inv.objects.map((o) => o.kind)).toEqual(['Deployment', 'Service', 'ServiceAccount', 'Secret'])
    const s = inv.objects[3]
    expect(JSON.stringify(s)).not.toContain('c2VjcmV0')
    expect(s.keys).toEqual(['pw'])
  })

  it('discovers cloud resources from connection strings and links identities', () => {
    const g = buildGraph(ingestFiles([{ name: 'm.yaml', text: MANIFESTS }]))
    const api = 'k8s:Deployment:shop/api'
    const refs = (g.out.get(api) ?? []).map((e) => g.byId.get(e.to)!)
    expect(refs.find((n) => n.kind === 'RDS')?.name).toBe('shop')
    expect(refs.find((n) => n.kind === 'S3')?.name).toBe('acme-media')
    const sa = refs.find((n) => n.kind === 'ServiceAccount')!
    expect((g.out.get(sa.id) ?? []).map((e) => g.byId.get(e.to)!.kind)).toEqual(['IAM role'])
    expect(g.cluster.provider).toBe('k8s')
    expect(g.byId.get('k8s:Service:shop/api')!.health).toBe('ok')
  })

  it('normalises Cloud Build, GitHub Actions and Azure exports', () => {
    const inv = emptyInventory()
    ingestValue(inv, [{ id: 'b1', status: 'SUCCESS', buildTriggerId: 't', substitutions: { REPO_FULL_NAME: 'acme/api', COMMIT_SHA: 'abc1234def', TRIGGER_NAME: 'api-main' }, results: { images: [{ name: 'us-docker.pkg.dev/p/r/api:1', digest: 'sha256:' + 'a'.repeat(64) }] }, startTime: '2026-01-01T00:00:00Z', finishTime: '2026-01-01T00:05:00Z' }])
    ingestValue(inv, [{ databaseId: 9, workflowName: 'ci', status: 'completed', conclusion: 'failure', headSha: 'abc', headBranch: 'main', url: 'https://github.com/acme/web/actions/runs/9', createdAt: '2026-01-01T00:00:00Z' }])
    ingestValue(inv, [{ type: 'Microsoft.KeyVault/vaults', name: 'kv-prod', id: '/subscriptions/x/kv', properties: { vaultUri: 'https://kv-prod.vault.azure.net/' } }])
    ingestValue(inv, { name: 'prod', location: 'brazilsouth', kubernetesVersion: '1.33', agentPoolProfiles: [{ name: 'sys', vmSize: 'Standard_D4s_v5', count: 3 }] })
    expect(inv.builds.map((b) => [b.system, b.status, b.repo])).toEqual([['cloudbuild', 'success', 'acme/api'], ['github-actions', 'failure', 'acme/web']])
    expect(inv.builds[0].images![0].digest).toMatch(/^sha256:/)
    expect(inv.cloud[0]).toMatchObject({ type: 'secret', service: 'Key Vault' })
    expect(inv.cluster).toMatchObject({ provider: 'aks', name: 'prod', nodePools: [{ name: 'sys', count: 3 }] })
  })

  it('parses JSON, NDJSON and empty input', () => {
    expect(parseText('a', '{"a":1}')).toEqual([{ a: 1 }])
    expect(parseText('a', '{"a":1}\n{"a":2}')).toEqual([[{ a: 1 }, { a: 2 }]])
    expect(parseText('a', '  ')).toEqual([])
  })

  it('a demo snapshot round-trips through JSON text', () => {
    const inv = ingestFiles([{ name: 's.json', text: JSON.stringify(demoSnapshot('gke')) }])
    expect(inv.builds.length).toBeGreaterThan(30)
    expect(inv.cluster.provider).toBe('gke')
  })
})

describe('helpers', () => {
  it('normalises repository URLs', () => {
    expect(normalizeRepo('git@github.com:Acme/API.git').key).toBe('acme/api')
    expect(normalizeRepo('https://github.com/acme/api/tree/main').key).toBe('acme/api')
    expect(normalizeRepo('https://dev.azure.com/org/proj/_git/repo').key).toBe('proj/repo')
    expect(normalizeRepo('github_acme_api').key).toBe('acme/api')
  })

  it('parses image references like containerd', () => {
    expect(parseImage('redis')).toMatchObject({ registry: 'docker.io', repository: 'library/redis', tag: undefined })
    expect(parseImage('localhost:5000/a/b:1')).toMatchObject({ registry: 'localhost:5000', repository: 'a/b', tag: '1' })
    expect(parseImage('ghcr.io/x/y@sha256:abc')).toMatchObject({ registry: 'ghcr.io', digest: 'sha256:abc', tag: undefined })
  })

  it('parses quantities', () => {
    expect(parseQuantity('250m')).toBeCloseTo(0.25)
    expect(parseQuantity('1Gi')).toBe(1024 ** 3)
  })
})

describe('layout', () => {
  it('isotonic regression keeps order', () => {
    expect(isotonic([3, 1, 2])).toEqual([2, 2, 2])
    expect(isotonic([1, 2, 3])).toEqual([1, 2, 3])
  })

  it('never overlaps nodes in any lens', () => {
    const inv = emptyInventory()
    ingestValue(inv, demoSnapshot('eks'))
    const g = buildGraph(inv)
    for (const [lens, specs] of Object.entries(LENSES)) {
      const lanes = new Set(specs.map((s) => s.lane))
      const nodes = g.nodes.filter((n) => lanes.has(n.lane))
      const ids = new Set(nodes.map((n) => n.id))
      const l = layout(nodes, g.edges.filter((e) => ids.has(e.from) && ids.has(e.to)), specs)
      const boxes = nodes.map((n) => l.pos.get(n.id)!)
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        const overlap = Math.abs(a.x - b.x) < NODE_W && Math.abs(a.y - b.y) < NODE_H
        expect(overlap, `${lens}: ${nodes[i].id} × ${nodes[j].id}`).toBe(false)
      }
    }
  })
})
