'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Loader2, MessageSquare, Activity, Camera, ClipboardList, PenLine, CalendarClock, FileText, Stethoscope, Gift,
  AlertCircle,
} from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { cotizacionesApi } from '@/lib/api/cotizaciones'
import { TabMotivoConsulta } from '@/components/historia/TabMotivoConsulta'
import { TabPlanManejo } from '@/components/historia/TabPlanManejo'
import { TabAntecedentes } from '@/components/historia/TabAntecedentes'
import { TabFotos } from '@/components/historia/TabFotos'
import { FotosPorAngulo } from '@/components/historia/FotosPorAngulo'
import { DisponibilidadEditor } from '@/components/historia/Disponibilidad'
import { SeccionPropia } from '@/components/historia/SeccionPropia'
import { useRespuestasNota } from '@/components/historia/useBorradorNota'
import { TabMediciones } from '@/components/obesidad/TabMediciones'
import { cn } from '@/lib/utils'
import type { Cotizacion } from '@/types/cotizaciones'
import type { HistoriaClinica, NotaClinica, SeccionHistoria } from '@/types/historia'

interface Props {
  cotizacion: Cotizacion
  open: boolean
  onOpenChange: (open: boolean) => void
}

const ICONOS: Record<string, typeof MessageSquare> = {
  'motivo-consulta': MessageSquare,
  antecedentes: Stethoscope,
  mediciones: Activity,
  'plan-manejo': FileText,
  fotos: Camera,
  'protocolo-vendido': ClipboardList,
  disponibilidad: CalendarClock,
}

const PESTANA = 'rounded-full px-3.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors duration-200 data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:font-semibold data-[state=active]:shadow-none'

function valorVacio(v: unknown) {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
}

/**
 * Valoración de la venta: la llena quien cotiza al cerrarla. Pinta el tipo de
 * historia de la clínica con uso "cotización" (docs/plan-tipos-de-historia.md):
 * sus secciones del sistema reutilizan los mismos componentes de la atención y
 * las propias se llenan con `SeccionPropia`.
 *
 * La nota se resuelve con `cotizacionesApi.notaClinica` (vive bajo
 * `cotizaciones.gestionar`), no con los endpoints generales de historia
 * clínica: así, quien puede gestionar la cotización puede dejar estos datos
 * aunque su rol no tenga permisos clínicos generales (`historia.ver`, etc.).
 */
export function DatosClinicosCotizacionModal({ cotizacion, open, onOpenChange }: Props) {
  const queryClient = useQueryClient()
  const claveNota = ['nota-cotizacion', cotizacion.id]
  const { data: nota } = useQuery({
    queryKey: claveNota,
    queryFn: () => cotizacionesApi.notaClinica(cotizacion.id),
    enabled: open,
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl w-[95vw] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{nota?.tipo_historia_nombre || 'Valoración'}</DialogTitle>
          <DialogDescription>
            Lo que se habló con {cotizacion.paciente_nombre} al cerrar la venta. Queda en su historia clínica.
          </DialogDescription>
        </DialogHeader>

        {!nota ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <Contenido
            nota={nota}
            cotizacion={cotizacion}
            refrescarNota={() => queryClient.invalidateQueries({ queryKey: claveNota })}
            guardarEnCache={(cambios) => {
              queryClient.setQueryData<NotaClinica>(claveNota, (n) => (n ? { ...n, ...cambios } : n))
              // La disponibilidad se ve en las sesiones de la venta.
              queryClient.invalidateQueries({ queryKey: ['cotizacion-sesiones', cotizacion.id] })
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Contenido({
  nota, cotizacion, refrescarNota, guardarEnCache,
}: {
  nota: NotaClinica
  cotizacion: Cotizacion
  refrescarNota: () => void
  guardarEnCache: (cambios: Partial<NotaClinica>) => void
}) {
  const respuestas = useRespuestasNota(nota)
  // Los tabs reutilizados solo necesitan el id de la historia; no hace falta
  // pedirla aparte con un endpoint que exige `historia.ver`.
  const historia = { id: nota.historia } as HistoriaClinica
  const secciones = (nota.secciones ?? []).filter((s) => !s.archivada && (s.clase === 'propia' || ICONOS[s.clave ?? '']))
  const [activa, setActiva] = useState(() => valorPestana(secciones[0]))

  // Los obligatorios no bloquean la venta: se avisan para que no queden en blanco.
  const faltan = secciones.flatMap((s) =>
    s.clase === 'propia'
      ? (s.campos ?? []).filter((c) => c.obligatorio && !c.archivado && valorVacio(respuestas.valores[c.id])).map((c) => ({ seccion: s, campo: c }))
      : [],
  )

  if (secciones.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">El tipo de valoración no tiene secciones.</p>
  }

  function contenido(sec: SeccionHistoria) {
    if (sec.clase === 'propia') {
      return (
        <SeccionPropia seccion={sec} valores={respuestas.valores} onCambio={respuestas.setValor} estado={respuestas.estado} />
      )
    }
    switch (sec.clave) {
      case 'motivo-consulta':
        // El card propio de TabMotivoConsulta sobra dentro del modal.
        return (
          <div className="[&_.rounded-lg.border]:border-0 [&_.rounded-lg.border]:p-0 [&_.rounded-lg.border]:shadow-none [&_.rounded-lg.border]:max-w-none">
            <TabMotivoConsulta historia={historia} notas={[nota]} notaId={nota.id} />
          </div>
        )
      case 'plan-manejo':
        return <TabPlanManejo historia={historia} notas={[nota]} notaId={nota.id} />
      case 'antecedentes':
        return <TabAntecedentes pacienteId={cotizacion.paciente} cotizacionId={cotizacion.id} />
      case 'mediciones':
        return <TabMediciones pacienteId={cotizacion.paciente} notaId={nota.id} />
      case 'fotos': {
        const angulos = sec.config?.angulos ?? []
        if (angulos.length === 0) return <TabFotos historia={historia} notas={[nota]} notaId={nota.id} />
        return (
          <FotosPorAngulo
            notaId={nota.id}
            historiaId={nota.historia}
            angulos={angulos}
            fotos={nota.fotos ?? []}
            onCambio={refrescarNota}
          />
        )
      }
      case 'protocolo-vendido':
        return <ProtocoloVendido cotizacion={cotizacion} />
      case 'disponibilidad':
        return (
          <DisponibilidadEditor
            notaId={nota.id}
            inicial={nota.disponibilidad}
            onGuardada={(disponibilidad) => guardarEnCache({ disponibilidad })}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="space-y-4 min-w-0">
      {faltan.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="text-xs text-amber-800">
            Falta llenar:{' '}
            {faltan.map(({ seccion, campo }, i) => (
              <span key={campo.id}>
                {i > 0 && ', '}
                <button type="button" className="font-medium underline underline-offset-2" onClick={() => setActiva(valorPestana(seccion))}>
                  {campo.etiqueta}
                </button>
              </span>
            ))}
          </p>
        </div>
      )}
      <Tabs value={activa} onValueChange={setActiva} className="min-w-0">
        <div className="overflow-x-auto">
          <TabsList className="h-auto bg-muted rounded-full p-1 gap-1 w-max">
            {secciones.map((sec) => {
              const Icono = sec.clase === 'propia' ? PenLine : ICONOS[sec.clave!]
              return (
                <TabsTrigger key={sec.id} value={valorPestana(sec)} className={PESTANA}>
                  <Icono className="h-3.5 w-3.5 mr-1.5 -ml-0.5 inline-block align-[-2px]" />
                  {sec.titulo}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>
        {secciones.map((sec) => (
          <TabsContent key={sec.id} value={valorPestana(sec)} className="pt-4 min-w-0">
            {contenido(sec)}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}

function valorPestana(sec: SeccionHistoria | undefined) {
  if (!sec) return ''
  return sec.clase === 'propia' ? `propia-${sec.id}` : sec.clave!
}

/** Lo que se vendió, de solo lectura: las sesiones de cada ítem y los obsequios. */
function ProtocoloVendido({ cotizacion }: { cotizacion: Cotizacion }) {
  const { data, isLoading } = useQuery({
    queryKey: ['cotizacion-sesiones', cotizacion.id],
    queryFn: () => cotizacionesApi.sesiones(cotizacion.id),
  })
  const productos = cotizacion.items.filter((i) => i.insumo)

  if (isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    )
  }
  const items = data?.items ?? []
  if (items.length === 0 && productos.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">La venta no tiene tratamientos ni procedimientos.</p>
  }
  return (
    <div className="max-w-2xl rounded-lg border divide-y">
      {items.map((item) => {
        // num_citas ya incluye las sesiones de obsequio del tratamiento.
        const total = item.num_citas
        return (
          <div key={item.item_id} className="flex items-start justify-between gap-4 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {item.descripcion}
                {item.es_obsequio && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(obsequio)</span>}
              </p>
              {item.periodicidad && <p className="text-xs text-muted-foreground">{item.periodicidad}</p>}
            </div>
            <p className="shrink-0 text-sm tabular-nums text-muted-foreground">
              {total} {total === 1 ? 'sesión' : 'sesiones'}
              {(item.sesiones_obsequio ?? 0) > 0 && (
                <span className="block text-right text-xs">incluye {item.sesiones_obsequio} de obsequio</span>
              )}
            </p>
          </div>
        )
      })}
      {productos.map((p) => (
        <div key={p.id} className={cn('flex items-center justify-between gap-4 px-4 py-3')}>
          <p className="flex items-center gap-1.5 text-sm">
            <Gift className="h-3.5 w-3.5 text-muted-foreground" />
            {p.insumo_nombre ?? p.descripcion}
          </p>
          <p className="shrink-0 text-sm tabular-nums text-muted-foreground">
            {Number(p.cantidad_insumo ?? 1)} {p.insumo_unidad ?? ''}
          </p>
        </div>
      ))}
    </div>
  )
}
