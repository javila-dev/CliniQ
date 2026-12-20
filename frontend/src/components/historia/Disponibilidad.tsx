'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { mensajeDeError } from '@/lib/errores'
import { toast } from '@/hooks/use-toast'
import { EstadoGuardado } from './EstadoGuardado'
import { Opcion } from './SeccionPropia'
import type { EstadoBorrador } from './useBorradorNota'
import type { DisponibilidadPaciente } from '@/types/historia'

const DIAS: [string, string][] = [
  ['lunes', 'Lunes'], ['martes', 'Martes'], ['miercoles', 'Miércoles'], ['jueves', 'Jueves'],
  ['viernes', 'Viernes'], ['sabado', 'Sábado'], ['domingo', 'Domingo'],
]
const FRANJAS: [string, string][] = [['manana', 'Mañana'], ['tarde', 'Tarde'], ['noche', 'Noche']]
const ESPERA_MS = 1500

function lista(palabras: string[]) {
  if (palabras.length <= 1) return palabras.join('')
  return `${palabras.slice(0, -1).join(', ')} y ${palabras[palabras.length - 1]}`
}

/** "Lunes y sábado · tarde · Después de las 3", o '' si no hay nada. */
export function textoDisponibilidad(d: DisponibilidadPaciente | null | undefined): string {
  if (!d) return ''
  const dias = DIAS.filter(([v]) => d.dias?.includes(v)).map(([, t]) => t)
  const franjas = FRANJAS.filter(([v]) => d.franjas?.includes(v)).map(([, t]) => t.toLowerCase())
  const partes = [
    dias.length === 7 ? 'Cualquier día' : lista(dias),
    franjas.length ? `en la ${lista(franjas)}` : '',
    d.nota?.trim() ?? '',
  ].filter(Boolean)
  if (dias.length === 0 && franjas.length) partes[0] = partes[0].replace(/^en la/, 'En la')
  return partes.join(' · ')
}

/** Aviso de solo lectura con la disponibilidad, para quien agenda. */
export function AvisoDisponibilidad({ disponibilidad }: { disponibilidad: DisponibilidadPaciente | null | undefined }) {
  const texto = textoDisponibilidad(disponibilidad)
  if (!texto) return null
  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2">
      <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Disponibilidad del paciente:</span> {texto}
      </p>
    </div>
  )
}

interface Props {
  notaId: string
  inicial: DisponibilidadPaciente | null | undefined
  /** Para que el dueño guarde en su caché lo que respondió el servidor. */
  onGuardada?: (d: DisponibilidadPaciente | null) => void
}

/**
 * Días y franjas en que el paciente puede venir, más una nota libre. Se guarda
 * solo en la nota de la valoración y se muestra al agendar las sesiones de la venta.
 */
export function DisponibilidadEditor({ notaId, inicial, onGuardada }: Props) {
  const [valor, setValor] = useState<DisponibilidadPaciente>(() => ({
    dias: inicial?.dias ?? [], franjas: inicial?.franjas ?? [], nota: inicial?.nota ?? '',
  }))
  const [estado, setEstado] = useState<EstadoBorrador>('sin-cambios')
  const pendiente = useRef<DisponibilidadPaciente | null>(null)

  const guardar = useCallback(async () => {
    const enviar = pendiente.current
    if (!enviar) return
    pendiente.current = null
    setEstado('guardando')
    try {
      const nota = await historiaClinicaApi.notas.patch(notaId, { disponibilidad: enviar })
      onGuardada?.(nota.disponibilidad ?? null)
      if (!pendiente.current) setEstado('guardado')
    } catch (err) {
      pendiente.current = pendiente.current ?? enviar
      setEstado('error')
      toast.error('No se guardó la disponibilidad', mensajeDeError(err, 'Revisa tu conexión y vuelve a intentar.'))
    }
  }, [notaId, onGuardada])

  useEffect(() => {
    if (estado !== 'pendiente') return
    const t = setTimeout(guardar, ESPERA_MS)
    return () => clearTimeout(t)
  }, [valor, estado, guardar])

  // Al cerrar el modal, lo pendiente se guarda igual.
  const guardarRef = useRef(guardar)
  guardarRef.current = guardar
  useEffect(() => () => { guardarRef.current() }, [])

  const cambiar = (nuevo: DisponibilidadPaciente) => {
    setValor(nuevo)
    pendiente.current = nuevo
    setEstado('pendiente')
  }

  const alternar = (clave: 'dias' | 'franjas', v: string) => {
    const actuales = valor[clave] ?? []
    cambiar({ ...valor, [clave]: actuales.includes(v) ? actuales.filter((x) => x !== v) : [...actuales, v] })
  }

  return (
    <div className="max-w-2xl space-y-5 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">¿Cuándo puede venir?</p>
        <EstadoGuardado estado={estado} />
      </div>
      <div className="space-y-1.5">
        <Label className="text-sm">Días</Label>
        <div className="flex flex-wrap gap-2" role="group">
          {DIAS.map(([v, t]) => (
            <Opcion key={v} multiple activa={valor.dias?.includes(v) ?? false} onClick={() => alternar('dias', v)}>{t}</Opcion>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label className="text-sm">Franja</Label>
        <div className="flex flex-wrap gap-2" role="group">
          {FRANJAS.map(([v, t]) => (
            <Opcion key={v} multiple activa={valor.franjas?.includes(v) ?? false} onClick={() => alternar('franjas', v)}>{t}</Opcion>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`disp-nota-${notaId}`} className="text-sm">Nota</Label>
        <Textarea
          id={`disp-nota-${notaId}`}
          rows={2}
          maxLength={500}
          placeholder="Ej.: después de las 3, no los viernes de quincena…"
          value={valor.nota ?? ''}
          onChange={(e) => cambiar({ ...valor, nota: e.target.value })}
        />
      </div>
      {textoDisponibilidad(valor) && (
        <p className="text-xs text-muted-foreground">Al agendar se verá así: {textoDisponibilidad(valor)}</p>
      )}
    </div>
  )
}
