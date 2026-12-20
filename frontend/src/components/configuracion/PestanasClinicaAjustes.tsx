'use client'

import {
  Activity, Camera, ClipboardList, FileText, FlaskConical, IdCard, Info, ListChecks, MessageSquare,
  PersonStanding,
} from 'lucide-react'
import Link from 'next/link'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useHistoriaConfig, type TabHistoria } from '@/hooks/usePestanasClinica'
import { avisarGuardado, EtiquetaAjuste, NotaAjuste, SeccionAjustes } from './ajustes'

/*
 * Pestañas de la historia clínica del paciente. Las de la atención las arma el
 * tipo de historia de cada nota (Configuración → Tipos de historia); antes
 * había aquí una columna "Al atender" con una sola lista para toda la clínica.
 */
const PESTANAS = [
  { valor: 'datos-generales', icono: IdCard, titulo: 'Datos generales', descripcion: 'Identificación y datos complementarios del paciente.', obligatoria: true },
  { valor: 'motivo-consulta', icono: MessageSquare, titulo: 'Motivo de consulta', descripcion: 'Anamnesis, diagnóstico y evolución.' },
  { valor: 'antecedentes', icono: ClipboardList, titulo: 'Antecedentes', descripcion: 'Personales, ginecoobstétricos y familiares.' },
  { valor: 'mediciones', icono: Activity, titulo: 'Seguimiento', descripcion: 'Signos vitales y medidas de cada control.' },
  { valor: 'examenes', icono: FlaskConical, titulo: 'Exámenes', descripcion: 'Laboratorios, imágenes y otros resultados.' },
  { valor: 'plan-manejo', icono: ListChecks, titulo: 'Plan de manejo', descripcion: 'Tratamiento indicado y su seguimiento.' },
  { valor: 'ordenes', icono: FileText, titulo: 'Órdenes médicas', descripcion: 'Órdenes generadas desde las plantillas.' },
  { valor: 'fotos', icono: Camera, titulo: 'Fotos', descripcion: 'Antes, durante y después de cada procedimiento.' },
  { valor: 'zonas', icono: PersonStanding, titulo: 'Zonas', descripcion: 'Zonas del cuerpo tratadas en cada visita. Al atender, el profesional elige los diagramas que usa.' },
] as const

const COLUMNAS = 'grid grid-cols-[minmax(0,1fr)_3.75rem] items-center gap-x-2 sm:grid-cols-[minmax(0,1fr)_7.5rem]'

export function PestanasClinicaAjustes() {
  const historia = useHistoriaConfig()

  function cambiarHistoria(tab: TabHistoria, activo: boolean, conDeshacer = true) {
    historia.setTabActivo(tab, activo, () =>
      avisarGuardado(conDeshacer ? () => cambiarHistoria(tab, !activo, false) : undefined))
  }

  const cargando = historia.isLoading
  const error = historia.error

  return (
    <div className="space-y-3">
      <SeccionAjustes
        titulo="Pestañas de la historia"
        descripcion="Apaga una pestaña para ocultarla en la historia del paciente."
      >
        <div className={`${COLUMNAS} bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground`}>
          <span>Pestaña</span>
          <span className="text-center">Visible</span>
        </div>

        {PESTANAS.map((p) => {
          const obligatoria = 'obligatoria' in p && p.obligatoria
          const Icono = p.icono
          return (
            <div key={p.valor} className={`${COLUMNAS} px-4 py-2`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icono className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 text-sm font-medium leading-tight sm:truncate">{p.titulo}</span>
                <Popover>
                  <PopoverTrigger
                    className="shrink-0 rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Qué es ${p.titulo}`}
                  >
                    <Info className="h-3.5 w-3.5" />
                  </PopoverTrigger>
                  <PopoverContent side="top" className="w-64 text-[13px] text-muted-foreground">{p.descripcion}</PopoverContent>
                </Popover>
                {obligatoria && <span className="hidden sm:inline"><EtiquetaAjuste>Obligatoria</EtiquetaAjuste></span>}
              </div>
              <Celda
                activa={obligatoria || (historia.tabsActivos[p.valor as TabHistoria] ?? true)}
                bloqueada={obligatoria || cargando || historia.guardando}
                onCambiar={(v) => cambiarHistoria(p.valor as TabHistoria, v)}
                etiqueta={`${p.titulo} en la historia`}
              />
            </div>
          )
        })}
        <NotaAjuste>
          Las pestañas que se llenan al atender dependen del tipo de historia de cada atención. Se arman en{' '}
          <Link href="/configuracion/tipos-historia" className="font-medium text-primary hover:underline">Tipos de historia</Link>.
        </NotaAjuste>
      </SeccionAjustes>
      {Boolean(error) && <p className="text-sm text-destructive">No se pudo guardar el cambio. Intenta de nuevo.</p>}
    </div>
  )
}

function Celda({
  activa, bloqueada, onCambiar, etiqueta,
}: {
  activa: boolean
  bloqueada: boolean
  onCambiar: (v: boolean) => void
  etiqueta: string
}) {
  return (
    <span className="flex justify-center">
      <Switch checked={activa} disabled={bloqueada} onCheckedChange={onCambiar} aria-label={etiqueta} />
    </span>
  )
}
