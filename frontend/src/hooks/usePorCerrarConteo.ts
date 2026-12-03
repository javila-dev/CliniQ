'use client'

import { useQuery } from '@tanstack/react-query'
import { agendaApi } from '@/lib/api/agenda'
import { canAccess } from '@/lib/permissions'
import { useAuthStore } from '@/store/authStore'

/** Lo que espera a este usuario en Atenciones › Por cerrar: sus citas sin
 * cerrar o sin nota y, si es admin, las aprobaciones de mora. */
export function usePorCerrarConteo() {
  const { user } = useAuthStore()
  const { data } = useQuery({
    // Bajo ['citas']: cerrar una atención o cambiar una cita en cualquier
    // pantalla (todas invalidan ['citas']) también actualiza el contador.
    queryKey: ['citas', 'por-cerrar-conteo', user?.id],
    queryFn: agendaApi.citas.porCerrarConteo,
    enabled: Boolean(user) && canAccess.atenciones(user),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  })
  return { mias: data?.mias ?? 0, aprobaciones: data?.aprobaciones ?? 0, total: (data?.mias ?? 0) + (data?.aprobaciones ?? 0) }
}
