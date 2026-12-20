import { apiClient } from './client'
import { cuerpoNumeroCliniq, enviarConConfirmacion } from '@/store/numeroCliniqStore'
import type { Cotizacion, CotizacionEnvio, CreateCotizacionRequest, EntregarObsequioRequest, EstadoAutorizacionCotizacion, EstadoComercial, EstadoCotizacion, HistorialSesionesCotizacion, ItemCotizacion, MotivoDescarte, PreciosCampanaMap, SesionesCotizacion, SolicitudAutorizacionPrecio, CatalogoVendido, TerminarVentaRequest, Venta, VistaPreviaTerminacion } from '@/types/cotizaciones'
import type { Consentimiento } from '@/types/consentimientos'
import type { AntecedentePaciente, AntecedentePacienteUpdate, NotaClinica } from '@/types/historia'
import type { Paginated } from '@/types/common'

export interface ConsentimientoPendienteCotizacion {
  procedimiento: string
  template_token: string
  template_nombre: string
  consentimiento_id: string | null
}

export interface ConsentimientoRequeridoCotizacion {
  procedimiento: string
  template_token: string
  template_nombre: string
  estado: 'firmado' | 'pendiente'
  consentimiento_id: string | null
  fecha_firma: string | null
  fecha_vencimiento: string | null
  archivo_url: string | null
  origen: 'documenso' | 'manual' | null
  /** El paciente firmó pero falta el profesional: aún no hay PDF sellado. */
  pendiente_firma_profesional?: boolean
}

export interface CambiarEstadoResponse extends Cotizacion {
  consentimientos_pendientes?: ConsentimientoPendienteCotizacion[]
  compromiso_pago?: Consentimiento | null
}

export const cotizacionesApi = {
  list: async (params?: {
    estado?: EstadoCotizacion
    estado_comercial?: EstadoComercial
    enviada?: 'true' | 'false'
    paciente?: string
    search?: string
    fecha_desde?: string
    fecha_hasta?: string
    sede?: string
    profesional?: string
    page?: number
  }): Promise<Paginated<Cotizacion>> => {
    const res = await apiClient.get<Paginated<Cotizacion>>('/cotizaciones/', { params })
    return res.data
  },

  /** Opciones del filtro por profesional: quienes figuran en las cotizaciones de la clínica. */
  profesionales: async (): Promise<{ id: string; nombre: string }[]> => {
    const res = await apiClient.get<{ id: string; nombre: string }[]>('/cotizaciones/profesionales/')
    return res.data
  },

  get: async (id: string): Promise<Cotizacion> => {
    const res = await apiClient.get<Cotizacion>(`/cotizaciones/${id}/`)
    return res.data
  },

  // Precios de campaña vigentes indexados por id de catálogo, para el formulario
  // (el backend solo calcula precio_campana_disponible sobre ítems ya guardados).
  preciosCampana: async (sede?: string | null): Promise<PreciosCampanaMap> => {
    const res = await apiClient.get<PreciosCampanaMap>('/cotizaciones/precios_campana/', {
      params: sede ? { sede } : undefined,
    })
    return res.data
  },

  create: async (data: CreateCotizacionRequest): Promise<Cotizacion> => {
    const res = await apiClient.post<Cotizacion>('/cotizaciones/', data)
    return res.data
  },

  patch: async (id: string, data: Partial<CreateCotizacionRequest>): Promise<Cotizacion> => {
    const res = await apiClient.patch<Cotizacion>(`/cotizaciones/${id}/`, data)
    return res.data
  },

  delete: async (id: string): Promise<void> => {
    await apiClient.delete(`/cotizaciones/${id}/`)
  },

  cambiarEstado: async (
    id: string,
    estado: EstadoCotizacion,
    extra?: { motivo_descarte?: MotivoDescarte; nota_descarte?: string; confirmar_vencida?: boolean; cerrar_oportunidad?: boolean },
  ): Promise<CambiarEstadoResponse> => {
    const res = await apiClient.post<CambiarEstadoResponse>(`/cotizaciones/${id}/cambiar_estado/`, { estado, ...extra })
    return res.data
  },

  // Reinicia la vigencia de una cotización abierta (p. ej. una vencida que el paciente retoma).
  renovar: async (id: string): Promise<Cotizacion> => {
    const res = await apiClient.post<Cotizacion>(`/cotizaciones/${id}/renovar/`)
    return res.data
  },

  // Terminar una venta que el paciente deja a medias (docs/plan-terminacion-ventas.md).
  terminacion: async (id: string): Promise<VistaPreviaTerminacion> => {
    const res = await apiClient.get<VistaPreviaTerminacion>(`/cotizaciones/${id}/terminacion/`)
    return res.data
  },

  terminar: async (id: string, data: TerminarVentaRequest): Promise<Cotizacion> => {
    const res = await apiClient.post<Cotizacion>(`/cotizaciones/${id}/terminar/`, data)
    return res.data
  },

  reanudar: async (id: string): Promise<Cotizacion> => {
    const res = await apiClient.post<Cotizacion>(`/cotizaciones/${id}/reanudar/`)
    return res.data
  },

  consentimientos: async (id: string): Promise<ConsentimientoRequeridoCotizacion[]> => {
    const res = await apiClient.get<ConsentimientoRequeridoCotizacion[]>(`/cotizaciones/${id}/consentimientos/`)
    return res.data
  },

  consentimientosPendientes: async (id: string): Promise<ConsentimientoPendienteCotizacion[]> => {
    const res = await apiClient.get<ConsentimientoPendienteCotizacion[]>(`/cotizaciones/${id}/consentimientos_pendientes/`)
    return res.data
  },

  // Mini-atención (motivo/seguimiento/fotos) de la cotización: la crea (sin
  // cita) la primera vez y luego siempre devuelve la misma. Vive bajo
  // cotizaciones.gestionar — no requiere permisos clínicos generales.
  notaClinica: async (id: string): Promise<NotaClinica> => {
    const res = await apiClient.post<NotaClinica>(`/cotizaciones/${id}/nota_clinica/`)
    return res.data
  },

  // Antecedentes del paciente desde la valoración: quien cotiza los llena aunque
  // su rol no tenga los permisos de antecedentes. null si aún no hay.
  antecedentes: {
    get: async (id: string): Promise<AntecedentePaciente | null> => {
      try {
        const res = await apiClient.get<AntecedentePaciente>(`/cotizaciones/${id}/antecedentes/`)
        return res.data
      } catch (err: any) {
        if (err?.response?.status === 404) return null
        throw err
      }
    },
    upsert: async (id: string, data: AntecedentePacienteUpdate): Promise<AntecedentePaciente> => {
      const res = await apiClient.patch<AntecedentePaciente>(`/cotizaciones/${id}/antecedentes/`, data)
      return res.data
    },
  },

  pdfUrl: (id: string): string => `/cotizaciones/${id}/pdf/`,

  descargarPdf: async (id: string): Promise<Blob> => {
    const res = await apiClient.get(`/cotizaciones/${id}/pdf/`, { responseType: 'blob' })
    return res.data as Blob
  },

  sesiones: async (id: string): Promise<SesionesCotizacion> => {
    const res = await apiClient.get<SesionesCotizacion>(`/cotizaciones/${id}/sesiones/`)
    return res.data
  },

  historialSesiones: async (id: string): Promise<HistorialSesionesCotizacion> => {
    const res = await apiClient.get<HistorialSesionesCotizacion>(`/cotizaciones/${id}/historial_sesiones/`)
    return res.data
  },

  descargarConsolidadoAsistencia: async (id: string): Promise<Blob> => {
    const res = await apiClient.get(`/cotizaciones/${id}/consolidado_asistencia/`, { responseType: 'blob' })
    return res.data as Blob
  },

  enviarWhatsapp: (id: string): Promise<{ enviado: boolean; envio_id?: string }> =>
    enviarConConfirmacion(async (usar) => {
      const res = await apiClient.post<{ enviado: boolean; envio_id?: string }>(
        `/cotizaciones/${id}/enviar_whatsapp/`, cuerpoNumeroCliniq(usar),
      )
      return res.data
    }),

  enviarEmail: async (id: string, body: { destinatario?: string; notas?: string }): Promise<{ enviado: boolean; envio_id?: string }> => {
    const res = await apiClient.post<{ enviado: boolean; envio_id?: string }>(`/cotizaciones/${id}/enviar_email/`, body)
    return res.data
  },

  /** Estado de la autorización de precios (el formulario lo consulta cada ~10 s mientras espera). */
  autorizacionPrecio: async (id: string): Promise<EstadoAutorizacionCotizacion> => {
    const res = await apiClient.get<EstadoAutorizacionCotizacion>(`/cotizaciones/${id}/autorizacion_precio/`)
    return res.data
  },

  registrarEnvioPdf: async (id: string): Promise<CotizacionEnvio> => {
    const res = await apiClient.post<CotizacionEnvio>(`/cotizaciones/${id}/registrar_envio/`, { canal: 'pdf' })
    return res.data
  },

  getEnvios: async (id: string): Promise<CotizacionEnvio[]> => {
    const res = await apiClient.get<CotizacionEnvio[]>(`/cotizaciones/${id}/envios/`)
    return res.data
  },

  // Obsequios de producto: la entrega descuenta el inventario de la sede indicada.
  entregarObsequio: async (id: string, itemId: string, data: EntregarObsequioRequest): Promise<ItemCotizacion> => {
    const res = await apiClient.post<ItemCotizacion>(`/cotizaciones/${id}/items/${itemId}/entregar_obsequio/`, data)
    return res.data
  },

  revertirEntregaObsequio: async (id: string, itemId: string): Promise<ItemCotizacion> => {
    const res = await apiClient.post<ItemCotizacion>(`/cotizaciones/${id}/items/${itemId}/revertir_entrega/`)
    return res.data
  },

}

export const ventasApi = {
  list: async (params?: {
    search?: string
    aceptada_desde?: string
    aceptada_hasta?: string
    sede?: string
    vendedor?: string
    paciente?: string
    con_mora?: '1'
    terminada?: 'true' | 'false'
    /** Tratamientos o procedimientos del catálogo, separados por comas. */
    tratamiento?: string
    ordering?: string
    page?: number
  }): Promise<Paginated<Venta>> => {
    const res = await apiClient.get<Paginated<Venta>>('/ventas/', { params })
    return res.data
  },

  // Tratamientos y procedimientos que se han vendido, para el filtro de la lista.
  tratamientos: async (): Promise<CatalogoVendido[]> => {
    const res = await apiClient.get<CatalogoVendido[]>('/ventas/tratamientos/')
    return res.data
  },

  // Profesionales con ventas, para el filtro de la lista.
  vendedores: async (): Promise<{ id: string; nombre: string; email?: string }[]> => {
    const res = await apiClient.get<{ id: string; nombre: string; email?: string }[]>('/ventas/vendedores/')
    return res.data
  },
}

/** Bandeja de autorizaciones de precio: solo con cotizaciones.cambiar_precio, acotada a sus sedes. */
export const autorizacionesPrecioApi = {
  list: async (params?: {
    estado?: 'pendiente' | 'resueltas'
    sede?: string
    page?: number
  }): Promise<Paginated<SolicitudAutorizacionPrecio>> => {
    const res = await apiClient.get<Paginated<SolicitudAutorizacionPrecio>>('/autorizaciones-precio/', { params })
    return res.data
  },

  contador: async (): Promise<{ pendientes: number; ultima_en: string | null }> => {
    const res = await apiClient.get<{ pendientes: number; ultima_en: string | null }>('/autorizaciones-precio/contador/')
    return res.data
  },

  autorizar: async (id: string, comentario = ''): Promise<SolicitudAutorizacionPrecio> => {
    const res = await apiClient.post<SolicitudAutorizacionPrecio>(`/autorizaciones-precio/${id}/autorizar/`, { comentario })
    return res.data
  },

  rechazar: async (id: string, comentario: string): Promise<SolicitudAutorizacionPrecio> => {
    const res = await apiClient.post<SolicitudAutorizacionPrecio>(`/autorizaciones-precio/${id}/rechazar/`, { comentario })
    return res.data
  },
}
