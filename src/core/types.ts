/** Columns of the map. Each node belongs to exactly one lane. */
export type Lane =
  | 'source'    // git repositories
  | 'delivery'  // CI pipelines, Argo CD / Flux / Helm releases
  | 'artifact'  // container images
  | 'workload'  // Deployment, StatefulSet, DaemonSet, CronJob, Job, bare Pod
  | 'pod'
  | 'config'    // ConfigMap, Secret, PVC
  | 'identity'  // ServiceAccount
  | 'cloud'     // IAM identities, databases, buckets, secret managers, disks…
  | 'network'   // Service
  | 'edge'      // Ingress, Gateway, HTTPRoute
  | 'entry'     // hostnames and load balancers
  | 'node'      // Kubernetes nodes
  | 'pool'      // node pools / node groups / agent pools

export type Health = 'ok' | 'warn' | 'bad' | 'progress' | 'idle'
export type Provider = 'gke' | 'eks' | 'aks' | 'k8s'

/** Relationship between two nodes. Edges always point "downstream" (code → build → image → workload → dependency). */
export type Rel =
  | 'triggers'     // repo → pipeline
  | 'syncs'        // repo → gitops app
  | 'pushes'       // pipeline → image
  | 'deploys'      // gitops app / helm release → workload
  | 'runs'         // image → workload
  | 'owns'         // workload → pod
  | 'scheduled'    // pod → node
  | 'member'       // node → pool
  | 'mounts'       // workload → configmap / secret / pvc
  | 'runs-as'      // workload → service account
  | 'impersonates' // service account → cloud identity
  | 'references'   // workload → cloud resource
  | 'synced-from'  // secret → secret manager
  | 'backed-by'    // pvc → disk
  | 'selects'      // service → workload
  | 'routes'       // ingress / route → service
  | 'exposes'      // load balancer / host → ingress / service / gateway
  | 'attaches'     // gateway → route
  | 'scales'       // (unused in edges; HPA is folded into the workload)

export interface GNode {
  id: string
  kind: string
  name: string
  namespace?: string
  lane: Lane
  health: Health
  /** Short status line (e.g. "3/3 ready", "SUCCESS", "e2-standard-4"). */
  status?: string
  /** Small tags rendered on the card (e.g. registry, tag, "HPA 2–8"). */
  tags?: string[]
  /** Key/value properties for the inspector. Values are plain strings/numbers. */
  props: [string, string | number][]
  /** Original object (Kubernetes manifest, build, cloud resource…). */
  raw?: unknown
  /** Free-form, typed data for specialised views. */
  data?: Record<string, unknown>
  created?: string
}

export interface GEdge {
  id: string
  from: string
  to: string
  rel: Rel
}

export interface NodePool {
  name: string
  machineType?: string
  count?: number
  min?: number
  max?: number
  version?: string
  zones?: string[]
  spot?: boolean
}

export interface ClusterInfo {
  name: string
  provider: Provider
  region?: string
  version?: string
  project?: string
  network?: string
  endpoint?: string
  nodePools: NodePool[]
  generatedAt?: string
}

export type Severity = 'critical' | 'warning' | 'info'

export interface Insight {
  id: string
  severity: Severity
  /** i18n key (`insight.<code>`) plus params. */
  code: string
  params: Record<string, string | number>
  nodes: string[]
}

export interface Graph {
  cluster: ClusterInfo
  nodes: GNode[]
  edges: GEdge[]
  byId: Map<string, GNode>
  out: Map<string, GEdge[]>
  in: Map<string, GEdge[]>
  namespaces: string[]
  insights: Insight[]
  sources: string[]
}

// ---------------------------------------------------------------- inputs

export type K8sObject = {
  apiVersion?: string
  kind: string
  metadata: {
    name: string
    namespace?: string
    labels?: Record<string, string>
    annotations?: Record<string, string>
    ownerReferences?: { kind: string; name: string; uid?: string; controller?: boolean }[]
    creationTimestamp?: string
    uid?: string
    [k: string]: unknown
  }
  spec?: any // eslint-disable-line @typescript-eslint/no-explicit-any
  status?: any // eslint-disable-line @typescript-eslint/no-explicit-any
  [k: string]: unknown
}

export type BuildStatus = 'success' | 'failure' | 'running' | 'queued' | 'cancelled' | 'unknown'
export type CiSystem = 'cloudbuild' | 'github-actions' | 'codebuild' | 'azure-pipelines' | 'gitlab-ci' | 'other'

export interface Build {
  id: string
  system: CiSystem
  /** Pipeline / trigger / workflow name. Runs with the same (system, pipeline, repo) are grouped. */
  pipeline?: string
  status: BuildStatus
  repo?: string
  branch?: string
  commit?: string
  startTime?: string
  finishTime?: string
  images?: { name: string; digest?: string }[]
  url?: string
  raw?: unknown
}

export interface Repo {
  name: string
  url?: string
  host?: string
  defaultBranch?: string
  language?: string
  description?: string
  visibility?: string
  raw?: unknown
}

export type CloudType =
  | 'database' | 'cache' | 'bucket' | 'secret' | 'iam' | 'queue' | 'registry'
  | 'dns' | 'network' | 'disk' | 'loadbalancer' | 'function' | 'other'

export interface CloudResource {
  type: CloudType
  name: string
  /** Stable identifier (ARN, self link, connection name…); defaults to type+name. */
  id?: string
  service?: string
  provider?: Provider
  region?: string
  /** Strings that, when found in env vars, args, configmaps or annotations, link a workload to this resource. */
  match?: string[]
  props?: Record<string, string | number>
  raw?: unknown
}

/** Normalised bundle the graph is built from. Several files merge into one. */
export interface Inventory {
  cluster: Partial<ClusterInfo>
  objects: K8sObject[]
  builds: Build[]
  repos: Repo[]
  cloud: CloudResource[]
  sources: string[]
  warnings: string[]
}
