import { useSyncExternalStore } from 'react'
import { en } from './en'
import { es } from './es'
import { pt, type Dict, type Key } from './pt'

export type { Key } from './pt'
export type Locale = 'pt' | 'en' | 'es'
export type Params = Record<string, string | number>

export const LOCALES: { id: Locale; label: string; short: string; bcp47: string }[] = [
  { id: 'en', label: 'English', short: 'EN', bcp47: 'en-US' },
  { id: 'pt', label: 'Português', short: 'PT', bcp47: 'pt-BR' },
  { id: 'es', label: 'Español', short: 'ES', bcp47: 'es-ES' },
]

const DICTS: Record<Locale, Dict> = { pt, en, es }
const STORAGE_KEY = 'pod-graph-lang'

function detect(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'pt' || saved === 'en' || saved === 'es') return saved
  } catch { /* storage unavailable */ }
  const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []
  for (const l of langs) {
    const base = String(l).toLowerCase().slice(0, 2)
    if (base === 'pt' || base === 'en' || base === 'es') return base
  }
  return 'en'
}

let current: Locale = detect()
const listeners = new Set<() => void>()

export function getLocale(): Locale {
  return current
}

/** BCP 47 tag of the current locale, for Intl number/date formatting. */
export function intlLocale(): string {
  return LOCALES.find((l) => l.id === current)!.bcp47
}

export function setLocale(l: Locale) {
  if (l === current) return
  current = l
  try { localStorage.setItem(STORAGE_KEY, l) } catch { /* ignore */ }
  if (typeof document !== 'undefined') document.documentElement.lang = intlLocale()
  listeners.forEach((fn) => fn())
}

export function isKey(k: string): k is Key {
  return k in pt
}

function interpolate(s: string, params?: Params): string {
  if (!params) return s
  return s.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = params[name]
    if (v === undefined) return m
    return typeof v === 'number' ? v.toLocaleString(intlLocale()) : v
  })
}

export function t(key: Key, params?: Params): string {
  return interpolate(DICTS[current][key] ?? pt[key] ?? key, params)
}

/** Translates a property key (`p.<name>`), falling back to the bare name. */
export function propKey(k: string): string {
  return isKey(k) ? t(k) : k.replace(/^p\./, '')
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Re-renders the component whenever the language changes. */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, getLocale)
}

if (typeof document !== 'undefined') document.documentElement.lang = intlLocale()
