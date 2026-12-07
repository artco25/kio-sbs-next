import { Download, Flame, Globe, Mail, MessageCircle, Trash2, UserRoundCheck, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { KpiCard } from '../../components/charts'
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
  interests: Interests | null; demo: number; wa: number
  name: string | null; company: string | null; email: string | null; phone: string | null; message: string | null; service: string | null; leadAt: string | null
  optIn: boolean; topic: string | null
  status: string; notes: string | null
  events?: { at: string; type: string; key: string | null; path: string | null }[]
  chats?: { at: string; role: string; content: string }[]
}
type Count = { key: string; count: number }
type Stats = { total: number; leads: number; optIn: number; hot: number; sources: Count[]; active7: number; countries: Count[]; modules: Count[]; venues: Count[] }

const FIELDS = `id firstSeenAt lastSeenAt visits country region city lang timezone device referrer os browser screen entryPath sourceKind engagedSeconds maxScroll priceViews formStarts score utmSource utmMedium utmCampaign interests demo wa name company email phone message service leadAt optIn topic status notes`
const MODULE: Record<string, string> = { kio: 'KIO SBS', sedna: 'Sedna', auto: 'Automatización', integ: 'Integraciones', shop: 'E-commerce', data: 'Datos e IA', custom: 'A la medida' }
const VENUE: Record<string, string> = { bodega: 'Bodega y WMS', tienda: 'Tienda e inventario', salon: 'Salón de belleza', restaurante: 'Restaurante', ferreteria: 'Ferretería', veterinaria: 'Clínica veterinaria', comida: 'Puesto de comida' }
const STATUS: Record<string, [string, Tone]> = {
  visitor: ['Visitante', 'neutral'], lead: ['Lead nuevo', 'info'], contacted: ['Contactado', 'brand'], proposal: ['Propuesta enviada', 'warning'], won: ['Ganado', 'success'], lost: ['Perdido', 'danger'],
}
const SOURCE: Record<string, string> = { direct: 'Directo', search: 'Buscadores', social: 'Redes sociales', email: 'Correo', campaign: 'Campañas', referral: 'Otro sitio' }
const SCREEN: Record<string, string> = { sm: 'pantalla pequeña', md: 'pantalla mediana', lg: 'pantalla grande' }
/** Temperatura del interés: ≥60 caliente, 30-59 tibio. */
const heat = (n: number): [string, Tone] => (n >= 60 ? ['Caliente', 'danger'] : n >= 30 ? ['Tibio', 'warning'] : ['Frío', 'neutral'])
const minutes = (s: number) => (s < 60 ? `${s} s` : `${Math.round(s / 60)} min`)
const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['es'], { type: 'region' }) : null
const countryName = (c: string | null) => { if (!c) return 'Desconocido'; try { return names?.of(c) ?? c } catch { return c } }
const flag = (c: string | null) => (c && /^[A-Z]{2}$/.test(c) ? String.fromCodePoint(...[...c].map((x) => 127397 + x.charCodeAt(0))) : '🌐')

const topOf = (r?: Record<string, number>) => Object.entries(r ?? {}).sort((a, b) => b[1] - a[1])
const interestLabels = (v: Visitor) => [
  ...topOf(v.interests?.venues).map(([k]) => VENUE[k] ?? k),
  ...topOf(v.interests?.modules).map(([k]) => MODULE[k] ?? k),
]

/** Qué solución ofrecerle y cuál es el siguiente paso, según lo que hizo (solo señales de uso del sitio). */
function advice(v: Visitor) {
  const venue = topOf(v.interests?.venues)[0]?.[0]
  const mod = topOf(v.interests?.modules)[0]?.[0]
  const solution = venue ? `KIO SBS para ${(VENUE[venue] ?? venue).toLowerCase()}` : mod ? (MODULE[mod] ?? mod) : 'Aún sin señal clara: preguntar a qué se dedica su negocio'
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

  async function save(patch: { status?: string; notes?: string }) {
    try {
      await gql(`mutation($id:ID!,$s:String,$n:String){ updateWebVisitor(id:$id,status:$s,notes:$n){ id } }`, { id, s: patch.status ?? null, n: patch.notes ?? null })
      toast('Guardado'); onChanged(); void reload()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  async function markSent(kind: 'wa' | 'mail') {
    if (!v) return
    if (kind === 'wa' && v.phone) window.open(`https://wa.me/${v.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
    if (kind === 'mail' && v.email) {
      try {
        await gql(`mutation($id:ID!,$b:String!){ sendWebProposal(id:$id,subject:"Propuesta ARTIX",body:$b) }`, { id, b: text })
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
  const [open, setOpen] = useState<string | null>(null)
  const stats = useGql<{ webStats: Stats }>(`{ webStats { total leads optIn hot sources { key count } active7 countries { key count } modules { key count } venues { key count } } }`)
  const list = useGql<{ webVisitors: Visitor[] }>(`query($c:String,$s:String,$o:Boolean,$p:Boolean,$m:Int,$r:String){ webVisitors(country:$c,status:$s,onlyContact:$o,onlyOptIn:$p,minScore:$m,sort:$r,limit:300){ ${FIELDS} } }`, { c: country || null, s: status || null, o: contact === 'yes' ? true : null, p: contact === 'optin' ? true : null, m: view === 'hot' ? 60 : view === 'warm' ? 30 : null, r: view ? 'score' : null })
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
      <PageHeader title="Prospectos web" subtitle="Quién visita artixco.tech, desde dónde, qué le interesa y a quién enviarle una propuesta. Solo se guarda con el consentimiento de la persona." actions={<Button icon={Download} variant="secondary" disabled={!rows.length} onClick={() => csv(rows)}>Exportar CSV</Button>} />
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
