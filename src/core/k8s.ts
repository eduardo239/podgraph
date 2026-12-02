import type { K8sObject } from './types'

export interface ImageRef {
  /** Original string. */
  ref: string
  registry: string
  /** Path inside the registry, e.g. "acme-prod/apps/api" or "library/redis". */
  repository: string
  tag?: string
  digest?: string
  /** registry/repository */
  full: string
}

/** Parses an OCI image reference the way containerd does (docker.io defaults included). */
export function parseImage(ref: string): ImageRef {
  let rest = ref.trim()
  let digest: string | undefined
  const at = rest.indexOf('@')
  if (at >= 0) { digest = rest.slice(at + 1); rest = rest.slice(0, at) }
  let tag: string | undefined
  const slash = rest.lastIndexOf('/')
  const colon = rest.lastIndexOf(':')
  if (colon > slash) { tag = rest.slice(colon + 1); rest = rest.slice(0, colon) }
  const parts = rest.split('/')
  let registry = 'docker.io'
  if (parts.length > 1 && (parts[0].includes('.') || parts[0].includes(':') || parts[0] === 'localhost')) registry = parts.shift()!
  if (registry === 'index.docker.io' || registry === 'registry-1.docker.io') registry = 'docker.io'
  if (registry === 'docker.io' && parts.length === 1) parts.unshift('library')
  const repository = parts.join('/')
  return { ref, registry, repository, tag, digest, full: `${registry}/${repository}` }
}

export interface RegistryInfo { label: string; public: boolean; vendor: 'gcp' | 'aws' | 'azure' | 'github' | 'docker' | 'quay' | 'other' }

export function registryInfo(registry: string): RegistryInfo {
  if (registry.endsWith('-docker.pkg.dev')) return { label: 'Artifact Registry', public: false, vendor: 'gcp' }
  if (registry === 'gcr.io' || registry.endsWith('.gcr.io')) return { label: 'Container Registry', public: false, vendor: 'gcp' }
  if (/\.dkr\.ecr\.[^.]+\.amazonaws\.com$/.test(registry)) return { label: 'ECR', public: false, vendor: 'aws' }
  if (registry === 'public.ecr.aws') return { label: 'ECR Public', public: true, vendor: 'aws' }
  if (registry.endsWith('.azurecr.io')) return { label: 'ACR', public: false, vendor: 'azure' }
  if (registry === 'mcr.microsoft.com') return { label: 'MCR', public: true, vendor: 'azure' }
  if (registry === 'ghcr.io') return { label: 'GHCR', public: false, vendor: 'github' }
  if (registry === 'docker.io') return { label: 'Docker Hub', public: true, vendor: 'docker' }
  if (registry === 'quay.io') return { label: 'Quay', public: true, vendor: 'quay' }
  if (registry === 'registry.k8s.io' || registry === 'k8s.gcr.io') return { label: 'registry.k8s.io', public: true, vendor: 'other' }
  return { label: registry, public: false, vendor: 'other' }
}

/** "docker-pullable://repo@sha256:…" → "sha256:…" */
export function digestOf(imageID: string | undefined): string | undefined {
  const m = imageID?.match(/sha256:[a-f0-9]{64}/)
  return m?.[0]
}

export const shortDigest = (d: string) => d.replace(/^sha256:/, '').slice(0, 12)

export function podSpecOf(o: K8sObject): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (o.kind) {
    case 'Pod': return o.spec
    case 'CronJob': return o.spec?.jobTemplate?.spec?.template?.spec
    default: return o.spec?.template?.spec
  }
}

export function templateLabels(o: K8sObject): Record<string, string> {
  if (o.kind === 'Pod') return o.metadata.labels ?? {}
  if (o.kind === 'CronJob') return o.spec?.jobTemplate?.spec?.template?.metadata?.labels ?? {}
  return o.spec?.template?.metadata?.labels ?? {}
}

export function templateAnnotations(o: K8sObject): Record<string, string> {
  if (o.kind === 'Pod') return o.metadata.annotations ?? {}
  if (o.kind === 'CronJob') return o.spec?.jobTemplate?.spec?.template?.metadata?.annotations ?? {}
  return o.spec?.template?.metadata?.annotations ?? {}
}

export function matchesSelector(labels: Record<string, string>, selector: Record<string, string> | undefined): boolean {
  if (!selector) return false
  const entries = Object.entries(selector)
  return entries.length > 0 && entries.every(([k, v]) => labels[k] === v)
}

/** Kubernetes quantity → number (cores for CPU, bytes for memory). */
export function parseQuantity(q: unknown): number {
  if (typeof q === 'number') return q
  if (typeof q !== 'string') return 0
  const m = q.trim().match(/^([0-9.]+)([a-zA-Z]*)$/)
  if (!m) return 0
  const n = parseFloat(m[1])
  const mult: Record<string, number> = {
    '': 1, m: 1e-3, u: 1e-6, n: 1e-9, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15,
    Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5,
  }
  return n * (mult[m[2]] ?? 1)
}

export interface Container {
  name: string
  image: string
  init?: boolean
  env?: { name: string; value?: string; valueFrom?: any }[] // eslint-disable-line @typescript-eslint/no-explicit-any
  envFrom?: any[] // eslint-disable-line @typescript-eslint/no-explicit-any
  args?: string[]
  command?: string[]
  resources?: { requests?: Record<string, string>; limits?: Record<string, string> }
  securityContext?: { privileged?: boolean; runAsNonRoot?: boolean; runAsUser?: number }
  ports?: { containerPort: number; protocol?: string; name?: string }[]
}

export function containersOf(spec: any): Container[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!spec) return []
  return [
    ...((spec.initContainers ?? []) as Container[]).map((c) => ({ ...c, init: true })),
    ...((spec.containers ?? []) as Container[]),
  ].filter((c) => c && typeof c.image === 'string')
}

/** Every literal string a pod spec carries: env values, args, commands, annotations. */
export function podStrings(spec: any, annotations: Record<string, string> = {}): string[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: string[] = Object.values(annotations)
  for (const c of containersOf(spec)) {
    for (const e of c.env ?? []) if (typeof e.value === 'string') out.push(e.value)
    for (const a of [...(c.args ?? []), ...(c.command ?? [])]) if (typeof a === 'string') out.push(a)
  }
  return out
}

export const SYSTEM_NAMESPACES = /^(kube-system|kube-public|kube-node-lease|gke-.*|gmp-.*|gke-managed-.*|config-management-.*|calico-.*|tigera-operator|azure-.*|amazon-.*|aws-.*|cert-manager|ingress-nginx|argocd|flux-system|istio-system|gatekeeper-system|kyverno|external-secrets|monitoring|observability|prometheus|karpenter|keda)$/

export function age(iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  if (s < 60) return `${Math.floor(s)}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 365) return `${Math.floor(s / 86400)}d`
  return `${Math.floor(s / 86400 / 365)}y`
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  const units = ['B', 'Ki', 'Mi', 'Gi', 'Ti']
  let i = 0
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i === 0 || n >= 100 ? 0 : 1)} ${units[i]}`
}

export function formatCores(n: number): string {
  if (n < 1) return `${Math.round(n * 1000)}m`
  return `${Number(n.toFixed(2))}`
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}
