'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Loader2 } from 'lucide-react'
import { clinicasApi } from '@/lib/api/clinicas'
import { mensajeDeError } from '@/lib/errores'
import { formatoMinutos } from '@/components/agenda/OrigenDuracionSesion'
import { Button } from '@/components/ui/button'
import type { CitaDuracionVendida, ResultadoDuracionVendidos } from '@/types/clinicas'

const fechaCita = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

const textoCita = (c: CitaDuracionVendida) =>
  `${fechaCita(c.fecha_inicio)} · ${c.paciente} con ${c.profesional}: ${formatoMinutos(c.minutos_antes)} → ${formatoMinutos(c.minutos_hoy)}`

function ListaCitas({ citas }: { citas: (CitaDuracionVendida & { motivo?: string })[] }) {
  return (
    <ul className="space-y-1 pl-5">
      {citas.map((c) => (
        <li key={c.id} className="list-disc">
          {textoCita(c)}
          {c.motivo && <span className="text-amber-800"> — {c.motivo}</span>}
        </li>
      ))}
    </ul>
  )
}

/**
 * Paquetes ya vendidos del tratamiento que no tienen la duración de hoy: los que
 * siguen en una versión anterior de una sesión y las citas futuras con otra
 * duración. Un botón los pone al día. Refleja lo guardado, no lo que se está
 * editando en el formulario.
 */
export function DuracionVendidosPanel({ tratamientoId }: { tratamientoId: string }) {
  const qc = useQueryClient()
  const [verCitas, setVerCitas] = useState(false)
  const [resultado, setResultado] = useState<ResultadoDuracionVendidos | null>(null)
  /** Citas que el usuario desmarcó: pudo cambiarles la duración a mano a propósito. */
  const [excluidas, setExcluidas] = useState<Set<string>>(new Set())

  const { data } = useQuery({
    queryKey: ['duracion-vendidos', tratamientoId],
    queryFn: () => clinicasApi.tratamientos.revisarDuracionVendidos(tratamientoId),
  })

  const poner = useMutation({
    mutationFn: () =>
      clinicasApi.tratamientos.actualizarDuracionVendidos(
        tratamientoId,
        (data?.citas ?? []).map((c) => c.id).filter((id) => !excluidas.has(id)),
      ),
    onSuccess: (r) => {
      setResultado(r)
      qc.invalidateQueries({ queryKey: ['duracion-vendidos', tratamientoId] })
      qc.invalidateQueries({ queryKey: ['citas'] })
      qc.invalidateQueries({ queryKey: ['tratamiento-modal-detalle'] })
    },
  })

  if (resultado) {
    const citas = resultado.citas_ajustadas.length
    return (
      <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
        <p className="flex items-start gap-1.5">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Listo: {plural(resultado.paquetes_actualizados, 'paquete pasó', 'paquetes pasaron')} a la versión de hoy y{' '}
            {plural(citas, 'cita quedó', 'citas quedaron')} con la duración de hoy.
          </span>
        </p>
        {resultado.citas_no_ajustadas.length > 0 && (
          <div className="space-y-1 text-amber-900">
            <p>
              {plural(resultado.citas_no_ajustadas.length, 'cita quedó', 'citas quedaron')} como estaba
              {resultado.citas_no_ajustadas.length === 1 ? '' : 'n'} porque más larga no cabe; cámbiala
              {resultado.citas_no_ajustadas.length === 1 ? '' : 's'} de hora en la agenda:
            </p>
            <ListaCitas citas={resultado.citas_no_ajustadas} />
          </div>
        )}
        {resultado.sesiones_sin_equivalente.length > 0 && (
          <p className="text-amber-900">
            Sin una sesión equivalente hoy, no se movieron: {resultado.sesiones_sin_equivalente.join(', ')}.
          </p>
        )}
      </div>
    )
  }

  if (!data || (data.bloques.length === 0 && data.citas.length === 0)) return null

  const conEquivalente = data.bloques.filter((b) => b.sesion_hoy)
  const sinEquivalente = data.bloques.filter((b) => !b.sesion_hoy)

  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
      <p className="flex items-start gap-1.5 font-medium">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Hay paquetes vendidos con una duración distinta a la de hoy
      </p>
      <ul className="space-y-1 pl-5">
        {conEquivalente.map((b) => (
          <li key={b.sesion} className="list-disc">
            «{b.sesion}»: {plural(b.paquetes, 'paquete sigue', 'paquetes siguen')} en una versión anterior (
            {formatoMinutos(b.minutos_antes)}); hoy dura {formatoMinutos(b.minutos_hoy ?? 0)}.
          </li>
        ))}
        {sinEquivalente.map((b) => (
          <li key={b.sesion} className="list-disc">
            «{b.sesion}»: {plural(b.paquetes, 'paquete está', 'paquetes están')} en una sesión que el tratamiento ya no
            tiene y no hay una equivalente; no se puede poner al día desde aquí.
          </li>
        ))}
        {data.citas.length > 0 && (
          <li className="list-disc">
            <button
              type="button"
              onClick={() => setVerCitas((v) => !v)}
              className="inline-flex items-center gap-1 hover:underline"
              aria-expanded={verCitas}
            >
              {plural(data.citas.length, 'cita ya agendada tiene', 'citas ya agendadas tienen')} otra duración
              {verCitas ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
            {verCitas && (
              <div className="mt-1 space-y-1">
                <p className="text-amber-800">Desmarca las que cambiaste a mano a propósito: quedan como están.</p>
                {data.citas.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-3.5 w-3.5 accent-primary"
                      checked={!excluidas.has(c.id)}
                      onChange={(e) => setExcluidas((prev) => {
                        const nuevo = new Set(prev)
                        if (e.target.checked) nuevo.delete(c.id)
                        else nuevo.add(c.id)
                        return nuevo
                      })}
                    />
                    <span>{textoCita(c)}</span>
                  </label>
                ))}
              </div>
            )}
          </li>
        )}
      </ul>
      <p className="text-amber-800">
        Lo vendido no cambia: ni el número de sesiones ni el precio. Las citas se ajustan a la duración de hoy, aunque
        alguna se haya cambiado a mano (ábrelas para elegir); la que más larga se cruce con otra queda como está. Esto
        refleja lo ya guardado.
      </p>
      {poner.isError && <p className="text-destructive">{mensajeDeError(poner.error)}</p>}
      {data.hay_cambios && (
        <Button
          type="button" size="sm" variant="outline" className="h-8 border-amber-300 bg-white text-xs"
          disabled={poner.isPending} onClick={() => poner.mutate()}
        >
          {poner.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Poner al día los paquetes vendidos
        </Button>
      )}
    </div>
  )
}
