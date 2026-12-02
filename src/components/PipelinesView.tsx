import type { PipelineRun } from '../core/build'
import { age, formatDuration } from '../core/k8s'
import type { GNode, Graph } from '../core/types'
import { t, useLocale } from '../i18n'
import { RunStrip } from './Inspector'
import { HealthDot, KindIcon, NodeChip } from './Kind'

export function PipelinesView({ graph, onSelect }: { graph: Graph; onSelect: (id: string) => void }) {
  useLocale()
  const pipes = graph.nodes.filter((n) => n.kind === 'Pipeline')
    .sort((a, b) => ['bad', 'progress', 'warn', 'ok', 'idle'].indexOf(a.health) - ['bad', 'progress', 'warn', 'ok', 'idle'].indexOf(b.health) || a.name.localeCompare(b.name))
  const gitops = graph.nodes.filter((n) => n.lane === 'delivery' && n.kind !== 'Pipeline')
  const node = (id: string) => graph.byId.get(id)!

  return (
    <div className="scroll-pane">
      <div className="page">
        {!pipes.length && <div className="empty-card">{t('pl.empty')}</div>}
        <div className="pipe-grid">
          {pipes.map((p) => {
            const runs = (p.data?.runs as PipelineRun[]) ?? []
            const latest = runs[0]
            const durs = runs.map((r) => r.durationMs).filter((x): x is number => x !== undefined)
            const avg = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : NaN
            const repo = (graph.in.get(p.id) ?? []).map((e) => node(e.from)).find((n) => n.kind === 'Repository')
            const images = (graph.out.get(p.id) ?? []).map((e) => node(e.to))
            const workloads = [...new Set(images.flatMap((i) => (graph.out.get(i.id) ?? []).map((e) => e.to)))].map(node).filter((n) => n.lane === 'workload')
            return (
              <article className={`card pipe-card h-${p.health}`} key={p.id}>
                <button className="ic-head" onClick={() => onSelect(p.id)}>
                  <KindIcon node={p} size={34} />
                  <span className="ic-title"><b>{p.name}</b><small>{p.tags?.join(' · ')}</small></span>
                  <span className={`status-pill r-${latest?.status ?? 'unknown'}`}>{t(`pl.status.${latest?.status ?? 'unknown'}`)}</span>
                </button>
                <div className="pipe-stats">
                  <div className="metric"><small>{t('pl.successRate')}</small><b>{p.data?.rate !== undefined ? `${p.data.rate}%` : '—'}</b></div>
                  <div className="metric"><small>{t('pl.avg')}</small><b>{formatDuration(avg)}</b></div>
                  <div className="metric"><small>{t('pl.last')}</small><b>{latest?.startTime ? t('ago', { t: age(latest.startTime) }) : '—'}</b></div>
                </div>
                <div className="pipe-history">
                  <small className="muted">{t('pl.history')}</small>
                  <RunStrip runs={runs} />
                </div>
                <dl className="ic-rows">
                  {repo && <><dt>{t('img.source')}</dt><dd><NodeChip node={repo} onClick={onSelect} /></dd></>}
                  {images.length > 0 && <><dt>{t('pl.produces')}</dt><dd className="chips">{images.map((i) => <NodeChip key={i.id} node={i} onClick={onSelect} />)}</dd></>}
                  {workloads.length > 0 && <><dt>{t('pl.deploysTo')}</dt><dd className="chips">{workloads.map((w) => <NodeChip key={w.id} node={w} onClick={onSelect} />)}</dd></>}
                </dl>
              </article>
            )
          })}
        </div>

        {gitops.length > 0 && <>
          <h3 className="section-title" style={{ marginTop: 28 }}>{t('pl.gitops')}</h3>
          <div className="cloud-grid">
            {gitops.map((n: GNode) => (
              <button className="cloud-tile" key={n.id} onClick={() => onSelect(n.id)}>
                <KindIcon node={n} size={32} />
                <span className="cl-text"><b>{n.name}</b><small>{n.kind}{n.status ? ` · ${n.status}` : ''}</small></span>
                <HealthDot health={n.health} />
              </button>
            ))}
          </div>
        </>}
      </div>
    </div>
  )
}
