import { useCallback, useMemo, useState } from 'react'
import type { LensId } from '../core/layout'
import { LENSES } from '../core/layout'
import type { Graph } from '../core/types'
import { t, useLocale } from '../i18n'
import { IconAlert, IconBox, IconGraph, IconHome, IconList, IconPlus, IconPulse, IconX } from './Icons'
import { ProviderBadge } from './Kind'
import { GraphView } from './GraphView'
import { ImagesView } from './ImagesView'
import { Inspector } from './Inspector'
import { InsightsView } from './InsightsView'
import { InventoryView } from './InventoryView'
import { Overview } from './Overview'
import { PipelinesView } from './PipelinesView'

export type TabId = 'overview' | 'map' | 'insights' | 'images' | 'pipelines' | 'inventory'

interface Props {
  graph: Graph
  topActions: React.ReactNode
  notice: string | null
  onDismissNotice: () => void
  onAdd: () => void
  onClose: () => void
}

export function Explorer({ graph, topActions, notice, onDismissNotice, onAdd, onClose }: Props) {
  useLocale()
  const [tab, setTab] = useState<TabId>('overview')
  const [selected, setSelected] = useState<string | null>(null)
  const [lens, setLens] = useState<LensId>('all')
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null)

  const sel = selected ? graph.byId.get(selected) ?? null : null

  /** Opens the map centred on a node, switching to a lens that contains it. */
  const locate = useCallback((id: string) => {
    const n = graph.byId.get(id)
    if (!n) return
    setSelected(id)
    setTab('map')
    setLens((cur) => {
      if (LENSES[cur].some((l) => l.lane === n.lane)) return cur
      return (Object.keys(LENSES) as LensId[]).find((k) => LENSES[k].some((l) => l.lane === n.lane)) ?? cur
    })
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))
  }, [graph])

  const openLens = (l: LensId) => { setLens(l); setTab('map') }

  const counts = useMemo(() => ({
    nodes: graph.nodes.filter((n) => n.kind === 'Node').length,
    pods: graph.nodes.filter((n) => n.lane === 'pod').length,
    workloads: graph.nodes.filter((n) => n.lane === 'workload').length,
    images: graph.nodes.filter((n) => n.lane === 'artifact').length,
    pipelines: graph.nodes.filter((n) => n.kind === 'Pipeline').length,
    critical: graph.insights.filter((i) => i.severity === 'critical').length,
  }), [graph])

  const tabs: { id: TabId; label: string; icon: React.ReactNode; count?: number; alert?: boolean }[] = [
    { id: 'overview', label: t('tab.overview'), icon: <IconHome /> },
    { id: 'map', label: t('tab.map'), icon: <IconGraph /> },
    { id: 'insights', label: t('tab.insights'), icon: <IconAlert />, count: graph.insights.length, alert: counts.critical > 0 },
    { id: 'images', label: t('tab.images'), icon: <IconBox />, count: counts.images },
    { id: 'pipelines', label: t('tab.pipelines'), icon: <IconPulse />, count: counts.pipelines },
    { id: 'inventory', label: t('tab.inventory'), icon: <IconList />, count: graph.nodes.length },
  ]

  const c = graph.cluster
  return (
    <div className="shell">
      <header className="topbar">
        <div className="file-title">
          <ProviderBadge provider={c.provider} size={30} />
          <div className="cluster-title">
            <h1 title={c.name}>{c.name}</h1>
            <small>{[t(`provider.${c.provider}`), c.region, c.version].filter(Boolean).join(' · ')}</small>
          </div>
        </div>
        <div className="stats">
          <span><b>{counts.nodes}</b> {t('stats.nodes')}</span>
          <span><b>{counts.workloads}</b> {t('stats.workloads')}</span>
          <span><b>{counts.pods}</b> {t('stats.pods')}</span>
          <span><b>{counts.images}</b> {t('stats.images')}</span>
        </div>
        <button className="btn sm" onClick={onAdd} title={t('top.sources', { list: graph.sources.join(', ') })}><IconPlus size={14} />{t('top.add')}</button>
        {topActions}
        <button className="btn ghost icon" onClick={onClose} aria-label={t('top.close')} title={t('top.close')}><IconX /></button>
      </header>
      <nav className="tabs" role="tablist">
        {tabs.map((tb) => (
          <button key={tb.id} role="tab" className="tab" aria-selected={tab === tb.id} onClick={() => setTab(tb.id)}>
            {tb.icon}{tb.label}{tb.count !== undefined && <span className={`count${tb.alert ? ' alert' : ''}`}>{tb.count}</span>}
          </button>
        ))}
      </nav>
      {notice && <div className="notice"><IconAlert size={16} /><span>{notice}</span><button className="btn ghost sm" onClick={onDismissNotice}>{t('close')}</button></div>}
      <div className="content">
        <div className="pane">
          {tab === 'overview' && <Overview graph={graph} onSelect={setSelected} onLens={openLens} onTab={setTab} />}
          {tab === 'map' && <GraphView graph={graph} lens={lens} onLens={setLens} selected={selected} onSelect={setSelected} focus={focus} />}
          {tab === 'insights' && <InsightsView graph={graph} onSelect={setSelected} />}
          {tab === 'images' && <ImagesView graph={graph} onSelect={setSelected} />}
          {tab === 'pipelines' && <PipelinesView graph={graph} onSelect={setSelected} />}
          {tab === 'inventory' && <InventoryView graph={graph} selected={selected} onSelect={setSelected} />}
        </div>
        {sel && <Inspector key={sel.id} graph={graph} node={sel} onSelect={tab === 'map' ? locate : setSelected} onLocate={tab === 'map' ? undefined : locate} onClose={() => setSelected(null)} />}
      </div>
    </div>
  )
}
