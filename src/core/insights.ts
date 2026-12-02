import type { ImageData, PipelineRun } from './build'
import type { Container } from './k8s'
import type { GNode, Graph, Insight, Severity } from './types'

/** Findings worth a human look. Each code maps to an i18n key `insight.<code>`. */
export function computeInsights(g: Graph, now = Date.now()): Insight[] {
  const out: Insight[] = []
  const push = (severity: Severity, code: string, nodes: GNode[], params: Record<string, string | number> = {}) =>
    out.push({ id: `${code}:${nodes.map((n) => n.id).join(',')}`, severity, code, params: { name: nodes[0]?.name ?? '', ...params }, nodes: nodes.map((n) => n.id) })
  const outOf = (id: string) => g.out.get(id) ?? []
  const inOf = (id: string) => g.in.get(id) ?? []

  for (const n of g.nodes) {
    switch (n.lane) {
      case 'pod': {
        const reason = n.data?.reason as string | undefined
        const restarts = (n.data?.restarts as number) ?? 0
        if (n.health === 'bad') push('critical', 'pod-crash', [n], { reason: reason ?? n.status ?? '', restarts })
        else if (n.status === 'Unschedulable' || n.status === 'Pending') push('warning', 'pod-pending', [n], { reason: reason ?? 'Pending' })
        else if (restarts >= 5) push('warning', 'pod-restarts', [n], { restarts })
        break
      }
      case 'workload': {
        const d = n.data ?? {}
        if (n.health === 'bad' && d.desired !== undefined) push('critical', 'workload-down', [n], { ready: (d.ready as number) ?? 0, desired: d.desired as number })
        else if (n.health === 'bad') push('critical', 'job-failed', [n], { status: n.status ?? '' })
        else if (n.health === 'warn' && d.desired !== undefined && (d.ready as number) < (d.desired as number)) push('warning', 'workload-degraded', [n], { ready: (d.ready as number) ?? 0, desired: d.desired as number })
        const containers = ((d.containers as Container[]) ?? []).filter((c) => !c.init)
        const noLimits = containers.filter((c) => !c.resources?.requests?.cpu && !c.resources?.requests?.memory && !c.resources?.limits?.memory)
        if (noLimits.length) push('warning', 'no-resources', [n], { containers: noLimits.map((c) => c.name).join(', ') })
        if (containers.some((c) => c.securityContext?.privileged)) push('warning', 'privileged', [n])
        // Workload talks to cloud resources but has no cloud identity.
        const refs = outOf(n.id).filter((e) => e.rel === 'references').map((e) => g.byId.get(e.to)!).filter((c) => c.data?.cloudType !== 'disk')
        const sa = outOf(n.id).find((e) => e.rel === 'runs-as')
        const hasIdentity = sa && outOf(sa.to).some((e) => e.rel === 'impersonates')
        if (refs.length && !hasIdentity && g.cluster.provider !== 'k8s') push('warning', 'no-identity', [n, ...refs], { resource: refs.map((r) => r.name).join(', ') })
        break
      }
      case 'artifact': {
        const d = n.data as unknown as ImageData
        if (!d.ref.tag && !d.ref.digest) push('warning', 'image-latest', [n], { image: d.ref.ref })
        else if (d.ref.tag === 'latest') push('warning', 'image-latest', [n], { image: d.ref.ref })
        if (d.publicRegistry) push('info', 'image-public', [n], { image: d.ref.ref, registry: d.registryLabel })
        else if (!d.pipelines.length && !d.build) push('info', 'image-untraced', [n], { image: d.ref.ref })
        // Drift: a newer successful build exists for the same image repository.
        for (const pid of d.pipelines) {
          const p = g.byId.get(pid)
          const runs = (p?.data?.runs as PipelineRun[]) ?? []
          const latestOk = runs.find((r) => r.status === 'success' && r.images?.some((im) => im.name.startsWith(d.ref.full + ':') || im.name.startsWith(d.ref.full + '@')))
          if (!latestOk) continue
          const im = latestOk.images!.find((i) => i.name.startsWith(d.ref.full))!
          const isDeployed = (im.digest && d.digests.includes(im.digest)) || im.name === `${d.ref.full}:${d.ref.tag}`
          const deployedTime = d.build?.time
          if (!isDeployed && (!deployedTime || (latestOk.finishTime ?? latestOk.startTime ?? '') > deployedTime)) {
            const tag = im.name.slice(im.name.lastIndexOf(':') + 1)
            push('warning', 'image-drift', [n, ...d.workloads.map((w) => g.byId.get(w)!)], { image: n.name, latest: tag.includes('/') ? im.digest?.slice(7, 19) ?? '' : tag })
            break
          }
        }
        break
      }
      case 'delivery': {
        if (n.kind === 'Pipeline' && n.health === 'bad') {
          const runs = (n.data?.runs as PipelineRun[]) ?? []
          let streak = 0
          for (const r of runs) { if (r.status === 'failure') streak++; else break }
          push('critical', 'pipeline-failed', [n], { streak })
        }
        if (n.kind === 'Argo CD' && (n.health === 'warn' || n.health === 'bad')) push(n.health === 'bad' ? 'critical' : 'warning', 'gitops-drift', [n], { status: n.status ?? '' })
        if (n.kind === 'Flux' && n.health === 'bad') push('critical', 'gitops-drift', [n], { status: n.status ?? '' })
        break
      }
      case 'network':
        if (n.data?.noEndpoints) push('warning', 'svc-no-endpoints', [n])
        break
      case 'edge':
        if ((n.data?.missing as string[] | undefined)?.length) push('critical', 'route-missing-backend', [n], { service: (n.data!.missing as string[]).join(', ') })
        break
      case 'entry':
        if (n.kind === 'LoadBalancer' && !n.data?.internal && n.name !== '<pending>') {
          const exposed = outOf(n.id).map((e) => g.byId.get(e.to)!).filter((x) => x.kind === 'Service')
          if (exposed.length) push('info', 'lb-public', [n, ...exposed], { address: n.name, target: exposed.map((x) => x.name).join(', ') })
        }
        if (n.kind === 'LoadBalancer' && n.name === '<pending>') push('warning', 'lb-pending', [n, ...outOf(n.id).map((e) => g.byId.get(e.to)!)], { target: outOf(n.id).map((e) => g.byId.get(e.to)!.name).join(', ') })
        if (n.kind === 'Host' && !n.data?.tls && !n.name.endsWith('.local') && !n.name.endsWith('.internal')) push('info', 'host-no-tls', [n])
        break
      case 'config':
        if (n.data?.missing) push('critical', 'ref-missing', [n, ...inOf(n.id).map((e) => g.byId.get(e.from)!)], { kind: n.kind, users: inOf(n.id).map((e) => g.byId.get(e.from)!.name).join(', ') })
        else if (n.kind === 'PersistentVolumeClaim' && n.health !== 'ok') push('warning', 'pvc-pending', [n])
        break
      case 'node':
        if (n.health === 'bad') push('critical', 'node-not-ready', [n])
        else if ((n.data?.pressure as string[] | undefined)?.length) push('warning', 'node-pressure', [n], { conditions: (n.data!.pressure as string[]).join(', ') })
        else if (n.data && (n.data.cpu as number) > 0 && (n.data.reqCpu as number) / (n.data.cpu as number) > 0.9) push('info', 'node-full', [n], { pct: Math.round(((n.data.reqCpu as number) / (n.data.cpu as number)) * 100) })
        break
    }
  }
  void now
  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 }
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code))
}
