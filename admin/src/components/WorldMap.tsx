import { geoMercator, geoNaturalEarth1, geoPath } from 'd3-geo'
import { feature } from 'topojson-client'
import type { Topology } from 'topojson-specification'
import { useMemo } from 'react'
import world from 'world-atlas/countries-110m.json'

/**
 * Mapa del mundo (sin servicios externos: la geometría va incluida) para el monitor de visitas.
 * - modo "live": cada visita es un punto con pulso; las recientes brillan más y se van apagando.
 * - modo "city": un círculo por ciudad, más grande cuanto más visitas.
 */
export type MapPoint = { id: string; lat: number; lon: number; kind: 'visit' | 'lead' | 'city'; ageMin?: number; weight?: number; label: string }
type Region = 'americas' | 'world'

const W = 960
const H = 500
const COLOR = { visit: '#7dd3fc', lead: '#4ade80', city: '#a5b4fc' } as const

const countries = feature(world as unknown as Topology, (world as unknown as Topology).objects.countries!)

export function WorldMap({ points, region = 'americas', pulse = true, maxHeight }: { points: MapPoint[]; region?: Region; pulse?: boolean; maxHeight?: number }) {
  const { paths, project } = useMemo(() => {
    const proj =
      region === 'world'
        ? geoNaturalEarth1().fitExtent([[8, 8], [W - 8, H - 8]], { type: 'Sphere' })
        : geoMercator().center([-72, -8]).scale(330).translate([W / 2, H / 2])
    const path = geoPath(proj)
    return {
      paths: (countries as unknown as { features: { id?: string | number; geometry: never }[] }).features.map((f, i) => ({ key: String(f.id ?? i), d: path(f as never) ?? '' })),
      project: (lon: number, lat: number) => proj([lon, lat]),
    }
  }, [region])

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg" role="img" aria-label="Mapa de visitas" style={{ background: '#15133b', ...(maxHeight ? { maxHeight } : {}) }}>
      <g>
        {paths.map((p) => (
          <path key={p.key} d={p.d} fill="#27246a" stroke="#3b378f" strokeWidth={0.6} />
        ))}
      </g>
      <g>
        {points.map((pt, i) => {
          const xy = project(pt.lon, pt.lat)
          if (!xy) return null
          const color = COLOR[pt.kind]
          if (pt.kind === 'city') {
            const r = 3 + Math.sqrt(pt.weight ?? 1) * 2.2
            return (
              <circle key={pt.id} cx={xy[0]} cy={xy[1]} r={Math.min(r, 22)} fill={color} fillOpacity={0.55} stroke={color} strokeWidth={1}>
                <title>{pt.label}</title>
              </circle>
            )
          }
          const age = pt.ageMin ?? 0
          const fade = Math.max(0.3, 1 - (age / 30) * 0.7)
          return (
            <g key={pt.id} transform={`translate(${xy[0]},${xy[1]})`} opacity={fade}>
              {pulse && (
                <>
                  <circle className="web-pulse" r={7} fill="none" stroke={color} strokeWidth={1.6} style={{ animationDelay: `${(i % 6) * 0.35}s` }} />
                  <circle className="web-pulse" r={7} fill={color} fillOpacity={0.25} style={{ animationDelay: `${(i % 6) * 0.35 + 1.2}s` }} />
                </>
              )}
              <circle r={3.4} fill={color} stroke="#fff" strokeWidth={0.8} />
              <title>{pt.label}</title>
            </g>
          )
        })}
      </g>
    </svg>
  )
}
