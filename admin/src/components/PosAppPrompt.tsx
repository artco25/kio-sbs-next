import { MonitorSmartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getAppPref, markTried, openInApp, setAppPref, triedThisSession, detectRunningApp } from '../lib/posApp'
import type { SuiteKey } from '../lib/suites'
import { Button, Modal, Switch, useFeedback } from './ui'

/** Al entrar a la suite Punto de venta: ofrece abrir la app instalada (opcional). Si dice que no, se trabaja en la web. */
export function PosAppPrompt({ suite }: { suite: SuiteKey | null }) {
  const { toast } = useFeedback()
  const [open, setOpen] = useState(false)
  const [running, setRunning] = useState(false)
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)

  async function run(silent: boolean) {
    setBusy(true)
    const { result, message } = await openInApp()
    setBusy(false)
    if (result === 'handed') toast('Sesión enviada a la app del POS. Cambia a su ventana para seguir.')
    else if (result === 'launched') toast('POS abierto en la app con tu sesión.')
    else if (result === 'not-found') { if (!silent) toast('No se pudo abrir la app. Ábrela una vez a mano (versión 1.3.0 o superior) para vincularla con la web. Mientras tanto sigues en la web.', 'error') }
    else if (!silent) toast(message || 'No se pudo abrir la app. Seguirás en la web.', 'error')
  }

  useEffect(() => {
    if (suite !== 'pos' || triedThisSession()) return
    const pref = getAppPref()
    if (pref === 'never') return
    markTried()
    if (pref === 'always') { void run(true); return }
    void detectRunningApp().then((r) => { setRunning(!!r); setOpen(true) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suite])

  const answer = async (yes: boolean) => {
    setOpen(false)
    if (remember) setAppPref(yes ? 'always' : 'never')
    if (yes) await run(false)
  }

  return (
    <Modal open={open} onClose={() => answer(false)} title="¿Abrir el punto de venta en la app?" subtitle={running ? 'Detectamos la app KIO SBS POS abierta en este equipo.' : 'Si tienes la app KIO SBS POS instalada en este equipo, podemos abrirla con tu sesión.'} size="sm">
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-2xl bg-brand-50 p-4 text-sm text-ink">
          <MonitorSmartphone size={20} className="mt-0.5 shrink-0 text-brand-700" />
          <p>Entrarás directo, sin escribir tu clave otra vez. Si prefieres, sigue trabajando aquí en la web: es opcional.</p>
        </div>
        <Switch checked={remember} onChange={setRemember} label="Recordar mi elección en este navegador" />
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={() => answer(false)}>Seguir en la web</Button>
          <Button icon={MonitorSmartphone} loading={busy} onClick={() => answer(true)}>Abrir en la app</Button>
        </div>
      </div>
    </Modal>
  )
}
