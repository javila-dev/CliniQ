'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CheckCircle2, Clock, XCircle, AlertCircle, Download, Loader2, CalendarPlus, ChevronRight, History } from 'lucide-react'
import { cotizacionesApi } from '@/lib/api/cotizaciones'
import { protocolosApi } from '@/lib/api/protocolos'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NuevaCitaModal } from '@/components/agenda/NuevaCitaModal'
import { SesionTimeline } from './SesionTimeline'
import { formatDateTime } from '@/lib/utils'
import { mensajeDeError } from '@/lib/errores'
import { toast } from '@/hooks/use-toast'
import type { HistorialSesion, ItemSesiones, RitmoPaquete, TipoItemCotizacion } from '@/types/cotizaciones'
import type { BusquedaPaciente } from '@/types/pacientes'
import type { GrupoSesiones, SesionEjecutada } from '@/types/protocolos'
import { AvisoDisponibilidad } from '@/components/historia/Disponibilidad'

interface SesionesCotizacionPanelProps {
  cotizacionId: string
  pacienteId: string
  /** Sede de la venta: Nueva cita abre con ella. */
  sedeId?: string | null
}

const ESTADO_CONFIG: Record<string, { label: string; variant: 'default' | 'secondary' | 'success' | 'destructive' | 'outline'; icon: React.ElementType }> = {
  pendiente:   { label: 'Confirmar',   variant: 'secondary',   icon: Clock         },
  confirmada:  { label: 'Confirmada',  variant: 'outline',     icon: CheckCircle2  },
  en_espera:   { label: 'En espera',   variant: 'secondary',   icon: Clock         },
  en_curso:    { label: 'En curso',    variant: 'default',     icon: Clock         },
  completada:  { label: 'Completada',  variant: 'success',     icon: CheckCircle2  },
  cancelada:   { label: 'Cancelada',   variant: 'destructive', icon: XCircle       },
  no_asistio:  { label: 'No asistió',  variant: 'destructive', icon: AlertCircle   },
}

function EstadoBadge({ estado }: { estado: string }) {
  const cfg = ESTADO_CONFIG[estado] ?? { label: estado, variant: 'secondary', icon: Clock }
  return (
    <Badge variant={cfg.variant as any} className="text-xs gap-1">
      <cfg.icon className="h-3 w-3" />
      {cfg.label}
    </Badge>
  )
}

/** Fila de una sesión: ya agendada (con datos de cita) o pendiente de agendar. */
interface SesionFila {
  key: string
  titulo: string
  // Agendada / ejecutada
  citaEstado?: string
  fecha?: string | null
  detalle?: string | null
  citaId?: string | null   // para enlazar la línea de tiempo de la sesión
  // Pendiente de agendar
  agendable?: boolean
  sesionEjecutadaId?: string | null
  // Sesión extra regalada en la cotización
  obsequio?: boolean
}

function fechaCorta(iso: string): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
}

/** Cuándo le toca la siguiente sesión, según el ritmo vendido. */
function RitmoLinea({ ritmo }: { ritmo: RitmoPaquete }) {
  if (!ritmo.proxima_esperada || ritmo.estado === 'completo' || ritmo.estado === 'pausado') return null
  const fecha = fechaCorta(ritmo.proxima_esperada)
  const ayuda = ritmo.sin_ritmo
    ? 'Este tratamiento no tiene frecuencia definida: se usa la general de la clínica. Puedes definirla en el catálogo (tratamiento o procedimiento).'
    : !ritmo.cada_dias ? undefined
    : ritmo.ultima_realizada ? `Cada ${ritmo.cada_dias} días desde la última sesión realizada.`
    : 'Primera sesión: se cuenta desde la fecha de la venta.'
  const dias = (n: number) => `${n} día${n !== 1 ? 's' : ''}`
  const config = {
    agendada: { texto: `Próxima sesión agendada: ${fecha}`, clase: 'text-green-700', punto: 'bg-green-500' },
    a_tiempo: { texto: `Próxima sesión: alrededor del ${fecha}`, clase: 'text-muted-foreground', punto: 'bg-gray-300' },
    pronto: {
      texto: ritmo.dias_atraso > 0
        ? `La sesión era para el ${fecha} · aún sin cita`
        : ritmo.proxima_esperada === new Date().toLocaleDateString('en-CA') ? 'La próxima sesión es para hoy · aún sin cita' : `Próxima sesión: ${fecha} · aún sin cita`,
      clase: 'text-amber-700', punto: 'bg-amber-500',
    },
    atrasada: {
      texto: `Atrasada ${dias(ritmo.dias_atraso)} · la sesión era para el ${fecha}`,
      clase: 'text-red-700', punto: 'bg-red-500',
    },
  }[ritmo.estado as 'agendada' | 'a_tiempo' | 'pronto' | 'atrasada']
  if (!config) return null
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 text-xs ${config.clase}`} title={ayuda}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${config.punto}`} />
      {config.texto}
      {ritmo.no_asistio && ritmo.estado !== 'agendada' && <span className="text-muted-foreground">· no asistió a la última</span>}
      {ritmo.sin_ritmo && ritmo.estado !== 'agendada' && <span className="text-muted-foreground">· fecha aproximada</span>}
    </p>
  )
}

function ObsequioBadge() {
  return (
    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 bg-amber-100 text-amber-800">
      Obsequio
    </span>
  )
}

function SesionRow({
  fila,
  onAgendar,
  historial,
  historialAbierto,
  onToggleHistorial,
}: {
  fila: SesionFila
  onAgendar: (sesionEjecutadaId: string | null) => void
  historial?: HistorialSesion
  historialAbierto: boolean
  onToggleHistorial: () => void
}) {
  const tieneHistorial = !!historial && historial.eventos.length > 0
  return (
    <div className={fila.agendable ? 'bg-primary/[0.03]' : undefined}>
      <div className="flex items-center justify-between px-3 py-2 gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-xs font-medium">{fila.titulo}</p>
            {fila.obsequio && <ObsequioBadge />}
          </div>
          {fila.fecha ? (
            <p className="text-xs text-muted-foreground truncate">
              {formatDateTime(fila.fecha)}
              {fila.detalle ? ` · ${fila.detalle}` : ''}
            </p>
          ) : fila.detalle ? (
            <p className="text-xs text-muted-foreground truncate">{fila.detalle}</p>
          ) : (
            <p className="text-xs text-primary/80">Sin agendar</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {tieneHistorial && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 text-muted-foreground"
              onClick={onToggleHistorial}
              aria-expanded={historialAbierto}
              aria-label="Ver historial de la sesión"
              title="Historial de la sesión"
            >
              <History className="h-3.5 w-3.5" />
            </Button>
          )}
          {fila.agendable ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs border-primary/30 text-primary hover:bg-primary hover:text-primary-foreground"
              onClick={() => onAgendar(fila.sesionEjecutadaId ?? null)}
            >
              <CalendarPlus className="h-3.5 w-3.5 mr-1.5" />
              Agendar
            </Button>
          ) : fila.citaEstado ? (
            <EstadoBadge estado={fila.citaEstado} />
          ) : null}
        </div>
      </div>
      {tieneHistorial && historialAbierto && (
        <div className="border-t bg-muted/20 pb-1">
          <SesionTimeline eventos={historial!.eventos} />
        </div>
      )}
    </div>
  )
}

/** Encabezado del ítem (nombre, tipo, avance y ritmo): en la tarjeta y en el modal. */
function ItemResumen({ item }: { item: ItemSesiones }) {
  const usadas = item.num_citas - item.citas_restantes
  const pct = item.num_citas > 0 ? Math.round((usadas / item.num_citas) * 100) : 0
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-sm font-medium">{item.descripcion}</p>
            {item.tipo && item.tipo !== 'libre' && (
              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${
                item.tipo === 'tratamiento'
                  ? 'bg-violet-100 text-violet-700'
                  : 'bg-blue-100 text-blue-700'
              }`}>
                {item.tipo === 'tratamiento' ? 'Tratamiento' : 'Procedimiento'}
              </span>
            )}
            {item.es_obsequio && <ObsequioBadge />}
          </div>
          {item.periodicidad && (
            <p className="text-xs text-muted-foreground">{item.periodicidad}</p>
          )}
          {(item.sesiones_obsequio ?? 0) > 0 && (
            <p className="text-xs text-amber-700">
              Incluye {item.sesiones_obsequio} {item.sesiones_obsequio === 1 ? 'sesión' : 'sesiones'} de obsequio
            </p>
          )}
        </div>
        <div className="text-right shrink-0">
          <p className="text-xs font-semibold tabular-nums">{usadas}/{item.num_citas}</p>
          <p className="text-xs text-muted-foreground">{item.citas_restantes} restantes</p>
        </div>
      </div>

      <div className="space-y-1">
        <div className="w-full h-2 rounded-full bg-muted overflow-hidden">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-muted-foreground">
          <span>{item.citas_completadas} completadas · {item.citas_agendadas} agendadas</span>
          <span>{pct}%</span>
        </div>
      </div>

      {item.ritmo && <RitmoLinea ritmo={item.ritmo} />}
    </>
  )
}

type FiltroSesiones = 'todas' | 'por_agendar' | 'agendadas' | 'realizadas' | 'otras'

const ESTADOS_AGENDADA = new Set(['pendiente', 'confirmada', 'en_espera', 'en_curso'])

function filtroDeFila(fila: SesionFila): Exclude<FiltroSesiones, 'todas'> {
  if (fila.agendable) return 'por_agendar'
  if (fila.citaEstado === 'completada') return 'realizadas'
  if (fila.citaEstado && ESTADOS_AGENDADA.has(fila.citaEstado)) return 'agendadas'
  return 'otras'
}

const FILTROS: { valor: FiltroSesiones; label: string }[] = [
  { valor: 'todas', label: 'Todas' },
  { valor: 'por_agendar', label: 'Por agendar' },
  { valor: 'agendadas', label: 'Agendadas' },
  { valor: 'realizadas', label: 'Realizadas' },
  { valor: 'otras', label: 'No asistió / sin agendar' },
]

/** Lista completa de sesiones de un ítem, con filtro por estado y scroll propio. */
function ListaSesionesModal({
  item,
  filas,
  filtro,
  onFiltro,
  historialByCita,
  historialAbierto,
  onToggleHistorial,
  onAgendar,
}: {
  item: ItemSesiones
  filas: SesionFila[]
  filtro: FiltroSesiones
  onFiltro: (f: FiltroSesiones) => void
  historialByCita: Map<string, HistorialSesion>
  historialAbierto: Set<string>
  onToggleHistorial: (citaId: string) => void
  onAgendar: (sesionEjecutadaId: string | null) => void
}) {
  const conteo = useMemo(() => {
    const c: Record<FiltroSesiones, number> = { todas: filas.length, por_agendar: 0, agendadas: 0, realizadas: 0, otras: 0 }
    for (const f of filas) c[filtroDeFila(f)] += 1
    return c
  }, [filas])
  // Si el filtro elegido se queda sin sesiones (p. ej. se agendó la última), vuelve a Todas.
  const activo = conteo[filtro] > 0 ? filtro : 'todas'
  const visibles = activo === 'todas' ? filas : filas.filter((f) => filtroDeFila(f) === activo)

  return (
    <>
      <DialogHeader className="shrink-0 space-y-3 border-b px-6 pt-6 pb-4 text-left">
        <DialogTitle className="text-base flex items-center gap-2 pr-6">
          <CalendarDays className="h-4 w-4 text-muted-foreground" />
          Sesiones de la venta
        </DialogTitle>
        <DialogDescription className="sr-only">
          Lista de sesiones de {item.descripcion}, con su estado y la opción de agendar las que faltan.
        </DialogDescription>
        <div className="space-y-3">
          <ItemResumen item={item} />
        </div>
        <div className="flex flex-wrap gap-1.5 pt-1" role="tablist" aria-label="Filtrar sesiones">
          {FILTROS.filter((f) => f.valor === 'todas' || conteo[f.valor] > 0).map((f) => (
            <button
              key={f.valor}
              type="button"
              role="tab"
              aria-selected={activo === f.valor}
              onClick={() => onFiltro(f.valor)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                activo === f.valor
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border text-muted-foreground hover:bg-muted/60'
              }`}
            >
              {f.label} <span className="tabular-nums opacity-80">{conteo[f.valor]}</span>
            </button>
          ))}
        </div>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto divide-y text-sm">
        {visibles.map((fila) => (
          <SesionRow
            key={fila.key}
            fila={fila}
            historial={fila.citaId ? historialByCita.get(fila.citaId) : undefined}
            historialAbierto={!!fila.citaId && historialAbierto.has(fila.citaId)}
            onToggleHistorial={() => { if (fila.citaId) onToggleHistorial(fila.citaId) }}
            onAgendar={onAgendar}
          />
        ))}
      </div>
    </>
  )
}

export function SesionesCotizacionPanel({ cotizacionId, pacienteId, sedeId }: SesionesCotizacionPanelProps) {
  const queryClient = useQueryClient()
  const [descargando, setDescargando] = useState(false)
  // Ítem cuya lista de sesiones está abierta en el modal. La lista va en un
  // modal y no desplegada en la tarjeta: con muchas sesiones estiraba la fila
  // de tarjetas del detalle de la venta.
  const [listaItemId, setListaItemId] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<FiltroSesiones>('todas')
  const [modal, setModal] = useState<{
    itemId: string
    itemTipo: TipoItemCotizacion
    sesionEjecutadaId: string | null
  } | null>(null)

  // staleTime 0 + refetchOnMount 'always': los estados de cita/sesión cambian desde
  // agenda y atención sin invalidar estas queries, así que forzamos datos frescos
  // cada vez que se entra a la cotización (o se recarga la página).
  const SIEMPRE_FRESCO = { staleTime: 0, refetchOnMount: 'always' as const }

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['cotizacion-sesiones', cotizacionId],
    queryFn: () => cotizacionesApi.sesiones(cotizacionId),
    ...SIEMPRE_FRESCO,
  })

  // Línea de tiempo por sesión (agendó/reagendó/confirmó/check-in/atendió/canceló),
  // indexada por cita para engancharla a cada fila.
  const { data: historial } = useQuery({
    queryKey: ['cotizacion-historial-sesiones', cotizacionId],
    queryFn: () => cotizacionesApi.historialSesiones(cotizacionId),
    ...SIEMPRE_FRESCO,
  })
  const historialByCita = useMemo(
    () => new Map((historial?.sesiones ?? []).map((s) => [s.cita_id, s])),
    [historial],
  )
  const [historialAbierto, setHistorialAbierto] = useState<Set<string>>(new Set())
  function toggleHistorial(citaId: string) {
    setHistorialAbierto((prev) => {
      const next = new Set(prev)
      if (next.has(citaId)) next.delete(citaId)
      else next.add(citaId)
      return next
    })
  }

  // Tratamientos activos del paciente → para resolver las sesiones tipadas de cada ítem
  const { data: tratamientos } = useQuery({
    queryKey: ['tratamientos-cotizacion-panel', pacienteId],
    queryFn: () => protocolosApi.tratamientos.list({ paciente: pacienteId, estado: 'activo' }),
    enabled: Boolean(pacienteId),
    ...SIEMPRE_FRESCO,
  })

  const tratIdByItem = useMemo(() => {
    const m = new Map<string, string>()
    for (const item of data?.items ?? []) {
      if (item.tipo !== 'tratamiento') continue
      const t = tratamientos?.find((tp) => tp.cotizacion_item === item.item_id)
      if (t) m.set(item.item_id, t.id)
    }
    return m
  }, [data?.items, tratamientos])

  const detalleQueries = useQueries({
    queries: [...tratIdByItem.values()].map((id) => ({
      queryKey: ['tratamiento-detalle-panel', id],
      queryFn: () => protocolosApi.tratamientos.get(id),
      ...SIEMPRE_FRESCO,
    })),
  })
  const gruposByTratId = useMemo(() => {
    const m = new Map<string, ReturnType<typeof mapGrupos>>()
    for (const q of detalleQueries) {
      if (q.data) m.set(q.data.id, mapGrupos(q.data.grupos ?? []))
    }
    return m
  }, [detalleQueries])

  const pacienteBusqueda = useMemo<BusquedaPaciente>(() => ({
    id: pacienteId,
    nombre_completo: data?.paciente_nombre ?? '',
    numero_documento: '',
    tipo_documento: 'CC',
    telefono: '',
    canal_confirmacion: 'whatsapp',
  }), [pacienteId, data?.paciente_nombre])

  async function descargarConsolidado() {
    if (descargando) return
    setDescargando(true)
    try {
      const blob = await cotizacionesApi.descargarConsolidadoAsistencia(cotizacionId)
      const url = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), {
        href: url,
        download: `consolidado-asistencia-${cotizacionId.slice(0, 8)}.pdf`,
      }).click()
      URL.revokeObjectURL(url)
    } catch (err) {
      // Antes un fallo no mostraba nada (M5-21).
      toast.error('No se pudo descargar el consolidado', mensajeDeError(err))
    } finally {
      setDescargando(false)
    }
  }

  function refrescar() {
    queryClient.invalidateQueries({ queryKey: ['cotizacion-sesiones', cotizacionId] })
    queryClient.invalidateQueries({ queryKey: ['cotizacion-historial-sesiones', cotizacionId] })
    queryClient.invalidateQueries({ queryKey: ['tratamientos-cotizacion-panel', pacienteId] })
    queryClient.invalidateQueries({ queryKey: ['tratamiento-detalle-panel'] })
  }

  function abrirLista(itemId: string) {
    setFiltro('todas')
    setListaItemId(itemId)
  }

  if (isLoading) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Seguimiento de sesiones</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </CardContent>
      </Card>
    )
  }

  // Antes un error dejaba la venta sin el panel y sin aviso (CT-12).
  if (isError && !data) {
    return (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Seguimiento de sesiones</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="text-sm text-muted-foreground">{mensajeDeError(error, 'No se pudieron cargar las sesiones de esta venta.')}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>Reintentar</Button>
        </CardContent>
      </Card>
    )
  }

  if (!data?.items.length) return null

  // Venta terminada: las sesiones que faltaban quedan sin agendar.
  const terminada = !!data.terminada
  const vistas = data.items.map((item) => {
    const tratId = tratIdByItem.get(item.item_id)
    const grupos = tratId ? gruposByTratId.get(tratId) : undefined
    const filas: SesionFila[] = (grupos
      ? construirFilasTipadas(grupos, item.citas, item.num_citas)
      : construirFilasOrdinales(item.descripcion, item.num_citas, item.citas)
    ).map((f) => (terminada ? { ...f, agendable: false } : f))
    return { item, filas, porAgendar: filas.filter((f) => f.agendable) }
  })

  function abrirAgenda(item: ItemSesiones, sesionEjecutadaId: string | null) {
    setModal({
      itemId: item.item_id,
      itemTipo: (item.tipo ?? 'libre') as TipoItemCotizacion,
      sesionEjecutadaId,
    })
  }

  const vistaLista = listaItemId ? vistas.find((v) => v.item.item_id === listaItemId) : undefined

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              Seguimiento de sesiones
            </CardTitle>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={descargarConsolidado} disabled={descargando}>
                {descargando ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5 mr-1.5" />
                )}
                Consolidado
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link href={`/agenda`}>Ir a agenda</Link>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {!terminada && <AvisoDisponibilidad disponibilidad={data.disponibilidad} />}
          {vistas.map(({ item, filas, porAgendar }) => {
            const proxima = porAgendar[0]

            return (
              <div key={item.item_id} className="space-y-3">
                <ItemResumen item={item} />

                {/* Próxima sesión por agendar: visible sin desplegar la lista */}
                {proxima ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-gradient-to-r from-primary/[0.08] via-primary/[0.04] to-transparent px-4 py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                        <CalendarPlus className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{proxima.titulo}</p>
                        <p className="text-xs text-muted-foreground">
                          {proxima.detalle ? `${proxima.detalle} · ` : ''}
                          {porAgendar.length === 1
                            ? 'Es la última sesión sin cita'
                            : `Siguiente sesión sin cita · quedan ${porAgendar.length}`}
                        </p>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      className="shrink-0 shadow-sm"
                      onClick={() => abrirAgenda(item, proxima.sesionEjecutadaId ?? null)}
                    >
                      <CalendarPlus className="h-3.5 w-3.5 mr-1.5" />
                      Agendar
                    </Button>
                  </div>
                ) : terminada && item.citas_restantes > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Venta terminada: {item.citas_restantes === 1 ? 'la sesión que faltaba no se agenda' : `las ${item.citas_restantes} sesiones que faltaban no se agendan`}.
                  </p>
                ) : filas.length > 0 && item.citas_restantes === 0 ? (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                    Todas las sesiones tienen cita
                  </p>
                ) : null}

                {/* Lista de sesiones individuales: se trabaja en un modal */}
                {filas.length > 0 && (
                  <button
                    type="button"
                    onClick={() => abrirLista(item.item_id)}
                    className="w-full flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left hover:bg-muted/40 transition-colors"
                    aria-haspopup="dialog"
                  >
                    <span className="text-xs font-medium text-muted-foreground">
                      Ver {filas.length} {filas.length === 1 ? 'sesión' : 'sesiones'}
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  </button>
                )}
              </div>
            )
          })}
        </CardContent>
      </Card>

      <Dialog open={!!vistaLista} onOpenChange={(o) => { if (!o) setListaItemId(null) }}>
        {/* Alto acotado (640px o el 85% de la pantalla si es menor): el
            encabezado queda fijo y solo la lista hace scroll. */}
        <DialogContent className="max-w-2xl max-h-[min(85vh,640px)] flex flex-col gap-0 p-0 overflow-hidden">
          {vistaLista && (
            <ListaSesionesModal
              item={vistaLista.item}
              filas={vistaLista.filas}
              filtro={filtro}
              onFiltro={setFiltro}
              historialByCita={historialByCita}
              historialAbierto={historialAbierto}
              onToggleHistorial={toggleHistorial}
              onAgendar={(sesionEjecutadaId) => abrirAgenda(vistaLista.item, sesionEjecutadaId)}
            />
          )}
        </DialogContent>
      </Dialog>

      <NuevaCitaModal
        open={modal !== null}
        onOpenChange={(o) => { if (!o) setModal(null) }}
        defaultPaciente={pacienteBusqueda}
        defaultModo="cotizacion"
        defaultItemCotizacion={modal?.itemId ?? null}
        defaultItemCotizacionTipo={modal?.itemTipo ?? null}
        defaultSesionEjecutada={modal?.sesionEjecutadaId ?? null}
        defaultSede={sedeId ?? null}
        onCreated={refrescar}
      />
    </>
  )
}

// ── Helpers de construcción de filas ───────────────────────────

type GrupoMapeado = {
  tipoSesionNombre: string
  total: number
  sesiones: SesionEjecutada[]
}

function mapGrupos(grupos: GrupoSesiones[]): GrupoMapeado[] {
  return grupos.map((g) => ({
    tipoSesionNombre: g.tipo_sesion_nombre,
    total: g.total,
    sesiones: [...g.sesiones].sort((a, b) => a.numero - b.numero),
  }))
}

/** Sesiones tipadas (ítems de tipo tratamiento). */
function construirFilasTipadas(
  grupos: GrupoMapeado[],
  citas: { cita_id: string; fecha_inicio: string; estado: string; profesional_nombre: string; sede_nombre: string }[],
  totalItem: number,
): SesionFila[] {
  const citaById = new Map(citas.map((c) => [c.cita_id, c]))
  const filas: SesionFila[] = []
  const total = totalItem || grupos.reduce((n, g) => n + g.total, 0)

  // Numeración global del ítem (corrida entre todos los tipos de sesión), no
  // por tipo: "Sesión 3/11 · NUTRICION" en vez de "Sesión 1/6 · NUTRICION".
  let indice = 0
  for (const grupo of grupos) {
    for (const s of grupo.sesiones) {
      indice += 1
      const titulo = `Sesión ${indice}/${total} · ${grupo.tipoSesionNombre}`
      const obsequio = !!s.es_obsequio

      // El backend puede mandar 'completada' (H27) o 'completado' (enum del modelo).
      if (s.estado === 'completada' || (s.estado as string) === 'completado') {
        const cita = s.cita ? citaById.get(s.cita) : undefined
        filas.push({
          key: s.id,
          titulo,
          obsequio,
          citaEstado: 'completada',
          citaId: cita?.cita_id ?? null,
          fecha: cita?.fecha_inicio ?? s.fecha,
          detalle: cita ? `${cita.profesional_nombre} · ${cita.sede_nombre}` : (s.profesional_nombre || 'Anterior a CliniQ'),
        })
        continue
      }
      if (s.estado === 'inasistencia') {
        const cita = s.cita ? citaById.get(s.cita) : undefined
        filas.push({ key: s.id, titulo, obsequio, citaEstado: 'no_asistio', citaId: cita?.cita_id ?? null, fecha: s.fecha, detalle: s.profesional_nombre })
        continue
      }

      // pendiente
      const cita = s.cita ? citaById.get(s.cita) : undefined
      if (cita && cita.estado !== 'cancelada') {
        filas.push({
          key: s.id,
          titulo,
          obsequio,
          citaEstado: cita.estado,
          citaId: cita.cita_id,
          fecha: cita.fecha_inicio,
          detalle: `${cita.profesional_nombre} · ${cita.sede_nombre}`,
        })
      } else {
        // Sin cita, o la única cita quedó cancelada: la sesión vuelve a ser
        // agendable (el backend ya liberó el cupo vía citas_no_canceladas()).
        filas.push({
          key: s.id,
          titulo,
          obsequio,
          agendable: true,
          sesionEjecutadaId: s.id,
          detalle: cita ? 'Cita anterior cancelada' : null,
        })
      }
    }
  }
  return filas
}

/** Slots ordinales (ítems de tipo procedimiento / libre, sin sesiones tipadas). */
function construirFilasOrdinales(
  descripcion: string,
  numCitas: number,
  citas: { cita_id: string; fecha_inicio: string; estado: string; profesional_nombre: string; sede_nombre: string }[],
): SesionFila[] {
  // Las citas canceladas no ocupan slot: el cupo se libera y la sesión vuelve a
  // ser agendable (igual que citas_no_canceladas() en el backend).
  const ordenadas = citas
    .filter((c) => c.estado !== 'cancelada')
    .sort((a, b) => new Date(a.fecha_inicio).getTime() - new Date(b.fecha_inicio).getTime())
  const filas: SesionFila[] = []
  for (let i = 0; i < Math.max(numCitas, ordenadas.length); i++) {
    const titulo = `Sesión ${i + 1}${numCitas ? `/${numCitas}` : ''}`
    const cita = ordenadas[i]
    if (cita) {
      filas.push({
        key: cita.cita_id,
        titulo,
        citaEstado: cita.estado,
        citaId: cita.cita_id,
        fecha: cita.fecha_inicio,
        detalle: `${cita.profesional_nombre} · ${cita.sede_nombre}`,
      })
    } else {
      filas.push({ key: `${descripcion}-slot-${i}`, titulo, agendable: true, sesionEjecutadaId: null })
    }
  }
  return filas
}
