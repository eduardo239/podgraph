import { parseAllDocuments } from 'yaml'
import type { Build, BuildStatus, CloudResource, CloudType, Inventory, K8sObject, NodePool, Provider, Repo } from './types'

/**
 * Turns arbitrary exports (kubectl, gcloud, aws, az, gh, Pod Graph snapshots,
 * YAML manifests) into one normalised Inventory. Nothing here touches the
 * network: every input is a string the user dropped or a bundled demo.
 */

export function emptyInventory(): Inventory {
  return { cluster: {}, objects: [], builds: [], repos: [], cloud: [], sources: [], warnings: [] }
}

export class IngestError extends Error {}

/** Parses JSON, NDJSON or (multi-document) YAML. */
export function parseText(name: string, text: string): unknown[] {
  const trimmed = text.replace(/^﻿/, '').trim()
  if (!trimmed) return []
  if (trimmed[0] === '{' || trimmed[0] === '[') {
    try { return [JSON.parse(trimmed)] } catch { /* maybe NDJSON or YAML flow */ }
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim())
    if (lines.length > 1 && lines.every((l) => l.trim()[0] === '{')) {
      try { return [lines.map((l) => JSON.parse(l))] } catch { /* fall through */ }
    }
  }
  const docs = parseAllDocuments(trimmed, { prettyErrors: false, uniqueKeys: false })
  const list = Array.isArray(docs) ? docs : [docs]
  const out: unknown[] = []
  for (const d of list) {
    if (d.errors.length) throw new IngestError(`${name}: ${d.errors[0].message.split('\n')[0]}`)
    const v = d.toJS({ maxAliasCount: 100 })
    if (v !== null && v !== undefined) out.push(v)
  }
  return out
}

export function ingestFiles(files: { name: string; text: string }[]): Inventory {
  const inv = emptyInventory()
  for (const f of files) {
    const before = count(inv)
    for (const doc of parseText(f.name, f.text)) ingestValue(inv, doc)
    if (count(inv) === before) inv.warnings.push(f.name)
    else inv.sources.push(f.name)
  }
  return inv
}

const count = (i: Inventory) => i.objects.length + i.builds.length + i.repos.length + i.cloud.length + Object.keys(i.cluster).length

// ------------------------------------------------------------------ helpers

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined)
const last = (s: string, sep = '/') => s.slice(s.lastIndexOf(sep) + 1)
const compact = (xs: (string | undefined | null | false)[]) => [...new Set(xs.filter((x): x is string => !!x && x.length >= 4))]

/** Normalises "https://github.com/Acme/API.git", "git@github.com:acme/api" … to "acme/api". */
export function normalizeRepo(v: string): { key: string; host?: string; url?: string } {
  let s = v.trim()
  s = s.replace(/^git@([^:]+):/, 'https://$1/').replace(/^ssh:\/\/git@/, 'https://')
  let host: string | undefined
  const m = s.match(/^[a-z+]+:\/\/([^/]+)\/(.+)$/i)
  if (m) { host = m[1].replace(/^www\./, '').replace(/^[^@]+@/, ''); s = m[2] }
  s = s.replace(/\.git$/, '').replace(/\/+$/, '').replace(/^\/+/, '')
  // Azure DevOps: org/project/_git/repo → project/repo
  s = s.replace(/^([^/]+)\/([^/]+)\/_git\/(.+)$/, '$2/$3')
  // Cloud Source Repositories mirrored from GitHub: github_owner_repo
  const csr = s.match(/^github_([^_]+)_(.+)$/)
  if (csr) { host = 'github.com'; s = `${csr[1]}/${csr[2]}` }
  const parts = s.split('/').filter(Boolean)
  const key = (parts.length > 2 && host?.includes('github') ? parts.slice(0, 2) : parts.slice(-2)).join('/').toLowerCase()
  return { key, host, url: host ? `https://${host}/${key}` : undefined }
}

function iso(v: unknown): string | undefined {
  if (typeof v === 'number') return new Date(v > 1e12 ? v : v * 1000).toISOString()
  const s = str(v)
  if (!s) return undefined
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

// ------------------------------------------------------------------ dispatch

export function ingestValue(inv: Inventory, v: unknown, depth = 0): void {
  if (depth > 4 || v === null || v === undefined) return
  if (Array.isArray(v)) {
    for (const e of v) {
      if (!ingestElement(inv, e) && isObj(e)) ingestValue(inv, e, depth + 1)
    }
    return
  }
  if (!isObj(v)) return
  if (v.kind === 'PodGraphSnapshot') return ingestSnapshot(inv, v)
  if (ingestElement(inv, v)) return
  // AWS / Azure / GitHub wrappers
  const wrappers: [string, (e: Obj) => boolean][] = [
    ['DBInstances', (e) => addCloud(inv, rds(e))],
    ['DBClusters', (e) => addCloud(inv, rds(e))],
    ['Buckets', (e) => addCloud(inv, s3(e))],
    ['repositories', (e) => ingestElement(inv, e)],
    ['SecretList', (e) => addCloud(inv, awsSecret(e))],
    ['Roles', (e) => addCloud(inv, awsRole(e))],
    ['CacheClusters', (e) => addCloud(inv, elasticache(e))],
    ['ReplicationGroups', (e) => addCloud(inv, elasticache(e))],
    ['builds', (e) => ingestElement(inv, e)],
    ['workflow_runs', (e) => ingestElement(inv, e)],
    ['value', (e) => ingestElement(inv, e)],
    ['items', (e) => ingestElement(inv, e)],
  ]
  let hit = false
  for (const [key, fn] of wrappers) {
    if (Array.isArray(v[key])) { hit = true; for (const e of v[key]) if (isObj(e)) { if (!fn(e)) ingestValue(inv, e, depth + 1) } }
  }
  if (Array.isArray(v.QueueUrls)) { hit = true; for (const u of v.QueueUrls) if (typeof u === 'string') addCloud(inv, sqs(u)) }
  if (isObj(v.cluster) && str(v.cluster.arn)?.includes(':eks:')) { hit = true; eksCluster(inv, v.cluster) }
  if (isObj(v.nodegroup)) { hit = true; inv.cluster.nodePools = mergePools(inv.cluster.nodePools, [eksNodegroup(v.nodegroup)]) }
  if (hit) return
  for (const x of Object.values(v)) if (typeof x === 'object') ingestValue(inv, x, depth + 1)
}

function ingestSnapshot(inv: Inventory, s: Obj) {
  if (isObj(s.cluster)) {
    const c = s.cluster
    Object.assign(inv.cluster, Object.fromEntries(Object.entries({
      name: str(c.name), provider: str(c.provider) as Provider | undefined, region: str(c.region), version: str(c.version),
      project: str(c.project), network: str(c.network), endpoint: str(c.endpoint),
    }).filter(([, x]) => x)))
    if (Array.isArray(c.nodePools)) inv.cluster.nodePools = mergePools(inv.cluster.nodePools, c.nodePools.filter(isObj) as NodePool[])
  }
  if (str(s.generatedAt)) inv.cluster.generatedAt = s.generatedAt
  if (s.kubernetes) ingestValue(inv, s.kubernetes)
  if (Array.isArray(s.objects)) ingestValue(inv, s.objects)
  for (const b of Array.isArray(s.builds) ? s.builds : []) if (isObj(b) && str(b.id) && str(b.system)) inv.builds.push(b as Build)
  for (const r of Array.isArray(s.repositories) ? s.repositories : []) if (isObj(r) && str(r.name)) addRepo(inv, r as Repo)
  for (const c of Array.isArray(s.cloud) ? s.cloud : []) if (isObj(c) && str(c.name) && str(c.type)) addCloud(inv, c as CloudResource)
  if (isObj(s.raw)) for (const v of Object.values(s.raw)) ingestValue(inv, v)
}

/** Recognises one element of a list. Returns false when the shape is unknown. */
function ingestElement(inv: Inventory, e: unknown): boolean {
  if (!isObj(e)) return false
  // Kubernetes
  if (typeof e.kind === 'string' && isObj(e.metadata) && typeof e.apiVersion === 'string') {
    if (e.kind.endsWith('List') && Array.isArray(e.items)) { for (const i of e.items) ingestElement(inv, i); return true }
    if (typeof e.metadata.name === 'string') { inv.objects.push(sanitize(e as K8sObject)); return true }
  }
  if (e.kind === 'List' && Array.isArray(e.items)) { for (const i of e.items) ingestElement(inv, i); return true }
  // Clusters
  if (Array.isArray(e.nodePools) && (str(e.endpoint) || str(e.selfLink)?.includes('container.googleapis') || str(e.currentMasterVersion))) { gkeCluster(inv, e); return true }
  if (Array.isArray(e.agentPoolProfiles) || Array.isArray(e.properties?.agentPoolProfiles)) { aksCluster(inv, e.properties ? { ...e, ...e.properties } : e); return true }
  if (str(e.arn)?.includes(':eks:') && str(e.endpoint)) { eksCluster(inv, e); return true }
  if (str(e.nodegroupName)) { inv.cluster.nodePools = mergePools(inv.cluster.nodePools, [eksNodegroup(e)]); return true }
  // Builds
  if (str(e.id) && (str(e.logUrl)?.includes('cloudbuild') || 'buildTriggerId' in e || (Array.isArray(e.steps) && str(e.projectId)))) { inv.builds.push(cloudBuild(e)); return true }
  if ('databaseId' in e && ('workflowName' in e || 'headSha' in e)) { inv.builds.push(ghRunCli(e)); return true }
  if ('workflow_id' in e && 'head_sha' in e) { inv.builds.push(ghRunApi(e)); return true }
  if (str(e.projectName) && str(e.buildStatus)) { inv.builds.push(codeBuild(e)); return true }
  if (isObj(e.definition) && 'buildNumber' in e) { inv.builds.push(azurePipelineRun(e)); return true }
  if (str(e.web_url)?.includes('/pipelines/') && 'sha' in e && 'ref' in e) { inv.builds.push(gitlabPipeline(e)); return true }
  // Repositories
  if (str(e.nameWithOwner)) { addRepo(inv, { name: e.nameWithOwner, url: str(e.url), description: str(e.description), language: str(e.primaryLanguage?.name), defaultBranch: str(e.defaultBranchRef?.name), visibility: str(e.visibility)?.toLowerCase() }); return true }
  if (str(e.full_name) && str(e.html_url) && 'default_branch' in e) { addRepo(inv, { name: e.full_name, url: e.html_url, description: str(e.description), language: str(e.language), defaultBranch: str(e.default_branch), visibility: str(e.visibility) }); return true }
  if (str(e.path_with_namespace) && str(e.web_url)) { addRepo(inv, { name: e.path_with_namespace, url: e.web_url, description: str(e.description), defaultBranch: str(e.default_branch) }); return true }
  // Cloud resources
  const c = gcp(e) ?? aws(e) ?? azure(e)
  if (c) return addCloud(inv, c)
  if (str(e.type) && str(e.name) && Array.isArray(e.match)) return addCloud(inv, e as CloudResource)
  return false
}

/** Drops secret material and noise. Secret values never stay in memory. */
function sanitize(o: K8sObject): K8sObject {
  const md = { ...o.metadata }
  delete md.managedFields
  if (md.annotations) {
    const a = { ...md.annotations }
    if (o.kind === 'Secret') delete a['kubectl.kubernetes.io/last-applied-configuration']
    md.annotations = a
  }
  const out: K8sObject = { ...o, metadata: md }
  if (o.kind === 'Secret') {
    const keys = [...new Set([...Object.keys((o.data as Obj) ?? {}), ...Object.keys((o.stringData as Obj) ?? {})])]
    delete out.data
    delete out.stringData
    out.keys = keys
  }
  return out
}

function addRepo(inv: Inventory, r: Repo): boolean {
  const n = normalizeRepo(r.url ?? r.name)
  const name = r.name.includes('/') ? normalizeRepo(r.name).key : n.key
  const ex = inv.repos.find((x) => x.name === name)
  if (ex) Object.assign(ex, Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== undefined && k !== 'name')))
  else inv.repos.push({ ...r, name, host: r.host ?? n.host, url: r.url ?? n.url })
  return true
}

function addCloud(inv: Inventory, c: CloudResource | null): boolean {
  if (!c) return false
  const id = c.id ?? `${c.type}:${c.name}`
  const ex = inv.cloud.find((x) => (x.id ?? `${x.type}:${x.name}`) === id)
  if (ex) { ex.match = [...new Set([...(ex.match ?? []), ...(c.match ?? [])])]; ex.props = { ...ex.props, ...c.props } }
  else inv.cloud.push({ ...c, id })
  return true
}

function mergePools(a: NodePool[] | undefined, b: NodePool[]): NodePool[] {
  const out = [...(a ?? [])]
  for (const p of b) {
    const i = out.findIndex((x) => x.name === p.name)
    if (i >= 0) out[i] = { ...out[i], ...p }
    else out.push(p)
  }
  return out
}

// ------------------------------------------------------------------ clusters

function gkeCluster(inv: Inventory, c: Obj) {
  const project = str(c.selfLink)?.match(/projects\/([^/]+)/)?.[1]
  Object.assign(inv.cluster, {
    name: c.name, provider: 'gke', region: str(c.location) ?? str(c.zone), version: str(c.currentMasterVersion),
    project, network: str(c.network), endpoint: str(c.endpoint),
  })
  inv.cluster.nodePools = mergePools(inv.cluster.nodePools, (c.nodePools as Obj[]).map((p) => ({
    name: p.name, machineType: str(p.config?.machineType), count: p.initialNodeCount,
    min: p.autoscaling?.minNodeCount, max: p.autoscaling?.maxNodeCount, version: str(p.version),
    zones: Array.isArray(p.locations) ? p.locations : undefined, spot: !!(p.config?.spot || p.config?.preemptible),
  })))
}

function eksCluster(inv: Inventory, c: Obj) {
  const arn: string = c.arn
  Object.assign(inv.cluster, {
    name: c.name, provider: 'eks', region: arn.split(':')[3], version: str(c.version), project: arn.split(':')[4],
    network: str(c.resourcesVpcConfig?.vpcId), endpoint: str(c.endpoint),
  })
}

function eksNodegroup(g: Obj): NodePool {
  return {
    name: g.nodegroupName, machineType: Array.isArray(g.instanceTypes) ? g.instanceTypes.join(', ') : undefined,
    count: g.scalingConfig?.desiredSize, min: g.scalingConfig?.minSize, max: g.scalingConfig?.maxSize,
    version: str(g.version), spot: g.capacityType === 'SPOT',
  }
}

function aksCluster(inv: Inventory, c: Obj) {
  Object.assign(inv.cluster, {
    name: c.name, provider: 'aks', region: str(c.location), version: str(c.kubernetesVersion) ?? str(c.currentKubernetesVersion),
    project: str(c.resourceGroup), endpoint: str(c.fqdn), network: str(c.networkProfile?.networkPlugin),
  })
  inv.cluster.nodePools = mergePools(inv.cluster.nodePools, (c.agentPoolProfiles as Obj[]).map((p) => ({
    name: p.name, machineType: str(p.vmSize), count: p.count, min: p.minCount, max: p.maxCount,
    version: str(p.orchestratorVersion) ?? str(p.currentOrchestratorVersion), zones: p.availabilityZones ?? undefined, spot: p.scaleSetPriority === 'Spot',
  })))
}

// ------------------------------------------------------------------ builds

function cloudBuildStatus(s: string): BuildStatus {
  switch (s) {
    case 'SUCCESS': return 'success'
    case 'FAILURE': case 'INTERNAL_ERROR': case 'TIMEOUT': return 'failure'
    case 'WORKING': return 'running'
    case 'QUEUED': case 'PENDING': return 'queued'
    case 'CANCELLED': case 'EXPIRED': return 'cancelled'
    default: return 'unknown'
  }
}

function cloudBuild(b: Obj): Build {
  const sub: Obj = b.substitutions ?? {}
  const repo = str(sub.REPO_FULL_NAME) ?? str(b.source?.gitSource?.url) ?? str(b.source?.repoSource?.repoName) ?? str(sub.REPO_NAME)
  const images: { name: string; digest?: string }[] = Array.isArray(b.results?.images)
    ? b.results.images.map((i: Obj) => ({ name: i.name, digest: str(i.digest) }))
    : Array.isArray(b.images) ? b.images.map((n: string) => ({ name: n })) : []
  return {
    id: b.id, system: 'cloudbuild', pipeline: str(sub.TRIGGER_NAME) ?? str(b.buildTriggerId),
    status: cloudBuildStatus(b.status), repo, branch: str(sub.BRANCH_NAME) ?? str(b.source?.repoSource?.branchName),
    commit: str(sub.COMMIT_SHA) ?? str(b.sourceProvenance?.resolvedRepoSource?.commitSha),
    startTime: iso(b.startTime ?? b.createTime), finishTime: iso(b.finishTime), images, url: str(b.logUrl), raw: b,
  }
}

function ghStatus(status: string, conclusion?: string): BuildStatus {
  if (status === 'completed') {
    if (conclusion === 'success') return 'success'
    if (conclusion === 'cancelled' || conclusion === 'skipped') return 'cancelled'
    return 'failure'
  }
  if (status === 'queued' || status === 'waiting' || status === 'pending' || status === 'requested') return 'queued'
  return 'running'
}

function ghRunCli(r: Obj): Build {
  const url = str(r.url)
  const repo = url?.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1]
  return {
    id: String(r.databaseId), system: 'github-actions', pipeline: str(r.workflowName) ?? str(r.name),
    status: ghStatus(r.status, r.conclusion), repo, branch: str(r.headBranch), commit: str(r.headSha),
    startTime: iso(r.startedAt ?? r.createdAt), finishTime: r.status === 'completed' ? iso(r.updatedAt) : undefined, url, raw: r,
  }
}

function ghRunApi(r: Obj): Build {
  return {
    id: String(r.id), system: 'github-actions', pipeline: str(r.name), status: ghStatus(r.status, r.conclusion),
    repo: str(r.repository?.full_name), branch: str(r.head_branch), commit: str(r.head_sha),
    startTime: iso(r.run_started_at ?? r.created_at), finishTime: r.status === 'completed' ? iso(r.updated_at) : undefined, url: str(r.html_url), raw: r,
  }
}

function codeBuild(b: Obj): Build {
  const s: Record<string, BuildStatus> = { SUCCEEDED: 'success', FAILED: 'failure', FAULT: 'failure', TIMED_OUT: 'failure', IN_PROGRESS: 'running', STOPPED: 'cancelled' }
  return {
    id: str(b.id) ?? str(b.arn) ?? '', system: 'codebuild', pipeline: b.projectName, status: s[b.buildStatus] ?? 'unknown',
    repo: str(b.source?.location), commit: str(b.resolvedSourceVersion) ?? str(b.sourceVersion),
    startTime: iso(b.startTime), finishTime: iso(b.endTime), raw: b,
  }
}

function azurePipelineRun(r: Obj): Build {
  const status: BuildStatus = r.status === 'completed'
    ? (r.result === 'succeeded' ? 'success' : r.result === 'canceled' ? 'cancelled' : 'failure')
    : r.status === 'notStarted' ? 'queued' : 'running'
  return {
    id: String(r.id), system: 'azure-pipelines', pipeline: str(r.definition?.name), status,
    repo: str(r.repository?.url) ?? str(r.repository?.id) ?? str(r.repository?.name), branch: str(r.sourceBranch)?.replace(/^refs\/heads\//, ''),
    commit: str(r.sourceVersion), startTime: iso(r.startTime ?? r.queueTime), finishTime: iso(r.finishTime), url: str(r._links?.web?.href), raw: r,
  }
}

function gitlabPipeline(p: Obj): Build {
  const s: Record<string, BuildStatus> = { success: 'success', failed: 'failure', running: 'running', pending: 'queued', created: 'queued', canceled: 'cancelled', skipped: 'cancelled' }
  const repo = str(p.web_url)?.replace(/\/-\/pipelines\/.*$/, '')
  return { id: String(p.id), system: 'gitlab-ci', pipeline: str(p.name) ?? 'pipeline', status: s[p.status] ?? 'unknown', repo, branch: str(p.ref), commit: str(p.sha), startTime: iso(p.created_at), finishTime: iso(p.updated_at), url: str(p.web_url), raw: p }
}

// ------------------------------------------------------------------ cloud resources

function res(type: CloudType, name: string, service: string, provider: Provider, match: (string | undefined)[], extra: Partial<CloudResource> = {}): CloudResource {
  return { type, name, service, provider, match: compact(match), ...extra }
}

function gcp(e: Obj): CloudResource | null {
  const name = str(e.name)
  if (str(e.connectionName) && str(e.databaseVersion)) {
    return res('database', e.name, 'Cloud SQL', 'gke', [e.connectionName, ...(e.ipAddresses ?? []).map((i: Obj) => str(i.ipAddress)), str(e.dnsName)],
      { id: `cloudsql:${e.connectionName}`, region: str(e.region), props: { engine: e.databaseVersion, tier: str(e.settings?.tier) ?? '', connection: e.connectionName }, raw: e })
  }
  if (e.kind === 'storage#bucket' || str(e.storage_url)?.startsWith('gs://')) {
    const n = (str(e.name) ?? str(e.storage_url)!.slice(5)).replace(/\/$/, '')
    return res('bucket', n, 'Cloud Storage', 'gke', [`gs://${n}`, `storage.googleapis.com/${n}`, n.length >= 8 ? n : undefined], { region: str(e.location), props: { class: str(e.storageClass) ?? str(e.default_storage_class) ?? '' }, raw: e })
  }
  if (str(e.email)?.endsWith('.iam.gserviceaccount.com')) {
    return res('iam', e.email.split('@')[0], 'IAM', 'gke', [e.email, str(e.uniqueId)], { id: `gsa:${e.email}`, props: { email: e.email, display: str(e.displayName) ?? '' }, raw: e })
  }
  if (!name) return null
  let m = name.match(/^projects\/([^/]+)\/secrets\/([^/]+)$/)
  if (m) return res('secret', m[2], 'Secret Manager', 'gke', [name, `secrets/${m[2]}`, m[2].length >= 8 ? m[2] : undefined], { id: `gsm:${name}`, props: { project: m[1] }, raw: e })
  m = name.match(/^projects\/([^/]+)\/locations\/([^/]+)\/repositories\/([^/]+)$/)
  if (m && str(e.format)) return res('registry', m[3], 'Artifact Registry', 'gke', [`${m[2]}-docker.pkg.dev/${m[1]}/${m[3]}`], { region: m[2], props: { format: e.format }, raw: e })
  m = name.match(/^projects\/([^/]+)\/(topics|subscriptions)\/([^/]+)$/)
  if (m) return res('queue', m[3], m[2] === 'topics' ? 'Pub/Sub topic' : 'Pub/Sub subscription', 'gke', [name], { props: { project: m[1] }, raw: e })
  m = name.match(/^projects\/([^/]+)\/locations\/([^/]+)\/instances\/([^/]+)$/)
  if (m && (str(e.redisVersion) || str(e.host))) return res('cache', m[3], 'Memorystore', 'gke', [str(e.host), name], { region: m[2], props: { version: str(e.redisVersion) ?? '', tier: str(e.tier) ?? '' }, raw: e })
  return null
}

function rds(e: Obj): CloudResource | null {
  const id = str(e.DBInstanceIdentifier) ?? str(e.DBClusterIdentifier)
  if (!id) return null
  const addr = str(e.Endpoint?.Address) ?? str(e.Endpoint)
  return res('database', id, e.DBClusterIdentifier ? 'Aurora' : 'RDS', 'eks', [addr, str(e.ReaderEndpoint), str(e.DBInstanceArn) ?? str(e.DBClusterArn)], { id: `rds:${id}`, props: { engine: `${e.Engine ?? ''} ${e.EngineVersion ?? ''}`.trim(), class: str(e.DBInstanceClass) ?? '', endpoint: addr ?? '' }, raw: e })
}
function s3(e: Obj): CloudResource | null {
  const n = str(e.Name)
  return n ? res('bucket', n, 'S3', 'eks', [`s3://${n}`, `${n}.s3.`, `arn:aws:s3:::${n}`, n.length >= 8 ? n : undefined], { raw: e }) : null
}
function awsSecret(e: Obj): CloudResource | null {
  const n = str(e.Name)
  return n ? res('secret', n, 'Secrets Manager', 'eks', [str(e.ARN), n.length >= 6 ? n : undefined], { id: `asm:${n}`, raw: e }) : null
}
function awsRole(e: Obj): CloudResource | null {
  const arn = str(e.Arn)
  return arn ? res('iam', e.RoleName ?? last(arn), 'IAM role', 'eks', [arn], { id: `role:${arn}`, props: { arn }, raw: e }) : null
}
function elasticache(e: Obj): CloudResource | null {
  const n = str(e.CacheClusterId) ?? str(e.ReplicationGroupId)
  if (!n) return null
  const eps = [str(e.ConfigurationEndpoint?.Address), ...(e.CacheNodes ?? []).map((c: Obj) => str(c.Endpoint?.Address)), ...(e.NodeGroups ?? []).map((g: Obj) => str(g.PrimaryEndpoint?.Address))]
  return res('cache', n, 'ElastiCache', 'eks', eps, { props: { engine: str(e.Engine) ?? 'redis' }, raw: e })
}
function sqs(url: string): CloudResource {
  return res('queue', last(url), 'SQS', 'eks', [url, `:${last(url)}`], { id: `sqs:${url}` })
}

function aws(e: Obj): CloudResource | null {
  if (str(e.repositoryUri)) return res('registry', e.repositoryName, 'ECR', 'eks', [e.repositoryUri], { raw: e })
  if (str(e.DBInstanceIdentifier) || str(e.DBClusterIdentifier)) return rds(e)
  if (str(e.ARN)?.includes(':secretsmanager:')) return awsSecret(e)
  if (str(e.Arn)?.includes(':role/')) return awsRole(e)
  if (str(e.CacheClusterId) || str(e.ReplicationGroupId)) return elasticache(e)
  if (str(e.Name) && 'CreationDate' in e && Object.keys(e).length <= 3) return s3(e)
  return null
}

function azure(e0: Obj): CloudResource | null {
  const type = str(e0.type)?.toLowerCase()
  if (!type || !str(e0.name)) return null
  const e = isObj(e0.properties) ? { ...e0.properties, ...e0 } : e0
  const base = { region: str(e.location), props: { resourceGroup: str(e.resourceGroup) ?? '' }, raw: e0, id: str(e.id) }
  switch (true) {
    case type.startsWith('microsoft.dbforpostgresql/'): case type.startsWith('microsoft.dbformysql/'):
      return res('database', e.name, type.includes('postgres') ? 'Azure Database for PostgreSQL' : 'Azure Database for MySQL', 'aks', [str(e.fullyQualifiedDomainName)], base)
    case type === 'microsoft.sql/servers':
      return res('database', e.name, 'Azure SQL', 'aks', [str(e.fullyQualifiedDomainName)], base)
    case type === 'microsoft.documentdb/databaseaccounts':
      return res('database', e.name, 'Cosmos DB', 'aks', [str(e.documentEndpoint)?.replace(/^https:\/\//, '').replace(/[:/].*$/, '')], base)
    case type === 'microsoft.storage/storageaccounts':
      return res('bucket', e.name, 'Storage account', 'aks', [`${e.name}.blob.core.windows.net`, str(e.primaryEndpoints?.blob)], base)
    case type === 'microsoft.keyvault/vaults':
      return res('secret', e.name, 'Key Vault', 'aks', [`${e.name}.vault.azure.net`, str(e.vaultUri)], base)
    case type === 'microsoft.managedidentity/userassignedidentities':
      return res('iam', e.name, 'Managed identity', 'aks', [str(e.clientId), str(e.principalId)], { ...base, props: { ...base.props, clientId: str(e.clientId) ?? '' } })
    case type === 'microsoft.cache/redis':
      return res('cache', e.name, 'Azure Cache for Redis', 'aks', [str(e.hostName) ?? `${e.name}.redis.cache.windows.net`], base)
    case type === 'microsoft.servicebus/namespaces':
      return res('queue', e.name, 'Service Bus', 'aks', [`${e.name}.servicebus.windows.net`, str(e.serviceBusEndpoint)], base)
    case type === 'microsoft.containerregistry/registries':
      return res('registry', e.name, 'ACR', 'aks', [str(e.loginServer) ?? `${e.name}.azurecr.io`], base)
    case type === 'microsoft.network/dnszones':
      return res('dns', e.name, 'Azure DNS', 'aks', [e.name], base)
  }
  return null
}
