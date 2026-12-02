import { useMemo, useState } from 'react'
import type { ImageData, PipelineRun } from '../core/build'
import { age, shortDigest } from '../core/k8s'
import type { GNode, Graph } from '../core/types'
import { t, useLocale } from '../i18n'
import { IconSearch } from './Icons'
import { HealthDot, KindIcon, NodeChip } from './Kind'

export function ImagesView({ graph, onSelect }: { graph: Graph; onSelect: (id: string) => void }) {
  useLocale()
  const [q, setQ] = useState('')
  const [reg, setReg] = useState('*')
  const images = useMemo(() => graph.nodes.filter((n) => n.kind === 'Image'), [graph])
  const registries = useMemo(() => [...new Set(images.map((i) => (i.data as unknown as ImageData).registryLabel))].sort(), [images])
  const list = images.filter((i) => {
    const d = i.data as unknown as ImageData
    return (reg === '*' || d.registryLabel === reg) && (!q || d.ref.ref.toLowerCase().includes(q.toLowerCase()))
  }).sort((a, b) => {
    const da = a.data as unknown as ImageData, db = b.data as unknown as ImageData
    return Number(!!db.build) - Number(!!da.build) || a.name.localeCompare(b.name)
  })
  const node = (id: string) => graph.byId.get(id)

  return (
    <div className="pane">
      <div className="toolbar">
        <div className="search">
          <IconSearch size={15} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('img.search')} aria-label={t('img.search')} />
        </div>
        <div className="segmented" role="group">
          <button aria-pressed={reg === '*'} onClick={() => setReg('*')}>{t('img.allRegistries')}</button>
          {registries.map((r) => <button key={r} aria-pressed={reg === r} onClick={() => setReg(r)}>{r}</button>)}
        </div>
        <span className="spacer" />
        <span className="rowcount">{t('img.count', { n: list.length })}</span>
      </div>
      <div className="scroll-pane">
        <div className="image-grid">
          {list.map((img) => {
            const d = img.data as unknown as ImageData
            const pipe = d.build ? node(d.build.pipeline) : d.pipelines[0] ? node(d.pipelines[0]) : undefined
            const run = d.build && pipe ? ((pipe.data?.runs as PipelineRun[]) ?? []).find((r) => r.id === d.build!.run) : undefined
            const repo = pipe ? (graph.in.get(pipe.id) ?? []).map((e) => node(e.from)!).find((n) => n.kind === 'Repository')
              : (graph.in.get(img.id) ?? []).map((e) => node(e.from)!).find((n) => n.kind === 'Repository')
            const drift = graph.insights.find((i) => i.code === 'image-drift' && i.nodes[0] === img.id)
            return (
              <article className="card image-card" key={img.id}>
                <button className="ic-head" onClick={() => onSelect(img.id)}>
                  <KindIcon node={img} size={34} />
                  <span className="ic-title">
                    <b>{d.ref.repository.split('/').pop()}<span className="tag">:{d.ref.tag ?? (d.ref.digest ? '@' + shortDigest(d.ref.digest) : 'latest')}</span></b>
                    <small className="mono" title={d.ref.ref}>{d.ref.full}</small>
                  </span>
                  <span className={`reg-badge${d.publicRegistry ? ' public' : ''}`}>{d.registryLabel}{d.publicRegistry ? ` · ${t('img.public')}` : ''}</span>
                </button>
                {drift && <div className="ic-drift">{t('insight.image-drift', drift.params)}</div>}
                <dl className="ic-rows">
                  <dt>{t('img.builtBy')}</dt>
                  <dd>
                    {pipe ? (
                      <div className="ic-build">
                        <NodeChip node={pipe} onClick={onSelect} />
                        {run ? <span className="muted small"><span className={`run r-${run.status}`} /> {run.commit?.slice(0, 7)} · {run.finishTime || run.startTime ? t('ago', { t: age(run.finishTime ?? run.startTime) }) : ''}</span>
                          : <span className="muted small">{t('img.samePipeline')}</span>}
                      </div>
                    ) : <span className="muted"><HealthDot health="idle" /> {t('img.noBuild')}</span>}
                  </dd>
                  {repo && <><dt>{t('img.source')}</dt><dd><NodeChip node={repo} onClick={onSelect} /></dd></>}
                  <dt>{t('img.runningIn')}</dt>
                  <dd className="chips">{d.workloads.map((w) => node(w)).filter((n): n is GNode => !!n).map((w) => <NodeChip key={w.id} node={w} onClick={onSelect} />)}</dd>
                  {d.digests.length > 0 && <><dt>{t('img.digests')}</dt><dd className="mono small">{d.digests.map((x) => <span key={x} className="digest" title={x}>{shortDigest(x)}</span>)}</dd></>}
                </dl>
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}
