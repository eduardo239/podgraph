import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildGraph } from './core/build'
import { emptyInventory, ingestValue, parseText } from './core/ingest'
import type { Inventory, K8sObject } from './core/types'
import { demoSnapshot, type DemoId } from './demo/demo'
import { t } from './i18n'
import { useLocale } from './i18n'
import { Explorer } from './components/Explorer'
import { IconMoon, IconSun, IconUpload } from './components/Icons'
import { Landing } from './components/Landing'
import { LanguagePicker } from './components/LanguagePicker'

type Theme = 'light' | 'dark'

function storedTheme(): Theme | null {
  try {
    const v = localStorage.getItem('pod-graph-theme')
    return v === 'light' || v === 'dark' ? v : null
  } catch { return null }
}

const objKey = (o: K8sObject) => `${o.kind}/${o.metadata.namespace ?? ''}/${o.metadata.name}`

/** Merges b into a; later files win on conflicts. */
function merge(a: Inventory, b: Inventory): Inventory {
  const objs = new Map(a.objects.map((o) => [objKey(o), o]))
  for (const o of b.objects) objs.set(objKey(o), o)
  const builds = new Map(a.builds.map((x) => [`${x.system}/${x.id}`, x]))
  for (const x of b.builds) builds.set(`${x.system}/${x.id}`, x)
  const repos = new Map(a.repos.map((x) => [x.name, x]))
  for (const x of b.repos) repos.set(x.name, { ...repos.get(x.name), ...x })
  const cloud = new Map(a.cloud.map((x) => [x.id ?? x.name, x]))
  for (const x of b.cloud) cloud.set(x.id ?? x.name, x)
  return {
    cluster: { ...a.cluster, ...b.cluster, nodePools: b.cluster.nodePools ?? a.cluster.nodePools },
    objects: [...objs.values()], builds: [...builds.values()], repos: [...repos.values()], cloud: [...cloud.values()],
    sources: [...new Set([...a.sources, ...b.sources])], warnings: b.warnings,
  }
}

export function App() {
  useLocale()
  const [inv, setInv] = useState<Inventory | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [theme, setTheme] = useState<Theme | null>(storedTheme)
  const input = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const invRef = useRef<Inventory | null>(null)
  invRef.current = inv

  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme
    else delete document.documentElement.dataset.theme
  }, [theme])

  const systemDark = typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = theme ? theme === 'dark' : systemDark
  const toggleTheme = () => {
    const next: Theme = isDark ? 'light' : 'dark'
    setTheme(next)
    try { localStorage.setItem('pod-graph-theme', next) } catch { /* ignore */ }
  }
  const topActions = (
    <div className="top-actions">
      <LanguagePicker />
      <button className="btn ghost icon" onClick={toggleTheme} aria-label={t(isDark ? 'theme.light' : 'theme.dark')} title={t(isDark ? 'theme.light' : 'theme.dark')}>
        {isDark ? <IconSun /> : <IconMoon />}
      </button>
    </div>
  )

  const openFiles = useCallback(async (files: File[], append: boolean) => {
    if (!files.length) return
    setError(null)
    setNotice(null)
    setLoading(true)
    try {
      const next = emptyInventory()
      for (const f of files) {
        const before = next.objects.length + next.builds.length + next.repos.length + next.cloud.length + Object.keys(next.cluster).length
        try {
          for (const doc of parseText(f.name, await f.text())) ingestValue(next, doc)
        } catch (e) {
          throw new Error(t('error.read', { name: f.name, msg: (e as Error).message }))
        }
        const after = next.objects.length + next.builds.length + next.repos.length + next.cloud.length + Object.keys(next.cluster).length
        if (after === before) next.warnings.push(f.name)
        else next.sources.push(f.name)
      }
      if (!next.sources.length) throw new Error(t('error.nothing'))
      const merged = append && invRef.current ? merge(invRef.current, next) : next
      setInv(merged)
      if (next.warnings.length) setNotice(t('error.skipped', { names: next.warnings.join(', ') }))
    } catch (e) {
      console.error(e)
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  const openDemo = useCallback((id: DemoId) => {
    const next = emptyInventory()
    ingestValue(next, demoSnapshot(id))
    next.sources.push(`demo-${id}.json`)
    setError(null)
    setNotice(null)
    setInv(next)
  }, [])

  const graph = useMemo(() => (inv ? buildGraph(inv) : null), [inv])
  useEffect(() => { document.title = graph ? `${graph.cluster.name} · Pod Graph` : 'Pod Graph' }, [graph])

  // Global drag & drop
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')
    const enter = (e: DragEvent) => { if (hasFiles(e)) { dragDepth.current++; setDragOver(true) } }
    const leave = () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragOver(false) }
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      dragDepth.current = 0
      setDragOver(false)
      const fs = [...(e.dataTransfer?.files ?? [])]
      if (fs.length) openFiles(fs, !!invRef.current)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [openFiles])

  return (
    <>
      {graph ? (
        <Explorer graph={graph} topActions={topActions} notice={notice} onDismissNotice={() => setNotice(null)}
          onAdd={() => input.current?.click()} onClose={() => { setInv(null); setNotice(null) }} />
      ) : (
        <Landing onFiles={(fs) => openFiles(fs, false)} onDemo={openDemo} error={error} topActions={topActions} />
      )}
      <input ref={input} type="file" multiple accept=".json,.yaml,.yml,.ndjson,.jsonl,.txt" hidden
        onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; openFiles(fs, true) }} />
      {graph && error && (
        <div className="overlay" onClick={() => setError(null)}>
          <div className="overlay-card" role="alertdialog">
            <strong>{t('error.title')}</strong>
            <p className="muted">{error}</p>
            <button className="btn" onClick={() => setError(null)}>{t('ok')}</button>
          </div>
        </div>
      )}
      {loading && (
        <div className="overlay" aria-live="polite">
          <div className="overlay-card"><div className="spinner" /><b>{t('loading.reading')}</b><p className="muted" style={{ margin: '4px 0 0' }}>{t('loading.local')}</p></div>
        </div>
      )}
      {dragOver && !loading && (
        <div className="overlay">
          <div className="overlay-card drop-target"><IconUpload size={30} /><h2 style={{ margin: '10px 0 0' }}>{t('drop.release')}</h2></div>
        </div>
      )}
    </>
  )
}
