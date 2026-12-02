/**
 * Synthetic but realistic snapshots for GKE, EKS and AKS. They go through the
 * exact same ingestion path as real exports (PodGraphSnapshot → Inventory).
 */
type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export type DemoId = 'gke' | 'eks' | 'aks'

function hex(seed: string, len: number): string {
  let h1 = 0x811c9dc5, h2 = 0x1b873593
  let out = ''
  let i = 0
  while (out.length < len) {
    for (const ch of seed + i) { h1 = Math.imul(h1 ^ ch.charCodeAt(0), 16777619); h2 = Math.imul(h2 ^ ch.charCodeAt(0), 2246822507) }
    out += ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0')
    i++
  }
  return out.slice(0, len)
}
const sha = (s: string) => `sha256:${hex(s, 64)}`
const suffix = (s: string, n = 5) => hex(s, 12).replace(/[0-9]/g, (d) => 'bcdfghjklm'[+d]).slice(0, n)

interface Profile {
  id: DemoId
  cluster: Obj
  registry: (app: string) => string
  ci: 'cloudbuild' | 'github-actions' | 'azure-pipelines'
  zones: string[]
  pools: { name: string; type: string; count: number; label: string; min: number; max: number; spot?: boolean }[]
  providerId: (node: string, zone: string) => string
  db: { env: Obj[]; sidecar?: Obj }
  bucket: string
  cache?: string
  queue: string
  identity: (sa: string) => Obj
  secretStore: Obj
  cloud: Obj[]
  ingressClass: string
  lbIp: string
  gatewayClass: string
}

const P: Record<DemoId, Profile> = {
  gke: {
    id: 'gke',
    cluster: { name: 'aurora-prod', provider: 'gke', region: 'southamerica-east1', version: '1.33.4-gke.1172000', project: 'aurora-prod-4821', network: 'vpc-aurora', endpoint: '34.95.12.200' },
    registry: (app) => `southamerica-east1-docker.pkg.dev/aurora-prod-4821/apps/${app}`,
    ci: 'cloudbuild',
    zones: ['southamerica-east1-a', 'southamerica-east1-b', 'southamerica-east1-c'],
    pools: [
      { name: 'general', type: 'e2-standard-4', count: 3, label: 'cloud.google.com/gke-nodepool', min: 3, max: 9 },
      { name: 'memory', type: 'n2-highmem-4', count: 2, label: 'cloud.google.com/gke-nodepool', min: 1, max: 4 },
      { name: 'batch-spot', type: 'e2-standard-8', count: 1, label: 'cloud.google.com/gke-nodepool', min: 0, max: 6, spot: true },
    ],
    providerId: (n, z) => `gce://aurora-prod-4821/${z}/${n}`,
    db: {
      env: [{ name: 'DB_HOST', value: '127.0.0.1' }, { name: 'DB_NAME', value: 'shop' }],
      sidecar: { name: 'cloud-sql-proxy', image: 'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.14.1', args: ['--private-ip', '--structured-logs', 'aurora-prod-4821:southamerica-east1:shop-pg'], resources: { requests: { cpu: '50m', memory: '64Mi' } } },
    },
    bucket: 'gs://aurora-media-prod',
    queue: 'projects/aurora-prod-4821/subscriptions/orders-worker',
    identity: (sa) => ({ 'iam.gke.io/gcp-service-account': `${sa}@aurora-prod-4821.iam.gserviceaccount.com` }),
    secretStore: { gcpsm: { projectID: 'aurora-prod-4821' } },
    cloud: [
      { type: 'database', name: 'shop-pg', service: 'Cloud SQL', provider: 'gke', region: 'southamerica-east1', id: 'cloudsql:aurora-prod-4821:southamerica-east1:shop-pg', match: ['aurora-prod-4821:southamerica-east1:shop-pg', '10.40.0.3'], props: { engine: 'POSTGRES_16', tier: 'db-custom-4-16384', ha: 'REGIONAL' } },
      { type: 'cache', name: 'sessions', service: 'Memorystore', provider: 'gke', region: 'southamerica-east1', match: ['10.40.8.4'], props: { version: 'REDIS_7_2', tier: 'STANDARD_HA', memory: '5 GB' } },
      { type: 'bucket', name: 'aurora-media-prod', service: 'Cloud Storage', provider: 'gke', region: 'SOUTHAMERICA-EAST1', match: ['gs://aurora-media-prod'], props: { class: 'STANDARD' } },
      { type: 'queue', name: 'orders', service: 'Pub/Sub topic', provider: 'gke', match: ['projects/aurora-prod-4821/topics/orders'] },
      { type: 'queue', name: 'orders-worker', service: 'Pub/Sub subscription', provider: 'gke', match: ['projects/aurora-prod-4821/subscriptions/orders-worker'], props: { topic: 'orders', ackDeadline: '60s' } },
      { type: 'iam', name: 'api', service: 'IAM', provider: 'gke', id: 'gsa:api@aurora-prod-4821.iam.gserviceaccount.com', match: ['api@aurora-prod-4821.iam.gserviceaccount.com'], props: { roles: 'cloudsql.client, storage.objectAdmin, secretmanager.secretAccessor' } },
      { type: 'iam', name: 'orders-worker', service: 'IAM', provider: 'gke', id: 'gsa:orders-worker@aurora-prod-4821.iam.gserviceaccount.com', match: ['orders-worker@aurora-prod-4821.iam.gserviceaccount.com'], props: { roles: 'pubsub.subscriber, cloudsql.client' } },
      { type: 'secret', name: 'api-db-password', service: 'Secret Manager', provider: 'gke', id: 'gsm:projects/aurora-prod-4821/secrets/api-db-password', match: ['api-db-password'], props: { replication: 'automatic', versions: 4 } },
      { type: 'secret', name: 'stripe-api-key', service: 'Secret Manager', provider: 'gke', id: 'gsm:projects/aurora-prod-4821/secrets/stripe-api-key', match: ['stripe-api-key'], props: { replication: 'automatic', versions: 2 } },
      { type: 'registry', name: 'apps', service: 'Artifact Registry', provider: 'gke', region: 'southamerica-east1', match: ['southamerica-east1-docker.pkg.dev/aurora-prod-4821/apps'] },
    ],
    ingressClass: 'gce',
    lbIp: '34.149.88.21',
    gatewayClass: 'gke-l7-global-external-managed',
  },
  eks: {
    id: 'eks',
    cluster: { name: 'aurora-prod', provider: 'eks', region: 'us-east-1', version: '1.33', project: '481516234200', network: 'vpc-0a1b2c3d4e5f60718', endpoint: 'https://9F3C1A7E5B.gr7.us-east-1.eks.amazonaws.com' },
    registry: (app) => `481516234200.dkr.ecr.us-east-1.amazonaws.com/aurora/${app}`,
    ci: 'github-actions',
    zones: ['us-east-1a', 'us-east-1b', 'us-east-1c'],
    pools: [
      { name: 'general', type: 'm7i.xlarge', count: 3, label: 'eks.amazonaws.com/nodegroup', min: 3, max: 10 },
      { name: 'memory', type: 'r7i.xlarge', count: 2, label: 'eks.amazonaws.com/nodegroup', min: 1, max: 4 },
      { name: 'batch-spot', type: 'c7i.2xlarge', count: 1, label: 'karpenter.sh/nodepool', min: 0, max: 20, spot: true },
    ],
    providerId: (n, z) => `aws:///${z}/i-0${hex(n, 16)}`,
    db: { env: [{ name: 'DB_HOST', value: 'shop-pg.c9akqx2lw0ht.us-east-1.rds.amazonaws.com' }, { name: 'DB_NAME', value: 'shop' }] },
    bucket: 's3://aurora-media-prod',
    cache: 'sessions.x3k9fq.ng.0001.use1.cache.amazonaws.com',
    queue: 'https://sqs.us-east-1.amazonaws.com/481516234200/orders',
    identity: (sa) => ({ 'eks.amazonaws.com/role-arn': `arn:aws:iam::481516234200:role/aurora-${sa}` }),
    secretStore: { aws: { service: 'SecretsManager', region: 'us-east-1' } },
    cloud: [
      { type: 'database', name: 'shop-pg', service: 'RDS', provider: 'eks', region: 'us-east-1', id: 'rds:shop-pg', match: ['shop-pg.c9akqx2lw0ht.us-east-1.rds.amazonaws.com'], props: { engine: 'postgres 16.4', class: 'db.r7g.large', multiAZ: 'true' } },
      { type: 'cache', name: 'sessions', service: 'ElastiCache', provider: 'eks', region: 'us-east-1', match: ['sessions.x3k9fq.ng.0001.use1.cache.amazonaws.com'], props: { engine: 'valkey 8.0', nodeType: 'cache.r7g.large' } },
      { type: 'bucket', name: 'aurora-media-prod', service: 'S3', provider: 'eks', region: 'us-east-1', match: ['s3://aurora-media-prod'] },
      { type: 'queue', name: 'orders', service: 'SQS', provider: 'eks', region: 'us-east-1', id: 'sqs:https://sqs.us-east-1.amazonaws.com/481516234200/orders', match: ['https://sqs.us-east-1.amazonaws.com/481516234200/orders'], props: { visibilityTimeout: '60s', dlq: 'orders-dlq' } },
      { type: 'iam', name: 'aurora-api', service: 'IAM role', provider: 'eks', id: 'role:arn:aws:iam::481516234200:role/aurora-api', match: ['arn:aws:iam::481516234200:role/aurora-api'], props: { policies: 'rds-connect, s3-media-rw, secrets-read' } },
      { type: 'iam', name: 'aurora-orders-worker', service: 'IAM role', provider: 'eks', id: 'role:arn:aws:iam::481516234200:role/aurora-orders-worker', match: ['arn:aws:iam::481516234200:role/aurora-orders-worker'], props: { policies: 'sqs-consume, rds-connect' } },
      { type: 'secret', name: 'prod/api-db-password', service: 'Secrets Manager', provider: 'eks', id: 'asm:prod/api-db-password', match: ['prod/api-db-password'], props: { rotation: '30d' } },
      { type: 'secret', name: 'prod/stripe-api-key', service: 'Secrets Manager', provider: 'eks', id: 'asm:prod/stripe-api-key', match: ['prod/stripe-api-key'] },
    ],
    ingressClass: 'alb',
    lbIp: 'k8s-storefro-web-7f1c2a9b3d-1288406913.us-east-1.elb.amazonaws.com',
    gatewayClass: 'amazon-vpc-lattice',
  },
  aks: {
    id: 'aks',
    cluster: { name: 'aurora-prod', provider: 'aks', region: 'brazilsouth', version: '1.33.2', project: 'rg-aurora-prod', network: 'azure (cilium)', endpoint: 'aurora-prod-dns-5k2j8q1v.hcp.brazilsouth.azmk8s.io' },
    registry: (app) => `auroraprod.azurecr.io/apps/${app}`,
    ci: 'azure-pipelines',
    zones: ['brazilsouth-1', 'brazilsouth-2', 'brazilsouth-3'],
    pools: [
      { name: 'system', type: 'Standard_D4s_v5', count: 3, label: 'kubernetes.azure.com/agentpool', min: 3, max: 9 },
      { name: 'memory', type: 'Standard_E4s_v5', count: 2, label: 'kubernetes.azure.com/agentpool', min: 1, max: 4 },
      { name: 'spot', type: 'Standard_D8as_v5', count: 1, label: 'kubernetes.azure.com/agentpool', min: 0, max: 6, spot: true },
    ],
    providerId: (n) => `azure:///subscriptions/0000/resourceGroups/mc_rg-aurora-prod/providers/Microsoft.Compute/virtualMachineScaleSets/${n}`,
    db: { env: [{ name: 'DB_HOST', value: 'shop-pg.postgres.database.azure.com' }, { name: 'DB_NAME', value: 'shop' }] },
    bucket: 'https://auroramedia.blob.core.windows.net/media',
    cache: 'aurora-sessions.redis.cache.windows.net',
    queue: 'aurora-bus.servicebus.windows.net',
    identity: (sa) => ({ 'azure.workload.identity/client-id': `${hex(sa, 8)}-${hex(sa + 1, 4)}-${hex(sa + 2, 4)}-${hex(sa + 3, 4)}-${hex(sa + 4, 12)}` }),
    secretStore: { azurekv: { vaultUrl: 'https://kv-aurora-prod.vault.azure.net' } },
    cloud: [
      { type: 'database', name: 'shop-pg', service: 'Azure Database for PostgreSQL', provider: 'aks', region: 'brazilsouth', match: ['shop-pg.postgres.database.azure.com'], props: { sku: 'Standard_D4ds_v5', version: '16', ha: 'ZoneRedundant' } },
      { type: 'cache', name: 'aurora-sessions', service: 'Azure Cache for Redis', provider: 'aks', region: 'brazilsouth', match: ['aurora-sessions.redis.cache.windows.net'], props: { sku: 'Premium P1' } },
      { type: 'bucket', name: 'auroramedia', service: 'Storage account', provider: 'aks', region: 'brazilsouth', match: ['auroramedia.blob.core.windows.net'], props: { kind: 'StorageV2', replication: 'ZRS' } },
      { type: 'queue', name: 'aurora-bus', service: 'Service Bus', provider: 'aks', region: 'brazilsouth', match: ['aurora-bus.servicebus.windows.net'], props: { sku: 'Standard', queues: 'orders' } },
      { type: 'iam', name: 'id-aurora-api', service: 'Managed identity', provider: 'aks', id: 'mi:api', match: [] as string[] },
      { type: 'iam', name: 'id-aurora-orders-worker', service: 'Managed identity', provider: 'aks', id: 'mi:orders-worker', match: [] as string[] },
      { type: 'secret', name: 'kv-aurora-prod', service: 'Key Vault', provider: 'aks', region: 'brazilsouth', match: ['kv-aurora-prod.vault.azure.net', 'api-db-password', 'stripe-api-key'], props: { sku: 'standard', rbac: 'true' } },
    ],
    ingressClass: 'webapprouting.kubernetes.azure.com',
    lbIp: '20.201.44.117',
    gatewayClass: 'azure-alb-external',
  },
}

interface App {
  name: string
  ns: string
  kind: 'Deployment' | 'StatefulSet' | 'DaemonSet' | 'CronJob'
  repo?: string
  replicas: number
  version: string
  image?: string
  port?: number
  sa?: string
  identity?: boolean
  env?: Obj[]
  configMaps?: string[]
  secrets?: string[]
  externalSecrets?: Record<string, string[]>
  sidecarDb?: boolean
  pool?: string
  hpa?: [number, number]
  noResources?: boolean
  broken?: 'crash' | 'pending'
  argo?: string
  helm?: { release: string; chart: string }
  schedule?: string
  pvc?: string
}

function apps(p: Profile): App[] {
  const isAws = p.id === 'eks', isAz = p.id === 'aks'
  const secretKey = (k: string) => (isAws ? `prod/${k}` : k)
  return [
    { name: 'web', ns: 'storefront', kind: 'Deployment', repo: 'aurora-labs/web', replicas: 3, version: '2.14.0', port: 3000, configMaps: ['web-config'], hpa: [3, 12], argo: 'storefront',
      env: [{ name: 'API_URL', value: 'http://api.storefront.svc.cluster.local' }, { name: 'MEDIA_BUCKET', value: p.bucket }] },
    { name: 'api', ns: 'storefront', kind: 'Deployment', repo: 'aurora-labs/api', replicas: 4, version: '1.32.1', port: 8080, sa: 'api', identity: true, configMaps: ['api-config'], secrets: ['api-secrets'],
      externalSecrets: { 'api-secrets': [secretKey('api-db-password')] }, sidecarDb: true, hpa: [4, 16], argo: 'storefront',
      env: [...p.db.env, { name: 'REDIS_URL', value: p.cache ? `rediss://${p.cache}:6380` : 'redis://10.40.8.4:6379' }, { name: 'MEDIA_BUCKET', value: p.bucket }] },
    { name: 'search', ns: 'storefront', kind: 'Deployment', repo: 'aurora-labs/search', replicas: 2, version: '0.18.3', port: 7700, argo: 'storefront', pvc: 'search-index',
      env: [{ name: 'MEILI_ENV', value: 'production' }], secrets: ['search-master-key'] },
    { name: 'payments', ns: 'checkout', kind: 'Deployment', repo: 'aurora-labs/payments', replicas: 2, version: '0.9.4', port: 8443, sa: 'payments', secrets: ['stripe-keys'],
      externalSecrets: { 'stripe-keys': [secretKey('stripe-api-key')] }, broken: 'crash', argo: 'checkout',
      env: [{ name: 'EVENTS', value: isAws ? p.queue : isAz ? p.queue : 'projects/aurora-prod-4821/topics/orders' }] },
    { name: 'orders-worker', ns: 'checkout', kind: 'Deployment', repo: 'aurora-labs/orders-worker', replicas: 3, version: '3.4.0', sa: 'orders-worker', identity: true, sidecarDb: true, argo: 'checkout', pool: 'memory',
      env: [...p.db.env, { name: 'QUEUE', value: p.queue }] },
    { name: 'digest-mailer', ns: 'checkout', kind: 'CronJob', repo: 'aurora-labs/mailer', replicas: 1, version: 'latest', schedule: '0 7 * * *', noResources: true, pool: 'batch-spot',
      env: [{ name: 'SMTP_HOST', value: 'smtp.sendgrid.net' }], secrets: ['sendgrid'] },
    { name: 'redis', ns: 'data', kind: 'StatefulSet', replicas: 1, version: '7.4.2', image: 'docker.io/bitnami/redis:7.4.2', port: 6379, pool: 'memory', helm: { release: 'redis', chart: 'redis-20.6.1' } },
    { name: 'node-exporter', ns: 'monitoring', kind: 'DaemonSet', replicas: 6, version: 'v1.9.1', image: 'quay.io/prometheus/node-exporter:v1.9.1', port: 9100 },
    { name: 'otel-collector', ns: 'monitoring', kind: 'Deployment', replicas: 2, version: '0.121.0', image: 'otel/opentelemetry-collector-contrib:0.121.0', port: 4317, helm: { release: 'otel', chart: 'opentelemetry-collector-0.120.1' } },
  ]
}

export function demoSnapshot(id: DemoId, nowMs = Date.now()): Obj {
  const p = P[id]
  const t = (minsAgo: number) => new Date(nowMs - minsAgo * 60_000).toISOString()
  const objects: Obj[] = []
  const meta = (name: string, ns: string | undefined, extra: Obj = {}) => ({ name, ...(ns ? { namespace: ns } : {}), uid: hex(`${ns}/${name}`, 32), creationTimestamp: t(60 * 24 * 40 + (hex(name, 2).charCodeAt(0) % 30) * 60), ...extra })

  // ---------------------------------------------------------------- nodes
  const nodeNames: { name: string; pool: string }[] = []
  for (const pool of p.pools) {
    for (let i = 0; i < pool.count; i++) {
      const zone = p.zones[i % p.zones.length]
      const name = id === 'gke' ? `gke-${p.cluster.name}-${pool.name}-${hex(pool.name, 8)}-${suffix(pool.name + i, 4)}`
        : id === 'eks' ? `ip-10-0-${10 + i * 7}-${40 + pool.name.length * 3}.ec2.internal`
          : `aks-${pool.name}-${hex(pool.name, 8).replace(/[a-f]/g, '1')}-vmss00000${i}`
      nodeNames.push({ name, pool: pool.name })
      const notReady = id === 'eks' && pool.name === 'batch-spot'
      const cpu = pool.type.includes('8') || pool.type.includes('2xlarge') ? '7910m' : '3920m'
      const mem = pool.name === 'memory' ? '28763412Ki' : pool.type.includes('8') || pool.type.includes('2xlarge') ? '28456012Ki' : '13534224Ki'
      objects.push({
        apiVersion: 'v1', kind: 'Node',
        metadata: meta(name, undefined, { labels: { [pool.label]: pool.name, 'node.kubernetes.io/instance-type': pool.type, 'topology.kubernetes.io/zone': zone, 'topology.kubernetes.io/region': p.cluster.region, 'kubernetes.io/os': 'linux', ...(pool.spot ? { 'cloud.google.com/gke-spot': 'true' } : {}) } }),
        spec: { providerID: p.providerId(name, zone), ...(pool.spot ? { taints: [{ key: 'spot', value: 'true', effect: 'NoSchedule' }] } : {}) },
        status: {
          allocatable: { cpu, memory: mem, pods: '110' }, capacity: { cpu: cpu.startsWith('7') ? '8' : '4' },
          conditions: [
            { type: 'MemoryPressure', status: 'False' }, { type: 'DiskPressure', status: notReady ? 'True' : 'False' },
            { type: 'Ready', status: notReady ? 'Unknown' : 'True', reason: notReady ? 'NodeStatusUnknown' : 'KubeletReady' },
          ],
          nodeInfo: { kubeletVersion: `v${p.cluster.version.replace(/^v/, '').split('-')[0]}${id === 'eks' ? '.7-eks-1a2b3c4' : ''}`, osImage: id === 'gke' ? 'Container-Optimized OS from Google' : id === 'eks' ? 'Bottlerocket OS 1.42.0 (aws-k8s-1.33)' : 'Ubuntu 22.04.5 LTS', containerRuntimeVersion: 'containerd://2.0.5' },
        },
      })
    }
  }
  let nodeCursor = 0
  const pickNode = (pool?: string) => {
    const list = nodeNames.filter((n) => (pool ? n.pool === pool : n.pool === p.pools[0].name))
    return list[nodeCursor++ % list.length].name
  }

  // ---------------------------------------------------------------- builds & repos
  const builds: Obj[] = []
  const repos: Obj[] = [
    { name: 'aurora-labs/platform-gitops', url: 'https://github.com/aurora-labs/platform-gitops', language: 'YAML', defaultBranch: 'main', visibility: 'private', description: 'Argo CD apps and Kustomize overlays' },
  ]
  const deployed = new Map<string, { image: string; digest: string }>()
  for (const a of apps(p)) {
    if (!a.repo) continue
    repos.push({ name: a.repo, url: `https://github.com/${a.repo}`, language: a.name === 'web' ? 'TypeScript' : a.name === 'api' ? 'Go' : a.name === 'search' ? 'Rust' : a.name === 'payments' ? 'Kotlin' : 'Python', defaultBranch: 'main', visibility: 'private' })
    const reg = p.registry(a.name === 'digest-mailer' ? 'mailer' : a.name)
    const [maj, min, pat] = a.version === 'latest' ? [1, 0, 0] : a.version.split('.').map(Number)
    const runs = 9
    for (let i = 0; i < runs; i++) {
      // i = 0 is the newest run
      const version = a.version === 'latest' ? 'latest' : `${maj}.${min}.${Math.max(0, pat + (a.name === 'payments' ? 1 : 0) - i)}`
      let status = 'success'
      if (a.name === 'payments' && i === 2) status = 'failure'
      if (a.name === 'orders-worker' && i === 0) status = 'running'
      if (a.name === 'digest-mailer' && i < 2) status = 'failure'
      if (a.name === 'search' && i === 4) status = 'cancelled'
      if (a.name === 'web' && i === 6) status = 'failure'
      const start = 60 * (6 + i * 19 + a.name.length * 3)
      const dur = 3 + ((a.name.length * 7 + i * 5) % 9) + (a.name === 'search' ? 6 : 0)
      const commit = hex(`${a.repo}#${i}`, 40)
      const tag = a.version === 'latest' ? 'latest' : version
      const image = `${reg}:${tag}`
      const digest = sha(`${image}#${i}`)
      const ok = status === 'success'
      const isDeployedRun = a.name === 'payments' ? i === 1 : a.name === 'orders-worker' ? i === 1 : i === 0
      if (isDeployedRun) deployed.set(a.name, { image, digest })
      const imgs = ok ? [{ name: image, digest }, ...(a.version !== 'latest' ? [{ name: `${reg}:${commit.slice(0, 7)}`, digest }] : [])] : []
      const startTime = t(start)
      const finishTime = status === 'running' ? undefined : t(start - dur)
      if (p.ci === 'cloudbuild') {
        builds.push({
          id: `${hex(commit, 8)}-${hex(commit + 'a', 4)}-${hex(commit + 'b', 4)}-${hex(commit + 'c', 4)}-${hex(commit + 'd', 12)}`, projectId: 'aurora-prod-4821',
          status: { success: 'SUCCESS', failure: 'FAILURE', running: 'WORKING', cancelled: 'CANCELLED' }[status],
          buildTriggerId: hex(a.name, 36), substitutions: { TRIGGER_NAME: `${a.name === 'digest-mailer' ? 'mailer' : a.name}-main`, REPO_FULL_NAME: a.repo, BRANCH_NAME: 'main', COMMIT_SHA: commit },
          results: { images: imgs }, createTime: startTime, startTime, finishTime, logUrl: `https://console.cloud.google.com/cloud-build/builds/${hex(commit, 8)}?project=aurora-prod-4821`,
          steps: [{ name: 'gcr.io/cloud-builders/docker' }],
        })
      } else {
        builds.push({
          id: `${hex(commit, 10)}`, system: p.ci, pipeline: p.ci === 'github-actions' ? 'build-and-push' : `${a.name === 'digest-mailer' ? 'mailer' : a.name}-ci`,
          status, repo: a.repo, branch: 'main', commit, startTime, finishTime, images: imgs,
          url: p.ci === 'github-actions' ? `https://github.com/${a.repo}/actions/runs/${parseInt(hex(commit, 8), 16)}` : `https://dev.azure.com/aurora-labs/platform/_build/results?buildId=${parseInt(hex(commit, 6), 16)}`,
        })
      }
    }
  }

  // ---------------------------------------------------------------- GitOps
  for (const [app, path, ns] of [['storefront', 'apps/storefront/overlays/prod', 'storefront'], ['checkout', 'apps/checkout/overlays/prod', 'checkout']] as const) {
    const outOfSync = app === 'checkout'
    objects.push({
      apiVersion: 'argoproj.io/v1alpha1', kind: 'Application', metadata: meta(app, 'argocd'),
      spec: { project: 'aurora', source: { repoURL: 'https://github.com/aurora-labs/platform-gitops.git', path, targetRevision: 'main' }, destination: { server: 'https://kubernetes.default.svc', namespace: ns }, syncPolicy: { automated: { prune: true, selfHeal: !outOfSync } } },
      status: { sync: { status: outOfSync ? 'OutOfSync' : 'Synced', revision: hex(app, 40) }, health: { status: outOfSync ? 'Degraded' : 'Healthy' } },
    })
  }

  // ---------------------------------------------------------------- namespaces, SAs, secret stores
  for (const ns of ['storefront', 'checkout', 'data', 'monitoring', 'argocd']) objects.push({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(ns, undefined) })
  objects.push({ apiVersion: 'external-secrets.io/v1', kind: 'ClusterSecretStore', metadata: meta('cloud-secrets', undefined), spec: { provider: p.secretStore } })

  // ---------------------------------------------------------------- workloads
  for (const a of apps(p)) {
    const ns = a.ns
    const labels = { 'app.kubernetes.io/name': a.name, 'app.kubernetes.io/part-of': 'aurora', ...(a.argo ? { 'argocd.argoproj.io/instance': a.argo } : {}), ...(a.helm ? { 'helm.sh/chart': a.helm.chart, 'app.kubernetes.io/managed-by': 'Helm', 'app.kubernetes.io/instance': a.helm.release } : {}) }
    const annotations = a.helm ? { 'meta.helm.sh/release-name': a.helm.release, 'meta.helm.sh/release-namespace': ns } : {}
    const dep = deployed.get(a.name)
    const image = a.image ?? dep!.image
    const imageDigest = dep?.digest ?? sha(image)
    const containers: Obj[] = [{
      name: a.name, image,
      ...(a.port ? { ports: [{ containerPort: a.port, name: 'http' }] } : {}),
      env: [...(a.env ?? []), ...(a.secrets ?? []).map((s) => ({ name: s.toUpperCase().replace(/-/g, '_'), valueFrom: { secretKeyRef: { name: s, key: 'value' } } }))],
      ...(a.configMaps ? { envFrom: a.configMaps.map((c) => ({ configMapRef: { name: c } })) } : {}),
      ...(a.noResources ? {} : { resources: { requests: { cpu: a.name === 'search' ? '1' : '250m', memory: a.name === 'search' ? '2Gi' : '512Mi' }, limits: { memory: a.name === 'search' ? '4Gi' : '1Gi' } } }),
      ...(a.name === 'node-exporter' ? { securityContext: { privileged: true } } : {}),
    }]
    if (a.sidecarDb && p.db.sidecar) containers.push(p.db.sidecar)
    const volumes: Obj[] = []
    if (a.pvc) volumes.push({ name: 'data', persistentVolumeClaim: { claimName: a.pvc } })
    const podSpec: Obj = {
      ...(a.sa ? { serviceAccountName: a.sa } : {}), containers, ...(volumes.length ? { volumes } : {}),
      ...(a.pool && a.pool !== p.pools[0].name ? { nodeSelector: { [p.pools[0].label]: a.pool } } : {}),
    }
    const template = { metadata: { labels: { ...labels, ...(p.id === 'aks' && a.identity ? { 'azure.workload.identity/use': 'true' } : {}) } }, spec: podSpec }
    const md = meta(a.name, ns, { labels, annotations })
    const ready = a.broken === 'crash' ? a.replicas - 1 : a.replicas
    let obj: Obj
    if (a.kind === 'Deployment') {
      obj = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { ...md, annotations: { ...annotations, 'deployment.kubernetes.io/revision': String(12 + a.name.length) } }, spec: { replicas: a.replicas, selector: { matchLabels: { 'app.kubernetes.io/name': a.name } }, strategy: { type: 'RollingUpdate' }, template }, status: { replicas: a.replicas, readyReplicas: ready, availableReplicas: ready, updatedReplicas: a.replicas } }
    } else if (a.kind === 'StatefulSet') {
      obj = { apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: md, spec: { replicas: a.replicas, serviceName: a.name, selector: { matchLabels: { 'app.kubernetes.io/name': a.name } }, template, volumeClaimTemplates: [{ metadata: { name: 'data' }, spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '20Gi' } } } }] }, status: { replicas: a.replicas, readyReplicas: ready } }
    } else if (a.kind === 'DaemonSet') {
      obj = { apiVersion: 'apps/v1', kind: 'DaemonSet', metadata: md, spec: { selector: { matchLabels: { 'app.kubernetes.io/name': a.name } }, template: { ...template, spec: { ...podSpec, hostNetwork: true } } }, status: { desiredNumberScheduled: nodeNames.length, numberReady: id === 'eks' ? nodeNames.length - 1 : nodeNames.length } }
    } else {
      obj = { apiVersion: 'batch/v1', kind: 'CronJob', metadata: md, spec: { schedule: a.schedule, jobTemplate: { spec: { template: { ...template, spec: { ...podSpec, restartPolicy: 'OnFailure', tolerations: [{ key: 'spot', operator: 'Exists' }] } } } } }, status: { lastScheduleTime: t(60 * 5), lastSuccessfulTime: t(60 * 29) } }
      const jobName = `${a.name}-${29000000 + (hex(a.name, 4).charCodeAt(0) % 9)}`
      objects.push({ apiVersion: 'batch/v1', kind: 'Job', metadata: meta(jobName, ns, { labels, ownerReferences: [{ kind: 'CronJob', name: a.name, controller: true }], creationTimestamp: t(60 * 5) }), spec: { template }, status: { failed: 1 } })
    }
    objects.push(obj)

    // pods
    const rsHash = hex(a.name + a.version, 10).replace(/[0-9]/g, (d) => 'bcdfghjklm'[+d]).slice(0, 10)
    const podCount = a.kind === 'DaemonSet' ? nodeNames.length : a.kind === 'CronJob' ? 0 : a.replicas
    for (let i = 0; i < podCount; i++) {
      const podName = a.kind === 'Deployment' ? `${a.name}-${rsHash}-${suffix(a.name + i)}` : a.kind === 'StatefulSet' ? `${a.name}-${i}` : `${a.name}-${suffix(a.name + i)}`
      const owner = a.kind === 'Deployment' ? { kind: 'ReplicaSet', name: `${a.name}-${rsHash}`, controller: true } : { kind: a.kind, name: a.name, controller: true }
      const nodeName = a.kind === 'DaemonSet' ? nodeNames[i].name : pickNode(a.pool)
      const crash = a.broken === 'crash' && i === podCount - 1
      const dsDown = a.kind === 'DaemonSet' && id === 'eks' && i === nodeNames.length - 1
      const statuses = containers.map((c) => ({
        name: c.name, image: c.image, imageID: `${c.image.split(':')[0].split('@')[0]}@${c.name === a.name ? imageDigest : sha(c.image)}`,
        ready: !(crash || dsDown) || c.name !== a.name, restartCount: crash && c.name === a.name ? 37 : a.name === 'search' && i === 0 ? 6 : 0, started: true,
        state: crash && c.name === a.name ? { waiting: { reason: 'CrashLoopBackOff', message: 'back-off 5m0s restarting failed container' } } : dsDown ? { waiting: { reason: 'ContainerCreating' } } : { running: { startedAt: t(60 * 20) } },
      }))
      objects.push({
        apiVersion: 'v1', kind: 'Pod', metadata: meta(podName, ns, { labels: { ...template.metadata.labels, ...(a.kind === 'Deployment' ? { 'pod-template-hash': rsHash } : {}) }, ownerReferences: [owner], creationTimestamp: t(60 * (20 + i)) }),
        spec: { ...podSpec, nodeName },
        status: { phase: dsDown ? 'Pending' : 'Running', podIP: `10.${id === 'gke' ? 52 : id === 'eks' ? 0 : 244}.${(i * 7 + a.name.length) % 250}.${(i * 13 + a.name.length * 5) % 250}`, qosClass: a.noResources ? 'BestEffort' : 'Burstable', containerStatuses: statuses },
      })
    }

    // HPA
    if (a.hpa) objects.push({ apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: meta(a.name, ns), spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind: a.kind, name: a.name }, minReplicas: a.hpa[0], maxReplicas: a.hpa[1] }, status: { currentReplicas: a.replicas, desiredReplicas: a.replicas } })

    // Service
    if (a.port && a.kind !== 'DaemonSet') {
      objects.push({ apiVersion: 'v1', kind: 'Service', metadata: meta(a.name, ns, { labels }), spec: { type: 'ClusterIP', clusterIP: a.kind === 'StatefulSet' ? 'None' : `10.${id === 'gke' ? 60 : 100}.${a.name.length * 9 % 250}.${a.port % 250}`, selector: { 'app.kubernetes.io/name': a.name }, ports: [{ port: a.port === 3000 || a.port === 8080 ? 80 : a.port, targetPort: a.port, protocol: 'TCP' }] } })
    }

    // ServiceAccount
    if (a.sa) objects.push({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta(a.sa, ns, { annotations: a.identity ? p.identity(a.sa) : {} }) })

    // ConfigMaps
    for (const c of a.configMaps ?? []) {
      const data: Obj = c === 'api-config' ? { LOG_LEVEL: 'info', FEATURE_FLAGS: 'new-checkout,search-v2', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector.monitoring:4317' } : { NEXT_PUBLIC_CDN: 'https://cdn.aurora.shop', LOCALE: 'pt-BR' }
      objects.push({ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(c, ns), data })
    }
    // Secrets (values are dropped on ingest anyway)
    for (const s of a.secrets ?? []) {
      if (s === 'sendgrid') continue // referenced but missing → insight
      objects.push({ apiVersion: 'v1', kind: 'Secret', metadata: meta(s, ns), type: 'Opaque', data: { value: 'cmVkYWN0ZWQ=' } })
    }
    for (const [target, keys] of Object.entries(a.externalSecrets ?? {})) {
      objects.push({ apiVersion: 'external-secrets.io/v1', kind: 'ExternalSecret', metadata: meta(target, ns), spec: { refreshInterval: '1h', secretStoreRef: { kind: 'ClusterSecretStore', name: 'cloud-secrets' }, target: { name: target }, data: keys.map((k) => ({ secretKey: 'value', remoteRef: { key: k } })) } })
    }
    // PVCs
    const pvcs = a.pvc ? [a.pvc] : a.kind === 'StatefulSet' ? Array.from({ length: a.replicas }, (_, i) => `data-${a.name}-${i}`) : []
    for (const c of pvcs) {
      const pv = `pvc-${hex(c, 8)}-${hex(c + 1, 4)}-${hex(c + 2, 4)}-${hex(c + 3, 4)}-${hex(c + 4, 12)}`
      const sc = id === 'gke' ? 'premium-rwo' : id === 'eks' ? 'gp3' : 'managed-csi-premium'
      const driver = id === 'gke' ? 'pd.csi.storage.gke.io' : id === 'eks' ? 'ebs.csi.aws.com' : 'disk.csi.azure.com'
      const handle = id === 'gke' ? `projects/aurora-prod-4821/zones/${p.zones[0]}/disks/${pv}` : id === 'eks' ? `vol-0${hex(c, 16)}` : `/subscriptions/0000/resourceGroups/mc_rg-aurora-prod/providers/Microsoft.Compute/disks/${pv}`
      const size = a.name === 'search' ? '50Gi' : '20Gi'
      objects.push({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: meta(c, ns), spec: { accessModes: ['ReadWriteOnce'], storageClassName: sc, volumeName: pv, resources: { requests: { storage: size } } }, status: { phase: 'Bound', capacity: { storage: size } } })
      objects.push({ apiVersion: 'v1', kind: 'PersistentVolume', metadata: meta(pv, undefined), spec: { capacity: { storage: size }, storageClassName: sc, csi: { driver, volumeHandle: handle }, claimRef: { name: c, namespace: ns } }, status: { phase: 'Bound' } })
    }
  }

  // Service referenced by the ingress but deleted (→ insight)
  // ---------------------------------------------------------------- traffic
  const lbStatus = (v: string) => ({ loadBalancer: { ingress: [v.includes('.') && /[a-z]/.test(v) ? { hostname: v } : { ip: v }] } })
  objects.push({
    apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta('storefront', 'storefront', { annotations: id === 'eks' ? { 'alb.ingress.kubernetes.io/scheme': 'internet-facing' } : {} }),
    spec: {
      ingressClassName: p.ingressClass, tls: [{ hosts: ['aurora.shop', 'www.aurora.shop'], secretName: 'aurora-shop-tls' }],
      rules: [
        { host: 'aurora.shop', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'web', port: { number: 80 } } } }, { path: '/api', pathType: 'Prefix', backend: { service: { name: 'api', port: { number: 80 } } } }, { path: '/search', pathType: 'Prefix', backend: { service: { name: 'search', port: { number: 7700 } } } }] } },
        { host: 'www.aurora.shop', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'web', port: { number: 80 } } } }] } },
      ],
    },
    status: lbStatus(p.lbIp),
  })
  objects.push({
    apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta('legacy-admin', 'storefront'),
    spec: { ingressClassName: p.ingressClass, rules: [{ host: 'admin.aurora.shop', http: { paths: [{ path: '/', pathType: 'Prefix', backend: { service: { name: 'admin', port: { number: 80 } } } }] } }] },
    status: lbStatus(p.lbIp),
  })
  const gwAddr = id === 'gke' ? '34.117.20.9' : id === 'eks' ? 'checkout-gw-0a1b2c.7d8e9f.vpc-lattice-svcs.us-east-1.on.aws' : 'b7c4f2e1d0.fz11.alb.azure.com'
  objects.push({
    apiVersion: 'gateway.networking.k8s.io/v1', kind: 'Gateway', metadata: meta('external', 'checkout'),
    spec: { gatewayClassName: p.gatewayClass, listeners: [{ name: 'https', protocol: 'HTTPS', port: 443, hostname: 'pay.aurora.shop' }] },
    status: { addresses: [{ type: 'IPAddress', value: gwAddr }], conditions: [{ type: 'Programmed', status: 'True' }] },
  })
  objects.push({
    apiVersion: 'gateway.networking.k8s.io/v1', kind: 'HTTPRoute', metadata: meta('payments', 'checkout'),
    spec: { parentRefs: [{ name: 'external' }], hostnames: ['pay.aurora.shop'], rules: [{ matches: [{ path: { type: 'PathPrefix', value: '/' } }], backendRefs: [{ name: 'payments', port: 8443 }] }] },
  })
  // Internal LB for the otel collector
  objects.push({
    apiVersion: 'v1', kind: 'Service',
    metadata: meta('otel-collector', 'monitoring', { annotations: id === 'gke' ? { 'networking.gke.io/load-balancer-type': 'Internal' } : id === 'eks' ? { 'service.beta.kubernetes.io/aws-load-balancer-internal': 'true' } : { 'service.beta.kubernetes.io/azure-load-balancer-internal': 'true' } }),
    spec: { type: 'LoadBalancer', selector: { 'app.kubernetes.io/name': 'otel-collector' }, ports: [{ port: 4317, protocol: 'TCP', nodePort: 31417 }] },
    status: lbStatus(id === 'eks' ? 'internal-otel-5c1d.elb.us-east-1.amazonaws.com' : '10.10.0.42'),
  })
  // A public LoadBalancer for redis metrics left behind (→ insight)
  objects.push({
    apiVersion: 'v1', kind: 'Service', metadata: meta('redis-metrics', 'data'),
    spec: { type: 'LoadBalancer', selector: { 'app.kubernetes.io/name': 'redis' }, ports: [{ port: 9121, protocol: 'TCP', nodePort: 30921 }] },
    status: lbStatus(id === 'gke' ? '35.199.71.4' : id === 'eks' ? 'a1b2c3d4e5f6-redis.elb.us-east-1.amazonaws.com' : '20.206.12.90'),
  })

  return {
    kind: 'PodGraphSnapshot', version: 1, generatedAt: new Date(nowMs).toISOString(),
    cluster: {
      ...p.cluster,
      nodePools: p.pools.map((x) => ({ name: x.name, machineType: x.type, count: x.count, min: x.min, max: x.max, version: p.cluster.version, zones: p.zones, spot: !!x.spot })),
    },
    kubernetes: { apiVersion: 'v1', kind: 'List', items: objects },
    repositories: repos,
    cloud: p.cloud.map((c) => (c.type === 'iam' && id === 'aks' ? { ...c, match: [Object.values(p.identity(c.id.slice(3)))[0] as string] } : c)),
    raw: p.ci === 'cloudbuild' ? { 'gcloud-builds': builds } : {},
    builds: p.ci === 'cloudbuild' ? [] : builds,
  }
}
