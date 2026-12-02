import type { CSSProperties, ReactNode } from 'react'
import { t } from '../i18n'
import type { GNode, Health } from '../core/types'

/** Glyphs on a 24×24 grid, stroke-only. */
const G: Record<string, ReactNode> = {
  repo: <><circle cx="6" cy="18" r="2.4" /><circle cx="6" cy="6" r="2.4" /><circle cx="18" cy="7" r="2.4" /><path d="M6 8.4v7.2M18 9.4c0 4.6-6.4 3.6-10.6 7" /></>,
  pipeline: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  gitops: <><path d="M19.5 10A8 8 0 0 0 5 7.5M4.5 4v3.5H8M4.5 14A8 8 0 0 0 19 16.5M19.5 20v-3.5H16" /></>,
  helm: <><circle cx="12" cy="12" r="3.2" /><circle cx="12" cy="12" r="8" /><path d="M12 4v4.8M12 15.2V20M4 12h4.8M15.2 12H20" /></>,
  image: <><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></>,
  deployment: <><path d="m12 3 9 5-9 5-9-5 9-5Z" /><path d="m3 12.5 9 5 9-5M3 16.5l9 5 9-5" opacity=".6" /></>,
  statefulset: <><rect x="4" y="4" width="16" height="5" rx="1.5" /><rect x="4" y="10" width="16" height="5" rx="1.5" /><rect x="4" y="16" width="16" height="4" rx="1.5" opacity=".6" /></>,
  daemonset: <><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><rect x="13.5" y="13.5" width="7" height="7" rx="2" /></>,
  cronjob: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.2 2" /></>,
  job: <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  pod: <path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4l8-4.6Z" />,
  service: <><circle cx="6" cy="12" r="2.6" /><circle cx="18" cy="6" r="2.6" /><circle cx="18" cy="18" r="2.6" /><path d="M8.4 10.8 15.6 7.2M8.4 13.2l7.2 3.6" /></>,
  route: <><path d="M4 7h9a4 4 0 0 1 0 8H8" /><path d="m11 18-3-3 3-3" /></>,
  gateway: <><path d="M4 21V10a8 8 0 0 1 16 0v11" /><path d="M9 21v-6h6v6" /></>,
  lb: <><circle cx="12" cy="5" r="2.2" /><circle cx="5" cy="19" r="2.2" /><circle cx="12" cy="19" r="2.2" /><circle cx="19" cy="19" r="2.2" /><path d="M12 7.2v9.6M11 7 6 17M13 7l5 10" /></>,
  host: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5Z" /></>,
  configmap: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  secret: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>,
  volume: <><ellipse cx="12" cy="6" rx="7" ry="2.6" /><path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" /></>,
  sa: <><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></>,
  iam: <><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" /><circle cx="12" cy="11" r="2" /><path d="M12 13v3" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" /><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" /></>,
  cache: <path d="M13 3 4.5 14H11l-1 7 8.5-11H12l1-7Z" />,
  bucket: <><path d="M4 7h16l-1.8 12.2a2 2 0 0 1-2 1.8H7.8a2 2 0 0 1-2-1.8L4 7Z" /><ellipse cx="12" cy="7" rx="8" ry="2.5" /></>,
  queue: <><rect x="3" y="5" width="4.5" height="14" rx="1.2" /><rect x="9.75" y="5" width="4.5" height="14" rx="1.2" /><path d="M17 12h4m-2-2 2 2-2 2" /></>,
  disk: <><rect x="3" y="12" width="18" height="8" rx="2" /><path d="M5 12 7.5 5h9L19 12M7 16h.01M11 16h6" /></>,
  cloud: <path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18H7Z" />,
  node: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6" /></>,
  pool: <><rect x="2.5" y="3" width="19" height="5" rx="1.5" /><rect x="2.5" y="9.5" width="19" height="5" rx="1.5" /><rect x="2.5" y="16" width="19" height="5" rx="1.5" /></>,
}

const SYSTEM_COLOR: Record<string, string> = {
  cloudbuild: '#4285f4', 'github-actions': '#2f81f7', codebuild: '#e7871a', 'azure-pipelines': '#0078d4', 'gitlab-ci': '#fc6d26', other: '#64748b',
}
const CLOUD: Record<string, [string, string]> = {
  database: ['database', '#2563eb'], cache: ['cache', '#dc2626'], bucket: ['bucket', '#16a34a'], secret: ['secret', '#be185d'],
  iam: ['iam', '#ea580c'], queue: ['queue', '#9333ea'], disk: ['disk', '#0891b2'], registry: ['image', '#0ea5e9'],
}

export function kindVisual(n: Pick<GNode, 'kind' | 'lane' | 'data'>): { glyph: string; color: string } {
  switch (n.kind) {
    case 'Repository': return { glyph: 'repo', color: '#64748b' }
    case 'Pipeline': return { glyph: 'pipeline', color: SYSTEM_COLOR[(n.data?.system as string) ?? 'other'] ?? '#64748b' }
    case 'Argo CD': return { glyph: 'gitops', color: '#ef7b4d' }
    case 'Flux': return { glyph: 'gitops', color: '#5468ff' }
    case 'Helm': return { glyph: 'helm', color: '#277a9f' }
    case 'Image': return { glyph: 'image', color: '#0ea5e9' }
    case 'Deployment': case 'Rollout': case 'ReplicaSet': return { glyph: 'deployment', color: '#326ce5' }
    case 'StatefulSet': return { glyph: 'statefulset', color: '#7c5cff' }
    case 'DaemonSet': return { glyph: 'daemonset', color: '#0e9f9a' }
    case 'CronJob': return { glyph: 'cronjob', color: '#c2410c' }
    case 'Job': return { glyph: 'job', color: '#c2410c' }
    case 'Pod': return { glyph: 'pod', color: '#5b8def' }
    case 'Service': return { glyph: 'service', color: '#10a37f' }
    case 'Ingress': case 'HTTPRoute': case 'GRPCRoute': case 'TLSRoute': return { glyph: 'route', color: '#d97706' }
    case 'Gateway': return { glyph: 'gateway', color: '#b45309' }
    case 'LoadBalancer': return { glyph: 'lb', color: '#e11d48' }
    case 'Host': return { glyph: 'host', color: '#0f766e' }
    case 'ConfigMap': return { glyph: 'configmap', color: '#7c3aed' }
    case 'Secret': return { glyph: 'secret', color: '#db2777' }
    case 'PersistentVolumeClaim': return { glyph: 'volume', color: '#0891b2' }
    case 'ServiceAccount': return { glyph: 'sa', color: '#4f46e5' }
    case 'Node': return { glyph: 'node', color: '#64748b' }
    case 'NodePool': return { glyph: 'pool', color: '#475569' }
  }
  if (n.lane === 'cloud') {
    const [glyph, color] = CLOUD[(n.data?.cloudType as string) ?? ''] ?? ['cloud', '#64748b']
    return { glyph, color }
  }
  return { glyph: 'cloud', color: '#64748b' }
}

export function KindIcon({ node, size = 30 }: { node: Pick<GNode, 'kind' | 'lane' | 'data'>; size?: number }) {
  const v = kindVisual(node)
  return (
    <span className="kind-icon" style={{ '--kc': v.color, width: size, height: size } as CSSProperties} aria-hidden>
      <svg width={Math.round(size * 0.56)} height={Math.round(size * 0.56)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">{G[v.glyph]}</svg>
    </span>
  )
}

/** Short human label for a node's type. */
export function kindLabel(n: GNode): string {
  if (n.kind === 'Pipeline') return (n.tags?.[0] as string) ?? 'Pipeline'
  if (n.kind === 'PersistentVolumeClaim') return 'PVC'
  if (n.kind === 'NodePool') return 'Node pool'
  return n.kind
}

export function HealthDot({ health, title }: { health: Health; title?: string }) {
  const label = t(`health.${health}`)
  return <span className={`hdot h-${health}`} title={title ?? label} role="img" aria-label={label} />
}

export function NodeChip({ node, onClick, rel }: { node: GNode; onClick?: (id: string) => void; rel?: string }) {
  return (
    <button className="node-chip" onClick={() => onClick?.(node.id)} title={`${node.kind}${node.namespace ? ' · ' + node.namespace : ''} · ${node.name}`}>
      <KindIcon node={node} size={20} />
      <span className="nc-name">{node.name}</span>
      {rel && <span className="nc-rel">{rel}</span>}
      <HealthDot health={node.health} />
    </button>
  )
}

const PROVIDER_COLOR: Record<string, string> = { gke: '#4285f4', eks: '#ff9900', aks: '#0078d4', k8s: '#326ce5' }
export function ProviderBadge({ provider, size = 44 }: { provider: string; size?: number }) {
  return (
    <span className="provider-badge" style={{ '--pc': PROVIDER_COLOR[provider] ?? '#326ce5', width: size, height: size, fontSize: size * 0.27 } as CSSProperties}>
      {provider === 'k8s' ? 'K8s' : provider.toUpperCase()}
    </span>
  )
}
