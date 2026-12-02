import { normalizeRepo } from './ingest'
import { computeInsights } from './insights'
import {
  containersOf, digestOf, matchesSelector, parseImage, parseQuantity, podSpecOf, podStrings, registryInfo,
  shortDigest, templateAnnotations, templateLabels, type Container, type ImageRef,
} from './k8s'
import type {
  Build, ClusterInfo, CloudResource, CloudType, GEdge, GNode, Graph, Health, Inventory, K8sObject, Provider, Rel,
} from './types'

export const WORKLOAD_KINDS = ['Deployment', 'StatefulSet', 'DaemonSet', 'CronJob', 'Job', 'ReplicaSet', 'Rollout', 'Pod'] as const

export interface PipelineRun extends Build { durationMs?: number }

export interface ImageData {
  ref: ImageRef
  registryLabel: string
  publicRegistry: boolean
  digests: string[]
  workloads: string[]
  /** Exact build that produced the running image, when known. */
  build?: { pipeline: string; run: string; commit?: string; time?: string }
  /** Pipelines that push to the same repository. */
  pipelines: string[]
}

type Obj = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const k8sId = (kind: string, ns: string | undefined, name: string) => `k8s:${kind}:${ns ?? ''}/${name}`

export function buildGraph(inv: Inventory): Graph {
  const nodes = new Map<string, GNode>()
  const edges = new Map<string, GEdge>()
  const now = Date.now()

  const add = (n: GNode): GNode => {
    const ex = nodes.get(n.id)
    if (ex) return ex
    nodes.set(n.id, n)
    return n
  }
  const link = (from: string, to: string, rel: Rel) => {
    if (from === to || !nodes.has(from) || !nodes.has(to)) return
    const id = `${from}→${to}`
    if (!edges.has(id)) edges.set(id, { id, from, to, rel })
  }

  // ---------------------------------------------------------------- index
  const objs = inv.objects
  const index = new Map<string, K8sObject>()
  const byKind = new Map<string, K8sObject[]>()
  for (const o of objs) {
    index.set(k8sId(o.kind, o.metadata.namespace, o.metadata.name), o)
    const list = byKind.get(o.kind) ?? []
    list.push(o)
    byKind.set(o.kind, list)
  }
  const kind = (k: string) => byKind.get(k) ?? []
  const get = (k: string, ns: string | undefined, name: string) => index.get(k8sId(k, ns, name))

  // ---------------------------------------------------------------- cluster
  const cluster = clusterInfo(inv)

  // ---------------------------------------------------------------- compute: pools & nodes
  const poolLabel = (labels: Record<string, string> = {}) =>
    labels['cloud.google.com/gke-nodepool'] ?? labels['eks.amazonaws.com/nodegroup'] ?? labels['alpha.eksctl.io/nodegroup-name']
    ?? labels['karpenter.sh/nodepool'] ?? labels['karpenter.sh/provisioner-name'] ?? labels['kubernetes.azure.com/agentpool'] ?? labels.agentpool
  const poolNode = (name: string) => {
    const p = cluster.nodePools.find((x) => x.name === name)
    return add({
      id: `pool:${name}`, kind: 'NodePool', name, lane: 'pool', health: 'ok',
      status: p?.machineType, tags: [p?.spot ? 'spot' : '', p?.min !== undefined && p?.max !== undefined ? `${p.min}–${p.max}` : ''].filter(Boolean),
      props: [
        ['p.machineType', p?.machineType ?? ''], ['p.nodes', p?.count ?? ''], ['p.autoscaling', p?.min !== undefined ? `${p.min}–${p.max}` : ''],
        ['p.version', p?.version ?? ''], ['p.zones', p?.zones?.join(', ') ?? ''],
      ],
      raw: p, data: { nodes: [] as string[] },
    })
  }
  for (const p of cluster.nodePools) poolNode(p.name)

  const nodeCap = new Map<string, { cpu: number; mem: number; reqCpu: number; reqMem: number; pods: number }>()
  for (const n of kind('Node')) {
    const labels = n.metadata.labels ?? {}
    const ready = (n.status?.conditions ?? []).find((c: Obj) => c.type === 'Ready')
    const pressure = (n.status?.conditions ?? []).filter((c: Obj) => c.type !== 'Ready' && c.status === 'True').map((c: Obj) => c.type)
    const health: Health = ready?.status === 'True' ? (pressure.length || n.spec?.unschedulable ? 'warn' : 'ok') : 'bad'
    const it = labels['node.kubernetes.io/instance-type'] ?? labels['beta.kubernetes.io/instance-type']
    const zone = labels['topology.kubernetes.io/zone'] ?? labels['failure-domain.beta.kubernetes.io/zone']
    const cpu = parseQuantity(n.status?.allocatable?.cpu)
    const mem = parseQuantity(n.status?.allocatable?.memory)
    const id = k8sId('Node', undefined, n.metadata.name)
    nodeCap.set(id, { cpu, mem, reqCpu: 0, reqMem: 0, pods: 0 })
    add({
      id, kind: 'Node', name: n.metadata.name, lane: 'node', health,
      status: ready?.status === 'True' ? (n.spec?.unschedulable ? 'SchedulingDisabled' : 'Ready') : 'NotReady',
      tags: [it, zone].filter(Boolean) as string[],
      props: [
        ['p.instanceType', it ?? ''], ['p.zone', zone ?? ''], ['p.kubelet', n.status?.nodeInfo?.kubeletVersion ?? ''],
        ['p.os', n.status?.nodeInfo?.osImage ?? ''], ['p.runtime', n.status?.nodeInfo?.containerRuntimeVersion ?? ''],
        ['p.cpu', n.status?.allocatable?.cpu ?? ''], ['p.memory', n.status?.allocatable?.memory ?? ''],
        ['p.providerId', n.spec?.providerID ?? ''], ['p.conditions', pressure.join(', ')],
      ],
      raw: n, created: n.metadata.creationTimestamp, data: { pool: poolLabel(labels), pressure },
    })
    const pl = poolLabel(labels)
    if (pl) {
      const pn = poolNode(pl)
      ;(pn.data!.nodes as string[]).push(id)
      link(id, pn.id, 'member')
    }
  }
  for (const pn of [...nodes.values()].filter((n) => n.lane === 'pool')) {
    const members = (pn.data!.nodes as string[]).map((id) => nodes.get(id)!)
    if (members.length) {
      pn.health = members.some((m) => m.health === 'bad') ? 'bad' : members.some((m) => m.health === 'warn') ? 'warn' : 'ok'
      pn.props = pn.props.map(([k, v]) => (k === 'p.nodes' ? [k, members.length] : [k, v]))
      if (!pn.status) pn.status = members[0].tags?.[0]
    } else if (kind('Node').length) {
      pn.health = 'idle'
    }
  }

  // ---------------------------------------------------------------- workloads
  /** Follows controller owner references up to the top-level workload. */
  const topOwner = (o: K8sObject): K8sObject => {
    let cur = o
    for (let i = 0; i < 4; i++) {
      const ref = cur.metadata.ownerReferences?.find((r) => r.controller) ?? cur.metadata.ownerReferences?.[0]
      if (!ref) return cur
      let owner = get(ref.kind, cur.metadata.namespace, ref.name)
      if (!owner && (ref.kind === 'ReplicaSet' || ref.kind === 'Job')) {
        // ReplicaSets / Jobs are often not exported: strip the hash suffix and look for the parent.
        const parentKinds = ref.kind === 'ReplicaSet' ? ['Deployment', 'Rollout'] : ['CronJob']
        const base = ref.name.replace(/-[a-z0-9]+$/, '')
        for (const k of parentKinds) { owner = get(k, cur.metadata.namespace, base); if (owner) break }
        if (!owner) return cur
      }
      if (!owner) return cur
      cur = owner
    }
    return cur
  }

  const workloadObjs: K8sObject[] = []
  for (const k of WORKLOAD_KINDS) {
    for (const o of kind(k)) {
      if (k === 'Pod' || k === 'ReplicaSet' || k === 'Job') {
        const top = topOwner(o)
        if (top !== o) continue
        if (k === 'ReplicaSet' && !(o.spec?.replicas > 0)) continue
        if (k === 'Pod' && o.status?.phase === 'Succeeded' && o.metadata.ownerReferences?.length) continue
      }
      workloadObjs.push(o)
    }
  }

  const hpaFor = new Map<string, K8sObject>()
  for (const h of kind('HorizontalPodAutoscaler')) {
    const ref = h.spec?.scaleTargetRef
    if (ref) hpaFor.set(k8sId(ref.kind, h.metadata.namespace, ref.name), h)
  }

  interface WInfo { node: GNode; obj: K8sObject; spec: Obj; labels: Record<string, string>; containers: Container[] }
  const wInfo = new Map<string, WInfo>()

  for (const o of workloadObjs) {
    const ns = o.metadata.namespace
    const id = k8sId(o.kind, ns, o.metadata.name)
    const spec = podSpecOf(o) ?? {}
    const containers = containersOf(spec)
    const { health, status, desired, ready } = workloadHealth(o, kind('Job'))
    const hpa = hpaFor.get(id)
    const tags: string[] = []
    if (hpa) tags.push(`HPA ${hpa.spec?.minReplicas ?? 1}–${hpa.spec?.maxReplicas}`)
    if (o.kind === 'CronJob') tags.push(o.spec?.schedule)
    if (o.kind === 'StatefulSet' && o.spec?.volumeClaimTemplates?.length) tags.push('PVC')
    const node = add({
      id, kind: o.kind, name: o.metadata.name, namespace: ns, lane: 'workload', health, status, tags,
      props: [
        ['p.namespace', ns ?? ''], ['p.replicas', desired !== undefined ? `${ready ?? 0}/${desired}` : ''],
        ['p.strategy', o.spec?.strategy?.type ?? o.spec?.updateStrategy?.type ?? ''],
        ['p.schedule', o.spec?.schedule ?? ''], ['p.lastSchedule', o.status?.lastScheduleTime ?? ''],
        ['p.hpa', hpa ? `${hpa.spec?.minReplicas ?? 1}–${hpa.spec?.maxReplicas} · ${hpa.status?.currentReplicas ?? '?'} → ${hpa.status?.desiredReplicas ?? '?'}` : ''],
        ['p.serviceAccount', spec.serviceAccountName ?? ''],
        ['p.containers', containers.map((c) => c.name).join(', ')],
        ['p.created', o.metadata.creationTimestamp ?? ''],
      ],
      raw: o, created: o.metadata.creationTimestamp,
      data: { pods: [] as string[], desired, ready, containers, hpa: hpa?.metadata.name },
    })
    wInfo.set(id, { node, obj: o, spec, labels: templateLabels(o), containers })
  }

  // ---------------------------------------------------------------- pods
  const podsOf = new Map<string, K8sObject[]>()
  for (const p of kind('Pod')) {
    const top = topOwner(p)
    const wid = k8sId(top.kind, top.metadata.namespace, top.metadata.name)
    if (!wInfo.has(wid)) continue
    const list = podsOf.get(wid) ?? []
    list.push(p)
    podsOf.set(wid, list)
  }
  for (const [wid, pods] of podsOf) {
    const w = wInfo.get(wid)!
    for (const p of pods) {
      const ph = podHealth(p)
      const pid = k8sId('Pod', p.metadata.namespace, p.metadata.name)
      const isSelf = pid === wid
      if (!isSelf) {
        add({
          id: pid, kind: 'Pod', name: p.metadata.name, namespace: p.metadata.namespace, lane: 'pod', health: ph.health, status: ph.status,
          tags: [ph.restarts ? `↻ ${ph.restarts}` : '', p.status?.podIP ?? ''].filter(Boolean),
          props: [
            ['p.phase', p.status?.phase ?? ''], ['p.reason', ph.reason ?? ''], ['p.restarts', ph.restarts], ['p.node', p.spec?.nodeName ?? ''],
            ['p.podIP', p.status?.podIP ?? ''], ['p.qos', p.status?.qosClass ?? ''], ['p.created', p.metadata.creationTimestamp ?? ''],
          ],
          raw: p, created: p.metadata.creationTimestamp, data: { restarts: ph.restarts, reason: ph.reason, workload: wid },
        })
        link(wid, pid, 'owns')
        ;(w.node.data!.pods as string[]).push(pid)
      } else {
        w.node.data!.restarts = ph.restarts
        w.node.data!.reason = ph.reason
      }
      const nodeName = p.spec?.nodeName
      if (nodeName) {
        const nid = k8sId('Node', undefined, nodeName)
        link(isSelf ? wid : pid, nid, 'scheduled')
        const cap = nodeCap.get(nid)
        if (cap && p.status?.phase !== 'Succeeded' && p.status?.phase !== 'Failed') {
          cap.pods++
          for (const c of containersOf(p.spec)) {
            if (c.init) continue
            cap.reqCpu += parseQuantity(c.resources?.requests?.cpu)
            cap.reqMem += parseQuantity(c.resources?.requests?.memory)
          }
        }
      }
    }
    // A workload is never healthier than its worst pod.
    const podNodes = (w.node.data!.pods as string[]).map((id) => nodes.get(id)!)
    if (podNodes.some((p) => p.health === 'bad') && w.node.health === 'ok') w.node.health = 'warn'
    w.node.data!.restarts = (w.node.data!.restarts as number ?? 0) + podNodes.reduce((s, p) => s + ((p.data?.restarts as number) ?? 0), 0)
  }
  for (const [id, cap] of nodeCap) {
    const n = nodes.get(id)!
    n.data = { ...n.data, ...cap }
  }

  // ---------------------------------------------------------------- images
  const imageNodes = new Map<string, GNode>()
  for (const [wid, w] of wInfo) {
    const pods = podsOf.get(wid) ?? []
    for (const c of w.containers) {
      const ref = parseImage(c.image)
      const key = `${ref.full}:${ref.tag ?? ''}@${ref.tag ? '' : ref.digest ?? ''}`
      const id = `img:${key}`
      let n = imageNodes.get(id)
      if (!n) {
        const ri = registryInfo(ref.registry)
        const short = ref.repository.split('/').pop()!
        n = add({
          id, kind: 'Image', name: `${short}:${ref.tag ?? (ref.digest ? '@' + shortDigest(ref.digest) : 'latest')}`, lane: 'artifact', health: 'idle',
          status: ref.repository, tags: [ri.label],
          props: [['p.registry', ref.registry], ['p.repository', ref.repository], ['p.tag', ref.tag ?? ''], ['p.digest', ref.digest ?? '']],
          raw: { image: c.image },
          data: { ref, registryLabel: ri.label, publicRegistry: ri.public, digests: ref.digest ? [ref.digest] : [], workloads: [], pipelines: [] } satisfies ImageData,
        })
        imageNodes.set(id, n)
      }
      const d = n.data as unknown as ImageData
      if (!d.workloads.includes(wid)) d.workloads.push(wid)
      for (const p of pods) {
        for (const cs of [...(p.status?.containerStatuses ?? []), ...(p.status?.initContainerStatuses ?? [])] as Obj[]) {
          if (cs.name !== c.name) continue
          const dg = digestOf(cs.imageID)
          if (dg && !d.digests.includes(dg)) d.digests.push(dg)
        }
      }
      link(id, wid, 'runs')
    }
  }
  for (const n of imageNodes.values()) {
    const d = n.data as unknown as ImageData
    n.props = n.props.map(([k, v]) => (k === 'p.digest' ? [k, d.digests.join('\n')] : [k, v]))
  }

  // ---------------------------------------------------------------- repositories
  const repoNodes = new Map<string, GNode>()
  const repoNode = (raw: string | undefined): GNode | undefined => {
    if (!raw) return undefined
    const n = normalizeRepo(raw)
    let key = n.key
    if (!key) return undefined
    if (!key.includes('/')) {
      const found = [...repoNodes.keys()].find((k) => k.endsWith('/' + key))
      if (found) key = found
    }
    const id = `repo:${key}`
    const ex = repoNodes.get(id)
    if (ex) return ex
    const meta = inv.repos.find((r) => r.name === key)
    const node = add({
      id, kind: 'Repository', name: key, lane: 'source', health: 'ok',
      status: meta?.language ?? meta?.defaultBranch ?? n.host,
      tags: [meta?.visibility ?? '', hostLabel(meta?.host ?? n.host)].filter(Boolean),
      props: [['p.url', meta?.url ?? n.url ?? ''], ['p.defaultBranch', meta?.defaultBranch ?? ''], ['p.language', meta?.language ?? ''], ['p.description', meta?.description ?? ''], ['p.visibility', meta?.visibility ?? '']],
      raw: meta?.raw ?? meta, data: { url: meta?.url ?? n.url, host: meta?.host ?? n.host },
    })
    repoNodes.set(id, node)
    return node
  }
  for (const r of inv.repos) repoNode(r.url ?? r.name)

  // ---------------------------------------------------------------- pipelines
  const groups = new Map<string, PipelineRun[]>()
  for (const b of inv.builds) {
    const repoKey = b.repo ? normalizeRepo(b.repo).key : ''
    const key = `${b.system}|${b.pipeline ?? repoKey ?? 'build'}|${repoKey}`
    const list = groups.get(key) ?? []
    const dur = b.startTime && b.finishTime ? new Date(b.finishTime).getTime() - new Date(b.startTime).getTime() : undefined
    list.push({ ...b, durationMs: dur })
    groups.set(key, list)
  }
  const imagesByRepo = new Map<string, GNode[]>()
  for (const n of imageNodes.values()) {
    const full = (n.data as unknown as ImageData).ref.full
    imagesByRepo.set(full, [...(imagesByRepo.get(full) ?? []), n])
  }
  const nameCount = new Map<string, number>()
  for (const key of groups.keys()) { const n = key.split('|')[1]; nameCount.set(n, (nameCount.get(n) ?? 0) + 1) }
  for (const [key, runs] of groups) {
    runs.sort((a, b) => (b.startTime ?? '').localeCompare(a.startTime ?? ''))
    const [system, pipeline, repoKey] = key.split('|')
    const latest = runs[0]
    const finished = runs.filter((r) => r.status === 'success' || r.status === 'failure')
    const rate = finished.length ? Math.round((finished.filter((r) => r.status === 'success').length / finished.length) * 100) : undefined
    const durs = runs.map((r) => r.durationMs).filter((x): x is number => x !== undefined)
    const id = `pipe:${key}`
    const repo = repoNode(latest.repo)
    add({
      id, kind: 'Pipeline', name: (nameCount.get(pipeline)! > 1 && repoKey ? `${repoKey.split('/').pop()} · ` : '') + (pipeline || repoKey || system), lane: 'delivery', health: buildHealth(latest.status),
      status: latest.status.toUpperCase(), tags: [SYSTEM_LABEL[system as Build['system']] ?? system, latest.branch ?? ''].filter(Boolean),
      props: [
        ['p.system', SYSTEM_LABEL[system as Build['system']] ?? system], ['p.repository', repo?.name ?? latest.repo ?? ''],
        ['p.branch', latest.branch ?? ''], ['p.commit', latest.commit?.slice(0, 12) ?? ''], ['p.lastRun', latest.startTime ?? ''],
        ['p.successRate', rate !== undefined ? `${rate}%` : ''], ['p.runs', runs.length],
        ['p.avgDuration', durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length / 1000) + 's' : ''],
      ],
      raw: latest.raw ?? latest, created: runs[runs.length - 1].startTime,
      data: { system, runs, rate, repo: repo?.id },
    })
    if (repo) link(repo.id, id, 'triggers')

    // Link to the images this pipeline produces.
    const producedRepos = new Set<string>()
    for (const r of runs) for (const im of r.images ?? []) producedRepos.add(parseImage(im.name).full)
    for (const full of producedRepos) {
      for (const img of imagesByRepo.get(full) ?? []) {
        link(id, img.id, 'pushes')
        const d = img.data as unknown as ImageData
        if (!d.pipelines.includes(id)) d.pipelines.push(id)
        if (d.build) continue
        for (const r of runs) {
          const hit = (r.images ?? []).find((im) => {
            const p = parseImage(im.name)
            if (p.full !== full) return false
            return (im.digest && d.digests.includes(im.digest)) || (!!p.tag && p.tag === d.ref.tag)
          })
          if (hit) { d.build = { pipeline: id, run: r.id, commit: r.commit, time: r.finishTime ?? r.startTime }; break }
        }
      }
    }
    // Pipelines without image metadata (GitHub Actions, CodeBuild): match by commit tag or repository name.
    if (!producedRepos.size) {
      const repoShort = (repo?.name ?? latest.repo ?? '').split('/').pop()?.toLowerCase()
      for (const img of imageNodes.values()) {
        const d = img.data as unknown as ImageData
        const byCommit = runs.find((r) => r.commit && d.ref.tag && d.ref.tag.length >= 7 && r.commit.startsWith(d.ref.tag))
        const byName = repoShort && d.ref.repository.split('/').pop()!.toLowerCase() === repoShort && !d.ref.registry.startsWith('docker.io')
        if (!byCommit && !byName) continue
        link(id, img.id, 'pushes')
        if (!d.pipelines.includes(id)) d.pipelines.push(id)
        if (byCommit && !d.build) d.build = { pipeline: id, run: byCommit.id, commit: byCommit.commit, time: byCommit.finishTime ?? byCommit.startTime }
      }
    }
  }
  for (const img of imageNodes.values()) {
    const d = img.data as unknown as ImageData
    img.health = d.build ? 'ok' : d.pipelines.length ? 'ok' : 'idle'
    if (d.build) img.props.push(['p.builtBy', nodes.get(d.build.pipeline)?.name ?? ''], ['p.buildId', d.build.run], ['p.commit', d.build.commit?.slice(0, 12) ?? ''])
    // OCI source annotation on the workload → repository
    for (const wid of d.workloads) {
      const w = wInfo.get(wid)
      const src = w && (templateAnnotations(w.obj)['org.opencontainers.image.source'] ?? w.obj.metadata.annotations?.['org.opencontainers.image.source'])
      if (src && !d.pipelines.length) { const r = repoNode(src); if (r) link(r.id, img.id, 'triggers') }
    }
  }

  // ---------------------------------------------------------------- GitOps: Argo CD, Flux, Helm
  for (const a of kind('Application').filter((o) => o.apiVersion?.startsWith('argoproj.io'))) {
    const sync = a.status?.sync?.status ?? 'Unknown'
    const hs = a.status?.health?.status ?? 'Unknown'
    const health: Health = hs === 'Healthy' ? (sync === 'Synced' ? 'ok' : 'warn') : hs === 'Progressing' ? 'progress' : hs === 'Degraded' || hs === 'Missing' ? 'bad' : 'idle'
    const sources: Obj[] = a.spec?.sources ?? (a.spec?.source ? [a.spec.source] : [])
    const id = k8sId('Application', a.metadata.namespace, a.metadata.name)
    add({
      id, kind: 'Argo CD', name: a.metadata.name, namespace: a.spec?.destination?.namespace, lane: 'delivery', health, status: `${sync} · ${hs}`,
      tags: ['Argo CD', a.spec?.project && a.spec.project !== 'default' ? a.spec.project : ''].filter(Boolean),
      props: [
        ['p.sync', sync], ['p.health', hs], ['p.repository', sources.map((s) => s.repoURL).join('\n')], ['p.path', sources.map((s) => s.path ?? s.chart ?? '').join('\n')],
        ['p.revision', a.status?.sync?.revision?.slice?.(0, 12) ?? sources.map((s) => s.targetRevision ?? '').join(', ')],
        ['p.destination', `${a.spec?.destination?.server ?? a.spec?.destination?.name ?? ''} / ${a.spec?.destination?.namespace ?? ''}`],
      ],
      raw: a, created: a.metadata.creationTimestamp, data: { sync, appHealth: hs },
    })
    for (const s of sources) { const r = repoNode(s.repoURL); if (r) link(r.id, id, 'syncs') }
    const targets = new Set<string>()
    for (const r of (a.status?.resources ?? []) as Obj[]) targets.add(k8sId(r.kind, r.namespace, r.name))
    for (const [wid, w] of wInfo) {
      const md = w.obj.metadata
      if (md.labels?.['argocd.argoproj.io/instance'] === a.metadata.name || md.annotations?.['argocd.argoproj.io/tracking-id']?.startsWith(`${a.metadata.name}:`)) targets.add(wid)
    }
    for (const t of targets) if (wInfo.has(t)) link(id, t, 'deploys')
  }

  const gitRepos = new Map<string, string>()
  for (const g of [...kind('GitRepository'), ...kind('OCIRepository'), ...kind('HelmRepository')]) gitRepos.set(`${g.kind}/${g.metadata.namespace}/${g.metadata.name}`, g.spec?.url)
  for (const f of [...kind('Kustomization'), ...kind('HelmRelease')].filter((o) => o.apiVersion?.includes('fluxcd.io'))) {
    const ready = (f.status?.conditions ?? []).find((c: Obj) => c.type === 'Ready')
    const health: Health = ready?.status === 'True' ? 'ok' : ready?.status === 'False' ? 'bad' : 'progress'
    const id = k8sId(f.kind, f.metadata.namespace, f.metadata.name)
    const ref = f.kind === 'Kustomization' ? f.spec?.sourceRef : f.spec?.chart?.spec?.sourceRef
    const url = ref ? gitRepos.get(`${ref.kind}/${ref.namespace ?? f.metadata.namespace}/${ref.name}`) : undefined
    add({
      id, kind: 'Flux', name: f.metadata.name, namespace: f.spec?.targetNamespace ?? f.metadata.namespace, lane: 'delivery', health,
      status: ready?.reason ?? 'Unknown', tags: ['Flux', f.kind],
      props: [['p.kind', f.kind], ['p.repository', url ?? ''], ['p.path', f.spec?.path ?? f.spec?.chart?.spec?.chart ?? ''], ['p.revision', f.status?.lastAppliedRevision ?? ''], ['p.interval', f.spec?.interval ?? '']],
      raw: f, created: f.metadata.creationTimestamp,
    })
    if (url && !url.startsWith('oci://') && f.kind === 'Kustomization') { const r = repoNode(url); if (r) link(r.id, id, 'syncs') }
    const label = f.kind === 'Kustomization' ? 'kustomize.toolkit.fluxcd.io/name' : 'helm.toolkit.fluxcd.io/name'
    for (const [wid, w] of wInfo) if (w.obj.metadata.labels?.[label] === f.metadata.name) link(id, wid, 'deploys')
  }

  for (const [wid, w] of wInfo) {
    const ann = w.obj.metadata.annotations ?? {}
    const rel = ann['meta.helm.sh/release-name']
    if (!rel) continue
    const rns = ann['meta.helm.sh/release-namespace'] ?? w.obj.metadata.namespace
    if (w.obj.metadata.labels?.['helm.toolkit.fluxcd.io/name']) continue
    const chart = w.obj.metadata.labels?.['helm.sh/chart']
    const id = `helm:${rns}/${rel}`
    add({
      id, kind: 'Helm', name: rel, namespace: rns, lane: 'delivery', health: 'ok', status: chart, tags: ['Helm'],
      props: [['p.chart', chart ?? ''], ['p.namespace', rns ?? ''], ['p.appVersion', w.obj.metadata.labels?.['app.kubernetes.io/version'] ?? '']], raw: { release: rel, namespace: rns, chart },
    })
    link(id, wid, 'deploys')
  }

  // ---------------------------------------------------------------- config, identity, storage
  const hasKind = (k: string) => kind(k).length > 0
  const refNode = (k: 'ConfigMap' | 'Secret' | 'PersistentVolumeClaim', ns: string | undefined, name: string): GNode => {
    const id = k8sId(k, ns, name)
    const o = get(k, ns, name)
    if (nodes.has(id)) return nodes.get(id)!
    let health: Health = 'ok'
    let status: string | undefined
    const props: [string, string | number][] = [['p.namespace', ns ?? '']]
    const tags: string[] = []
    if (!o) {
      health = hasKind(k) ? 'bad' : 'idle'
      status = hasKind(k) ? 'missing' : undefined
    } else if (k === 'ConfigMap') {
      const keys = Object.keys(o.data ?? {}).concat(Object.keys((o.binaryData as Obj) ?? {}))
      status = `${keys.length} keys`
      props.push(['p.keys', keys.join(', ')])
    } else if (k === 'Secret') {
      const keys = (o.keys as string[]) ?? []
      status = o.type ? String(o.type).replace(/^kubernetes\.io\//, '') : 'Opaque'
      props.push(['p.type', String(o.type ?? 'Opaque')], ['p.keys', keys.join(', ')])
    } else {
      const phase = o.status?.phase ?? 'Unknown'
      health = phase === 'Bound' ? 'ok' : phase === 'Pending' ? 'warn' : 'bad'
      status = `${phase} · ${o.status?.capacity?.storage ?? o.spec?.resources?.requests?.storage ?? ''}`
      tags.push(o.spec?.storageClassName ?? '')
      props.push(['p.phase', phase], ['p.capacity', o.status?.capacity?.storage ?? o.spec?.resources?.requests?.storage ?? ''], ['p.storageClass', o.spec?.storageClassName ?? ''], ['p.accessModes', (o.spec?.accessModes ?? []).join(', ')], ['p.volume', o.spec?.volumeName ?? ''])
    }
    return add({ id, kind: k, name, namespace: ns, lane: 'config', health, status, tags: tags.filter(Boolean), props, raw: o, created: o?.metadata.creationTimestamp, data: { missing: !o && hasKind(k) } })
  }

  const saNode = (ns: string | undefined, name: string): GNode => {
    const id = k8sId('ServiceAccount', ns, name)
    if (nodes.has(id)) return nodes.get(id)!
    const o = get('ServiceAccount', ns, name)
    const ann = o?.metadata.annotations ?? {}
    const gsa = ann['iam.gke.io/gcp-service-account']
    const role = ann['eks.amazonaws.com/role-arn']
    const azId = ann['azure.workload.identity/client-id']
    const n = add({
      id, kind: 'ServiceAccount', name, namespace: ns, lane: 'identity', health: o || !hasKind('ServiceAccount') ? 'ok' : 'bad',
      status: gsa || role || azId ? 'Workload Identity' : undefined,
      tags: [gsa ? 'GCP SA' : role ? 'IRSA' : azId ? 'Entra ID' : ''].filter(Boolean),
      props: [['p.namespace', ns ?? ''], ['p.cloudIdentity', gsa ?? role ?? azId ?? ''], ['p.automount', String(o?.automountServiceAccountToken ?? '')]],
      raw: o, created: o?.metadata.creationTimestamp, data: { cloudIdentity: gsa ?? role ?? azId },
    })
    const ident = gsa ?? role ?? azId
    if (ident) {
      const c = cloudFor(ident) ?? cloudNode({
        type: 'iam', provider: gsa ? 'gke' : role ? 'eks' : 'aks', service: gsa ? 'IAM' : role ? 'IAM role' : 'Managed identity',
        name: gsa ? gsa.split('@')[0] : role ? role.split('/').pop()! : azId!, id: gsa ? `gsa:${gsa}` : role ? `role:${role}` : `mi:${azId}`, match: [ident],
        props: { identity: ident },
      })
      link(id, c.id, 'impersonates')
    }
    return n
  }

  // Cloud resources: declared ones first, synthetic ones discovered from strings later.
  const cloudNodes = new Map<string, GNode>()
  const needles: { needle: string; id: string }[] = []
  function cloudNode(c: CloudResource): GNode {
    const id = `cloud:${c.id ?? `${c.type}:${c.name}`}`
    const ex = cloudNodes.get(id)
    if (ex) return ex
    const n = add({
      id, kind: c.service ?? c.type, name: c.name, lane: 'cloud', health: 'ok', status: c.region ?? c.service,
      tags: [c.service ?? '', c.region ?? ''].filter(Boolean),
      props: [['p.service', c.service ?? ''], ['p.type', c.type], ['p.region', c.region ?? ''], ...Object.entries(c.props ?? {}).map(([k, v]) => [`p.${k}`, v] as [string, string | number])],
      raw: c.raw ?? c, data: { cloudType: c.type, declared: !!c.raw, match: c.match ?? [] },
    })
    cloudNodes.set(id, n)
    for (const m of c.match ?? []) if (m.length >= 4) needles.push({ needle: m, id })
    needles.sort((a, b) => b.needle.length - a.needle.length)
    return n
  }
  function cloudFor(s: string): GNode | undefined {
    const hit = needles.find((x) => s.includes(x.needle))
    return hit ? nodes.get(hit.id) : undefined
  }
  for (const c of inv.cloud) if (c.type !== 'registry' && c.type !== 'dns') cloudNode(c)

  const scanStrings = (from: string, strings: string[]) => {
    for (const s of strings) {
      if (typeof s !== 'string' || s.length < 4) continue
      const hits = new Set<string>()
      for (const { needle, id } of needles) if (s.includes(needle)) hits.add(id)
      for (const c of discoverCloud(s, cluster.provider)) {
        const needle = c.match![0]
        const near = needles.find((x) => x.needle.includes(needle) || needle.includes(x.needle))
        const ex = near ? nodes.get(near.id) : undefined
        hits.add(ex ? ex.id : cloudNode(c).id)
      }
      for (const id of hits) link(from, id, 'references')
    }
  }

  // External Secrets Operator: k8s Secret ← cloud secret
  const esoTargets = new Map<string, Obj>()
  for (const es of kind('ExternalSecret')) esoTargets.set(k8sId('Secret', es.metadata.namespace, es.spec?.target?.name ?? es.metadata.name), es)
  const stores = new Map<string, Obj>()
  for (const s of [...kind('SecretStore'), ...kind('ClusterSecretStore')]) stores.set(s.metadata.name, s)

  for (const [wid, w] of wInfo) {
    const ns = w.obj.metadata.namespace
    const spec = w.spec
    const cms = new Set<string>()
    const secrets = new Set<string>()
    const pvcs = new Set<string>()
    for (const v of (spec.volumes ?? []) as Obj[]) {
      if (v.configMap?.name && !v.configMap.optional) cms.add(v.configMap.name)
      if (v.secret?.secretName && !v.secret.optional) secrets.add(v.secret.secretName)
      if (v.persistentVolumeClaim?.claimName) pvcs.add(v.persistentVolumeClaim.claimName)
      for (const s of (v.projected?.sources ?? []) as Obj[]) {
        if (s.configMap?.name && !s.configMap.optional) cms.add(s.configMap.name)
        if (s.secret?.name && !s.secret.optional) secrets.add(s.secret.name)
      }
    }
    for (const c of w.containers) {
      for (const e of c.env ?? []) {
        const cm = e.valueFrom?.configMapKeyRef
        const sk = e.valueFrom?.secretKeyRef
        if (cm?.name && !cm.optional) cms.add(cm.name)
        if (sk?.name && !sk.optional) secrets.add(sk.name)
      }
      for (const e of (c.envFrom ?? []) as Obj[]) {
        if (e.configMapRef?.name && !e.configMapRef.optional) cms.add(e.configMapRef.name)
        if (e.secretRef?.name && !e.secretRef.optional) secrets.add(e.secretRef.name)
      }
    }
    for (const s of (spec.imagePullSecrets ?? []) as Obj[]) if (s.name) secrets.add(s.name)
    if (w.obj.kind === 'StatefulSet') {
      for (const t of (w.obj.spec?.volumeClaimTemplates ?? []) as Obj[]) {
        const prefix = `${t.metadata?.name}-${w.obj.metadata.name}-`
        for (const p of kind('PersistentVolumeClaim')) if (p.metadata.namespace === ns && p.metadata.name.startsWith(prefix)) pvcs.add(p.metadata.name)
      }
    }
    for (const n of cms) link(wid, refNode('ConfigMap', ns, n).id, 'mounts')
    for (const n of secrets) link(wid, refNode('Secret', ns, n).id, 'mounts')
    for (const n of pvcs) link(wid, refNode('PersistentVolumeClaim', ns, n).id, 'mounts')

    const sa = spec.serviceAccountName ?? spec.serviceAccount
    if (sa && sa !== 'default') link(wid, saNode(ns, sa).id, 'runs-as')
    else {
      const def = get('ServiceAccount', ns, 'default')
      const ann = def?.metadata.annotations ?? {}
      if (ann['iam.gke.io/gcp-service-account'] || ann['eks.amazonaws.com/role-arn'] || ann['azure.workload.identity/client-id']) link(wid, saNode(ns, 'default').id, 'runs-as')
    }
    scanStrings(wid, podStrings(spec, templateAnnotations(w.obj)))
  }
  // ConfigMaps that point at cloud resources (connection strings, bucket names…)
  for (const n of [...nodes.values()].filter((x) => x.kind === 'ConfigMap' && x.raw)) {
    scanStrings(n.id, Object.values(((n.raw as K8sObject).data as Record<string, string>) ?? {}))
  }
  // Secrets synced from a cloud secret manager
  for (const [sid, es] of esoTargets) {
    const store = stores.get(es.spec?.secretStoreRef?.name)
    const prov = store?.spec?.provider ?? {}
    const service = prov.gcpsm ? 'Secret Manager' : prov.aws ? 'Secrets Manager' : prov.azurekv ? 'Key Vault' : prov.vault ? 'Vault' : 'External secret'
    const provider: Provider = prov.gcpsm ? 'gke' : prov.aws ? 'eks' : prov.azurekv ? 'aks' : 'k8s'
    const ns = es.metadata.namespace
    const secretNode = nodes.get(sid) ?? refNode('Secret', ns, sid.split('/').pop()!)
    secretNode.tags = [...(secretNode.tags ?? []), 'ExternalSecret']
    const keys = new Set<string>()
    for (const d of (es.spec?.data ?? []) as Obj[]) if (d.remoteRef?.key) keys.add(d.remoteRef.key)
    for (const d of (es.spec?.dataFrom ?? []) as Obj[]) if (d.extract?.key) keys.add(d.extract.key)
    for (const key of keys) {
      const c = cloudFor(key) ?? cloudNode({ type: 'secret', name: key.split('/').pop()!, service, provider, id: `${service}:${key}`, match: [key] })
      link(sid, c.id, 'synced-from')
    }
  }
  // PVC → cloud disk
  for (const n of [...nodes.values()].filter((x) => x.kind === 'PersistentVolumeClaim' && x.raw)) {
    const pvc = n.raw as K8sObject
    const pv = pvc.spec?.volumeName ? get('PersistentVolume', undefined, pvc.spec.volumeName) : undefined
    if (!pv) continue
    const handle: string | undefined = pv.spec?.csi?.volumeHandle ?? pv.spec?.gcePersistentDisk?.pdName ?? pv.spec?.awsElasticBlockStore?.volumeID ?? pv.spec?.azureDisk?.diskURI
    if (!handle) continue
    const driver: string = pv.spec?.csi?.driver ?? ''
    const service = driver.includes('gke') || pv.spec?.gcePersistentDisk ? 'Persistent Disk' : driver.includes('ebs') || pv.spec?.awsElasticBlockStore ? 'EBS' : driver.includes('efs') ? 'EFS' : driver.includes('disk.csi.azure') || pv.spec?.azureDisk ? 'Azure Disk' : driver.includes('file') ? 'Filestore' : 'Volume'
    const c = cloudNode({ type: 'disk', name: handle.split('/').pop()!, service, id: `disk:${handle}`, props: { capacity: pv.spec?.capacity?.storage ?? '', driver, handle }, match: [] })
    link(n.id, c.id, 'backed-by')
  }

  // ---------------------------------------------------------------- services & traffic
  const svcSelects = new Map<string, string[]>()
  for (const s of kind('Service')) {
    const ns = s.metadata.namespace
    const id = k8sId('Service', ns, s.metadata.name)
    const sel = s.spec?.selector as Record<string, string> | undefined
    const matched: string[] = []
    let readyPods = 0
    if (sel && Object.keys(sel).length) {
      for (const [wid, w] of wInfo) {
        if (w.obj.metadata.namespace !== ns || !matchesSelector(w.labels, sel)) continue
        matched.push(wid)
        for (const p of podsOf.get(wid) ?? []) if (matchesSelector(p.metadata.labels ?? {}, sel) && podHealth(p).health === 'ok') readyPods++
      }
    }
    const type = s.spec?.type ?? 'ClusterIP'
    if (s.metadata.name === 'kubernetes' && ns === 'default') continue
    const ports = ((s.spec?.ports ?? []) as Obj[]).map((p) => `${p.port}${p.nodePort ? ':' + p.nodePort : ''}/${p.protocol ?? 'TCP'}`).join(', ')
    const noEndpoints = !!sel && Object.keys(sel).length > 0 && (matched.length === 0 || (readyPods === 0 && matched.some((w) => (podsOf.get(w)?.length ?? 0) > 0)))
    add({
      id, kind: 'Service', name: s.metadata.name, namespace: ns, lane: 'network',
      health: type === 'ExternalName' ? 'ok' : noEndpoints ? 'warn' : sel ? 'ok' : 'idle',
      status: `${type} · ${ports}`, tags: [type !== 'ClusterIP' ? type : '', s.spec?.clusterIP === 'None' ? 'headless' : ''].filter(Boolean),
      props: [
        ['p.type', type], ['p.clusterIP', s.spec?.clusterIP ?? ''], ['p.ports', ports], ['p.selector', sel ? Object.entries(sel).map(([k, v]) => `${k}=${v}`).join(', ') : ''],
        ['p.endpoints', readyPods], ['p.externalName', s.spec?.externalName ?? ''],
        ['p.loadBalancer', ((s.status?.loadBalancer?.ingress ?? []) as Obj[]).map((i) => i.ip ?? i.hostname).join(', ')],
      ],
      raw: s, created: s.metadata.creationTimestamp, data: { readyPods, matched, noEndpoints, selector: sel },
    })
    svcSelects.set(id, matched)
    for (const w of matched) link(id, w, 'selects')
    if (type === 'LoadBalancer') {
      const lbs = (s.status?.loadBalancer?.ingress ?? []) as Obj[]
      const internal = isInternalLB(s.metadata.annotations ?? {})
      if (!lbs.length) {
        const lb = lbNode(`pending:${id}`, '<pending>', 'warn', internal, s)
        link(lb.id, id, 'exposes')
      }
      for (const i of lbs) link(lbNode(i.ip ?? i.hostname, i.ip ?? i.hostname, 'ok', internal, s).id, id, 'exposes')
    }
  }

  function lbNode(key: string, address: string, health: Health, internal: boolean, owner: K8sObject): GNode {
    return add({
      id: `lb:${key}`, kind: 'LoadBalancer', name: address, lane: 'entry', health,
      status: internal ? 'internal' : 'external', tags: [internal ? 'internal' : 'public'],
      props: [['p.address', address], ['p.scope', internal ? 'internal' : 'external'], ['p.owner', `${owner.kind} ${owner.metadata.namespace}/${owner.metadata.name}`]],
      raw: owner.status?.loadBalancer ?? owner.status, data: { internal, address },
    })
  }
  const hostNode = (h: string): GNode => add({
    id: `host:${h}`, kind: 'Host', name: h, lane: 'entry', health: 'ok', status: h.startsWith('*.') ? 'wildcard' : 'DNS',
    tags: [], props: [['p.hostname', h]], raw: { host: h }, data: { tls: false },
  })

  const svcRef = (ns: string | undefined, name: string | undefined, from: string, missing: string[]) => {
    if (!name) return
    const sid = k8sId('Service', ns, name)
    if (nodes.has(sid)) link(from, sid, 'routes')
    else if (hasKind('Service')) missing.push(name)
  }

  for (const ing of kind('Ingress')) {
    const ns = ing.metadata.namespace
    const id = k8sId('Ingress', ns, ing.metadata.name)
    const ann = ing.metadata.annotations ?? {}
    const cls = ing.spec?.ingressClassName ?? ann['kubernetes.io/ingress.class'] ?? ''
    const tlsHosts = new Set<string>(((ing.spec?.tls ?? []) as Obj[]).flatMap((t) => t.hosts ?? []))
    const hosts = [...new Set(((ing.spec?.rules ?? []) as Obj[]).map((r) => r.host).filter(Boolean))] as string[]
    const paths = ((ing.spec?.rules ?? []) as Obj[]).flatMap((r) => ((r.http?.paths ?? []) as Obj[]).map((p) => `${r.host ?? '*'}${p.path ?? '/'} → ${p.backend?.service?.name ?? p.backend?.serviceName ?? p.backend?.resource?.name ?? '?'}`))
    const node = add({
      id, kind: 'Ingress', name: ing.metadata.name, namespace: ns, lane: 'edge', health: 'ok',
      status: hosts[0] ? `${hosts[0]}${hosts.length > 1 ? ` +${hosts.length - 1}` : ''}` : '*',
      tags: [cls, tlsHosts.size ? 'TLS' : ''].filter(Boolean),
      props: [['p.class', cls], ['p.hosts', hosts.join('\n')], ['p.rules', paths.join('\n')], ['p.tls', [...tlsHosts].join(', ')], ['p.address', ((ing.status?.loadBalancer?.ingress ?? []) as Obj[]).map((i) => i.ip ?? i.hostname).join(', ')]],
      raw: ing, created: ing.metadata.creationTimestamp, data: { missing: [] as string[] },
    })
    const missing = node.data!.missing as string[]
    const def = ing.spec?.defaultBackend ?? ing.spec?.backend
    svcRef(ns, def?.service?.name ?? def?.serviceName, id, missing)
    for (const r of (ing.spec?.rules ?? []) as Obj[]) for (const p of (r.http?.paths ?? []) as Obj[]) svcRef(ns, p.backend?.service?.name ?? p.backend?.serviceName, id, missing)
    if (missing.length) node.health = 'bad'
    for (const h of hosts) { const hn = hostNode(h); if (tlsHosts.has(h)) hn.data!.tls = true; link(hn.id, id, 'exposes') }
    const internal = isInternalLB(ann) || cls.includes('internal')
    for (const i of (ing.status?.loadBalancer?.ingress ?? []) as Obj[]) link(lbNode(i.ip ?? i.hostname, i.ip ?? i.hostname, 'ok', internal, ing).id, id, 'exposes')
  }

  for (const g of kind('Gateway').filter((o) => o.apiVersion?.includes('gateway.networking.k8s.io'))) {
    const ns = g.metadata.namespace
    const id = k8sId('Gateway', ns, g.metadata.name)
    const addrs = ((g.status?.addresses ?? []) as Obj[]).map((a) => a.value)
    const programmed = ((g.status?.conditions ?? []) as Obj[]).find((c) => c.type === 'Programmed' || c.type === 'Ready')
    const listeners = ((g.spec?.listeners ?? []) as Obj[]).map((l) => `${l.name}: ${l.protocol}/${l.port}${l.hostname ? ' ' + l.hostname : ''}`)
    add({
      id, kind: 'Gateway', name: g.metadata.name, namespace: ns, lane: 'entry',
      health: programmed?.status === 'True' ? 'ok' : programmed ? 'warn' : 'idle', status: addrs[0] ?? g.spec?.gatewayClassName,
      tags: [g.spec?.gatewayClassName ?? ''].filter(Boolean),
      props: [['p.class', g.spec?.gatewayClassName ?? ''], ['p.address', addrs.join(', ')], ['p.listeners', listeners.join('\n')]],
      raw: g, created: g.metadata.creationTimestamp, data: { address: addrs[0], internal: (g.spec?.gatewayClassName ?? '').includes('internal') },
    })
  }
  for (const r of [...kind('HTTPRoute'), ...kind('GRPCRoute'), ...kind('TLSRoute')].filter((o) => o.apiVersion?.includes('gateway.networking.k8s.io'))) {
    const ns = r.metadata.namespace
    const id = k8sId(r.kind, ns, r.metadata.name)
    const hosts = (r.spec?.hostnames ?? []) as string[]
    const parents = (r.spec?.parentRefs ?? []) as Obj[]
    const node = add({
      id, kind: r.kind, name: r.metadata.name, namespace: ns, lane: 'edge', health: 'ok',
      status: hosts[0] ?? parents.map((p) => p.name).join(', '), tags: parents.map((p) => p.name),
      props: [['p.hosts', hosts.join('\n')], ['p.parents', parents.map((p) => `${p.namespace ?? ns}/${p.name}`).join(', ')],
        ['p.rules', ((r.spec?.rules ?? []) as Obj[]).map((ru) => `${((ru.matches ?? []) as Obj[]).map((m) => m.path?.value ?? '/').join(', ') || '/'} → ${((ru.backendRefs ?? []) as Obj[]).map((b) => b.name).join(', ')}`).join('\n')]],
      raw: r, created: r.metadata.creationTimestamp, data: { missing: [] as string[] },
    })
    for (const p of parents) link(k8sId('Gateway', p.namespace ?? ns, p.name), id, 'attaches')
    for (const ru of (r.spec?.rules ?? []) as Obj[]) for (const b of (ru.backendRefs ?? []) as Obj[]) if (!b.kind || b.kind === 'Service') svcRef(b.namespace ?? ns, b.name, id, node.data!.missing as string[])
    if ((node.data!.missing as string[]).length) node.health = 'bad'
    const httpsParent = parents.some((p) => ((get('Gateway', p.namespace ?? ns, p.name)?.spec?.listeners ?? []) as Obj[]).some((l) => l.protocol === 'HTTPS' || l.protocol === 'TLS'))
    for (const h of hosts) { const hn = hostNode(h); if (httpsParent) hn.data!.tls = true; link(hn.id, id, 'exposes') }
  }

  // ---------------------------------------------------------------- finish
  const edgeList = [...edges.values()]
  const out = new Map<string, GEdge[]>()
  const inn = new Map<string, GEdge[]>()
  for (const e of edgeList) {
    out.set(e.from, [...(out.get(e.from) ?? []), e])
    inn.set(e.to, [...(inn.get(e.to) ?? []), e])
  }
  for (const n of nodes.values()) if (n.kind === 'Host' && n.data?.tls) n.tags!.push('TLS')
  const nodeList = [...nodes.values()]
  const namespaces = [...new Set(nodeList.map((n) => n.namespace).filter((x): x is string => !!x))].sort()
  const graph: Graph = { cluster, nodes: nodeList, edges: edgeList, byId: nodes, out, in: inn, namespaces, insights: [], sources: inv.sources }
  graph.insights = computeInsights(graph, now)
  return graph
}

// ------------------------------------------------------------------ helpers

export const SYSTEM_LABEL: Record<Build['system'], string> = {
  cloudbuild: 'Cloud Build', 'github-actions': 'GitHub Actions', codebuild: 'CodeBuild', 'azure-pipelines': 'Azure Pipelines', 'gitlab-ci': 'GitLab CI', other: 'CI',
}

function hostLabel(h?: string) {
  if (!h) return ''
  if (h.includes('github')) return 'GitHub'
  if (h.includes('gitlab')) return 'GitLab'
  if (h.includes('dev.azure') || h.includes('visualstudio')) return 'Azure Repos'
  if (h.includes('bitbucket')) return 'Bitbucket'
  if (h.includes('source.developers.google') || h.includes('codecommit')) return h.includes('google') ? 'Cloud Source' : 'CodeCommit'
  return h
}

function buildHealth(s: Build['status']): Health {
  return s === 'success' ? 'ok' : s === 'failure' ? 'bad' : s === 'running' || s === 'queued' ? 'progress' : 'idle'
}

function isInternalLB(ann: Record<string, string>) {
  return ann['networking.gke.io/load-balancer-type'] === 'Internal' || ann['cloud.google.com/load-balancer-type'] === 'Internal'
    || ann['service.beta.kubernetes.io/aws-load-balancer-internal'] === 'true' || ann['service.beta.kubernetes.io/aws-load-balancer-scheme'] === 'internal'
    || ann['alb.ingress.kubernetes.io/scheme'] === 'internal' || ann['service.beta.kubernetes.io/azure-load-balancer-internal'] === 'true'
}

export function podHealth(p: K8sObject): { health: Health; status: string; reason?: string; restarts: number } {
  const phase: string = p.status?.phase ?? 'Unknown'
  const statuses = [...(p.status?.initContainerStatuses ?? []), ...(p.status?.containerStatuses ?? [])] as Obj[]
  const restarts = statuses.reduce((s, c) => s + (c.restartCount ?? 0), 0)
  const waiting = statuses.map((c) => c.state?.waiting?.reason).find((r) => r && r !== 'PodInitializing' && r !== 'ContainerCreating')
  const terminated = statuses.map((c) => c.state?.terminated?.reason).find((r) => r && r !== 'Completed')
  if (p.metadata.deletionTimestamp) return { health: 'progress', status: 'Terminating', restarts }
  if (waiting) return { health: /BackOff|Err|Invalid|CreateContainerConfigError/.test(waiting) ? 'bad' : 'warn', status: waiting, reason: waiting, restarts }
  if (phase === 'Failed') return { health: 'bad', status: p.status?.reason ?? 'Failed', reason: p.status?.reason ?? terminated, restarts }
  if (phase === 'Succeeded') return { health: 'idle', status: 'Completed', restarts }
  if (phase === 'Pending') {
    const unsched = ((p.status?.conditions ?? []) as Obj[]).find((c) => c.type === 'PodScheduled' && c.status === 'False')
    return { health: 'warn', status: unsched?.reason ?? 'Pending', reason: unsched?.reason ?? 'Pending', restarts }
  }
  const ready = ((p.status?.containerStatuses ?? []) as Obj[]).every((c) => c.ready !== false)
  if (phase === 'Running' && !ready) return { health: 'warn', status: 'NotReady', reason: terminated ?? 'NotReady', restarts }
  return { health: phase === 'Running' ? 'ok' : 'idle', status: phase, restarts }
}

function workloadHealth(o: K8sObject, jobs: K8sObject[]): { health: Health; status: string; desired?: number; ready?: number } {
  switch (o.kind) {
    case 'Deployment': case 'StatefulSet': case 'ReplicaSet': case 'Rollout': {
      const desired = o.spec?.replicas ?? 1
      const ready = o.status?.readyReplicas ?? 0
      const updating = (o.status?.updatedReplicas ?? desired) < desired
      const health: Health = desired === 0 ? 'idle' : ready >= desired ? (updating ? 'progress' : 'ok') : ready === 0 ? 'bad' : 'warn'
      return { health, status: `${ready}/${desired}`, desired, ready }
    }
    case 'DaemonSet': {
      const desired = o.status?.desiredNumberScheduled ?? 0
      const ready = o.status?.numberReady ?? 0
      return { health: desired === 0 ? 'idle' : ready >= desired ? 'ok' : ready === 0 ? 'bad' : 'warn', status: `${ready}/${desired}`, desired, ready }
    }
    case 'CronJob': {
      const owned = jobs.filter((j) => j.metadata.namespace === o.metadata.namespace && j.metadata.ownerReferences?.some((r) => r.kind === 'CronJob' && r.name === o.metadata.name))
        .sort((a, b) => (b.metadata.creationTimestamp ?? '').localeCompare(a.metadata.creationTimestamp ?? ''))
      const lastJob = owned[0]
      const failed = lastJob && (lastJob.status?.failed ?? 0) > 0 && !(lastJob.status?.succeeded > 0)
      if (o.spec?.suspend) return { health: 'idle', status: 'suspended' }
      if (o.status?.active?.length) return { health: 'progress', status: 'running' }
      return { health: failed ? 'bad' : 'ok', status: failed ? 'last run failed' : o.status?.lastSuccessfulTime ? 'ok' : 'scheduled' }
    }
    case 'Job': {
      if ((o.status?.succeeded ?? 0) > 0) return { health: 'idle', status: 'Complete' }
      if ((o.status?.failed ?? 0) > 0) return { health: 'bad', status: 'Failed' }
      return { health: 'progress', status: 'Running' }
    }
    default: {
      const h = podHealth(o)
      return { health: h.health, status: h.status }
    }
  }
}

function clusterInfo(inv: Inventory): ClusterInfo {
  const c = inv.cluster
  const nodes = inv.objects.filter((o) => o.kind === 'Node')
  const pid: string = nodes[0]?.spec?.providerID ?? ''
  const labels = nodes[0]?.metadata.labels ?? {}
  let provider: Provider = c.provider ?? (pid.startsWith('gce://') ? 'gke' : pid.startsWith('aws://') ? 'eks' : pid.startsWith('azure://') ? 'aks' : 'k8s')
  if (provider === 'k8s' && !nodes.length) {
    const imgs = inv.objects.flatMap((o) => containersOf(podSpecOf(o)).map((x) => parseImage(x.image).registry))
    if (imgs.some((r) => r.endsWith('-docker.pkg.dev') || r.endsWith('gcr.io'))) provider = 'gke'
    else if (imgs.some((r) => r.includes('.dkr.ecr.'))) provider = 'eks'
    else if (imgs.some((r) => r.endsWith('.azurecr.io'))) provider = 'aks'
  }
  const project = c.project ?? (pid.startsWith('gce://') ? pid.split('/')[2] : undefined)
  return {
    name: c.name ?? labels['alpha.eksctl.io/cluster-name'] ?? labels['kubernetes.azure.com/cluster'] ?? labels['minikube.k8s.io/name']
      ?? (labels['node-role.kubernetes.io/control-plane'] !== undefined && nodes.length === 1 ? nodes[0].metadata.name : 'cluster'),
    provider,
    region: c.region ?? labels['topology.kubernetes.io/region'],
    version: c.version ?? nodes[0]?.status?.nodeInfo?.kubeletVersion,
    project, network: c.network, endpoint: c.endpoint,
    nodePools: c.nodePools ?? [],
    generatedAt: c.generatedAt,
  }
}

/** Cloud resources recognisable from a connection string alone. */
export function discoverCloud(s: string, provider: Provider): CloudResource[] {
  const out: CloudResource[] = []
  const push = (type: CloudType, service: string, name: string, needle: string, p: Provider) =>
    out.push({ type, service, name, provider: p, id: `${service}:${needle}`, match: [needle] })
  let m: RegExpMatchArray | null
  for (m of s.matchAll(/\b([a-z][a-z0-9-]{4,28}[a-z0-9]):([a-z]+-[a-z]+\d+):([a-z][a-z0-9-]{0,80})\b/g)) push('database', 'Cloud SQL', m[3], m[0], 'gke')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.(?:cluster-(?:ro-)?)?[a-z0-9]+\.[a-z0-9-]+\.rds\.amazonaws\.com\b/g)) push('database', 'RDS', m[1], m[0], 'eks')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.(postgres|mysql)\.database\.azure\.com\b/g)) push('database', m[2] === 'postgres' ? 'Azure Database for PostgreSQL' : 'Azure Database for MySQL', m[1], m[0], 'aks')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.database\.windows\.net\b/g)) push('database', 'Azure SQL', m[1], m[0], 'aks')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.redis\.cache\.windows\.net\b/g)) push('cache', 'Azure Cache for Redis', m[1], m[0], 'aks')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.servicebus\.windows\.net\b/g)) push('queue', 'Service Bus', m[1], m[0], 'aks')
  for (m of s.matchAll(/\b([a-z0-9-]+)\.vault\.azure\.net\b/g)) push('secret', 'Key Vault', m[1], m[0], 'aks')
  for (m of s.matchAll(/\b([a-z0-9]+)\.blob\.core\.windows\.net\b/g)) push('bucket', 'Blob Storage', m[1], m[0], 'aks')
  for (m of s.matchAll(/\bgs:\/\/([a-z0-9][a-z0-9._-]{2,62})/g)) push('bucket', 'Cloud Storage', m[1], `gs://${m[1]}`, 'gke')
  for (m of s.matchAll(/\bs3:\/\/([a-z0-9][a-z0-9.-]{2,62})/g)) push('bucket', 'S3', m[1], `s3://${m[1]}`, 'eks')
  for (m of s.matchAll(/\b([a-z0-9-]+)(?:\.[a-z0-9]+)?\.(?:[a-z0-9]+\.)?[a-z0-9]+\.cache\.amazonaws\.com\b/g)) push('cache', 'ElastiCache', m[1], m[0], 'eks')
  for (m of s.matchAll(/https:\/\/sqs\.[a-z0-9-]+\.amazonaws\.com\/\d+\/([A-Za-z0-9_.-]+)/g)) push('queue', 'SQS', m[1], m[0], 'eks')
  for (m of s.matchAll(/arn:aws:secretsmanager:[a-z0-9-]+:\d+:secret:([A-Za-z0-9/_+=.@-]+)/g)) push('secret', 'Secrets Manager', m[1], m[0], 'eks')
  for (m of s.matchAll(/\bprojects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/(topics|subscriptions)\/([A-Za-z0-9._~%+-]+)/g)) push('queue', m[2] === 'topics' ? 'Pub/Sub topic' : 'Pub/Sub subscription', m[3], m[0], 'gke')
  for (m of s.matchAll(/\bprojects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/secrets\/([A-Za-z0-9_-]+)/g)) push('secret', 'Secret Manager', m[2], m[0], 'gke')
  for (m of s.matchAll(/\bprojects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/instances\/([a-z0-9-]+)\/databases\/([a-z0-9_-]+)/g)) push('database', 'Spanner', `${m[2]}/${m[3]}`, m[0], 'gke')
  void provider
  return out
}
