import { apiClient } from './client'
import { cuerpoNumeroCliniq, enviarConConfirmacion, linkSinEnviar } from '@/store/numeroCliniqStore'
import type { AprobacionCierreMora, ConteoPorCerrar, PorCerrar } from '@/types/agenda'
import type { AvisoDeuda, Cita,CreateCitaRequest, CambiarEstadoRequest, Bloqueo, BloqueoAgenda, CreateBloqueoRequest, HorariosDetalle, RecursosLibres, RegistroConfirmacion, RecordatorioPendiente } from '@/types/agenda'
import type { Paginated } from '@/types/common'
import type { TarjetaCita } from '@/types/tarjeta'

type SlotsBase = {
  profesional_id: string; sede_id: string; fecha: string; cita_id?: string
  /** Sala o equipos elegidos al agendar (ids; equipos separados por coma): solo cuando están libres. */
  sala?: string; equipos?: string
}
export type SlotsParams =
  | (SlotsBase & { servicio_id: string })
  | (SlotsBase & { item_cotizacion_id: string; sesion_ejecutada_id?: string })
  | (SlotsBase & { duracion_min: number })

type FormaCita =
  | { servicio_id: string }
  | { item_cotizacion_id: string; sesion_ejecutada_id?: string }
  | { duracion_min: number }
/** Sin `fecha_inicio`: lo que sirve a la cita (para elegir antes del horario). */
export type RecursosLibresParams = { sede_id: string; fecha_inicio?: string; cita_id?: string } & FormaCita

export interface CitasSinConfirmar {
  total: number
  fecha_desde: string | null
  fecha_hasta: string | null
}

export interface CitasFilter {
  estado?: string
  estado__in?: string
  estado_confirmacion?: string
  profesional?: string
  profesional__in?: string
  sede?: string
  paciente?: string
  fecha_inicio__date?: string
  fecha_inicio__date__gte?: string
  fecha_inicio__date__lte?: string
  fecha_inicio__date__lt?: string
  canal_origen?: string
  firma_asistencia_estado?: string
  /** Solo las que ya terminaron su horario (con estados abiertos: las "sin cerrar"). */
  vencidas?: '1'
  /** Agenda por sala o por equipo. */
  recurso?: string
  search?: string
  ordering?: string
  page?: number
  page_size?: number
}

export const agendaApi = {
  citas: {
    list: async (params?: CitasFilter): Promise<Paginated<Cita>> => {
      const res = await apiClient.get<Paginated<Cita>>('/agenda/citas/', { params })
      return res.data
    },
    get: async (id: string): Promise<Cita> => {
      const res = await apiClient.get<Cita>(`/agenda/citas/${id}/`)
      return res.data
    },
    hoy: async (): Promise<Cita[]> => {
      const res = await apiClient.get<Cita[]>('/agenda/citas/hoy/')
      return res.data
    },
    sinConfirmarProximoDiaHabil: async (params?: { sede?: string; profesional__in?: string }): Promise<CitasSinConfirmar> => {
      const res = await apiClient.get<CitasSinConfirmar>('/agenda/citas/sin_confirmar_proximo_dia_habil/', { params })
      return res.data
    },
    create: async (data: CreateCitaRequest): Promise<Cita> => {
      const res = await apiClient.post<Cita>('/agenda/citas/', data)
      return res.data
    },
    update: async (id: string, data: Partial<CreateCitaRequest>): Promise<Cita> => {
      const res = await apiClient.patch<Cita>(`/agenda/citas/${id}/`, data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/agenda/citas/${id}/`)
    },
    cambiarEstado: async (id: string, data: CambiarEstadoRequest): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/cambiar_estado/`, data)
      return res.data
    },
    /** Atenciones › Por cerrar: lo propio, o de los profesionales elegidos (con su permiso). */
    porCerrar: async (params?: { profesionales?: string; sede?: string; desde?: string; hasta?: string }): Promise<PorCerrar> => {
      const res = await apiClient.get<PorCerrar>('/agenda/citas/por_cerrar/', { params })
      return res.data
    },
    porCerrarConteo: async (): Promise<ConteoPorCerrar> => {
      const res = await apiClient.get<ConteoPorCerrar>('/agenda/citas/por_cerrar_conteo/')
      return res.data
    },
    /** Deja en curso una cita ya pasada para documentarla, sin pasar por recepción. */
    registrarAtencion: async (id: string): Promise<{ cita: Cita; consentimientos_pendientes: string[] }> => {
      const res = await apiClient.post<{ cita: Cita; consentimientos_pendientes: string[] }>(`/agenda/citas/${id}/registrar_atencion/`)
      return res.data
    },
    solicitarAprobacionMora: async (id: string): Promise<AprobacionCierreMora> => {
      const res = await apiClient.post<AprobacionCierreMora>(`/agenda/citas/${id}/solicitar_aprobacion_mora/`)
      return res.data
    },
    decidirAprobacionMora: async (
      aprobacionId: string, data: { decision: 'aprobar' | 'rechazar'; motivo?: string },
    ): Promise<AprobacionCierreMora> => {
      const res = await apiClient.post<AprobacionCierreMora>(`/agenda/citas/aprobaciones_mora/${aprobacionId}/decidir/`, data)
      return res.data
    },
    /** La hoja del paquete de la cita, para la vista sencilla de la atención. */
    tarjeta: async (id: string): Promise<TarjetaCita> => {
      const res = await apiClient.get<TarjetaCita>(`/agenda/citas/${id}/tarjeta/`)
      return res.data
    },
    /** Cierra la atención en una sola transacción: sesión del tratamiento, nota y cita. */
    completarAtencion: async (
      id: string,
      data: { nota?: string; procedimientos_ejecutados?: string[] },
    ): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/completar_atencion/`, data)
      return res.data
    },
    confirmarManual: async (id: string, data?: { medio?: string; nota?: string }): Promise<Cita> => {
      const res = await apiClient.patch<Cita>(`/agenda/citas/${id}/confirmar_manual/`, data ?? {})
      return res.data
    },
    noConfirmo: async (id: string, data: { medio?: string; nota: string }): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/no_confirmo/`, data)
      return res.data
    },
    registrosConfirmacion: async (id: string): Promise<RegistroConfirmacion[]> => {
      const res = await apiClient.get<RegistroConfirmacion[]>(`/agenda/citas/${id}/registros_confirmacion/`)
      return res.data
    },
    /** Cuotas vencidas del paciente, para avisar al agendar (null si no debe nada vencido). */
    deudaPaciente: async (pacienteId: string): Promise<AvisoDeuda | null> => {
      const res = await apiClient.get<{ deuda: AvisoDeuda | null }>('/agenda/citas/deuda_paciente/', { params: { paciente: pacienteId } })
      return res.data.deuda
    },
    slotsDisponibles: async (params: SlotsParams): Promise<string[]> => {
      const res = await apiClient.get<string[]>('/agenda/citas/slots_disponibles/', { params })
      return res.data
    },
    /** Horarios con el motivo si se descartaron por una sala o un equipo, y el próximo libre. */
    horariosDetalle: async (params: SlotsParams): Promise<HorariosDetalle> => {
      const res = await apiClient.get<HorariosDetalle>('/agenda/citas/slots_disponibles/', { params: { ...params, detalle: 1 } })
      return res.data
    },
    /** Salas y equipos libres para una cita a una hora ("Cambiar" y "+ Sala o equipo"). */
    recursosLibres: async (params: RecursosLibresParams): Promise<RecursosLibres> => {
      const res = await apiClient.get<RecursosLibres>('/agenda/citas/recursos_libres/', { params })
      return res.data
    },
    solicitarRecordatorio: async (id: string): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/solicitar_recordatorio/`)
      return res.data
    },
    enviarRecordatorioInmediato: (id: string): Promise<Cita> =>
      enviarConConfirmacion(async (usar) => {
        const res = await apiClient.post<Cita>(`/agenda/citas/${id}/enviar_recordatorio_inmediato/`, cuerpoNumeroCliniq(usar))
        return res.data
      }),
    recordatoriosPendientes: async (): Promise<RecordatorioPendiente[]> => {
      const res = await apiClient.get<RecordatorioPendiente[]>('/agenda/citas/recordatorios_pendientes/')
      return res.data
    },
    marcarRecordatorioEnviado: async (id: string): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/marcar_recordatorio_enviado/`)
      return res.data
    },
    enviarFirmaAsistencia: async (id: string, data: { template_id: string }): Promise<{ documento_id: string; documento_url: string }> => {
      const res = await apiClient.post<{ documento_id: string; documento_url: string }>(`/agenda/citas/${id}/enviar_firma_asistencia/`, data)
      return res.data
    },
    iniciarRegistroAsistencia: async (id: string): Promise<{ signing_token: string; document_id: string }> => {
      const res = await apiClient.post<{ signing_token: string; document_id: string }>(`/agenda/citas/${id}/iniciar_registro_asistencia/`)
      return res.data
    },
    enviarLinkFirmaAsistencia: (id: string): Promise<{ enviado: boolean; signing_url: string; telefono: string }> =>
      enviarConConfirmacion(async (usar) => {
        const res = await apiClient.post<{ enviado: boolean; signing_url: string; telefono: string }>(
          `/agenda/citas/${id}/enviar_link_firma_asistencia/`, cuerpoNumeroCliniq(usar),
        )
        return res.data
      }, linkSinEnviar),
    confirmarFirmaAsistencia: async (id: string): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/confirmar_firma_asistencia/`)
      return res.data
    },
    verificarFirmaAsistencia: async (id: string): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/verificar_firma_asistencia/`)
      return res.data
    },
    recuperarPdfAsistencia: async (id: string): Promise<Cita> => {
      const res = await apiClient.post<Cita>(`/agenda/citas/${id}/recuperar_pdf_asistencia/`)
      return res.data
    },
    iniciarCheckin: async (id: string): Promise<{ otp_enviado: boolean; otp_activo?: boolean; expira_en?: string; telefono_enmascarado?: string }> => {
      const res = await apiClient.post<{ otp_enviado: boolean; otp_activo?: boolean; expira_en?: string; telefono_enmascarado?: string }>(`/agenda/citas/${id}/iniciar_checkin/`)
      return res.data
    },
    verificarOtp: async (id: string, data: { codigo: string }): Promise<{ ok: boolean }> => {
      const res = await apiClient.post<{ ok: boolean }>(`/agenda/citas/${id}/verificar_otp/`, data)
      return res.data
    },
    checkinFoto: async (id: string, foto: File): Promise<{ ok: boolean }> => {
      const form = new FormData()
      form.append('foto', foto)
      const res = await apiClient.post<{ ok: boolean }>(`/agenda/citas/${id}/checkin_foto/`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return res.data
    },
  },

  bloqueos: {
    list: async (params?: {
      sede?: string
      profesional?: string
      estado?: string
      /** Días YYYY-MM-DD (incluidos): trae los bloqueos que se cruzan con el rango. */
      desde?: string
      hasta?: string
    }): Promise<BloqueoAgenda[]> => {
      const res = await apiClient.get<Paginated<BloqueoAgenda>>('/agenda/bloqueos/', {
        params: { page_size: 500, ...params },
      })
      return res.data.results
    },
    create: async (data: CreateBloqueoRequest): Promise<BloqueoAgenda> => {
      const res = await apiClient.post<BloqueoAgenda>('/agenda/bloqueos/', data)
      return res.data
    },
    update: async (id: string, data: Partial<CreateBloqueoRequest>): Promise<BloqueoAgenda> => {
      const res = await apiClient.patch<BloqueoAgenda>(`/agenda/bloqueos/${id}/`, data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/agenda/bloqueos/${id}/`)
    },
    /** `confirmar`: aprobar aunque haya citas en ese horario (se avisan antes). */
    aprobar: async (id: string, confirmar = false): Promise<BloqueoAgenda> => {
      const res = await apiClient.post<BloqueoAgenda>(
        `/agenda/bloqueos/${id}/aprobar/`, confirmar ? { confirmar_citas_afectadas: true } : {},
      )
      return res.data
    },
    rechazar: async (id: string, motivo?: string): Promise<BloqueoAgenda> => {
      const res = await apiClient.post<BloqueoAgenda>(`/agenda/bloqueos/${id}/rechazar/`, { motivo })
      return res.data
    },
  },
}
