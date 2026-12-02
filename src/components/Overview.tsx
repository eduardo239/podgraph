import { useMemo } from 'react'
import type { ImageData, PipelineRun } from '../core/build'
import { age, formatBytes, formatCores, SYSTEM_NAMESPACES } from '../core/k8s'
import type { LensId } from '../core/layout'
import type { GNode, Graph, Health, Lane } from '../core/types'
import { t, useLocale } from '../i18n'
import type { TabId } from './Explorer'
import { IconArrowRight } from './Icons'
import { InsightLine } from './InsightsView'
import { HealthDot, KindIcon, ProviderBadge } from './Kind'

interface Props {
  graph: Graph
  onSelect: (id: string) => void
  onLens: (l: LensId) => void
  onTab: (t: TabId) => void
}

const HEALTHS: Health[] = ['ok', 'progress', 'warn', 'bad', 'idle']

function HealthBar({ nodes }: { nodes: GNode[] }) {
  const total = nodes.length || 1
  return (
    <div className="hbar" role="img" aria-label={HEALTHS.map((h) => `${t(`health.${h}`)}: ${nodes.filter((n) => n.health === h).length}`).join(', ')}>
      {HEALTHS.map((h) => {
        const n = nodes.filter((x) => x.health === h).length
        return n ? <div key={h} className={`seg h-${h}`} style={{ flexGrow: n / total }} title={`${t(`health.${h}`)}: ${n}`} /> : null
      })}
    </div>
  )
}

function Donut({ nodes }: { nodes: GNode[] }) {
  const r = 46, c = 2 * Math.PI * r
  let off = 0
  const total = nodes.length || 1
  return (
    <svg className="donut" viewBox="0 0 120 120" aria-hidden>
      <circle cx="60" cy="60" r={r} className="donut-track" />
      {HEALTHS.map((h) => {
        const n = nodes.filter((x) => x.health === h).length
        if (!n) return null
        const len = (n / total) * c
        const el = <circle key={h} cx="60" cy="60" r={r} className={`donut-seg h-${h}`} strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} />
        off += len
        return el
      })}
    </svg>
  )
}

export function Overview({ graph, onSelect, onLens, onTab }: Props) {
  useLocale()
  const g = graph
  const by = (lane: Lane) => g.nodes.filter((n) => n.lane === lane)
  const workloads = by('workload')
  const pods = by('pod')
  const pipelines = g.nodes.filter((n) => n.kind === 'Pipeline')
  const images = by('artifact')
  const chain: { lane: Lane[]; label: string; nodes: GNode[]; lens: LensId; sample: GNode | undefined }[] = [
    { lane: ['source'], label: t('ov.repos'), nodes: by('source'), lens: 'delivery', sample: by('source')[0] },
    { lane: ['delivery'], label: t('ov.pipelines'), nodes: by('delivery'), lens: 'delivery', sample: pipelines[0] ?? by('delivery')[0] },
    { lane: ['artifact'], label: t('ov.images'), nodes: images, lens: 'delivery', sample: images[0] },
    { lane: ['workload'], label: t('ov.workloads'), nodes: workloads, lens: 'all', sample: workloads[0] },
    { lane: ['network'], label: t('ov.services'), nodes: by('network'), lens: 'traffic', sample: by('network')[0] },
    { lane: ['edge', 'entry'], label: t('ov.entries'), nodes: [...by('entry')], lens: 'traffic', sample: by('entry').find((n) => n.kind === 'Host') ?? by('entry')[0] },
  ]

  const nsRows = useMemo(() => g.namespaces.map((ns) => {
    const inNs = g.nodes.filter((n) => n.namespace === ns)
    return { ns, system: SYSTEM_NAMESPACES.test(ns), workloads: inNs.filter((n) => n.lane === 'workload'), pods: inNs.filter((n) => n.lane === 'pod').length, services: inNs.filter((n) => n.lane === 'network').length }
  }).filter((r) => r.workloads.length || r.services).sort((a, b) => Number(a.system) - Number(b.system) || b.workloads.length - a.workloads.length), [g])

  const pools = by('pool')
  const nodes = by('node')
  const cloud = by('cloud').filter((n) => n.data?.cloudType !== 'disk')
  const podsReady = pods.filter((p) => p.health === 'ok').length
  const greenPipes = pipelines.filter((p) => p.health === 'ok').length
  const traced = images.filter((i) => (i.data as unknown as ImageData).build).length
  const lastRun = pipelines.flatMap((p) => (p.data?.runs as PipelineRun[]) ?? []).map((r) => r.startTime ?? '').sort().pop()

  const sumNodes = (list: GNode[], k: string) => list.reduce((s, n) => s + ((n.data?.[k] as number) ?? 0), 0)

  const c = g.cluster
  return (
    <div className="scroll-pane">
      <div className="page">
        <section className="cluster-hero">
          <ProviderBadge provider={c.provider} size={56} />
          <div className="ch-main">
            <h2>{c.name}</h2>
            <p>{t(`provider.${c.provider}`)}</p>
          </div>
          <div className="ch-meta">
            {c.region && <div className="meta-tile"><small>{t('ov.region')}</small><b>{c.region}</b></div>}
            {c.version && <div className="meta-tile"><small>{t('ov.version')}</small><b>{c.version}</b></div>}
            {c.project && <div className="meta-tile"><small>{t('ov.project')}</small><b>{c.project}</b></div>}
            {c.network && <div className="meta-tile"><small>{t('ov.network')}</small><b>{c.network}</b></div>}
            {c.generatedAt && <div className="meta-tile"><small>{t('ov.collected')}</small><b>{t('ago', { t: age(c.generatedAt) })}</b></div>}
          </div>
        </section>

        <section className="card chain-card">
          <div className="card-title"><h3>{t('ov.chain')}</h3><span className="muted">{t('ov.chainSub')}</span></div>
          <div className="chain">
            {chain.map((s, i) => (
              <div className="chain-step" key={s.label}>
                <button className="chain-tile" onClick={() => onLens(s.lens)}>
                  <div className="ct-top">
                    {s.sample ? <KindIcon node={s.sample} size={28} /> : <span className="kind-icon" style={{ width: 28, height: 28 }} />}
                    <b>{s.nodes.length}</b>
                  </div>
                  <span className="ct-label">{s.label}</span>
                  <HealthBar nodes={s.nodes} />
                </button>
                {i < chain.length - 1 && <span className="chain-arrow"><IconArrowRight size={16} /></span>}
              </div>
            ))}
          </div>
          <div className="chain-foot">
            {pipelines.length > 0 && <span><HealthDot health={greenPipes === pipelines.length ? 'ok' : 'warn'} />{t('ov.pipelinesOk', { ok: greenPipes, total: pipelines.length })}</span>}
            {images.length > 0 && <span><HealthDot health={traced ? 'ok' : 'idle'} />{t('ov.tracedImages', { n: traced })}</span>}
            {lastRun && <span className="muted">{t('pl.last')}: {t('ago', { t: age(lastRun) })}</span>}
          </div>
        </section>

        <div className="ov-grid">
          <section className="card">
            <div className="card-title"><h3>{t('ov.insights')}</h3><button className="btn ghost sm" onClick={() => onTab('insights')}>{t('ov.allInsights')} <IconArrowRight size={13} /></button></div>
            <div className="sev-mini">
              {(['critical', 'warning', 'info'] as const).map((s) => <span key={s} className={`sev-count sev-${s}`}><b>{g.insights.filter((i) => i.severity === s).length}</b>{t(`sev.${s}`)}</span>)}
            </div>
            {!g.insights.length && <p className="muted">{t('ov.noInsights')}</p>}
            <div className="insight-stack">
              {g.insights.slice(0, 7).map((i) => <InsightLine key={i.id} insight={i} onClick={() => onSelect(i.nodes[0])} />)}
            </div>
          </section>

          <section className="card health-card">
            <div className="card-title"><h3>{t('ov.health')}</h3></div>
            <div className="health-body">
              <div className="donut-wrap">
                <Donut nodes={workloads} />
                <div className="donut-center"><b>{workloads.filter((w) => w.health === 'ok').length}</b><small>/ {workloads.length}</small></div>
              </div>
              <ul className="health-legend">
                {HEALTHS.map((h) => {
                  const n = workloads.filter((w) => w.health === h).length
                  return n ? <li key={h}><HealthDot health={h} /><span>{t(`health.${h}`)}</span><b>{n}</b></li> : null
                })}
              </ul>
            </div>
            {pods.length > 0 && <p className="muted small center">{t('ov.podsReady', { ready: podsReady, total: pods.length })}</p>}
          </section>
        </div>

        <section className="card">
          <div className="card-title"><h3>{t('ov.namespaces')}</h3><span className="muted">{nsRows.length}</span></div>
          <div className="table-wrap">
            <table className="mini-table ns-table">
              <thead><tr><th>{t('ov.col.ns')}</th><th className="num">{t('ov.col.workloads')}</th><th className="num">{t('ov.col.pods')}</th><th className="num">{t('ov.col.services')}</th><th>{t('ov.col.health')}</th></tr></thead>
              <tbody>
                {nsRows.map((r) => (
                  <tr key={r.ns}>
                    <td><span className={r.system ? 'muted' : ''}>{r.ns}</span></td>
                    <td className="num">{r.workloads.length}</td>
                    <td className="num">{r.pods}</td>
                    <td className="num">{r.services}</td>
                    <td className="hb-cell"><HealthBar nodes={r.workloads} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-title"><h3>{t('ov.pools')}</h3><span className="muted">{nodes.length ? t('ov.nodesN', { n: nodes.length }) : t('ov.noNodes')}</span></div>
          <div className="pool-grid">
            {pools.map((p) => {
              const members = (p.data?.nodes as string[] ?? []).map((id) => g.byId.get(id)!).filter(Boolean)
              const cpu = sumNodes(members, 'cpu'), reqCpu = sumNodes(members, 'reqCpu'), mem = sumNodes(members, 'mem'), reqMem = sumNodes(members, 'reqMem')
              return (
                <button className="pool-card" key={p.id} onClick={() => onSelect(p.id)}>
                  <div className="pool-head"><KindIcon node={p} size={26} /><b>{p.name}</b><HealthDot health={p.health} /></div>
                  <div className="pool-meta"><span className="mono">{p.status ?? '—'}</span><span>{t('ov.nodesN', { n: members.length || (p.props.find(([k]) => k === 'p.nodes')?.[1] ?? 0) })}</span>{p.tags?.map((x) => <span key={x} className="type-pill">{x}</span>)}</div>
                  <div className="node-dots">{members.map((m) => <span key={m.id} className={`ndot h-${m.health}`} title={m.name} />)}</div>
                  {cpu > 0 && <>
                    <div className="cap"><div className="cap-head"><span>{t('ov.cpu')}</span><span className="mono">{formatCores(reqCpu)} / {formatCores(cpu)}</span></div><div className={`cap-bar${reqCpu / cpu > 0.9 ? ' hot' : reqCpu / cpu > 0.7 ? ' warm' : ''}`}><div style={{ width: `${Math.min(100, (reqCpu / cpu) * 100)}%` }} /></div></div>
                    <div className="cap"><div className="cap-head"><span>{t('ov.mem')}</span><span className="mono">{formatBytes(reqMem)} / {formatBytes(mem)}</span></div><div className={`cap-bar${reqMem / mem > 0.9 ? ' hot' : reqMem / mem > 0.7 ? ' warm' : ''}`}><div style={{ width: `${Math.min(100, (reqMem / mem) * 100)}%` }} /></div></div>
                  </>}
                </button>
              )
            })}
          </div>
        </section>

        <section className="card">
          <div className="card-title"><h3>{t('ov.cloud')}</h3><button className="btn ghost sm" onClick={() => onLens('deps')}>{t('lens.deps')} <IconArrowRight size={13} /></button></div>
          {!cloud.length && <p className="muted">{t('ov.cloudEmpty')}</p>}
          <div className="cloud-grid">
            {cloud.map((n) => {
              const users = (g.in.get(n.id) ?? []).length
              return (
                <button className="cloud-tile" key={n.id} onClick={() => onSelect(n.id)}>
                  <KindIcon node={n} size={32} />
                  <span className="cl-text"><b>{n.name}</b><small>{n.kind}{n.status && n.status !== n.kind ? ` · ${n.status}` : ''}</small></span>
                  {users > 0 && <span className="cl-users" title={t('insp.upstream')}>{users}</span>}
                </button>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
