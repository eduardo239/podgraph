import { useMemo, useState } from 'react'
import { age } from '../core/k8s'
import type { GNode, Graph, Lane } from '../core/types'
import { t, useLocale } from '../i18n'
import { IconSearch } from './Icons'
import { HealthDot, KindIcon, kindLabel } from './Kind'

const LANE_ORDER: Lane[] = ['source', 'delivery', 'artifact', 'workload', 'pod', 'network', 'edge', 'entry', 'config', 'identity', 'cloud', 'node', 'pool']

export function InventoryView({ graph, selected, onSelect }: { graph: Graph; selected: string | null; onSelect: (id: string) => void }) {
  useLocale()
  const [kind, setKind] = useState<string>('*')
  const [q, setQ] = useState('')
  const kinds = useMemo(() => {
    const m = new Map<string, { label: string; lane: Lane; sample: GNode; n: number }>()
    for (const n of graph.nodes) {
      const k = kindLabel(n)
      const e = m.get(k)
      if (e) e.n++
      else m.set(k, { label: k, lane: n.lane, sample: n, n: 1 })
    }
    return [...m.values()].sort((a, b) => LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane) || a.label.localeCompare(b.label))
  }, [graph])
  const ql = q.toLowerCase()
  const rows = graph.nodes.filter((n) => (kind === '*' || kindLabel(n) === kind) && (!ql || `${n.name} ${n.namespace ?? ''} ${n.status ?? ''}`.toLowerCase().includes(ql)))
    .sort((a, b) => LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane) || (a.namespace ?? '').localeCompare(b.namespace ?? '') || a.name.localeCompare(b.name))

  return (
    <div className="inv">
      <nav className="inv-list" aria-label={t('inv.kinds')}>
        <button className="inv-item" aria-pressed={kind === '*'} onClick={() => setKind('*')}><b>{t('inv.all')}</b><span className="count">{graph.nodes.length}</span></button>
        {kinds.map((k) => (
          <button key={k.label} className="inv-item" aria-pressed={kind === k.label} onClick={() => setKind(k.label)}>
            <KindIcon node={k.sample} size={22} /><span>{k.label}</span><span className="count">{k.n}</span>
          </button>
        ))}
      </nav>
      <div className="pane">
        <div className="toolbar">
          <div className="search"><IconSearch size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('inv.search')} aria-label={t('inv.search')} /></div>
          <span className="spacer" />
          <span className="rowcount">{rows.length}</span>
        </div>
        <div className="table-scroll">
          {!rows.length && <div className="empty">{t('inv.empty')}</div>}
          {rows.length > 0 && (
            <table className="mini-table inv-table">
              <thead><tr><th>{t('inv.col.name')}</th><th>{t('inv.col.kind')}</th><th>{t('inv.col.ns')}</th><th>{t('inv.col.status')}</th><th className="num">{t('inv.col.age')}</th></tr></thead>
              <tbody>
                {rows.slice(0, 2000).map((n) => (
                  <tr key={n.id} className={selected === n.id ? 'sel' : ''} onClick={() => onSelect(n.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(n.id) }}>
                    <td><span className="inv-name"><KindIcon node={n} size={20} /><span>{n.name}</span></span></td>
                    <td className="muted">{kindLabel(n)}</td>
                    <td>{n.namespace ?? <span className="muted">—</span>}</td>
                    <td><span className="inv-status"><HealthDot health={n.health} />{n.status ?? ''}</span></td>
                    <td className="num muted">{age(n.created)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
