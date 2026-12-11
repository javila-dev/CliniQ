import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { protocolosApi } from '@/lib/api/protocolos'
import type { OrigenDuracion } from '@/types/clinicas'

export interface SesionAgendable {
  id: string
  label: string
  procedimientos: string[]
  duracion: OrigenDuracion | null
}

/**
 * Sesiones del tratamiento de un ítem de la venta que se pueden agendar:
 * pendientes y sin cita. Al editar, `citaId` suma la sesión que ya tiene esa
 * cita (una pendiente con otra cita ya está agendada y el backend la rechaza).
 */
export function useSesionesDelItem({
  pacienteId,
  itemId,
  habilitado = true,
  citaId,
}: {
  pacienteId: string | null | undefined
  itemId: string | null | undefined
  habilitado?: boolean
  citaId?: string
}) {
  const { data: tratamientos } = useQuery({
    queryKey: ['tratamientos-modal', pacienteId],
    queryFn: () => protocolosApi.tratamientos.list({ paciente: pacienteId!, estado: 'activo' }),
    enabled: Boolean(pacienteId) && habilitado,
  })

  const resumen = itemId ? (tratamientos?.find((t) => t.cotizacion_item === itemId) ?? null) : null

  const { data: detalle, isLoading } = useQuery({
    queryKey: ['tratamiento-modal-detalle', resumen?.id],
    queryFn: () => protocolosApi.tratamientos.get(resumen!.id),
    enabled: Boolean(resumen?.id) && habilitado,
  })

  const sesiones = useMemo<SesionAgendable[]>(() => {
    if (!detalle) return []
    const libre = (s: { estado: string; cita?: string | null }) =>
      s.estado === 'pendiente' && (!s.cita || (citaId !== undefined && s.cita === citaId))
    if (detalle.grupos?.length) {
      // Numeración corrida en todo el tratamiento, como en la pantalla de
      // atención: con un tipo de sesión por sesión, contar por grupo daba "1/1".
      const todas = detalle.grupos.flatMap((g) => g.sesiones.map((s) => ({ s, g })))
      return todas
        .map(({ s, g }, i) => ({ s, g, posicion: i + 1 }))
        .filter(({ s }) => libre(s))
        .map(({ s, g, posicion }) => ({
          id: s.id,
          label: `Sesión ${posicion}/${todas.length} · ${g.tipo_sesion_nombre}${s.es_obsequio ? ' (obsequio)' : ''}`,
          procedimientos: g.procedimientos,
          duracion: g.duracion ?? null,
        }))
    }
    return (detalle.sesiones ?? [])
      .filter((s) => libre(s))
      .map((s) => ({
        id: s.id,
        label: `Sesión ${s.sesion_numero} · ${s.paso_nombre}`,
        procedimientos: [] as string[],
        duracion: null,
      }))
  }, [detalle, citaId])

  return { sesiones, cargando: Boolean(resumen?.id) && isLoading }
}
