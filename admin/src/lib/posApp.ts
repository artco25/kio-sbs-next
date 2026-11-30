import { gql } from './gql'

/** Traspaso web → app POS instalada (servidor local de la app + esquema kiosbs://). */
export type AppPref = 'ask' | 'always' | 'never'

const PORTS = [47820, 47821, 47822, 47823, 47824]
const PREF_KEY = 'kio_pos_app_pref'
const SESSION_KEY = 'kio_pos_app_tried'

export function getAppPref(): AppPref {
  try {
    const v = localStorage.getItem(PREF_KEY)
    return v === 'always' || v === 'never' ? v : 'ask'
  } catch {
    return 'ask'
  }
}
export function setAppPref(p: AppPref) {
  try {
    if (p === 'ask') localStorage.removeItem(PREF_KEY)
    else localStorage.setItem(PREF_KEY, p)
  } catch {
    /* sin almacenamiento */
  }
}
/** Una sola vez por sesión del navegador (evita reabrir la app cada vez que se entra al módulo). */
export const triedThisSession = () => {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}
export const markTried = () => {
  try {
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch {
    /* ignore */
  }
}

/** Busca el POS abierto en este equipo. null = no detectado (cerrado, no instalado o el navegador lo bloquea). */
export async function detectRunningApp(): Promise<{ port: number; version: string } | null> {
  const probes = PORTS.map(async (port) => {
    const r = await fetch(`http://127.0.0.1:${port}/ping`, { signal: AbortSignal.timeout(1500) })
    const d = await r.json()
    if (d?.app !== 'kio-sbs-pos') throw new Error('otro servicio')
    return { port, version: String(d.version ?? '') }
  })
  try {
    return await Promise.any(probes)
  } catch {
    return null
  }
}

export type OpenResult = 'handed' | 'launched' | 'not-found' | 'error'

/** Pasa la sesión a la app: si está abierta, directo; si no, intenta abrirla por kiosbs:// y detecta si existe. */
export async function openInApp(): Promise<{ result: OpenResult; message?: string }> {
  let code: string
  try {
    code = (await gql<{ createHandoff: string }>(`mutation { createHandoff }`)).createHandoff
  } catch (e) {
    return { result: 'error', message: (e as Error).message }
  }
  const running = await detectRunningApp()
  if (running) {
    try {
      const r = await fetch(`http://127.0.0.1:${running.port}/handoff`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
        signal: AbortSignal.timeout(8000),
      })
      const d = await r.json().catch(() => ({}))
      if (r.ok && d.ok) return { result: 'handed' }
      return { result: 'error', message: d.error || `La app respondió ${r.status}` }
    } catch (e) {
      return { result: 'error', message: (e as Error).message }
    }
  }
  // App cerrada: se intenta lanzar por el esquema. Si el navegador abre la app, la ventana pierde el foco.
  return new Promise((resolve) => {
    let left = false
    const onBlur = () => { left = true }
    const onHide = () => { if (document.hidden) left = true }
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onHide)
    const iframe = document.createElement('iframe')
    iframe.style.display = 'none'
    iframe.src = `kiosbs://handoff?code=${code}`
    document.body.appendChild(iframe)
    setTimeout(() => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onHide)
      iframe.remove()
      resolve({ result: left ? 'launched' : 'not-found' })
    }, 3000)
  })
}
