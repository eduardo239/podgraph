import { useState } from 'react'
import type { Graph, Insight, Severity } from '../core/types'
import { t, useLocale, type Key } from '../i18n'
import { NodeChip } from './Kind'

const SEV_ICON: Record<Severity, React.ReactNode> = {
  critical: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16.5h.01" /></svg>,
  warning: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></svg>,
  info: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>,
}

export function insightText(i: Insight): string {
  return t(`insight.${i.code}` as Key, i.params)
}

export function InsightLine({ insight, compact, onClick }: { insight: Insight; compact?: boolean; onClick?: () => void }) {
  return (
    <div className={`insight sev-${insight.severity}${compact ? ' compact' : ''}${onClick ? ' clickable' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick() } }}>
      <span className="sev-icon" title={t(`sev.${insight.severity}`)}>{SEV_ICON[insight.severity]}</span>
      <span className="insight-text">{insightText(insight)}</span>
    </div>
  )
}

export function InsightsView({ graph, onSelect }: { graph: Graph; onSelect: (id: string) => void }) {
  useLocale()
  const [sev, setSev] = useState<Severity | 'all'>('all')
  const list = graph.insights.filter((i) => sev === 'all' || i.severity === sev)
  const count = (s: Severity) => graph.insights.filter((i) => i.severity === s).length
  return (
    <div className="scroll-pane">
      <div className="page">
        <div className="sev-tiles">
          {(['critical', 'warning', 'info'] as Severity[]).map((s) => (
            <button key={s} className={`sev-tile sev-${s}${sev === s ? ' on' : ''}`} onClick={() => setSev(sev === s ? 'all' : s)} aria-pressed={sev === s}>
              <span className="sev-icon">{SEV_ICON[s]}</span>
              <b>{count(s)}</b>
              <span>{t(`sev.${s}`)}</span>
            </button>
          ))}
        </div>
        {!list.length && <div className="empty-card">{t('ins.empty')}</div>}
        <div className="insight-list">
          {list.map((i) => (
            <div className={`insight-card sev-${i.severity}`} key={i.id}>
              <InsightLine insight={i} onClick={() => onSelect(i.nodes[0])} />
              <div className="chips">
                {i.nodes.map((id) => graph.byId.get(id)).filter(Boolean).slice(0, 8).map((n) => <NodeChip key={n!.id} node={n!} onClick={onSelect} />)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
