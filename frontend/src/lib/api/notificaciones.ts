import { apiClient } from './client'
import type { Paginated } from '@/types/common'
import type { AuthUser } from '@/types/auth'
import { hasPermission, PERM } from '@/lib/permissions'

/** Los envíos fallidos son de pacientes: los ve quien ve pacientes o la agenda. */
export function veEnviosFallidos(user: AuthUser | null | undefined): boolean {
  return hasPermission(user, PERM.PACIENTES_VER) || hasPermission(user, PERM.AGENDA_VER)
}

export type TipoNotificacionFallida =
  | 'recordatorio_cita'
  | 'checkin_otp'
  | 'envio_cotizacion'
  | 'envio_formula'
  | 'firma_documento'

export interface NotificacionFallida {
  id: string
  tipo_notificacion: TipoNotificacionFallida
  tipo_notificacion_display: string
  telefono: string
  paciente: string | null
  paciente_nombre: string
  motivo: string
  resuelta: boolean
  resuelta_en: string | null
  created_at: string
}

export const notificacionesFallidasApi = {
  list: async (params?: { resuelta?: false }): Promise<Paginated<NotificacionFallida>> => {
    const res = await apiClient.get<Paginated<NotificacionFallida>>('/notificaciones/fallidas/', {
      params: params?.resuelta === false ? { resuelta: 'false' } : undefined,
    })
    return res.data
  },

  resolver: async (id: string): Promise<NotificacionFallida> => {
    const res = await apiClient.post<NotificacionFallida>(`/notificaciones/fallidas/${id}/resolver/`)
    return res.data
  },
}

/** Profesional activo que no recibiría el aviso "tu paciente está listo". */
export interface ProfesionalSinTelefono {
  id: string
  nombre: string
  telefono: string
}

export const avisoPacienteListoApi = {
  /** Profesionales sin teléfono válido en su usuario (requiere clinicas.editar). */
  profesionalesSinTelefono: async (): Promise<ProfesionalSinTelefono[]> => {
    const res = await apiClient.get<{ sin_telefono: ProfesionalSinTelefono[] }>(
      '/notificaciones/aviso-paciente-listo/profesionales/',
    )
    return res.data.sin_telefono
  },
}
