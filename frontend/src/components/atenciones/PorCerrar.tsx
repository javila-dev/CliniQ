'use client'

// Atenciones › Por cerrar: citas que ya pasaron y nadie cerró, y atendidas sin
// nota. Cada profesional ve lo suyo; con "Ver las citas por cerrar de todos"
// (el admin lo tiene) se elige de quién. Atendida se cierra siempre con la nota.

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import {
  AlertTriangle, CheckCircle2, ChevronRight, ClipboardCheck, FilePenLine, Hourglass, Loader2, ShieldCheck, UserX,
} from 'lucide-react'

import { CitaDetailSheet } from '@/components/agenda/CitaDetailSheet'
import { ErrorState } from '@/components/shared/ErrorState'
import {
  ChipsFiltros, FiltroPeriodo, ListaSeleccion, MenuFiltros, SeccionFiltro, Segmentado, type ChipFiltro,
} from '@/components/shared/Filtros'
import { LoadingState } from '@/components/shared/LoadingState'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { useUserSedes } from '@/hooks/useUserSedes'
import { agendaApi } from '@/lib/api/agenda'
import { formatMontoDeuda } from '@/lib/deuda'
import { mensajeDeError } from '@/lib/errores'
import { cn, toTitleCase } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import type { CitaPorCerrar, SituacionPorCerrar } from '@/types/agenda'

export const POR_CERRAR_KEY = ['citas', 'por-cerrar'] as const

const SITUACION: Record<SituacionPorCerrar, { texto: string; tono: string }> = {
  sin_registro: { texto: 'Nadie registró si vino', tono: 'text-amber-700' },
  en_espera: { texto: 'Llegó y no se inició la atención', tono: 'text-amber-700' },
  en_curso: { texto: 'Se inició y no se cerró', tono: 'text-rose-700' },
  nota_borrador: { texto: 'Atendida, la nota quedó en borrador', tono: 'text-sky-700' },
  sin_nota: { texto: 'Atendida sin nota', tono: 'text-sky-700' },
}

const diaLargo = (iso: string) =>
  new Date(iso).toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
const diaClave = (iso: string) => new Date(iso).toLocaleDateString('en-CA')

function haceDias(iso: string) {
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  if (dias <= 0) return 'hoy'
  if (dias === 1) return 'ayer'
  return `hace ${dias} días`
}

type Quien = 'mias' | 'todos' | 'elegir'

export function PorCerrar() {
  const { user } = useAuthStore()
  const router = useRouter()
  const qc = useQueryClient()
  const { sedes } = useUserSedes()

  const [quien, setQuien] = useState<Quien>(user?.es_profesional ? 'mias' : 'todos')
  const [elegidos, setElegidos] = useState<string[]>([])
  const [sede, setSede] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  const [abierta, setAbierta] = useState<string | null>(null)
  const [rechazando, setRechazando] = useState<CitaPorCerrar | null>(null)
  const [motivo, setMotivo] = useState('')

  const params = { ...(sede && { sede }), ...(desde && { desde }), ...(hasta && { hasta }) }
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [...POR_CERRAR_KEY, params],
    queryFn: () => agendaApi.citas.porCerrar(params),
    refetchInterval: 60_000,
  })

  const veTodos = Boolean(data?.puede_ver_todos)
  // De quién: lo propio, todos o los elegidos (solo con el permiso).
  const profesionalesVisibles = useMemo(() => {
    if (!veTodos) return null
    if (quien === 'mias') return user ? [user.id] : []
    if (quien === 'elegir' && elegidos.length) return elegidos
    return null
  }, [veTodos, quien, elegidos, user])

  const citas = useMemo(
    () => (data?.citas ?? []).filter((c) => !profesionalesVisibles || profesionalesVisibles.includes(c.profesional_id)),
    [data, profesionalesVisibles],
  )
  const resumen = useMemo(
    () => (data?.profesionales ?? []).filter((p) => !profesionalesVisibles || profesionalesVisibles.includes(p.profesional_id)),
    [data, profesionalesVisibles],
  )
  // Lo que espera al admin se ve aunque esté mirando solo lo suyo.
  const porAprobar = (data?.citas ?? []).filter((c) => c.acciones.includes('aprobar'))
  const sinCerrar = citas.filter((c) => c.grupo === 'sin_cerrar' && !c.acciones.includes('aprobar'))
  const faltaNota = citas.filter((c) => c.grupo === 'falta_nota')
  const marcables = citas.filter((c) => c.acciones.includes('no_asistio'))
  const variosProfesionales = new Set(citas.map((c) => c.profesional_id)).size > 1

  // Incluye el contador del menú (['citas', 'por-cerrar-conteo']).
  const invalidar = () => qc.invalidateQueries({ queryKey: ['citas'] })

  const registrar = useMutation({
    mutationFn: (c: CitaPorCerrar) => agendaApi.citas.registrarAtencion(c.id),
    onSuccess: (r, c) => {
      invalidar()
      if (r.consentimientos_pendientes.length) {
        toast({
          title: 'Consentimientos sin firmar',
          description: `${r.consentimientos_pendientes.join(', ')}. La atención se registra igual y queda anotado.`,
        })
      }
      const destino = c.grupo === 'falta_nota' ? `/atenciones/${c.id}?completar_nota=1` : `/atenciones/${c.id}?desde=por-cerrar`
      router.push(destino)
    },
    onError: (err) => {
      invalidar()
      toast.error('No se pudo abrir la atención', mensajeDeError(err))
    },
  })

  const solicitar = useMutation({
    mutationFn: (c: CitaPorCerrar) => agendaApi.citas.solicitarAprobacionMora(c.id),
    onSuccess: () => { invalidar(); toast.success('Solicitud enviada', 'Un administrador la verá en Por cerrar.') },
    onError: (err) => toast.error('No se pudo pedir la aprobación', mensajeDeError(err)),
  })

  const decidir = useMutation({
    mutationFn: (v: { c: CitaPorCerrar; decision: 'aprobar' | 'rechazar'; motivo?: string }) =>
      agendaApi.citas.decidirAprobacionMora(v.c.aprobacion!.id, { decision: v.decision, motivo: v.motivo }),
    onSuccess: (_, v) => {
      invalidar()
      setRechazando(null)
      setMotivo('')
      toast.success(v.decision === 'aprobar' ? 'Aprobada' : 'Rechazada', v.decision === 'aprobar'
        ? `${toTitleCase(v.c.profesional)} ya puede registrar la atención.`
        : 'Se le avisa a quien la pidió en esta misma lista.')
    },
    onError: (err) => toast.error('No se pudo decidir', mensajeDeError(err)),
  })

  const noAsistio = useMutation({
    mutationFn: async (ids: string[]) => {
      const resultados = await Promise.allSettled(
        ids.map((id) => agendaApi.citas.cambiarEstado(id, { estado: 'no_asistio', nota: 'Cerrada desde Por cerrar' })),
      )
      return resultados.filter((r) => r.status === 'rejected').length
    },
    onSuccess: (fallidas, ids) => {
      invalidar()
      setSeleccion(new Set())
      const hechas = ids.length - fallidas
      if (hechas) toast.success(hechas === 1 ? '1 cita marcada como No asistió' : `${hechas} citas marcadas como No asistió`)
      if (fallidas) toast.error(`${fallidas} no se pudo${fallidas === 1 ? '' : 'ieron'} cerrar`, 'Ábrelas para ver por qué.')
    },
  })

  const alternar = (id: string) => setSeleccion((prev) => {
    const nuevo = new Set(prev)
    if (nuevo.has(id)) nuevo.delete(id)
    else nuevo.add(id)
    return nuevo
  })

  const chips: ChipFiltro[] = [
    ...(sede ? [{ clave: 'sede', label: sedes.find((s) => s.id === sede)?.nombre ?? 'Sede', onQuitar: () => setSede('') }] : []),
    ...(quien === 'elegir' ? elegidos.map((id) => ({
      clave: `p-${id}`,
      label: toTitleCase(data?.profesionales.find((p) => p.profesional_id === id)?.profesional ?? 'Profesional'),
      onQuitar: () => setElegidos(elegidos.filter((x) => x !== id)),
    })) : []),
  ]

  if (isLoading) return <LoadingState rows={4} />
  if (isError) return <ErrorState message={mensajeDeError(error, 'No se pudieron cargar las citas por cerrar.')} onRetry={() => refetch()} />

  const nada = citas.length === 0

  return (
    <div className="space-y-5">
      {/* Filtros */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {veTodos && (
            <Segmentado<Quien>
              opciones={[
                ...(user?.es_profesional ? [{ value: 'mias' as Quien, label: 'Mías' }] : []),
                { value: 'todos', label: 'Todos' },
                { value: 'elegir', label: 'Elegir profesionales' },
              ]}
              valor={quien}
              onChange={(v) => { setQuien(v); setSeleccion(new Set()) }}
            />
          )}
          <FiltroPeriodo desde={desde} hasta={hasta} onChange={(d, h) => { setDesde(d); setHasta(h) }} />
          {(sedes.length > 1 || (veTodos && quien === 'elegir')) && (
            <MenuFiltros activos={(sede ? 1 : 0) + (quien === 'elegir' && elegidos.length ? 1 : 0)}>
              {veTodos && quien === 'elegir' && (
                <SeccionFiltro titulo="Profesionales">
                  <ListaSeleccion
                    multiple
                    opciones={(data?.profesionales ?? []).map((p) => ({
                      id: p.profesional_id,
                      nombre: toTitleCase(p.profesional),
                      detalle: String(p.sin_cerrar + p.falta_nota),
                    }))}
                    seleccion={elegidos}
                    onChange={setElegidos}
                    todos="Todos los profesionales"
                    vacio="Nadie tiene citas por cerrar"
                  />
                </SeccionFiltro>
              )}
              {sedes.length > 1 && (
                <SeccionFiltro titulo="Sede">
                  <ListaSeleccion
                    opciones={sedes.map((s) => ({ id: s.id, nombre: s.nombre }))}
                    seleccion={sede ? [sede] : []}
                    onChange={(ids) => setSede(ids[0] ?? '')}
                    todos="Todas las sedes"
                  />
                </SeccionFiltro>
              )}
            </MenuFiltros>
          )}
        </div>
        <ChipsFiltros chips={chips} onLimpiar={() => { setSede(''); setElegidos([]) }} />
      </div>

      {/* Resumen por profesional */}
      {veTodos && quien !== 'mias' && resumen.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {resumen.map((p) => (
            <button
              key={p.profesional_id}
              type="button"
              onClick={() => { setQuien('elegir'); setElegidos([p.profesional_id]) }}
              className="rounded-xl border bg-white px-3.5 py-3 text-left shadow-sm transition hover:border-primary/40 hover:shadow-md"
            >
              <p className="truncate text-sm font-semibold">{toTitleCase(p.profesional)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {p.sin_cerrar > 0 && <span className="font-medium text-amber-700">{p.sin_cerrar} sin cerrar</span>}
                {p.sin_cerrar > 0 && p.falta_nota > 0 && ' · '}
                {p.falta_nota > 0 && <span className="font-medium text-sky-700">{p.falta_nota} sin nota</span>}
                {' · '}la más vieja {haceDias(p.mas_antigua)}
              </p>
            </button>
          ))}
        </div>
      )}

      {data && data.total > data.limite && (
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Se muestran las {data.limite} más viejas de {data.total}. Filtra por fechas o profesional para ver el resto.
        </p>
      )}

      {nada ? (
        <div className="rounded-xl border border-dashed bg-white px-6 py-14 text-center">
          <CheckCircle2 className="mx-auto mb-3 h-9 w-9 text-emerald-500/70" />
          <p className="text-sm font-medium">Todo cerrado</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {quien === 'mias' || !veTodos ? 'No tienes citas pendientes de cerrar.' : 'No hay citas pendientes de cerrar con estos filtros.'}
          </p>
        </div>
      ) : (
        <>
          {porAprobar.length > 0 && (
            <Seccion
              icono={<ShieldCheck className="h-4 w-4 text-violet-600" />}
              titulo="Esperan tu aprobación"
              detalle="Pacientes con mora: aprobar deja registrar solo esa atención; la deuda sigue frenando lo demás."
            >
              <Lista
                citas={porAprobar} agrupar={variosProfesionales} seleccion={seleccion} onAlternar={alternar}
                acciones={(c) => (
                  <>
                    <Button size="sm" variant="outline" className="h-8" onClick={() => setRechazando(c)}>Rechazar</Button>
                    <Button
                      size="sm" className="h-8" disabled={decidir.isPending}
                      onClick={() => decidir.mutate({ c, decision: 'aprobar' })}
                    >
                      Aprobar
                    </Button>
                  </>
                )}
              />
            </Seccion>
          )}

          {sinCerrar.length > 0 && (
            <Seccion
              icono={<Hourglass className="h-4 w-4 text-amber-600" />}
              titulo={`Sin cerrar · ${sinCerrar.length}`}
              detalle="Ya pasó su hora y nadie dijo si se atendió. Atendida se cierra con su nota."
              extra={marcables.length > 0 && (
                <Button
                  size="sm" variant="outline" className="h-8"
                  disabled={seleccion.size === 0 || noAsistio.isPending}
                  onClick={() => noAsistio.mutate([...seleccion])}
                >
                  {noAsistio.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <UserX className="mr-1.5 h-3.5 w-3.5" />}
                  {seleccion.size ? `Marcar ${seleccion.size} como No asistió` : 'Marca las que no vinieron'}
                </Button>
              )}
            >
              <Lista
                citas={sinCerrar} agrupar={variosProfesionales} seleccion={seleccion} onAlternar={alternar}
                acciones={(c) => (
                  <AccionesCita
                    c={c}
                    ocupado={registrar.isPending || solicitar.isPending}
                    onRegistrar={() => registrar.mutate(c)}
                    onTerminar={() => router.push(`/atenciones/${c.id}?desde=por-cerrar`)}
                    onSolicitar={() => solicitar.mutate(c)}
                    onNoAsistio={() => noAsistio.mutate([c.id])}
                    onAbrir={() => setAbierta(c.id)}
                  />
                )}
              />
            </Seccion>
          )}

          {faltaNota.length > 0 && (
            <Seccion
              icono={<FilePenLine className="h-4 w-4 text-sky-600" />}
              titulo={`Falta la nota · ${faltaNota.length}`}
              detalle="Quedaron como atendidas con la historia vacía o en borrador."
            >
              <Lista
                citas={faltaNota} agrupar={variosProfesionales} seleccion={seleccion} onAlternar={alternar}
                acciones={(c) => c.acciones.includes('completar_nota') ? (
                  <Button size="sm" className="h-8" disabled={registrar.isPending} onClick={() => registrar.mutate(c)}>
                    <ClipboardCheck className="mr-1.5 h-3.5 w-3.5" />
                    {c.situacion === 'nota_borrador' ? 'Terminar nota' : 'Escribir nota'}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">La escribe {toTitleCase(c.profesional)}</span>
                )}
              />
            </Seccion>
          )}
        </>
      )}

      <CitaDetailSheet citaId={abierta} onClose={() => { setAbierta(null); invalidar() }} />

      <Dialog open={rechazando !== null} onOpenChange={(v) => { if (!v) { setRechazando(null); setMotivo('') } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rechazar el registro</DialogTitle>
            <DialogDescription>
              {rechazando && `${toTitleCase(rechazando.profesional)} verá el motivo en Por cerrar y podrá volver a pedirlo.`}
            </DialogDescription>
          </DialogHeader>
          <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por qué se rechaza" rows={3} />
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => { setRechazando(null); setMotivo('') }}>Volver</Button>
            <Button
              size="sm" variant="destructive" disabled={!motivo.trim() || decidir.isPending}
              onClick={() => rechazando && decidir.mutate({ c: rechazando, decision: 'rechazar', motivo })}
            >
              Rechazar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Seccion({ icono, titulo, detalle, extra, children }: {
  icono: React.ReactNode; titulo: string; detalle: string; extra?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">{icono}{titulo}</h2>
          <p className="text-xs text-muted-foreground">{detalle}</p>
        </div>
        {extra}
      </div>
      {children}
    </section>
  )
}

/** Citas agrupadas por profesional (si hay varios) y por día, las más viejas primero. */
function Lista({ citas, agrupar, seleccion, onAlternar, acciones }: {
  citas: CitaPorCerrar[]
  agrupar: boolean
  seleccion: Set<string>
  onAlternar: (id: string) => void
  acciones: (c: CitaPorCerrar) => React.ReactNode
}) {
  const grupos = new Map<string, { titulo: string; dias: Map<string, CitaPorCerrar[]> }>()
  for (const c of citas) {
    const clave = agrupar ? c.profesional_id : 'todos'
    const grupo = grupos.get(clave) ?? { titulo: toTitleCase(c.profesional), dias: new Map() }
    const dia = diaClave(c.fecha_inicio)
    grupo.dias.set(dia, [...(grupo.dias.get(dia) ?? []), c])
    grupos.set(clave, grupo)
  }

  return (
    <div className="space-y-3">
      {[...grupos.entries()].map(([clave, grupo]) => (
        <div key={clave} className="overflow-hidden rounded-xl border bg-white shadow-sm">
          {agrupar && (
            <div className="border-b bg-muted/30 px-4 py-2 text-xs font-semibold text-foreground">{grupo.titulo}</div>
          )}
          {[...grupo.dias.entries()].map(([dia, delDia]) => (
            <div key={dia}>
              <p className="border-b bg-muted/10 px-4 py-1.5 text-[11px] font-medium capitalize text-muted-foreground">
                {diaLargo(delDia[0].fecha_inicio)} · {haceDias(delDia[0].fecha_inicio)}
              </p>
              <ul className="divide-y">
                {delDia.map((c) => (
                  <FilaCita key={c.id} c={c} marcada={seleccion.has(c.id)} onAlternar={() => onAlternar(c.id)}>
                    {acciones(c)}
                  </FilaCita>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function FilaCita({ c, marcada, onAlternar, children }: {
  c: CitaPorCerrar; marcada: boolean; onAlternar: () => void; children: React.ReactNode
}) {
  const situacion = SITUACION[c.situacion]
  const marcable = c.acciones.includes('no_asistio')
  return (
    <li className={cn('flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center', marcada && 'bg-primary/[0.03]')}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="w-5 pt-0.5">
          {marcable && (
            <input
              type="checkbox"
              checked={marcada}
              onChange={onAlternar}
              aria-label={`Seleccionar la cita de ${c.paciente}`}
              className="h-4 w-4 accent-primary"
            />
          )}
        </div>
        <span className="w-16 shrink-0 pt-px text-xs font-medium tabular-nums text-muted-foreground">{hora(c.fecha_inicio)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{toTitleCase(c.paciente)}</p>
          <p className="truncate text-xs uppercase text-muted-foreground">{c.servicio}</p>
          <p className={cn('mt-0.5 text-xs font-medium', situacion.tono)}>{situacion.texto}</p>
          {c.mora && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-rose-700">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              Mora: {c.mora.cuotas_vencidas} cuota{c.mora.cuotas_vencidas === 1 ? '' : 's'} vencida{c.mora.cuotas_vencidas === 1 ? '' : 's'} por {formatMontoDeuda(c.mora.monto_total)}
            </p>
          )}
          <EstadoAprobacion c={c} />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 pl-8 sm:pl-0">{children}</div>
    </li>
  )
}

function EstadoAprobacion({ c }: { c: CitaPorCerrar }) {
  const a = c.aprobacion
  if (!a || !c.mora) return null
  if (a.estado === 'pendiente') {
    // El nombre solo cuando la pidió alguien distinto al profesional de la cita.
    const otro = a.solicitada_por && a.solicitada_por !== c.profesional ? ` por ${toTitleCase(a.solicitada_por)}` : ''
    return <p className="mt-0.5 text-xs text-violet-700">Aprobación pedida{otro} · espera a un administrador</p>
  }
  if (a.estado === 'aprobada') {
    return <p className="mt-0.5 text-xs text-emerald-700">Aprobada por {toTitleCase(a.decidida_por)}: ya se puede registrar</p>
  }
  return <p className="mt-0.5 text-xs text-rose-700">Rechazada por {toTitleCase(a.decidida_por)}: {a.motivo_rechazo}</p>
}

function AccionesCita({ c, ocupado, onRegistrar, onTerminar, onSolicitar, onNoAsistio, onAbrir }: {
  c: CitaPorCerrar; ocupado: boolean
  onRegistrar: () => void; onTerminar: () => void; onSolicitar: () => void; onNoAsistio: () => void; onAbrir: () => void
}) {
  const tiene = (a: CitaPorCerrar['acciones'][number]) => c.acciones.includes(a)
  return (
    <>
      {tiene('no_asistio') && (
        <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" disabled={ocupado} onClick={onNoAsistio}>
          No asistió
        </Button>
      )}
      <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={onAbrir}>
        Ver cita
      </Button>
      {tiene('terminar') && (
        <Button size="sm" className="h-8" onClick={onTerminar}>
          Terminar atención <ChevronRight className="ml-0.5 h-3.5 w-3.5" />
        </Button>
      )}
      {tiene('registrar') && (
        <Button size="sm" className="h-8" disabled={ocupado} onClick={onRegistrar}>
          {c.situacion === 'sin_registro' ? 'Sí vino, registrar' : 'Registrar atención'}
        </Button>
      )}
      {tiene('solicitar_aprobacion') && (
        <Button size="sm" variant="outline" className="h-8 border-violet-300 text-violet-800" disabled={ocupado} onClick={onSolicitar}>
          <ShieldCheck className="mr-1.5 h-3.5 w-3.5" />
          Pedir aprobación
        </Button>
      )}
      {!tiene('terminar') && !tiene('registrar') && !tiene('solicitar_aprobacion') && !c.aprobacion && c.grupo === 'sin_cerrar' && (
        <span className="text-xs text-muted-foreground">La registra {toTitleCase(c.profesional)}</span>
      )}
    </>
  )
}
