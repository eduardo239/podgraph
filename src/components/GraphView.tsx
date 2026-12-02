import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SYSTEM_NAMESPACES } from '../core/k8s'
import { HEADER, LENSES, NODE_H, NODE_W, layout, lineage, type LensId, type Pos } from '../core/layout'
import type { GEdge, GNode, Graph, Lane } from '../core/types'
import { t, useLocale } from '../i18n'
import { IconFilter, IconFit, IconMinus, IconPlus, IconSearch, IconX } from './Icons'
import { HealthDot, KindIcon, kindLabel } from './Kind'

interface Props {
  graph: Graph
  lens: LensId
  onLens: (l: LensId) => void
  selected: string | null
  onSelect: (id: string | null) => void
  focus: { id: string; n: number } | null
}

interface View { x: number; y: number; k: number }
const PAD = 60

/** Namespace / problem filtering. Cluster-scoped nodes stay when connected to something visible. */
function visibleNodes(g: Graph, lanes: Set<Lane>, ns: string, showSystem: boolean, problems: boolean): GNode[] {
  const nsOk = (n: GNode) => (ns === '*' ? showSystem || !SYSTEM_NAMESPACES.test(n.namespace!) : n.namespace === ns)
  const keep = new Set<string>()
  const filtering = ns !== '*' || !showSystem
  const namespaced = g.nodes.filter((n) => n.namespace)
  if (!filtering || !namespaced.length) g.nodes.forEach((n) => keep.add(n.id))
  else {
    const stack: string[] = []
    for (const n of namespaced) if (nsOk(n)) { keep.add(n.id); stack.push(n.id) }
    // Walk through cluster-scoped nodes only (repos, images, cloud, hosts…).
    while (stack.length) {
      const id = stack.pop()!
      for (const e of [...(g.out.get(id) ?? []), ...(g.in.get(id) ?? [])]) {
        const other = e.from === id ? e.to : e.from
        if (keep.has(other)) continue
        const o = g.byId.get(other)!
        if (o.namespace) continue
        keep.add(other)
        stack.push(other)
      }
    }
  }
  let list = g.nodes.filter((n) => keep.has(n.id) && lanes.has(n.lane))
  if (problems) {
    const ids = new Set(list.map((n) => n.id))
    const bad = list.filter((n) => n.health === 'bad' || n.health === 'warn')
    const out = new Set(bad.map((n) => n.id))
    for (const b of bad) for (const e of [...(g.out.get(b.id) ?? []), ...(g.in.get(b.id) ?? [])]) {
      const o = e.from === b.id ? e.to : e.from
      if (ids.has(o)) out.add(o)
    }
    list = list.filter((n) => out.has(n.id))
  }
  return list
}

function edgePath(a: Pos, b: Pos): string {
  if (Math.abs(a.x - b.x) < 1) {
    const [top, bot] = a.y < b.y ? [a, b] : [b, a]
    const x = top.x + NODE_W / 2
    return `M${x},${top.y + NODE_H} C${x},${top.y + NODE_H + 40} ${x},${bot.y - 40} ${x},${bot.y}`
  }
  const fwd = a.x < b.x
  const x1 = fwd ? a.x + NODE_W : a.x
  const x2 = fwd ? b.x : b.x + NODE_W
  const y1 = a.y + NODE_H / 2
  const y2 = b.y + NODE_H / 2
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.5) * (fwd ? 1 : -1)
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`
}

export function GraphView({ graph, lens, onLens, selected, onSelect, focus }: Props) {
  useLocale()
  const [ns, setNs] = useState('*')
  const [showSystem, setShowSystem] = useState(false)
  const [problems, setProblems] = useState(false)
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 })
  const [size, setSize] = useState({ w: 800, h: 600 })
  const wrap = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)
  /** True once the user pans/zooms; until then the map re-fits whenever its area changes size. */
  const touched = useRef(false)
  const fitRef = useRef<() => void>(() => {})

  const specs = LENSES[lens]
  const lanes = useMemo(() => new Set(specs.map((s) => s.lane)), [specs])
  const nodes = useMemo(() => visibleNodes(graph, lanes, ns, showSystem, problems), [graph, lanes, ns, showSystem, problems])
  const edges = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id))
    return graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to))
  }, [graph, nodes])
  const lay = useMemo(() => layout(nodes, edges, specs), [nodes, edges, specs])

  // ------------------------------------------------------------- viewport
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setSize({ w: el.clientWidth, h: el.clientHeight })
      if (!touched.current) fitRef.current()
    })
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  const fit = useCallback(() => {
    const el = wrap.current
    if (!el || !el.clientWidth) return
    touched.current = false
    const w = el.clientWidth, h = el.clientHeight
    const k = Math.min(1.1, (w - PAD * 2) / Math.max(1, lay.width), (h - PAD * 2) / Math.max(1, lay.height))
    const kk = Math.max(0.18, k)
    setView({ k: kk, x: (w - lay.width * kk) / 2, y: Math.max(PAD / 2, (h - lay.height * kk) / 2) })
  }, [lay])
  fitRef.current = fit
  useEffect(() => { fit() }, [fit])

  const centerOn = useCallback((id: string) => {
    const p = lay.pos.get(id)
    const el = wrap.current
    if (!p || !el) return
    touched.current = true
    setView((v) => {
      const k = Math.max(v.k, 0.85)
      return { k, x: el.clientWidth / 2 - (p.x + NODE_W / 2) * k, y: el.clientHeight / 2 - (p.y + NODE_H / 2) * k }
    })
  }, [lay])
  useEffect(() => { if (focus) centerOn(focus.id) }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      touched.current = true
      const r = el.getBoundingClientRect()
      const mx = e.clientX - r.left, my = e.clientY - r.top
      // Trackpads scroll with small deltas and no ctrl: pan. Wheels and pinches zoom.
      if (!e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaY) < 40 && (Math.abs(e.deltaX) > 0 || !Number.isInteger(e.deltaY))) {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
        return
      }
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018))
      setView((v) => {
        const k = Math.min(2.4, Math.max(0.12, v.k * f))
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const zoom = (f: number) => { touched.current = true; setView((v) => {
    const k = Math.min(2.4, Math.max(0.12, v.k * f))
    const mx = size.w / 2, my = size.h / 2
    return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
  }) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); search.current?.focus() }
      if (e.key === 'Escape' && document.activeElement?.tagName !== 'INPUT') onSelect(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onSelect])

  // ------------------------------------------------------------- highlight
  const q = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!q) return null
    return new Set(nodes.filter((n) => `${n.name} ${n.kind} ${n.namespace ?? ''} ${n.status ?? ''} ${(n.tags ?? []).join(' ')}`.toLowerCase().includes(q)).map((n) => n.id))
  }, [nodes, q])
  const focusId = hover ?? selected
  const lit = useMemo(() => (focusId && lay.pos.has(focusId) ? lineage(graph, focusId) : null), [graph, focusId, lay])

  const isDim = (id: string) => (lit ? !lit.has(id) : matches ? !matches.has(id) : false)
  const hotEdge = (e: GEdge) => !!lit && lit.has(e.from) && lit.has(e.to)

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.gnode, .map-controls, .minimap')) return
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (Math.abs(dx) + Math.abs(dy) > 3) { d.moved = true; touched.current = true }
    setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }))
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) onSelect(null)
  }

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const first = matches && nodes.find((n) => matches.has(n.id))
    if (first) { onSelect(first.id); centerOn(first.id) }
  }

  // ------------------------------------------------------------- minimap
  const mm = useMemo(() => {
    const s = Math.min(180 / Math.max(1, lay.width), 120 / Math.max(1, lay.height))
    return { s, w: lay.width * s, h: lay.height * s }
  }, [lay])
  const mmJump = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const lx = (e.clientX - r.left) / mm.s, ly = (e.clientY - r.top) / mm.s
    touched.current = true
    setView((v) => ({ ...v, x: size.w / 2 - lx * v.k, y: size.h / 2 - ly * v.k }))
  }

  const showLabels = !!lit && lit.size < 80
  const nsOptions = graph.namespaces.filter((n) => showSystem || !SYSTEM_NAMESPACES.test(n))

  return (
    <div className="map">
      <div className="toolbar">
        <div className="segmented" role="group" aria-label={t('lens.aria')}>
          {(Object.keys(LENSES) as LensId[]).map((l) => (
            <button key={l} aria-pressed={lens === l} onClick={() => onLens(l)}>{t(`lens.${l}`)}</button>
          ))}
        </div>
        <form className="search" onSubmit={submitSearch}>
          <IconSearch size={15} />
          <input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('map.search')} aria-label={t('map.search')} />
          {query && <button type="button" className="btn ghost icon sm" onClick={() => setQuery('')} aria-label={t('close')}><IconX size={13} /></button>}
          {matches && <span className="rowcount">{matches.size}</span>}
        </form>
        <label className="select">
          <span className="sr-only">{t('map.namespace')}</span>
          <select value={ns} onChange={(e) => setNs(e.target.value)}>
            <option value="*">{t('map.allNs')}</option>
            {nsOptions.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className={`toggle${showSystem ? ' on' : ''}`}><input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} />{t('map.system')}</label>
        <label className={`toggle${problems ? ' on' : ''}`}><input type="checkbox" checked={problems} onChange={(e) => setProblems(e.target.checked)} /><IconFilter size={13} />{t('map.problems')}</label>
        <span className="spacer" />
        <span className="rowcount">{t('map.count', { n: nodes.length, e: edges.length })}</span>
      </div>

      <div ref={wrap} className={`map-wrap${drag.current?.moved ? ' dragging' : ''}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        {!nodes.length && <div className="empty">{t('map.empty')}</div>}
        <div className="map-stage" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="map-svg" width={lay.width + 40} height={lay.height + 40} style={{ overflow: 'visible' }}>
            {lay.lanes.map((b) => (
              <rect key={`${b.lane}`} className="lane-bg" x={b.x - 14} y={b.y - HEADER + 4} width={NODE_W + 28} height={b.h + HEADER + 10} rx={16} />
            ))}
            {edges.map((e) => {
              const a = lay.pos.get(e.from)!, b = lay.pos.get(e.to)!
              const hot = hotEdge(e)
              return <path key={e.id} className={`edge rel-${e.rel}${hot ? ' hot' : lit ? ' dim' : ''}`} d={edgePath(a, b)} />
            })}
            {showLabels && edges.filter(hotEdge).map((e) => {
              const a = lay.pos.get(e.from)!, b = lay.pos.get(e.to)!
              const fwd = a.x <= b.x
              const x = ((fwd ? a.x + NODE_W : a.x) + (fwd ? b.x : b.x + NODE_W)) / 2
              const y = (a.y + b.y) / 2 + NODE_H / 2
              return <text key={`l-${e.id}`} className="edge-label" x={x} y={y - 5} textAnchor="middle">{t(`rel.${e.rel}`)}</text>
            })}
          </svg>
          {lay.lanes.map((b) => (
            <div key={`h-${b.lane}`} className="lane-head" style={{ left: b.x, top: b.y - HEADER + 8, width: NODE_W }}>
              <span>{t(`lane.${b.lane}`)}</span><span className="count">{b.count}</span>
            </div>
          ))}
          {nodes.map((n) => {
            const p = lay.pos.get(n.id)
            if (!p) return null
            const sub = [kindLabel(n), n.status ?? n.namespace].filter(Boolean).join(' · ')
            return (
              <button
                key={n.id}
                className={`gnode h-${n.health}${selected === n.id ? ' sel' : ''}${isDim(n.id) ? ' dim' : ''}${matches?.has(n.id) ? ' match' : ''}`}
                style={{ left: p.x, top: p.y, width: NODE_W, height: NODE_H }}
                onPointerEnter={() => setHover(n.id)}
                onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                onClick={() => onSelect(selected === n.id ? null : n.id)}
                title={`${n.kind}${n.namespace ? ` · ${n.namespace}` : ''}\n${n.name}${n.status ? `\n${n.status}` : ''}`}
              >
                <KindIcon node={n} />
                <span className="gn-text">
                  <span className="gn-name">{n.name}</span>
                  <span className="gn-sub">{sub}</span>
                </span>
                <HealthDot health={n.health} />
                {n.namespace && <span className="gn-ns">{n.namespace}</span>}
              </button>
            )
          })}
        </div>

        <div className="map-controls">
          <button className="btn icon" onClick={() => zoom(1.25)} aria-label={t('map.zoomIn')} title={t('map.zoomIn')}><IconPlus /></button>
          <button className="btn icon" onClick={() => zoom(0.8)} aria-label={t('map.zoomOut')} title={t('map.zoomOut')}><IconMinus /></button>
          <button className="btn icon" onClick={fit} aria-label={t('map.fit')} title={t('map.fit')}><IconFit /></button>
        </div>

        {nodes.length > 0 && (
          <div className="minimap">
            <svg width={mm.w} height={mm.h} onPointerDown={mmJump} onPointerMove={(e) => { if (e.buttons) mmJump(e) }}>
              {nodes.map((n) => {
                const p = lay.pos.get(n.id)
                return p ? <rect key={n.id} className={`mm-node h-${n.health}${isDim(n.id) ? ' dim' : ''}`} x={p.x * mm.s} y={p.y * mm.s} width={Math.max(2, NODE_W * mm.s)} height={Math.max(1.5, NODE_H * mm.s)} rx={1} /> : null
              })}
              <rect className="mm-view" x={(-view.x / view.k) * mm.s} y={(-view.y / view.k) * mm.s} width={(size.w / view.k) * mm.s} height={(size.h / view.k) * mm.s} rx={2} />
            </svg>
          </div>
        )}

        <div className="map-legend">
          {(['ok', 'warn', 'bad', 'progress', 'idle'] as const).map((h) => <span key={h}><HealthDot health={h} />{t(`health.${h}`)}</span>)}
          <span className="muted legend-hint">{t('map.hint')}</span>
        </div>
      </div>
    </div>
  )
}
