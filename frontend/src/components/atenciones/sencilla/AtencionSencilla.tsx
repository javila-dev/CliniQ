'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, ArrowRight, Camera, Check, CheckCircle, ChevronDown, Loader2, PanelRight, X, XCircle } from 'lucide-react'
import { agendaApi } from '@/lib/api/agenda'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { guardarBorradoresDeNota, useBorradorNota, useRespuestasNota } from '@/components/historia/useBorradorNota'
import { camposFaltantes } from '@/components/historia/camposFaltantes'
import { FotosPorAngulo } from '@/components/historia/FotosPorAngulo'
import { SeccionPropia } from '@/components/historia/SeccionPropia'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { LoadingState } from '@/components/shared/LoadingState'
import { toast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { hasPermission } from '@/lib/permissions'
import { useAuthStore } from '@/store/authStore'
import type { Cita } from '@/types/agenda'
import type { CampoFaltante, HistoriaClinica, NotaClinica, SeccionHistoria, TipoFoto, TipoHistoria } from '@/types/historia'
import { SelectorPlantilla } from '@/components/atenciones/SelectorPlantilla'
import { HojaPaquete } from './HojaPaquete'
import { useZonasMarcadas, ZonasSencillas } from './ZonasSencillas'

// Vista sencilla de la atención (docs/plan-atencion-sencilla.md): la hoja del
// paquete y la sesión de hoy en una sola pantalla, sin pestañas, paneles ni
// scroll. Escribe lo mismo que la vista completa: la nota de la cita, sus
// zonas y fotos, y la cierra con completar_atencion.

// El contenedor de la app crece con su contenido, así que la pantalla se da a sí
// misma el alto que queda en la ventana: de ahí el "sin scroll" y que las filas
// de la hoja se repartan ese alto.
const MARGEN_INFERIOR = 24  // el padding inferior del <main> de AppShell

function useAltoDisponible() {
  const ref = useRef<HTMLDivElement>(null)
  const [alto, setAlto] = useState<number | null>(null)
  useLayoutEffect(() => {
    const medir = () => {
      const el = ref.current
      if (!el) return
      const arriba = el.getBoundingClientRect().top + window.scrollY
      setAlto(Math.max(480, window.innerHeight - arriba - MARGEN_INFERIOR))
    }
    medir()
    window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  }, [])
  return { ref, alto }
}

function horaAhora() {
  return new Date().toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' })
}

type Respuestas = ReturnType<typeof useRespuestasNota>

/** Un paso de "Hoy". Los de panel (exámenes, órdenes…) no se despliegan: muestran
 *  su resumen y se abren completos en un panel lateral. */
type PasoHoy = {
  id: string
  titulo: string
  hecho: boolean
  resumen: string
  /** Sección del sistema que se abre en el panel lateral. */
  panel?: string
  contenido?: React.ReactNode
  enLinea?: React.ReactNode
}

// Secciones del sistema que no caben en un paso: se abren en un panel lateral.
const EN_PANEL = ['antecedentes', 'mediciones', 'examenes', 'ordenes', 'insumos']

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function AtencionSencilla({
  cita, historia, notas, notaId, notaEnCurso, tipos, cambiarTipo, cambiandoTipo, respuestas, contenidoSeccion,
  modo, alergias, onDescartar, onTerminada, navegando,
}: {
  cita: Cita
  historia: HistoriaClinica
  notas: NotaClinica[]
  notaId: string | null
  /** La nota con las secciones de su tipo de historia. */
  notaEnCurso: NotaClinica | undefined
  /** Tipos de atención activos, para cambiar el de esta atención. */
  tipos: TipoHistoria[]
  cambiarTipo: (tipoId: string) => void
  cambiandoTipo: boolean
  respuestas: Respuestas
  /** El contenido de una sección del sistema, el mismo de la vista completa. */
  contenidoSeccion: (clave: string) => React.ReactNode
  /** Sencilla: hoja del paquete y pasos en acordeón. Intermedia: formulario en una página con índice. */
  modo: 'sencilla' | 'intermedia'
  /** Alergias del paciente, para tenerlas a la vista en la intermedia. */
  alergias: string
  onDescartar: () => void
  /** La página vuelve a la lista: esta vista se desmonta al cerrarse la cita. */
  onTerminada: () => void
  navegando: boolean
}) {
  const { ref: raizRef, alto } = useAltoDisponible()
  const queryClient = useQueryClient()

  const { data: tarjeta, isLoading, isError, refetch } = useQuery({
    queryKey: ['citas', cita.id, 'tarjeta'],
    queryFn: () => agendaApi.citas.tarjeta(cita.id),
  })
  const actual = tarjeta?.filas.find((f) => f.es_actual) ?? null
  // Solo una sesión de paquete pendiente recibe qué procedimientos se hicieron.
  const marcables = actual?.sesion_id && actual.estado === 'pendiente'
    ? actual.procedimientos.filter((p) => p.id)
    : []

  const [seleccion, setSeleccion] = useState<string[]>([])
  useEffect(() => {
    setSeleccion(marcables.map((p) => p.id!))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actual?.sesion_id])

  const zonas = useZonasMarcadas(notaId)
  const [hora, setHora] = useState(horaAhora)
  useEffect(() => {
    const t = setInterval(() => setHora(horaAhora()), 30_000)
    return () => clearInterval(t)
  }, [])

  const nota = notaEnCurso ?? notas.find((n) => n.id === notaId)
  const borrador = useBorradorNota(notaId ?? undefined, 'motivo_consulta', nota?.motivo_consulta ?? '', historia.id)
  const plan = useBorradorNota(notaId ?? undefined, 'plan_manejo', nota?.plan_manejo ?? '', historia.id)

  // Obligatorios que faltaban al intentar terminar: se marcan en sus campos.
  const [faltan, setFaltan] = useState<CampoFaltante[]>([])
  const faltanIds = new Set(faltan.map((f) => f.campo_id))
  const [verificando, setVerificando] = useState(false)

  const [paso, setPaso] = useState<string>('')
  const [panel, setPanel] = useState<PasoHoy | null>(null)

  /** Revisa los obligatorios con la nota guardada; si falta alguno, abre su paso. */
  async function revisarObligatorios(): Promise<boolean> {
    if (!notaId) return true
    await guardarBorradoresDeNota(notaId)
    const guardada = await historiaClinicaApi.notas.get(notaId)
    queryClient.setQueryData(['notas', notaId], guardada)
    const falta = camposFaltantes(guardada)
    setFaltan(falta)
    if (falta.length === 0) return true
    setPaso(falta[0].seccion_id)
    toast.error('Faltan campos obligatorios', falta.map((f) => f.campo).join(', '))
    return false
  }

  const terminar = useMutation({
    mutationFn: async () => {
      if (notaId) await guardarBorradoresDeNota(notaId)
      return agendaApi.citas.completarAtencion(cita.id, {
        nota: notaId ?? undefined,
        ...(marcables.length ? { procedimientos_ejecutados: seleccion } : {}),
      })
    },
    onSuccess: onTerminada,
    onError: (err: any) => {
      if (err?.response?.data?.code === 'CONSENTIMIENTOS_FALTANTES') {
        toast.error('Consentimientos faltantes', 'La sesión tiene consentimientos vencidos o sin firmar. Fírmalos antes de terminar.')
      } else if (err?.response?.data?.code === 'CAMPOS_OBLIGATORIOS') {
        setConfirmando(false)
        revisarObligatorios().catch(() => toast.error('Faltan datos de la historia', err.response.data.error))
      } else {
        toast.error('No se pudo terminar la sesión', mensajeDeError(err, 'Intenta de nuevo.'))
      }
    },
  })

  const procedimientosHoy = marcables.length
    ? marcables.filter((p) => seleccion.includes(p.id!)).map((p) => p.nombre).join(' + ')
    : actual?.procedimientos.map((p) => p.nombre).join(' + ') || cita.servicio_nombre
  const fotosHoy = nota?.fotos ?? []
  const fotosAntes = fotosHoy.filter((f) => f.tipo !== 'despues').length

  const [confirmando, setConfirmando] = useState(false)
  const faltaQueSeHizo = marcables.length > 0 && seleccion.length === 0
  const ocupado = terminar.isPending || navegando || verificando

  async function alTerminar() {
    setVerificando(true)
    try {
      if (await revisarObligatorios()) setConfirmando(true)
    } catch (err) {
      toast.error('No se guardó lo último escrito', mensajeDeError(err, 'Revisa tu conexión y vuelve a intentar.'))
    } finally {
      setVerificando(false)
    }
  }

  // ── Los pasos salen de la plantilla (tipo de historia) de la nota ──────────
  // Sin tipo todavía (mientras carga), los de siempre: qué se hizo, dónde y fotos.
  const secciones = (notaEnCurso?.secciones ?? []).filter((sec) => !sec.archivada)
  const orden: SeccionHistoria[] = secciones.length > 0 ? secciones : [
    { id: 'motivo-consulta', clase: 'sistema', clave: 'motivo-consulta', titulo: 'Motivo de consulta' },
    { id: 'zonas', clase: 'sistema', clave: 'zonas', titulo: 'Zonas' },
    { id: 'fotos', clase: 'sistema', clave: 'fotos', titulo: 'Fotos' },
  ]
  const conTexto = orden.some((sec) => sec.clave === 'motivo-consulta')

  const pasos: PasoHoy[] = []
  if (conTexto || marcables.length > 0) {
    pasos.push({
      id: 'hoy',
      titulo: '¿Qué hiciste hoy?',
      hecho: conTexto ? Boolean(borrador.texto.trim()) : seleccion.length > 0,
      resumen: [procedimientosHoy, borrador.texto.trim()].filter(Boolean).join(' · '),
      enLinea: marcables.length > 0 ? marcables.map((p) => {
        const marcado = seleccion.includes(p.id!)
        return (
          <label
            key={p.id}
            title={p.nombre}
            className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[13px] transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/5"
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 shrink-0 accent-primary"
              checked={marcado}
              onChange={() => setSeleccion((s) => (marcado ? s.filter((x) => x !== p.id) : [...s, p.id!]))}
            />
            <span className="truncate">{p.nombre}</span>
          </label>
        )
      }) : (
        <span
          title={procedimientosHoy}
          className="flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-primary bg-primary/5 px-2 py-1 text-[13px]"
        >
          <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="truncate">{procedimientosHoy}</span>
        </span>
      ),
      contenido: conTexto ? (
        <Textarea
          rows={4}
          value={borrador.texto}
          onChange={(e) => borrador.setTexto(e.target.value)}
          placeholder="Cuenta qué hiciste y cómo le fue a la paciente. Por ejemplo: toleró bien, sin enrojecimiento."
          disabled={!notaId}
          aria-label="Qué hiciste hoy"
          className="min-h-[6.5rem] resize-y"
        />
      ) : null,
    })
  }

  for (const sec of orden) {
    if (sec.clase === 'propia') {
      const campos = (sec.campos ?? []).filter((c) => !c.archivado)
      const llenos = campos.filter((c) => respuestas.valores[c.id] !== undefined && respuestas.valores[c.id] !== null)
      const faltanAqui = faltan.filter((f) => f.seccion_id === sec.id)
      const obligatoriosLlenos = campos.every((c) => !c.obligatorio || llenos.includes(c))
      pasos.push({
        id: sec.id,
        titulo: sec.titulo,
        hecho: llenos.length > 0 && obligatoriosLlenos,
        resumen: faltanAqui.length
          ? `Falta: ${faltanAqui.map((f) => f.campo).join(', ')}`
          : llenos.length ? `${llenos.length} de ${plural(campos.length, 'campo', 'campos')}` : 'Sin llenar',
        contenido: (
          <SeccionPropia
            seccion={sec}
            valores={respuestas.valores}
            onCambio={respuestas.setValor}
            estado={respuestas.estado}
            faltan={faltanIds}
          />
        ),
      })
      continue
    }
    switch (sec.clave) {
      case 'zonas':
        pasos.push({
          id: sec.id,
          titulo: '¿Dónde lo hiciste?',
          hecho: zonas.length > 0,
          resumen: zonas.length ? zonas.join(', ') : 'Sin zonas marcadas',
          contenido: <ZonasSencillas notaId={notaId} />,
        })
        break
      case 'fotos': {
        const angulos = sec.config?.angulos ?? []
        pasos.push({
          id: sec.id,
          titulo: sec.titulo || 'Fotos',
          hecho: fotosHoy.length > 0,
          resumen: fotosHoy.length
            ? angulos.length ? plural(fotosHoy.length, 'foto', 'fotos') : `${fotosAntes} antes · ${fotosHoy.length - fotosAntes} después`
            : 'Opcional',
          contenido: angulos.length > 0 && notaId ? (
            <FotosPorAngulo
              notaId={notaId}
              historiaId={historia.id}
              angulos={angulos}
              fotos={fotosHoy}
              onCambio={() => queryClient.invalidateQueries({ queryKey: ['notas', notaId] })}
            />
          ) : <FotosSencillas historiaId={historia.id} notaId={notaId} fotos={fotosHoy} />,
        })
        break
      }
      case 'plan-manejo':
        pasos.push({
          id: sec.id,
          titulo: sec.titulo || 'Plan de manejo',
          hecho: Boolean(plan.texto.trim()),
          resumen: plan.texto.trim() || 'Sin plan',
          contenido: (
            <Textarea
              rows={4}
              value={plan.texto}
              onChange={(e) => plan.setTexto(e.target.value)}
              placeholder="Indicaciones, cuidados en casa y próximos pasos."
              disabled={!notaId}
              aria-label="Plan de manejo"
              className="min-h-[6.5rem] resize-y"
            />
          ),
        })
        break
      default:
        if (sec.clave && EN_PANEL.includes(sec.clave)) {
          const examenes = nota?.examenes?.length ?? 0
          const ordenes = nota?.ordenes?.length ?? 0
          const resumen = sec.clave === 'examenes' ? (examenes ? plural(examenes, 'examen', 'exámenes') : 'Sin exámenes')
            : sec.clave === 'ordenes' ? (ordenes ? plural(ordenes, 'orden', 'órdenes') : 'Sin órdenes')
              : sec.clave === 'antecedentes' ? 'Revisar o actualizar'
                : 'Abrir para registrar'
          pasos.push({
            id: sec.id,
            titulo: sec.titulo,
            hecho: sec.clave === 'examenes' ? examenes > 0 : sec.clave === 'ordenes' ? ordenes > 0 : false,
            resumen,
            panel: sec.clave,
          })
        }
    }
  }

  const desplegables = pasos.filter((p) => !p.panel)
  const pasoAbierto = desplegables.some((p) => p.id === paso) ? paso : desplegables[0]?.id
  const siguienteDe = (id: string) => {
    const i = desplegables.findIndex((p) => p.id === id)
    return desplegables[i + 1]?.id
  }


  const encabezado = tarjeta?.paquete
    ? `Sesión ${tarjeta.numero_actual} de ${tarjeta.total} · ${tarjeta.paquete.nombre}`
    : cita.servicio_nombre

  const selectorTipo = (
    <SelectorPlantilla
      nota={notaEnCurso}
      tipos={tipos}
      cambiando={cambiandoTipo}
      onCambiar={(id) => { setFaltan([]); cambiarTipo(id) }}
    />
  )

  const botonTerminar = (
    <div className="space-y-1">
      <Button className="w-full" onClick={alTerminar} disabled={!notaId || faltaQueSeHizo || ocupado}>
        {ocupado ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-1.5 h-4 w-4" />}
        {terminar.isPending || navegando ? 'Terminando…' : 'Terminar sesión'}
      </Button>
      {faltaQueSeHizo && (
        <p className="text-center text-xs text-amber-700">Marca al menos un procedimiento en el paso 1.</p>
      )}
    </div>
  )

  const errorHoja = (
    <div className="p-6 text-sm text-muted-foreground">
      No se pudo cargar la hoja de esta atención.{' '}
      <button type="button" className="font-medium text-primary hover:underline" onClick={() => refetch()}>Reintentar</button>
    </div>
  )

  return (
    <div ref={raizRef} className="flex min-h-0 flex-col overflow-hidden" style={{ height: alto ?? undefined }}>
      {/* Encabezado: una línea */}
      <div className="flex min-w-0 items-center justify-between gap-3 border-b bg-background px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="sm" asChild className="shrink-0">
            <Link href="/atenciones" aria-label="Volver a atenciones">
              <ArrowLeft className="h-4 w-4 xl:mr-1" /><span className="hidden xl:inline">Atenciones</span>
            </Link>
          </Button>
          <div className="h-4 w-px shrink-0 bg-border" />
          <p className="min-w-0 truncate text-sm">
            <span className="font-semibold">{cita.paciente_nombre}</span>
            <span className="text-muted-foreground"> · {encabezado}</span>
          </p>
          <Badge variant="secondary" className="shrink-0 border-rose-200 bg-rose-50 text-xs text-rose-700">En atención</Badge>
        </div>
        <div className="flex min-w-0 shrink items-center gap-2">
          {selectorTipo}
          <Button size="sm" variant="ghost" className="shrink-0 text-muted-foreground hover:text-destructive" onClick={onDescartar}>
            <XCircle className="h-4 w-4 xl:mr-1.5" /><span className="hidden xl:inline">Descartar</span>
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="p-6"><LoadingState rows={6} /></div>
      ) : isError || !tarjeta ? errorHoja : modo === 'intermedia' ? (
        <FormularioIntermedio
          pasos={pasos}
          faltan={faltan}
          alergias={alergias}
          sesion={tarjeta.paquete && tarjeta.numero_actual ? `Sesión ${tarjeta.numero_actual} de ${tarjeta.total}` : null}
          irA={paso}
          onAbrirPanel={setPanel}
          pie={botonTerminar}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-3 bg-muted/20 p-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <HojaPaquete
            tarjeta={tarjeta}
            hoy={{
              procedimientos: marcables.length ? seleccion : (actual?.procedimientos.map((p) => p.id ?? '') ?? []),
              zonas,
              horaActual: hora,
            }}
          />

          {/* La sesión de hoy: un paso por sección de la plantilla, en acordeón, uno
              abierto a la vez. Los cerrados muestran su resumen; los que no caben
              (exámenes, órdenes…) se abren en un panel lateral. */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-white">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
              <p className="min-w-0 truncate text-sm font-semibold">
                Hoy{tarjeta.paquete && tarjeta.numero_actual ? ` · sesión ${tarjeta.numero_actual} de ${tarjeta.total}` : ''}
              </p>
            </div>

            {pasos.map((p, i) => (p.panel ? (
              <PasoPanel
                key={p.id}
                numero={i + 1}
                titulo={p.titulo}
                hecho={p.hecho}
                resumen={p.resumen}
                onAbrir={() => setPanel(p)}
              />
            ) : (
              <Paso
                key={p.id}
                numero={i + 1}
                titulo={p.titulo}
                abierto={pasoAbierto === p.id}
                onAbrir={() => setPaso(p.id)}
                hecho={p.hecho}
                resumen={p.resumen}
                alerta={faltan.some((f) => f.seccion_id === p.id)}
                onSiguiente={siguienteDe(p.id) ? () => setPaso(siguienteDe(p.id)!) : undefined}
                enLinea={p.enLinea}
              >
                {p.contenido}
              </Paso>
            )))}

            <div className="mt-auto shrink-0 border-t p-3">{botonTerminar}</div>
          </div>
        </div>
      )}

      {/* Secciones que no caben en un paso: la misma pestaña de la vista completa. */}
      <Sheet
        open={panel !== null}
        onOpenChange={(abierto) => {
          if (abierto) return
          setPanel(null)
          if (notaId) queryClient.invalidateQueries({ queryKey: ['notas', notaId] })
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>{panel?.titulo}</SheetTitle>
          </SheetHeader>
          <div className="px-6 py-5">{panel?.panel && contenidoSeccion(panel.panel)}</div>
        </SheetContent>
      </Sheet>

      {/* Antes de cerrar: lo que queda registrado y que después ya no se cambia. */}
      <Dialog open={confirmando} onOpenChange={(v) => { if (!terminar.isPending) setConfirmando(v) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Terminar la sesión?</DialogTitle>
            <DialogDescription>
              {tarjeta?.paquete && tarjeta.numero_actual
                ? `La sesión ${tarjeta.numero_actual} de ${tarjeta.total} queda registrada así:`
                : 'La sesión queda registrada así:'}
            </DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
            <div className="flex gap-3">
              <dt className="w-24 shrink-0 text-muted-foreground">Qué se hizo</dt>
              <dd className="min-w-0">{procedimientosHoy}</dd>
            </div>
            {conTexto && (
              <div className="flex gap-3">
                <dt className="w-24 shrink-0 text-muted-foreground">Nota</dt>
                <dd className={cn('min-w-0 line-clamp-3', !borrador.texto.trim() && 'text-muted-foreground')}>
                  {borrador.texto.trim() || 'Sin nota'}
                </dd>
              </div>
            )}
            {pasos.filter((p) => p.id !== 'hoy').map((p) => (
              <div key={p.id} className="flex gap-3">
                <dt className="w-24 shrink-0 truncate text-muted-foreground">{p.titulo === '¿Dónde lo hiciste?' ? 'Dónde' : p.titulo}</dt>
                <dd className={cn('min-w-0 line-clamp-2', !p.hecho && 'text-muted-foreground')}>{p.resumen}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">
            La cita se cierra y lo anotado ya no se puede cambiar, ni se pueden quitar las fotos.
          </p>
          <div className="flex gap-2 pt-1">
            <Button variant="outline" className="flex-1" onClick={() => setConfirmando(false)} disabled={terminar.isPending}>
              Seguir anotando
            </Button>
            <Button className="flex-1" onClick={() => terminar.mutate()} disabled={terminar.isPending || navegando}>
              {terminar.isPending || navegando ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle className="mr-1.5 h-4 w-4" />}
              {terminar.isPending || navegando ? 'Terminando…' : 'Sí, terminar'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Vista intermedia: todas las secciones abiertas en una página, con un índice
 *  a la izquierda y arriba lo clave del paciente. Lo que no cabe (exámenes,
 *  órdenes…) se abre en el panel lateral, como en la sencilla. */
function FormularioIntermedio({ pasos, faltan, alergias, sesion, irA, onAbrirPanel, pie }: {
  pasos: PasoHoy[]
  faltan: CampoFaltante[]
  alergias: string
  sesion: string | null
  /** Paso al que llevar (p. ej. el primero con obligatorios sin llenar). */
  irA: string
  onAbrirPanel: (p: PasoHoy) => void
  pie: React.ReactNode
}) {
  const contenedor = useRef<HTMLDivElement>(null)
  const [activo, setActivo] = useState(pasos[0]?.id ?? '')

  const ir = (id: string) => {
    setActivo(id)
    contenedor.current?.querySelector(`[data-paso="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  useEffect(() => { if (irA) ir(irA) }, [irA])  // eslint-disable-line react-hooks/exhaustive-deps

  // El índice marca la sección que está arriba en la pantalla.
  function alDesplazar() {
    const caja = contenedor.current
    if (!caja) return
    const tope = caja.getBoundingClientRect().top + 24
    let actual = pasos[0]?.id ?? ''
    caja.querySelectorAll<HTMLElement>('[data-paso]').forEach((el) => {
      if (el.getBoundingClientRect().top <= tope) actual = el.dataset.paso ?? actual
    })
    setActivo(actual)
  }

  const alergiasTexto = alergias.trim()
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/20">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b bg-white px-4 py-2 text-sm">
        {sesion && <span className="font-medium">{sesion}</span>}
        {alergiasTexto ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Alergias: {alergiasTexto}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">Sin alergias registradas</span>
        )}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[12rem_minmax(0,1fr)] gap-3 p-3 lg:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Secciones" className="flex min-h-0 flex-col gap-0.5 overflow-y-auto rounded-xl border bg-white p-2">
          {pasos.map((p, i) => {
            const conFaltan = faltan.some((f) => f.seccion_id === p.id)
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => ir(p.id)}
                className={cn(
                  'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors',
                  activo === p.id ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    conFaltan ? 'bg-amber-100 text-amber-800' : p.hecho ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {p.hecho && !conFaltan ? <Check className="h-3 w-3" /> : i + 1}
                </span>
                <span className="truncate">{p.titulo}</span>
              </button>
            )
          })}
          <div className="mt-auto pt-2">{pie}</div>
        </nav>

        <div ref={contenedor} onScroll={alDesplazar} className="min-h-0 space-y-3 overflow-y-auto pb-[40vh]">
          {pasos.map((p, i) => {
            const conFaltan = faltan.filter((f) => f.seccion_id === p.id)
            return (
              <section key={p.id} data-paso={p.id} className="scroll-mt-1 rounded-xl border bg-white">
                <div className="flex items-center gap-2.5 border-b px-4 py-2.5">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-muted-foreground">
                    {i + 1}
                  </span>
                  <h3 className="text-sm font-semibold">{p.titulo}</h3>
                  {conFaltan.length > 0 && (
                    <span className="truncate text-xs text-amber-700">Falta: {conFaltan.map((f) => f.campo).join(', ')}</span>
                  )}
                  {p.panel && (
                    <>
                      <span className="ml-auto truncate text-xs text-muted-foreground">{p.resumen}</span>
                      <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs" onClick={() => onAbrirPanel(p)}>
                        Abrir <PanelRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
                {!p.panel && (
                  <div className="space-y-3 p-4">
                    {p.enLinea && <div className="flex flex-wrap items-center gap-1.5">{p.enLinea}</div>}
                    {p.contenido}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/** Un paso que se abre en el panel lateral: número, título, resumen y "Abrir". */
function PasoPanel({ numero, titulo, hecho, resumen, onAbrir }: {
  numero: number
  titulo: string
  hecho: boolean
  resumen: string
  onAbrir: () => void
}) {
  return (
    <section className="flex shrink-0 items-center gap-2.5 border-b px-3 py-2.5">
      <span
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
          hecho ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground',
        )}
      >
        {hecho ? <Check className="h-3.5 w-3.5" /> : numero}
      </span>
      <span className="text-sm font-semibold">{titulo}</span>
      <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{resumen}</span>
      <Button type="button" size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs" onClick={onAbrir}>
        Abrir <PanelRight className="ml-1 h-3.5 w-3.5" />
      </Button>
    </section>
  )
}

/** Un paso del acordeón: número, título y, cerrado, el resumen de lo que tiene. */
function Paso({
  numero, titulo, abierto, onAbrir, hecho, resumen, alerta, onSiguiente, enLinea, children,
}: {
  numero: number
  titulo: string
  abierto: boolean
  onAbrir: () => void
  hecho: boolean
  resumen: string
  /** Le faltan campos obligatorios: el resumen va en ámbar. */
  alerta?: boolean
  onSiguiente?: () => void
  /** Va en la línea del título cuando el paso está abierto (p. ej. los procedimientos). */
  enLinea?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className={cn('flex flex-col border-b', abierto ? 'min-h-0 flex-1' : 'shrink-0')}>
      <div className={cn('flex w-full flex-wrap items-center gap-2.5 px-3 py-2.5', !abierto && 'cursor-pointer hover:bg-muted/40')} onClick={abierto ? undefined : onAbrir}>
        <button type="button" onClick={onAbrir} aria-expanded={abierto} className="flex shrink-0 items-center gap-2.5 text-left">
          <span
            className={cn(
              'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
              abierto ? 'bg-primary text-primary-foreground' : hecho ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground',
            )}
          >
            {hecho && !abierto ? <Check className="h-3.5 w-3.5" /> : numero}
          </span>
          <span className="text-sm font-semibold">{titulo}</span>
        </button>
        {abierto
          // Sin al menos 10rem al lado del título, baja a su propia línea en vez
          // de recortar el nombre del procedimiento hasta no leerse.
          ? enLinea && <div className="flex min-w-[10rem] flex-1 flex-wrap items-center justify-end gap-1.5">{enLinea}</div>
          : <span className={cn('min-w-0 flex-1 truncate text-right text-xs', alerta ? 'text-amber-700' : 'text-muted-foreground')}>{resumen}</span>}
        <ChevronDown
          aria-hidden
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', !enLinea || !abierto ? 'ml-auto' : '', abierto && 'rotate-180')}
        />
      </div>
      {abierto && (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 pt-2">
          {children}
          {onSiguiente && (
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onSiguiente}
                className="border-primary text-primary hover:bg-primary/5 hover:text-primary"
              >
                Siguiente
                <ArrowRight className="ml-1.5 h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

const NOMBRE_TIPO: Record<'antes' | 'despues', string> = { antes: 'antes', despues: 'después' }

/** Fotos de hoy en dos grupos, antes y después, cada una con su botón para
 *  quitarla. La cámara abre la cámara o el selector del equipo. */
function FotosSencillas({ historiaId, notaId, fotos }: {
  historiaId: string
  notaId: string | null
  fotos: NotaClinica['fotos']
}) {
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [tipo, setTipo] = useState<TipoFoto>('antes')
  const [quitando, setQuitando] = useState<NotaClinica['fotos'][number] | null>(null)
  // Con la atención abierta, quien sube fotos también puede quitarlas (el backend
  // aplica la misma regla).
  const { user } = useAuthStore()
  const puedeQuitar = hasPermission(user, 'historia.fotos.subir') || hasPermission(user, 'historia.fotos.eliminar')

  const refrescar = () => {
    queryClient.invalidateQueries({ queryKey: ['historia', historiaId, 'notas'] })
    queryClient.invalidateQueries({ queryKey: ['galeria', historiaId] })
  }
  const subir = useMutation({
    mutationFn: async ({ archivos, tipo }: { archivos: File[]; tipo: TipoFoto }) => {
      for (const archivo of archivos) {
        const fd = new FormData()
        fd.append('nota', notaId!)
        fd.append('tipo', tipo)
        fd.append('descripcion', '')
        fd.append('archivo', archivo)
        await historiaClinicaApi.fotos.create(fd)
      }
    },
    onSuccess: refrescar,
    onError: (err) => toast.error('No se pudo subir la foto', mensajeDeError(err)),
  })
  const quitar = useMutation({
    mutationFn: (id: string) => historiaClinicaApi.fotos.delete(id),
    onSuccess: () => { setQuitando(null); refrescar() },
    onError: (err) => toast.error('No se pudo quitar la foto', mensajeDeError(err)),
  })

  function abrir(t: TipoFoto) {
    setTipo(t)
    inputRef.current?.click()
  }

  return (
    <div className="grid shrink-0 grid-cols-2 gap-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const archivos = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (archivos.length) subir.mutate({ archivos, tipo })
        }}
      />
      {(['antes', 'despues'] as const).map((t) => {
        // Las de "durante" (cargadas desde la vista completa) van con las de antes.
        const delTipo = fotos.filter((f) => (t === 'antes' ? f.tipo !== 'despues' : f.tipo === 'despues'))
        const subiendoEste = subir.isPending && subir.variables?.tipo === t
        return (
          <div key={t} className="flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5">
            <span className="w-12 shrink-0 text-xs font-medium leading-tight text-muted-foreground">Foto {NOMBRE_TIPO[t]}</span>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden pt-1">
              {delTipo.map((f) => (
                <div key={f.id} className="relative h-10 w-10 shrink-0">
                  <a href={f.url_firmada} target="_blank" rel="noreferrer" title={`Ver foto ${NOMBRE_TIPO[t]}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.url_firmada} alt={`Foto ${NOMBRE_TIPO[t]}`} className="h-10 w-10 rounded-md object-cover" />
                  </a>
                  {puedeQuitar && <button
                    type="button"
                    onClick={() => setQuitando(f)}
                    aria-label="Quitar foto"
                    title="Quitar foto"
                    className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground/80 text-white hover:bg-destructive"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>}
                </div>
              ))}
              <button
                type="button"
                onClick={() => abrir(t)}
                disabled={!notaId || subir.isPending}
                aria-label={`Agregar foto ${NOMBRE_TIPO[t]}`}
                title={`Agregar foto ${NOMBRE_TIPO[t]}`}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-dashed text-muted-foreground transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
              >
                {subiendoEste ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              </button>
            </div>
          </div>
        )
      })}
      <ConfirmDialog
        open={Boolean(quitando)}
        onOpenChange={(v) => { if (!v) setQuitando(null) }}
        title="Quitar foto"
        description="La foto se borra de esta atención."
        confirmLabel="Quitar"
        variant="destructive"
        loading={quitar.isPending}
        onConfirm={() => quitando && quitar.mutate(quitando.id)}
      />
    </div>
  )
}
