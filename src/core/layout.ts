import type { GEdge, GNode, Graph, Lane } from './types'

export type LensId = 'all' | 'delivery' | 'traffic' | 'deps' | 'infra'
export interface LaneSpec { lane: Lane; col: number; band: number }

/**
 * Each lens is a set of lanes placed on a grid. "all" uses two bands so that
 * configuration / identity / cloud sit right under the traffic lanes, keeping
 * workload → dependency edges short.
 */
export const LENSES: Record<LensId, LaneSpec[]> = {
  all: [
    { lane: 'source', col: 0, band: 0 }, { lane: 'delivery', col: 1, band: 0 }, { lane: 'artifact', col: 2, band: 0 },
    { lane: 'workload', col: 3, band: 0 },
    { lane: 'network', col: 4, band: 0 }, { lane: 'edge', col: 5, band: 0 }, { lane: 'entry', col: 6, band: 0 },
    { lane: 'config', col: 4, band: 1 }, { lane: 'identity', col: 5, band: 1 }, { lane: 'cloud', col: 6, band: 1 },
  ],
  delivery: [
    { lane: 'source', col: 0, band: 0 }, { lane: 'delivery', col: 1, band: 0 }, { lane: 'artifact', col: 2, band: 0 }, { lane: 'workload', col: 3, band: 0 },
  ],
  traffic: [
    { lane: 'entry', col: 0, band: 0 }, { lane: 'edge', col: 1, band: 0 }, { lane: 'network', col: 2, band: 0 },
    { lane: 'workload', col: 3, band: 0 }, { lane: 'pod', col: 4, band: 0 },
  ],
  deps: [
    { lane: 'workload', col: 0, band: 0 }, { lane: 'config', col: 1, band: 0 }, { lane: 'identity', col: 1, band: 1 }, { lane: 'cloud', col: 2, band: 0 },
  ],
  infra: [
    { lane: 'workload', col: 0, band: 0 }, { lane: 'pod', col: 1, band: 0 }, { lane: 'node', col: 2, band: 0 }, { lane: 'pool', col: 3, band: 0 },
  ],
}

export const NODE_W = 232
export const NODE_H = 56
const GAP_Y = 12
const STEP = NODE_H + GAP_Y
export const COL_GAP = 104
const BAND_GAP = 84
export const HEADER = 44

export interface Pos { x: number; y: number }
export interface LaneBox { lane: Lane; col: number; band: number; x: number; y: number; h: number; count: number }
export interface Layout { pos: Map<string, Pos>; width: number; height: number; lanes: LaneBox[] }

export function layout(nodes: GNode[], edges: GEdge[], specs: LaneSpec[]): Layout {
  const specOf = new Map(specs.map((s) => [s.lane, s]))
  const lanes = new Map<Lane, GNode[]>()
  for (const s of specs) lanes.set(s.lane, [])
  for (const n of nodes) lanes.get(n.lane)?.push(n)
  for (const list of lanes.values()) {
    list.sort((a, b) => (a.namespace ?? '').localeCompare(b.namespace ?? '') || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  }

  const adj = new Map<string, string[]>()
  for (const e of edges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to])
    adj.set(e.to, [...(adj.get(e.to) ?? []), e.from])
  }
  const laneOf = new Map(nodes.map((n) => [n.id, n.lane]))
  const order = [...specs].sort((a, b) => a.col - b.col || a.band - b.band)

  // 1. Ordering: barycentric sweeps to reduce crossings.
  const rank = new Map<string, number>()
  const setRanks = () => { for (const list of lanes.values()) list.forEach((n, i) => rank.set(n.id, list.length > 1 ? i / (list.length - 1) : 0.5)) }
  setRanks()
  for (let it = 0; it < 8; it++) {
    const seq = it % 2 === 0 ? order : [...order].reverse()
    for (const s of seq) {
      const list = lanes.get(s.lane)!
      const bary = new Map<string, number>()
      for (const n of list) {
        const ns = (adj.get(n.id) ?? []).filter((m) => laneOf.get(m) !== s.lane && rank.has(m))
        bary.set(n.id, ns.length ? ns.reduce((acc, m) => acc + rank.get(m)!, 0) / ns.length : rank.get(n.id)!)
      }
      list.sort((a, b) => bary.get(a.id)! - bary.get(b.id)!)
      list.forEach((n, i) => rank.set(n.id, list.length > 1 ? i / (list.length - 1) : 0.5))
    }
  }

  // 2. Coordinates: pull each node toward its neighbours while keeping order and spacing (isotonic regression).
  const y = new Map<string, number>()
  const maxLen = Math.max(1, ...[...lanes.values()].map((l) => l.length))
  for (const list of lanes.values()) {
    const off = ((maxLen - list.length) * STEP) / 2
    list.forEach((n, i) => y.set(n.id, off + i * STEP))
  }
  for (let it = 0; it < 6; it++) {
    const seq = it % 2 === 0 ? order : [...order].reverse()
    for (const s of seq) {
      const list = lanes.get(s.lane)!
      if (!list.length) continue
      const target = list.map((n, i) => {
        const ns = (adj.get(n.id) ?? []).filter((m) => laneOf.get(m) !== s.lane && y.has(m) && specOf.get(laneOf.get(m)!)?.band === s.band)
        const d = ns.length ? ns.reduce((a, m) => a + y.get(m)!, 0) / ns.length : y.get(n.id)!
        return d - i * STEP
      })
      const z = isotonic(target)
      list.forEach((n, i) => y.set(n.id, z[i] + i * STEP))
    }
  }

  // 3. Normalise each band to start at 0, then stack bands.
  const bands = [...new Set(specs.map((s) => s.band))].sort()
  const pos = new Map<string, Pos>()
  const boxes: LaneBox[] = []
  let bandTop = HEADER
  let width = 0
  for (const b of bands) {
    const bandSpecs = specs.filter((s) => s.band === b)
    const ys = bandSpecs.flatMap((s) => lanes.get(s.lane)!.map((n) => y.get(n.id)!))
    const min = ys.length ? Math.min(...ys) : 0
    const max = ys.length ? Math.max(...ys) + NODE_H : NODE_H
    for (const s of bandSpecs) {
      const x = s.col * (NODE_W + COL_GAP)
      width = Math.max(width, x + NODE_W)
      const list = lanes.get(s.lane)!
      for (const n of list) pos.set(n.id, { x, y: bandTop + y.get(n.id)! - min })
      const ly = list.length ? Math.min(...list.map((n) => pos.get(n.id)!.y)) : bandTop
      const lh = list.length ? Math.max(...list.map((n) => pos.get(n.id)!.y)) + NODE_H - ly : NODE_H
      boxes.push({ lane: s.lane, col: s.col, band: b, x, y: ly, h: lh, count: list.length })
    }
    bandTop += max - min + BAND_GAP + HEADER
  }
  return { pos, width, height: bandTop - BAND_GAP, lanes: boxes }
}

/** Pool-adjacent-violators: closest non-decreasing sequence (least squares). */
export function isotonic(t: number[]): number[] {
  const val: number[] = []
  const w: number[] = []
  for (const v of t) {
    val.push(v); w.push(1)
    while (val.length > 1 && val[val.length - 2] > val[val.length - 1]) {
      const b = val.pop()!, wb = w.pop()!
      const a = val.pop()!, wa = w.pop()!
      val.push((a * wa + b * wb) / (wa + wb)); w.push(wa + wb)
    }
  }
  const out: number[] = []
  val.forEach((v, i) => { for (let k = 0; k < w[i]; k++) out.push(v) })
  return out
}

/** Every node reachable upstream (via incoming edges) and downstream (via outgoing edges). */
export function lineage(g: Graph, id: string): Set<string> {
  const seen = new Set([id])
  const walk = (start: string, dir: 'in' | 'out') => {
    const stack = [start]
    while (stack.length) {
      const cur = stack.pop()!
      for (const e of (dir === 'in' ? g.in : g.out).get(cur) ?? []) {
        const next = dir === 'in' ? e.from : e.to
        if (!seen.has(next)) { seen.add(next); stack.push(next) }
      }
    }
  }
  walk(id, 'in')
  walk(id, 'out')
  return seen
}
