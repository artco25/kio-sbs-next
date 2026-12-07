import { Download, Eye, Flame, Globe, Maximize2, MapPin, MousePointerClick, Radio, Sparkles, Mail, MessageCircle, Trash2, UserRoundCheck, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { KpiCard } from '../../components/charts'
import { WorldMap, type MapPoint } from '../../components/WorldMap'
import { Badge, Button, Card, DataTable, EmptyState, ErrorBox, Field, FilterSelect, Modal, PageHeader, Select, Textarea, Toolbar, useFeedback, type Column, type Tone } from '../../components/ui'
import { useAuth } from '../../lib/auth'
import { dateTime, qty, relative } from '../../lib/format'
import { gql } from '../../lib/gql'
import { useGql } from '../../lib/useGql'

/**
 * Prospectos de la web de ARTIX (artixco.tech): quién visita, desde qué país, qué le interesó y quién dejó sus datos.
 * Las tablas web_* viven en el mismo D1 pero NO se sincronizan a las apps de los clientes.
 */
type Interests = { modules?: Record<string, number>; venues?: Record<string, number>; pages?: Record<string, number> }
type Visitor = {
  id: string; firstSeenAt: string | null; lastSeenAt: string | null; visits: number
  country: string | null; region: string | null; city: string | null; lang: string | null; timezone: string | null; device: string | null
  referrer: string | null; utmSource: string | null; utmMedium: string | null; utmCampaign: string | null
  os: string | null; browser: string | null; screen: string | null; entryPath: string | null; sourceKind: string | null
  engagedSeconds: number; maxScroll: number; priceViews: number; formStarts: number; score: number
  interests: Interests | null; profile: Record<string, string> | null; demo: number; wa: number
  name: string | null; company: string | null; email: string | null; phone: string | null; message: string | null; service: string | null; leadAt: string | null
  optIn: boolean; topic: string | null
  status: string; notes: string | null
  events?: { at: string; type: string; key: string | null; path: string | null }[]
  chats?: { at: string; role: string; content: string }[]
}
type PlanItem = { key: string; label: string; why: string; period: string; price: number | null; currency: string }
type DraftItem = PlanItem & { on: boolean; amount: string }
type Count = { key: string; count: number }
type LiveHit = { at: string; kind: string; path: string | null; country: string | null; city: string | null; lat: number; lon: number }
type Live = { visits: number; views: number; leads: number; hits: LiveHit[]; perMinute: Count[]; cities: Count[]; paths: Count[] }
type CityStat = { city: string; country: string | null; lat: number | null; lon: number | null; count: number }
type Traffic = { views: number; landings: number; leads: number; daily: { day: string; views: number; landings: number }[]; paths: Count[]; landingPaths: Count[]; countries: Count[]; sources: Count[]; devices: Count[]; events: Count[] }
type Stats = { total: number; leads: number; optIn: number; hot: number; sources: Count[]; active7: number; countries: Count[]; modules: Count[]; venues: Count[] }

const FIELDS = `id firstSeenAt lastSeenAt visits country region city lang timezone device referrer os browser screen entryPath sourceKind engagedSeconds maxScroll priceViews formStarts score utmSource utmMedium utmCampaign interests profile demo wa name company email phone message service leadAt optIn topic status notes`
const MODULE: Record<string, string> = { kio: 'KIO SBS', sedna: 'Sedna', auto: 'Automatización', integ: 'Integraciones', shop: 'E-commerce', data: 'Datos e IA', custom: 'A la medida' }
const VENUE: Record<string, string> = { bodega: 'Bodega y WMS', tienda: 'Tienda e inventario', salon: 'Salón de belleza', restaurante: 'Restaurante', ferreteria: 'Ferretería', veterinaria: 'Clínica veterinaria', comida: 'Puesto de comida' }
const STATUS: Record<string, [string, Tone]> = {
  visitor: ['Visitante', 'neutral'], lead: ['Lead nuevo', 'info'], contacted: ['Contactado', 'brand'], proposal: ['Propuesta enviada', 'warning'], won: ['Ganado', 'success'], lost: ['Perdido', 'danger'],
}
const SOURCE: Record<string, string> = { direct: 'Directo', search: 'Buscadores', social: 'Redes sociales', email: 'Correo', campaign: 'Campañas', referral: 'Otro sitio' }
const SCREEN: Record<string, string> = { sm: 'pantalla pequeña', md: 'pantalla mediana', lg: 'pantalla grande' }
/** Temperatura del interés: ≥60 caliente, 30-59 tibio. */
const PROFILE_LABEL: Record<string, string> = { negocio: 'Negocio', sedes: 'Sedes', personas: 'Personas', dolor: 'Lo que le duele', interes: 'Le interesa', urgencia: 'Urgencia', pais: 'País', recomendado: 'Recomendado' }
const heat = (n: number): [string, Tone] => (n >= 60 ? ['Caliente', 'danger'] : n >= 30 ? ['Tibio', 'warning'] : ['Frío', 'neutral'])
const minutes = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`)
const DEVICE: Record<string, string> = { mobile: 'Celular', desktop: 'Computador' }
const EVENT: Record<string, string> = {
  wa: 'Clic en WhatsApp', demo: 'Abrió el demo', price_view: 'Vio planes o precios', form_start: 'Empezó un formulario',
  chat_open: 'Abrió el asistente', chat_accept: 'Aceptó la política del chat', chat_msg: 'Escribió al asistente', chat_info: 'Usó el modo informativo', chat_form: 'Pidió dejar sus datos en el chat',
  proposal_auto: 'Le salió el popup de propuesta', proposal_click: 'Pulsó «Quiero una propuesta»',
}
const eventLabel = (k: string) => EVENT[k] ?? (k.startsWith('lead:') ? `Dejó sus datos (${k.slice(5)})` : k.startsWith('module:') ? `Tocó módulo ${MODULE[k.slice(7)] ?? k.slice(7)}` : k.startsWith('venue:') ? `Eligió negocio ${VENUE[k.slice(6)] ?? k.slice(6)}` : k)
const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['es'], { type: 'region' }) : null
const countryName = (c: string | null) => { if (!c) return 'Desconocido'; try { return names?.of(c) ?? c } catch { return c } }
const flag = (c: string | null) => (c && /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map((x) => 127397 + x.charCodeAt(0))) : '🌐')

const topOf = (r?: Record<string, number>) => Object.entries(r ?? {}).sort((a, b) => b[1] - a[1])
const interestLabels = (v: Visitor) => [
  ...topOf(v.interests?.venues).filter(([k]) => VENUE[k]).map(([k]) => VENUE[k]!),
  ...topOf(v.interests?.modules).filter(([k]) => MODULE[k]).map(([k]) => MODULE[k]!),
]

/** Qué solución ofrecerle y cuál es el siguiente paso, según lo que hizo (solo señales de uso del sitio). */
function advice(v: Visitor) {
  const venue = topOf(v.interests?.venues).find(([k]) => VENUE[k])?.[0]
  const mod = topOf(v.interests?.modules).find(([k]) => MODULE[k])?.[0]
  const said = v.profile?.recomendado || v.profile?.interes
  const solution = said ? said : venue ? `KIO SBS para ${(VENUE[venue] ?? venue).toLowerCase()}` : mod ? (MODULE[mod] ?? mod) : 'Aún sin señal clara: preguntar a qué se dedica su negocio'
  const hasContact = !!(v.email || v.phone)
  const next = v.score >= 60
    ? hasContact ? 'Escribirle hoy con una propuesta concreta.' : 'Muy interesado pero anónimo: el asesor de IA o el popup pueden pedirle sus datos.'
    : v.score >= 30 ? (hasContact ? 'Enviar una propuesta corta y una demo.' : 'Esperar otra visita; ya está comparando.') : 'Solo explorando: no insistir todavía.'
  return { solution, next }
}

/** Texto base de propuesta según lo que miró la persona. */
function proposalText(v: Visitor) {
  const labels = interestLabels(v)
  const first = (v.name ?? '').split(' ')[0] || 'hola'
  const topic = labels.length ? labels.slice(0, 2).join(' y ') : 'software a la medida'
  const where = v.country ? ` en ${countryName(v.country)}` : ''
  return `Hola ${first}, soy Roberto Molina, de ARTIX. Vi tu interés en ${topic}${where} y quiero proponerte una conversación corta para mostrarte cómo lo resolvemos con KIO SBS y soluciones a la medida. ¿Te sirve esta semana una llamada de 20 minutos?\n\nRoberto Molina G.\nCEO | Solution Architect · ARTIX\nhttps://artixco.tech`
}

function csv(rows: Visitor[]) {
  const cols = ['Puntaje', 'Temperatura', 'Solución sugerida', 'Cómo llegó', 'Tiempo activo (s)', 'Lectura máx. (%)', 'Vio precios', 'Nombre', 'Empresa', 'Correo', 'Teléfono', 'Acepta campañas', 'Tipo de negocio', 'País', 'Ciudad', 'Estado', 'Intereses', 'Visitas', 'Demo', 'WhatsApp', 'Primera visita', 'Última visita', 'Origen', 'Mensaje']
  const esc = (x: unknown) => `"${String(x ?? '').replace(/"/g, '""')}"`
  const lines = rows.map((v) => [v.score, heat(v.score)[0], advice(v).solution, SOURCE[v.sourceKind ?? 'direct'] ?? v.sourceKind, v.engagedSeconds, v.maxScroll, v.priceViews, v.name, v.company, v.email, v.phone, v.optIn ? 'Sí' : 'No', v.topic, countryName(v.country), v.city, STATUS[v.status]?.[0] ?? v.status, interestLabels(v).join(' | '), v.visits, v.demo, v.wa, v.firstSeenAt, v.lastSeenAt, v.utmSource ?? v.referrer, v.message].map(esc).join(','))
  const blob = new Blob(['﻿' + [cols.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `prospectos-web-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}

function RegionSwitch({ region, setRegion }: { region: 'americas' | 'world'; setRegion: (r: 'americas' | 'world') => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line p-0.5 text-sm">
      {([['americas', 'Américas'], ['world', 'Mundo']] as const).map(([k, l]) => (
        <button key={k} type="button" onClick={() => setRegion(k)} className={`rounded-md px-3 py-1 ${region === k ? 'bg-brand text-white' : 'text-muted'}`}>{l}</button>
      ))}
    </div>
  )
}

/** Monitor en tiempo real: cada visita es un pulso en el mapa (verde = dejó sus datos). Se actualiza solo. */
function LivePanel({ live, region, setRegion, loading }: { live: Live | null; region: 'americas' | 'world'; setRegion: (r: 'americas' | 'world') => void; loading: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === box.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const now = Date.now()
  const points = useMemo<MapPoint[]>(
    () => (live?.hits ?? []).filter((h) => h.kind !== 'view').map((h, i) => ({
      id: `${h.at}-${i}`, lat: h.lat, lon: h.lon, kind: h.kind === 'lead' ? 'lead' : 'visit', ageMin: (now - Date.parse(h.at)) / 60000,
      label: `${h.city ?? 'Ubicación aproximada'}${h.country ? `, ${countryName(h.country)}` : ''} · ${h.kind === 'lead' ? 'dejó sus datos' : 'visita'} · ${relative(h.at)}${h.path ? ` · ${h.path}` : ''}`,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [live],
  )
  const bars = useMemo(() => {
    const m = new Map((live?.perMinute ?? []).map((x) => [x.key, x.count]))
    const t = Date.now()
    return Array.from({ length: 30 }, (_, i) => { const k = new Date(t - (29 - i) * 60000).toISOString().slice(0, 16); return { k, n: m.get(k) ?? 0 } })
  }, [live])
  const maxBar = Math.max(1, ...bars.map((b) => b.n))
  return (
    <div ref={box} className={`rounded-xl bg-brand-950 p-4 text-white ${full ? 'flex h-screen flex-col overflow-auto' : ''}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2"><span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" /></span><b>En vivo</b><span className="text-sm text-white/60">últimos 30 minutos{loading ? '' : ' · se actualiza solo'}</span></div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-md bg-white/10 px-2.5 py-1"><b>{live?.visits ?? 0}</b> visitas</span>
          <span className="rounded-md bg-white/10 px-2.5 py-1"><b>{live?.views ?? 0}</b> páginas vistas</span>
          <span className="rounded-md bg-emerald-400/20 px-2.5 py-1 text-emerald-300"><b>{live?.leads ?? 0}</b> dejaron datos</span>
          <RegionSwitch region={region} setRegion={setRegion} />
          <button type="button" onClick={() => (full ? void document.exitFullscreen() : void box.current?.requestFullscreen?.())} className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1 hover:bg-white/10"><Maximize2 size={14} />{full ? 'Salir' : 'Pantalla completa'}</button>
        </div>
      </div>
      <WorldMap points={points} region={region} />
      {!points.length && <p className="mt-2 text-center text-sm text-white/60">Sin visitas en los últimos 30 minutos. Cuando alguien entre al sitio aparece aquí con un pulso.</p>}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg bg-white/5 p-3">
          <div className="mb-2 text-sm text-white/70">Páginas vistas por minuto</div>
          <div className="flex h-16 items-end gap-0.5">{bars.map((b) => <div key={b.k} title={`${b.k.slice(11)} UTC · ${b.n}`} className="flex-1 rounded-t bg-sky-300/80" style={{ height: `${Math.max(b.n ? 8 : 2, (b.n / maxBar) * 100)}%` }} />)}</div>
          <div className="mt-1 flex justify-between text-xs text-white/50"><span>hace 30 min</span><span>ahora</span></div>
        </div>
        <div className="rounded-lg bg-white/5 p-3">
          <div className="mb-2 text-sm text-white/70">Ciudades ahora</div>
          {live?.cities.length ? <ul className="space-y-1 text-sm">{live.cities.map((c) => <li key={c.key} className="flex justify-between gap-2"><span className="truncate">{flag(c.key.split(', ').pop() ?? null)} {c.key.split(', ')[0]}</span><b>{c.count}</b></li>)}</ul> : <p className="text-sm text-white/50">Aún nadie.</p>}
        </div>
        <div className="rounded-lg bg-white/5 p-3">
          <div className="mb-2 text-sm text-white/70">Páginas ahora</div>
          {live?.paths.length ? <ul className="space-y-1 text-sm">{live.paths.map((c) => <li key={c.key} className="flex justify-between gap-2"><span className="truncate">{c.key}</span><b>{c.count}</b></li>)}</ul> : <p className="text-sm text-white/50">Aún nadie.</p>}
        </div>
      </div>
    </div>
  )
}

function DailyBars({ rows }: { rows: Traffic['daily'] }) {
  const max = Math.max(1, ...rows.map((r) => r.views))
  if (!rows.length) return <p className="text-sm text-muted">Aún no hay visitas contadas. Empiezan a sumarse cuando se publique la versión nueva del sitio.</p>
  return (
    <div>
      <div className="flex h-32 items-end gap-1">
        {rows.map((r) => (
          <div key={r.day} className="flex h-full flex-1 flex-col justify-end" title={`${r.day}: ${qty(r.landings)} visitas · ${qty(r.views)} páginas vistas`}>
            <div className="rounded-t bg-brand-soft" style={{ height: `${(r.views / max) * 100}%` }}><div className="w-full rounded-t bg-brand" style={{ height: `${r.views ? (r.landings / r.views) * 100 : 0}%` }} /></div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted"><span>{rows[0]!.day}</span><span>{rows[rows.length - 1]!.day}</span></div>
      <div className="mt-1 flex gap-4 text-xs text-muted"><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-brand" />Visitas</span><span><i className="mr-1 inline-block h-2 w-2 rounded-sm bg-brand-soft" />Páginas vistas</span></div>
    </div>
  )
}

function Bars({ items, labels }: { items: Count[]; labels?: Record<string, string> | ((k: string) => string) }) {
  const max = Math.max(1, ...items.map((i) => i.count))
  if (!items.length) return <p className="text-sm text-muted">Aún sin datos.</p>
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.key} className="text-sm">
          <div className="mb-1 flex justify-between gap-3"><span className="truncate">{typeof labels === 'function' ? labels(i.key) : (labels?.[i.key] ?? i.key)}</span><b className="tabular-nums">{qty(i.count)}</b></div>
          <div className="h-1.5 rounded-full bg-brand-soft"><div className="h-full rounded-full bg-brand" style={{ width: `${(i.count / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  )
}

function Detail({ id, onClose, onChanged, canManage }: { id: string | null; onClose: () => void; onChanged: () => void; canManage: boolean }) {
  const { toast, confirm } = useFeedback()
  const { data, error, reload } = useGql<{ webVisitor: Visitor | null }>(`query($id:ID!){ webVisitor(id:$id){ ${FIELDS} events { at type key path } chats { at role content } } }`, { id: id ?? '' }, { skip: !id })
  const v = data?.webVisitor
  const [status, setStatus] = useState<string | null>(null)
  const [notes, setNotes] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const text = msg ?? (v ? proposalText(v) : '')
  const [subject, setSubject] = useState('Propuesta ARTIX')
  const [waText, setWaText] = useState<string | null>(null)
  const [plan, setPlan] = useState<{ summary: string; items: DraftItem[] } | null>(null)
  const [aiBusy, setAiBusy] = useState<'plan' | 'draft' | null>(null)
  const [priceNote, setPriceNote] = useState('')
  const [remember, setRemember] = useState(true)
  const digits = (x: string) => x.replace(/\D/g, '')

  async function startPlan() {
    if (!id) return
    setAiBusy('plan')
    try {
      const r = await gql<{ planWebProposal: { summary: string; items: PlanItem[] } }>(`mutation($id:ID!){ planWebProposal(id:$id){ summary items { key label why period price currency } } }`, { id })
      setPlan({ summary: r.planWebProposal.summary, items: r.planWebProposal.items.map((i) => ({ ...i, on: true, amount: i.price ? String(Math.round(i.price)) : '' })) })
    } catch (e) { toast((e as Error).message, 'error') } finally { setAiBusy(null) }
  }
  async function draftWithAi() {
    if (!id || !plan) return
    const chosen = plan.items.filter((i) => i.on && Number(digits(i.amount)) > 0)
    if (!chosen.length) { toast('Pon el precio de al menos un ítem', 'error'); return }
    setAiBusy('draft')
    try {
      const r = await gql<{ generateWebProposal: { subject: string; body: string; whatsapp: string } }>(
        `mutation($id:ID!,$items:[ProposalItemInput!]!,$n:String,$r:Boolean){ generateWebProposal(id:$id,items:$items,note:$n,remember:$r){ subject body whatsapp } }`,
        { id, items: chosen.map((i) => ({ key: i.key, price: Number(digits(i.amount)), currency: i.currency, period: i.period, why: i.why })), n: priceNote || null, r: remember })
      setMsg(r.generateWebProposal.body); setSubject(r.generateWebProposal.subject); setWaText(r.generateWebProposal.whatsapp)
      toast('Propuesta redactada: revísala y envíala')
    } catch (e) { toast((e as Error).message, 'error') } finally { setAiBusy(null) }
  }
  const setItem = (key: string, patch: Partial<DraftItem>) => setPlan((p) => (p ? { ...p, items: p.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) } : p))

  async function save(patch: { status?: string; notes?: string }) {
    try {
      await gql(`mutation($id:ID!,$s:String,$n:String){ updateWebVisitor(id:$id,status:$s,notes:$n){ id } }`, { id, s: patch.status ?? null, n: patch.notes ?? null })
      toast('Guardado'); onChanged(); void reload()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  async function markSent(kind: 'wa' | 'mail') {
    if (!v) return
    if (kind === 'wa' && v.phone) window.open(`https://wa.me/${v.phone.replace(/\D/g, '')}?text=${encodeURIComponent(waText ?? text)}`, '_blank', 'noopener')
    if (kind === 'mail' && v.email) {
      try {
        await gql(`mutation($id:ID!,$b:String!,$s:String){ sendWebProposal(id:$id,subject:$s,body:$b) }`, { id, b: text, s: subject })
        toast('Propuesta enviada por correo'); onChanged(); void reload()
      } catch (e) { toast((e as Error).message, 'error') }
      return
    }
    if (v.status === 'visitor' || v.status === 'lead' || v.status === 'contacted') await save({ status: 'proposal' })
  }
  async function remove() {
    if (!v || !(await confirm({ title: 'Eliminar prospecto', message: 'Se borra el perfil y su historial. No se puede deshacer.', confirmLabel: 'Eliminar', danger: true }))) return
    try { await gql(`mutation($id:ID!){ deleteWebVisitor(id:$id) }`, { id }); toast('Prospecto eliminado'); onChanged(); onClose() } catch (e) { toast((e as Error).message, 'error') }
  }

  return (
    <Modal open={!!id} onClose={onClose} size="lg" title={v?.name || 'Visitante anónimo'} subtitle={v ? `${flag(v.country)} ${countryName(v.country)}${v.city ? ` · ${v.city}` : ''}` : undefined}>
      {error && <ErrorBox error={error} />}
      {v && (
        <div className="space-y-5 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><div className="text-muted">Contacto {v.optIn ? '· acepta campañas' : '· sin permiso de campañas (solo responder su solicitud)'}</div><div className="font-medium">{[v.company, v.email, v.phone].filter(Boolean).join(' · ') || 'Sin datos de contacto (no puede recibir propuestas)'}</div></div>
            <div><div className="text-muted">Actividad</div><div className="font-medium">{v.visits} visita(s) · demo {v.demo} · WhatsApp {v.wa} · última {relative(v.lastSeenAt)}</div></div>
            <div><div className="text-muted">Origen</div><div className="font-medium">{SOURCE[v.sourceKind ?? 'direct'] ?? 'Directo'}{[v.utmSource, v.utmMedium, v.utmCampaign].filter(Boolean).length ? ` · ${[v.utmSource, v.utmMedium, v.utmCampaign].filter(Boolean).join(' / ')}` : v.referrer ? ` · ${v.referrer}` : ''} · entró por {v.entryPath ?? '—'}</div></div>
            <div><div className="text-muted">Dispositivo</div><div className="font-medium">{[v.device, v.os, v.browser, v.screen ? SCREEN[v.screen] : null, v.lang].filter(Boolean).join(' · ') || '—'}</div></div>
            <div><div className="text-muted">Primera visita</div><div className="font-medium">{dateTime(v.firstSeenAt)}</div></div>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="mb-1 flex flex-wrap items-center gap-2"><span className="text-muted">Interés</span><Badge tone={heat(v.score)[1]}>{heat(v.score)[0]} · {v.score}/100</Badge></div>
            <div className="text-muted">Comportamiento: {minutes(v.engagedSeconds)} activo · lee hasta {v.maxScroll}% · vio planes/precios {v.priceViews} {v.priceViews === 1 ? 'vez' : 'veces'} · empezó formularios {v.formStarts} {v.formStarts === 1 ? 'vez' : 'veces'}</div>
            {!!Object.keys(v.profile ?? {}).length && <div className="mt-1.5"><b>Lo que dijo al asistente:</b> {Object.entries(v.profile ?? {}).map(([k, x]) => `${PROFILE_LABEL[k] ?? k}: ${x}`).join(' · ')}</div>}
            <div className="mt-1.5"><b>Solución a ofrecer:</b> {advice(v).solution}</div>
            <div><b>Siguiente paso:</b> {advice(v).next}</div>
          </div>
          {v.topic && <div className="text-muted">Negocio: <b>{v.topic}</b></div>}
          {v.message && <div className="rounded-lg bg-brand-soft p-3"><div className="text-muted">Mensaje{v.service ? ` · ${v.service}` : ''}</div>{v.message}</div>}
          <div>
            <div className="mb-1.5 text-muted">Intereses</div>
            <div className="flex flex-wrap gap-1.5">
              {topOf(v.interests?.venues).map(([k, n]) => <Badge key={k} tone="brand">{VENUE[k] ?? k} · {n}</Badge>)}
              {topOf(v.interests?.modules).map(([k, n]) => <Badge key={k} tone="info">{MODULE[k] ?? k} · {n}</Badge>)}
              {!interestLabels(v).length && <span className="text-muted">Sin intereses registrados todavía.</span>}
            </div>
          </div>
          {canManage && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Estado"><Select value={status ?? v.status} onChange={(e) => { setStatus(e.target.value); void save({ status: e.target.value }) }}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
                <Field label="Notas internas"><Textarea rows={2} value={notes ?? v.notes ?? ''} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== null && void save({ notes })} /></Field>
              </div>
              <div className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><b>Propuesta con IA</b><div className="text-muted">La IA entiende el caso y redacta; tú solo pones los precios (se recuerdan para la próxima).</div></div>
                  <Button icon={Sparkles} variant="secondary" disabled={aiBusy !== null} onClick={() => void startPlan()}>{aiBusy === 'plan' ? 'Analizando…' : plan ? 'Volver a analizar' : 'Armar con IA'}</Button>
                </div>
                {plan && (
                  <div className="mt-3 space-y-3">
                    <p className="text-muted">{plan.summary}</p>
                    <ul className="space-y-2">
                      {plan.items.map((i) => (
                        <li key={i.key} className={`rounded-md border border-line p-2.5 ${i.on ? '' : 'opacity-50'}`}>
                          <label className="flex items-start gap-2"><input type="checkbox" checked={i.on} onChange={(e) => setItem(i.key, { on: e.target.checked })} className="mt-1" /><span><b>{i.label}</b><span className="block text-muted">{i.why}</span></span></label>
                          {i.on && (
                            <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-2">
                              <input className="rounded-md border border-line bg-surface px-2.5 py-1.5" inputMode="numeric" placeholder="Precio (ej. 450000)" value={i.amount} onChange={(e) => setItem(i.key, { amount: digits(e.target.value) })} />
                              <select className="rounded-md border border-line bg-surface px-2 py-1.5" value={i.currency} onChange={(e) => setItem(i.key, { currency: e.target.value })}><option>COP</option><option>USD</option><option>MXN</option></select>
                              <select className="rounded-md border border-line bg-surface px-2 py-1.5" value={i.period} onChange={(e) => setItem(i.key, { period: e.target.value })}><option value="unico">Pago único</option><option value="mensual">Mensual</option><option value="anual">Anual</option></select>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                    <Field label="Nota bajo la tabla de precios (opcional)" hint="Ej.: condiciones de pago, si incluye o no impuestos, vigencia. La IA no las inventa.">
                      <Textarea rows={2} value={priceNote} onChange={(e) => setPriceNote(e.target.value)} />
                    </Field>
                    <label className="flex items-center gap-2 text-muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Recordar estos precios para próximas propuestas</label>
                    <Button icon={Sparkles} disabled={aiBusy !== null} onClick={() => void draftWithAi()}>{aiBusy === 'draft' ? 'Redactando…' : 'Redactar propuesta'}</Button>
                  </div>
                )}
              </div>
              <Field label="Propuesta (editable)" hint="Se arma con lo que miró la persona. Al enviarla el estado pasa a «Propuesta enviada».">
                <Textarea rows={6} value={text} onChange={(e) => setMsg(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button icon={MessageCircle} disabled={!v.phone} onClick={() => void markSent('wa')}>Enviar por WhatsApp</Button>
                <Button icon={Mail} variant="secondary" disabled={!v.email} onClick={() => void markSent('mail')}>Enviar por correo</Button>
                <Button icon={Trash2} variant="ghost" onClick={() => void remove()}>Eliminar</Button>
              </div>
            </>
          )}
          {!!v.chats?.length && (
            <div>
              <div className="mb-1.5 text-muted">Conversación con el asesor de IA</div>
              <ul className="max-h-56 space-y-1.5 overflow-auto rounded-lg bg-brand-soft p-3">
                {v.chats.map((c, i) => <li key={i}><b>{c.role === 'user' ? 'Visitante' : 'Asesor IA'}:</b> {c.content}</li>)}
              </ul>
            </div>
          )}
          <div>
            <div className="mb-1.5 text-muted">Línea de tiempo</div>
            <ul className="max-h-48 space-y-1 overflow-auto pr-1">
              {(v.events ?? []).map((e, i) => (
                <li key={i} className="flex gap-3"><span className="w-32 shrink-0 text-muted tabular-nums">{dateTime(e.at)}</span><span>{{ page: 'Vio', module: 'Tocó módulo', venue: 'Eligió negocio', demo: 'Abrió el demo', wa: 'Abrió WhatsApp', lead: 'Dejó sus datos', proposal: 'Se le envió la propuesta por', price: 'Vio planes y precios', form: 'Empezó un formulario', chat: 'Preguntó al asesor IA:' }[e.type] ?? e.type} {e.type === 'module' ? MODULE[e.key ?? ''] ?? e.key : e.type === 'venue' ? VENUE[e.key ?? ''] ?? e.key : (e.path ?? e.key ?? '')}</span></li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default function WebLeads() {
  const { platformRole } = useAuth()
  const canManage = platformRole === 'owner' || platformRole === 'admin'
  const [country, setCountry] = useState('')
  const [status, setStatus] = useState('')
  const [contact, setContact] = useState('')
  const [view, setView] = useState('')
  const [days, setDays] = useState('30')
  const [mode, setMode] = useState<'panel' | 'live'>('panel')
  const [region, setRegion] = useState<'americas' | 'world'>('americas')
  const [open, setOpen] = useState<string | null>(null)
  const stats = useGql<{ webStats: Stats }>(`{ webStats { total leads optIn hot sources { key count } active7 countries { key count } modules { key count } venues { key count } } }`)
  const list = useGql<{ webVisitors: Visitor[] }>(`query($c:String,$s:String,$o:Boolean,$p:Boolean,$m:Int,$r:String){ webVisitors(country:$c,status:$s,onlyContact:$o,onlyOptIn:$p,minScore:$m,sort:$r,limit:300){ ${FIELDS} } }`, { c: country || null, s: status || null, o: contact === 'yes' ? true : null, p: contact === 'optin' ? true : null, m: view === 'hot' ? 60 : view === 'warm' ? 30 : null, r: view ? 'score' : null })
  const traffic = useGql<{ webTraffic: Traffic }>(`query($d:Int){ webTraffic(days:$d){ views landings leads daily { day views landings } paths { key count } landingPaths { key count } countries { key count } sources { key count } devices { key count } events { key count } } }`, { d: Number(days) })
  const tr = traffic.data?.webTraffic
  const live = useGql<{ webLive: Live }>(`query($m:Int){ webLive(minutes:$m){ visits views leads hits { at kind path country city lat lon } perMinute { key count } cities { key count } paths { key count } } }`, { m: 30 }, { skip: mode !== 'live' })
  const cities = useGql<{ webCities: CityStat[] }>(`query($d:Int){ webCities(days:$d){ city country lat lon count } }`, { d: Number(days) }, { skip: mode !== 'panel' })
  const reloadLive = live.reload
  useEffect(() => {
    if (mode !== 'live') return undefined
    const t = window.setInterval(() => void reloadLive(), 8000)
    return () => window.clearInterval(t)
  }, [mode, reloadLive])
  const cityPoints = useMemo<MapPoint[]>(
    () => (cities.data?.webCities ?? []).filter((c) => c.lat != null && c.lon != null).map((c) => ({ id: `${c.city}-${c.country}`, lat: c.lat as number, lon: c.lon as number, kind: 'city' as const, weight: c.count, label: `${c.city}${c.country ? `, ${countryName(c.country)}` : ''} · ${c.count} ${c.count === 1 ? 'visita' : 'visitas'}` })),
    [cities.data],
  )
  const rows = list.data?.webVisitors ?? []
  const st = stats.data?.webStats

  const columns = useMemo<Column<Visitor>[]>(() => [
    { key: 'who', header: 'Prospecto', render: (v) => <div><div className="font-medium">{v.name || 'Anónimo'}</div><div className="text-xs text-muted">{v.company || v.email || v.phone || v.id.slice(0, 8)}</div></div> },
    { key: 'country', header: 'País', render: (v) => <span>{flag(v.country)} {countryName(v.country)}{v.city ? <span className="text-muted"> · {v.city}</span> : null}</span> },
    { key: 'interest', header: 'Le interesa', hideSm: true, render: (v) => <div className="flex flex-wrap gap-1">{interestLabels(v).slice(0, 3).map((l) => <Badge key={l} tone="brand">{l}</Badge>)}</div> },
    { key: 'score', header: 'Interés', render: (v) => <Badge tone={heat(v.score)[1]}>{heat(v.score)[0]} · {v.score}</Badge> },
    { key: 'visits', header: 'Visitas', align: 'right', hideSm: true, render: (v) => qty(v.visits) },
    { key: 'last', header: 'Última', hideSm: true, render: (v) => relative(v.lastSeenAt) },
    { key: 'status', header: 'Estado', render: (v) => <span className="flex gap-1">{v.optIn && <Badge tone="success">Campañas</Badge>}<Badge tone={STATUS[v.status]?.[1] ?? 'neutral'}>{STATUS[v.status]?.[0] ?? v.status}</Badge></span> },
  ], [])

  return (
    <div className="space-y-6">
      <PageHeader title="Visitas y prospectos web" subtitle="Quién visita artixco.tech, desde dónde, qué le interesa y a quién enviarle una propuesta. Solo se guarda con el consentimiento de la persona." actions={<Button icon={Download} variant="secondary" disabled={!rows.length} onClick={() => csv(rows)}>Exportar CSV</Button>} />
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-semibold">Panorama de visitas</h2><p className="text-sm text-muted">Todas las visitas al sitio, acepten o no las cookies. Solo contadores anónimos: sin cookies, sin IP y sin identificar a nadie.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-line p-0.5 text-sm">
              <button type="button" onClick={() => setMode('panel')} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${mode === 'panel' ? 'bg-brand text-white' : 'text-muted'}`}><Eye size={14} />Panel</button>
              <button type="button" onClick={() => setMode('live')} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 ${mode === 'live' ? 'bg-brand text-white' : 'text-muted'}`}><Radio size={14} />Mapa en vivo</button>
            </div>
            {mode === 'panel' && <FilterSelect value={days} onChange={setDays} options={[{ value: '7', label: 'Últimos 7 días' }, { value: '30', label: 'Últimos 30 días' }, { value: '90', label: 'Últimos 90 días' }]} />}
          </div>
        </div>
        {mode === 'live' && (<>{live.error && <ErrorBox error={live.error} />}<LivePanel live={live.data?.webLive ?? null} region={region} setRegion={setRegion} loading={live.loading && !live.data} /></>)}
        {mode === 'panel' && (<>
        {traffic.error && <ErrorBox error={traffic.error} />}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KpiCard icon={Eye} label="Visitas al sitio" value={qty(tr?.landings ?? 0)} hint="Entradas al sitio" />
          <KpiCard icon={Globe} label="Páginas vistas" value={qty(tr?.views ?? 0)} tone="info" hint={tr?.landings ? `${(tr.views / tr.landings).toFixed(1)} por visita` : undefined} />
          <KpiCard icon={UserRoundCheck} label="Dejaron sus datos" value={qty(tr?.leads ?? 0)} tone="success" hint="Formularios, chat y propuestas" />
          <KpiCard icon={MousePointerClick} label="Conversión" value={tr?.landings ? `${((tr.leads / tr.landings) * 100).toFixed(1)}%` : '—'} tone="warning" hint="Datos dejados ÷ visitas" />
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Visitas por día"><DailyBars rows={tr?.daily ?? []} /></Card>
          <Card title="Páginas más vistas"><Bars items={tr?.paths ?? []} /></Card>
          <Card title="Por dónde entran"><Bars items={tr?.landingPaths ?? []} /></Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-4">
          <Card title="De dónde vienen"><Bars items={tr?.sources ?? []} labels={SOURCE} /></Card>
          <Card title="Países"><Bars items={tr?.countries ?? []} labels={(k) => `${flag(k)} ${countryName(k)}`} /></Card>
          <Card title="Dispositivo"><Bars items={tr?.devices ?? []} labels={DEVICE} /></Card>
          <Card title="Qué hacen"><Bars items={tr?.events ?? []} labels={eventLabel} /></Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2"><Card title="Mapa de visitas por ciudad">
            <div className="mb-2 flex items-center justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-sm text-muted"><MapPin size={14} />Cada círculo es una ciudad; más grande = más visitas</span><RegionSwitch region={region} setRegion={setRegion} /></div>
            <WorldMap points={cityPoints} region={region} pulse={false} />
          </Card></div>
          <Card title="Ciudades"><Bars items={(cities.data?.webCities ?? []).slice(0, 12).map((c) => ({ key: `${c.city}${c.country ? `, ${c.country}` : ''}`, count: c.count }))} labels={(k) => { const [n, cc] = k.split(', '); return `${flag(cc ?? null)} ${n}` }} /></Card>
        </div>
        </>)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard icon={Users} label="Visitantes con consentimiento" value={qty(st?.total ?? 0)} />
        <KpiCard icon={UserRoundCheck} label="Con datos de contacto" value={qty(st?.leads ?? 0)} tone="success" hint="Pueden recibir propuesta" />
        <KpiCard icon={Mail} label="Aceptan campañas" value={qty(st?.optIn ?? 0)} tone="info" hint="Único grupo al que se le envían campañas" />
        <KpiCard icon={Flame} label="Interés alto (60+)" value={qty(st?.hot ?? 0)} tone="danger" hint="Visitas que más se acercan a comprar" />
        <KpiCard icon={Globe} label="Países" value={qty(st?.countries.filter((c) => c.key !== '??').length ?? 0)} tone="warning" />
      </div>
      <div className="grid gap-4 lg:grid-cols-4">
        <Card title="Cómo llegan"><Bars items={st?.sources ?? []} labels={SOURCE} /></Card>
        <Card title="Países"><Bars items={st?.countries ?? []} labels={(k) => `${flag(k === '??' ? null : k)} ${k === '??' ? 'Desconocido' : countryName(k)}`} /></Card>
        <Card title="Negocios que miran"><Bars items={st?.venues ?? []} labels={VENUE} /></Card>
        <Card title="Módulos que tocan"><Bars items={st?.modules ?? []} labels={MODULE} /></Card>
      </div>
      <Toolbar>
        <FilterSelect value={country} onChange={setCountry} icon={Globe} options={[{ value: '', label: 'Todos los países' }, ...(st?.countries ?? []).filter((c) => c.key !== '??').map((c) => ({ value: c.key, label: countryName(c.key) }))]} />
        <FilterSelect value={status} onChange={setStatus} options={[{ value: '', label: 'Todos los estados' }, ...Object.entries(STATUS).map(([k, [l]]) => ({ value: k, label: l }))]} />
        <FilterSelect value={view} onChange={setView} options={[{ value: '', label: 'Más recientes' }, { value: 'score', label: 'Más interesados primero' }, { value: 'hot', label: 'Solo interés alto (60+)' }, { value: 'warm', label: 'Interés medio y alto (30+)' }]} />
        <FilterSelect value={contact} onChange={setContact} options={[{ value: '', label: 'Todos' }, { value: 'yes', label: 'Solo con contacto' }, { value: 'optin', label: 'Aceptan campañas' }]} />
      </Toolbar>
      {list.error && <ErrorBox error={list.error} />}
      <DataTable columns={columns} rows={rows} loading={list.loading} onRowClick={(v) => setOpen(v.id)} empty={<EmptyState icon={Globe} title="Aún no hay prospectos" message="Aparecerán cuando alguien acepte las cookies en artixco.tech o deje sus datos en el formulario." />} />
      <Detail id={open} onClose={() => setOpen(null)} onChanged={() => { void list.reload(); void stats.reload() }} canManage={canManage} />
    </div>
  )
}
