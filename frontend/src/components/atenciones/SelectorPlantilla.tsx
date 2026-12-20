'use client'

import { CheckCircle, ChevronDown, LayoutTemplate, Loader2 } from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NOMBRE_VISTA } from '@/components/configuracion/vistaAtencion'
import { cn } from '@/lib/utils'
import type { NotaClinica, OrigenTipoNota, TipoHistoria } from '@/types/historia'

/** Por qué la atención abrió con esta plantilla, en una línea. */
function textoOrigen(origen: OrigenTipoNota | null | undefined): { texto: string; revisar: boolean } | null {
  if (!origen) return null
  switch (origen.motivo) {
    case 'servicio': return { texto: `Por el servicio ${origen.nombre}`, revisar: false }
    case 'rol': return { texto: `Por el rol ${origen.nombre}`, revisar: false }
    case 'a_mano': return { texto: 'Elegida en esta atención', revisar: false }
    // Ni el servicio ni el rol tienen plantilla: vale la pena revisar.
    default: return { texto: 'El servicio no tiene plantilla', revisar: true }
  }
}

/**
 * La plantilla con que se atiende. Va en el encabezado, en el mismo lugar en las
 * tres vistas. Dice de dónde salió la propuesta para que quien atiende sepa si
 * conviene cambiarla; al cambiarla se guarda lo escrito y cambia la vista.
 */
export function SelectorPlantilla({ nota, tipos, onCambiar, cambiando }: {
  nota: NotaClinica | null | undefined
  tipos: TipoHistoria[]
  onCambiar: (tipoId: string) => void
  cambiando: boolean
}) {
  const actual = tipos.find((t) => t.id === nota?.tipo_historia)
  const nombre = nota?.tipo_historia_nombre || actual?.nombre
  // Con una sola plantilla no hay nada que elegir.
  if (!nombre || tipos.length < 2) return null
  const origen = textoOrigen(nota?.origen_tipo)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={cambiando}
          title="Plantilla de esta atención"
          className={cn(
            'group inline-flex h-10 min-w-0 max-w-[16rem] shrink items-center gap-2 rounded-lg border bg-white py-1 pl-1.5 pr-2 text-left transition-colors hover:border-primary/40 hover:bg-primary/[0.03] disabled:opacity-60',
            origen?.revisar && 'border-amber-300',
          )}
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            {cambiando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LayoutTemplate className="h-3.5 w-3.5" />}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-medium">{nombre}</span>
            {origen && (
              <span className={cn('block truncate text-[11px]', origen.revisar ? 'text-amber-700' : 'text-muted-foreground')}>
                {origen.texto}
              </span>
            )}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className="w-72">
        <DropdownMenuLabel className="pb-1">
          <span className="block text-sm">Plantilla de esta atención</span>
          <span className="block text-xs font-normal text-muted-foreground">
            Si no es la correcta, elige otra. Lo que ya escribiste se guarda.
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {tipos.map((t) => {
          const elegida = t.id === nota?.tipo_historia
          return (
            <DropdownMenuItem
              key={t.id}
              disabled={elegida}
              onSelect={() => onCambiar(t.id)}
              className={cn('items-start gap-2 py-2', elegida && 'bg-primary/5 opacity-100 data-[disabled]:opacity-100')}
            >
              <CheckCircle className={cn('mt-0.5 h-4 w-4 shrink-0', elegida ? 'text-primary' : 'text-transparent')} />
              <span className="min-w-0">
                <span className="block truncate font-medium">{t.nombre}</span>
                <span className="block text-xs text-muted-foreground">
                  Vista {NOMBRE_VISTA[t.vista].toLowerCase()} · {t.secciones.length} {t.secciones.length === 1 ? 'sección' : 'secciones'}
                </span>
              </span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
