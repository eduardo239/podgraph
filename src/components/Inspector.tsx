import { useMemo, useState } from 'react'
import { stringify } from 'yaml'
import type { ImageData, PipelineRun } from '../core/build'
import { age, formatBytes, formatCores, formatDuration, shortDigest } from '../core/k8s'
import type { GNode, Graph } from '../core/types'
import { propKey, t, useLocale } from '../i18n'
import { IconCheck, IconCopy, IconExternal, IconTarget, IconX } from './Icons'
import { HealthDot, KindIcon, NodeChip, kindLabel } from './Kind'
import { InsightLine } from './InsightsView'

interface Props {
  graph: Graph
  node: GNode
  onSelect: (id: string) => void
  onLocate?: (id: string) => void
  onClose: () => void
}

export function RunStrip({ runs, max = 24 }: { runs: PipelineRun[]; max?: number }) {
  const list = runs.slice(0, max).reverse()
  return (
    <div className="run-strip">
      {list.map((r) => (
        <span key={r.id} className={`run r-${r.status}`} title={`${t(`pl.status.${r.status}`)} · ${r.commit?.slice(0, 7) ?? ''} · ${r.startTime ? t('ago', { t: age(r.startTime) }) : ''}${r.durationMs ? ' · ' + formatDuration(r.durationMs) : ''}`} />
      ))}
    </div>
  )
}

function Bar({ label, used, total, fmt }: { label: string; used: number; total: number; fmt: (n: number) => string }) {
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0
  return (
    <div className="cap">
      <div className="cap-head"><span>{label}</span><span className="mono">{fmt(used)} / {fmt(total)}</span></div>
      <div className={`cap-bar${pct > 90 ? ' hot' : pct > 70 ? ' warm' : ''}`}><div style={{ width: `${pct}%` }} /></div>
    </div>
  )
}

function stripRaw(v: unknown): unknown {
  if (!v || typeof v !== 'object') return v
  const o = v as Record<string, unknown>
  if (o.metadata && typeof o.metadata === 'object') {
    const md = { ...(o.metadata as Record<string, unknown>) }
    delete md.managedFields
    if (md.annotations) {
      const a = { ...(md.annotations as Record<string, unknown>) }
      delete a['kubectl.kubernetes.io/last-applied-configuration']
      md.annotations = Object.keys(a).length ? a : undefined
    }
    return { ...o, metadata: md }
  }
  return o
}

export function Inspector({ graph, node, onSelect, onLocate, onClose }: Props) {
  useLocale()
  const [copied, setCopied] = useState(false)
  const [showRaw, setShowRaw] = useState(false)
  const ups = (graph.in.get(node.id) ?? []).map((e) => ({ e, n: graph.byId.get(e.from)! }))
  const downs = (graph.out.get(node.id) ?? []).map((e) => ({ e, n: graph.byId.get(e.to)! }))
  const insights = graph.insights.filter((i) => i.nodes.includes(node.id))
  const yaml = useMemo(() => {
    if (!showRaw || node.raw === undefined) return ''
    try { return stringify(stripRaw(node.raw), { lineWidth: 0, aliasDuplicateObjects: false }) } catch { return JSON.stringify(node.raw, null, 2) }
  }, [node, showRaw])
  const props = node.props.filter(([, v]) => v !== '' && v !== undefined && v !== null)
  const url = node.props.find(([k]) => k === 'p.url')?.[1] as string | undefined
  const runs = node.data?.runs as PipelineRun[] | undefined
  const img = node.kind === 'Image' ? (node.data as unknown as ImageData) : null

  const group = (list: { e: { rel: string }; n: GNode }[]) => {
    const m = new Map<string, GNode[]>()
    for (const { e, n } of list) m.set(e.rel, [...(m.get(e.rel) ?? []), n])
    return [...m.entries()]
  }

  return (
    <aside className="drawer" aria-label={node.name}>
      <div className="drawer-head">
        <KindIcon node={node} size={34} />
        <div className="dh-title">
          <h3 title={node.name}>{node.name}</h3>
          <small>{kindLabel(node)}{node.namespace ? ` · ${node.namespace}` : ''}</small>
        </div>
        {onLocate && <button className="btn ghost icon" onClick={() => onLocate(node.id)} title={t('insp.locate')} aria-label={t('insp.locate')}><IconTarget /></button>}
        <button className="btn ghost icon" onClick={onClose} aria-label={t('close')}><IconX /></button>
      </div>
      <div className="drawer-body">
        <div className="insp-status">
          <span className={`health-pill h-${node.health}`}><HealthDot health={node.health} />{t(`health.${node.health}`)}</span>
          {node.status && <span className="mono status-text" title={node.status}>{node.status}</span>}
          {node.created && <span className="muted small">{t('ago', { t: age(node.created) })}</span>}
          {url && /^https:\/\//.test(url) && <a className="btn ghost sm" href={url} target="_blank" rel="noreferrer noopener"><IconExternal size={13} />{t('insp.open')}</a>}
        </div>
        {!!node.tags?.length && <div className="tag-row">{node.tags.map((x, i) => <span className="type-pill" key={i}>{x}</span>)}</div>}

        {insights.length > 0 && (
          <section className="insp-sec">
            <h4 className="section-title">{t('insp.insights')}</h4>
            {insights.map((i) => <InsightLine key={i.id} insight={i} compact />)}
          </section>
        )}

        {node.kind === 'Node' && node.data && (node.data.cpu as number) > 0 && (
          <section className="insp-sec">
            <Bar label={t('ov.cpu')} used={node.data.reqCpu as number} total={node.data.cpu as number} fmt={formatCores} />
            <Bar label={t('ov.mem')} used={node.data.reqMem as number} total={node.data.mem as number} fmt={formatBytes} />
          </section>
        )}

        {runs && (
          <section className="insp-sec">
            <h4 className="section-title">{t('insp.runs')}</h4>
            <RunStrip runs={runs} />
            <div className="run-list">
              {runs.slice(0, 8).map((r) => (
                <div className="run-row" key={r.id}>
                  <span className={`run r-${r.status}`} />
                  <span className="mono">{r.commit?.slice(0, 7) ?? r.id.slice(0, 8)}</span>
                  <span className="muted">{r.branch}</span>
                  <span className="spacer" />
                  <span className="muted small">{r.durationMs ? formatDuration(r.durationMs) : t(`pl.status.${r.status}`)}</span>
                  <span className="muted small">{r.startTime ? t('ago', { t: age(r.startTime) }) : ''}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {img && img.digests.length > 0 && (
          <section className="insp-sec">
            <h4 className="section-title">{t('img.digests')}</h4>
            {img.digests.map((d) => <div key={d} className="mono small digest" title={d}>{shortDigest(d)}</div>)}
          </section>
        )}

        <section className="insp-sec">
          <h4 className="section-title">{t('insp.related')}</h4>
          {!ups.length && !downs.length && <p className="muted small">{t('insp.none')}</p>}
          {ups.length > 0 && <div className="rel-dir">{t('insp.upstream')}</div>}
          {group(ups).map(([rel, ns]) => (
            <div className="rel-group" key={`u-${rel}`}>
              <span className="rel-label">{t(`rel.${rel}` as 'rel.runs')} →</span>
              <div className="chips">{ns.map((n) => <NodeChip key={n.id} node={n} onClick={onSelect} />)}</div>
            </div>
          ))}
          {downs.length > 0 && <div className="rel-dir">{t('insp.downstream')}</div>}
          {group(downs).map(([rel, ns]) => (
            <div className="rel-group" key={`d-${rel}`}>
              <span className="rel-label">→ {t(`rel.${rel}` as 'rel.runs')}</span>
              <div className="chips">{ns.map((n) => <NodeChip key={n.id} node={n} onClick={onSelect} />)}</div>
            </div>
          ))}
        </section>

        {props.length > 0 && (
          <section className="insp-sec flush">
            <h4 className="section-title pad">{t('insp.props')}</h4>
            {props.map(([k, v]) => (
              <div className="kv" key={k}>
                <div className="kv-key">{propKey(k)}</div>
                <div className="kv-val">{typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? `${v.replace('T', ' ').replace(/\.\d+Z$|Z$/, ' UTC')} (${t('ago', { t: age(v) })})` : String(v)}</div>
              </div>
            ))}
          </section>
        )}

        {node.raw !== undefined && (
          <section className="insp-sec">
            <div className="manifest-head">
              <button className="btn ghost sm" onClick={() => setShowRaw((s) => !s)} aria-expanded={showRaw}>{showRaw ? '▾' : '▸'} {t('insp.manifest')}</button>
              {showRaw && (
                <button className="btn ghost sm" onClick={() => navigator.clipboard?.writeText(yaml).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400) }, () => {})}>
                  {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}{t(copied ? 'insp.copied' : 'insp.copy')}
                </button>
              )}
            </div>
            {showRaw && <pre className="manifest">{yaml}</pre>}
          </section>
        )}
      </div>
    </aside>
  )
}
