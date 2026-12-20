import { apiClient } from './client'
import { cuerpoNumeroCliniq, enviarConConfirmacion, linkSinEnviar } from '@/store/numeroCliniqStore'
import type {
  HistoriaClinica,
  NotaClinica,
  FotoClinica,
  TipoFoto,
  GaleriaResponse,
  AntecedentePaciente,
  AntecedentePacienteUpdate,
  ResumenConsentimiento,
  ConsentimientoInformado,
  ResultadoExamen,
  PlantillaOrden,
  OrdenMedica,
  AnotacionZona,
  ZonasNota,
  OpcionesZonas,
  ZonasVisita,
  ConsumoInsumo,
  TipoHistoria,
  TipoHistoriaGuardar,
  PlantillaTipoHistoria,
  CatalogoTiposHistoria,
  UsoTipoHistoria,
  ValorRespuesta,
  DisponibilidadPaciente,
} from '@/types/historia'
import type { Paginated } from '@/types/common'

export const historiaClinicaApi = {
  historias: {
    list: async (params?: { search?: string; paciente?: string }): Promise<Paginated<HistoriaClinica>> => {
      const res = await apiClient.get<Paginated<HistoriaClinica>>('/historia-clinica/historias/', { params })
      return res.data
    },
    get: async (id: string): Promise<HistoriaClinica> => {
      const res = await apiClient.get<HistoriaClinica>(`/historia-clinica/historias/${id}/`)
      return res.data
    },
    patch: async (id: string, data: Partial<Pick<HistoriaClinica, 'motivo_consulta' | 'plan_manejo'>>): Promise<HistoriaClinica> => {
      const res = await apiClient.patch<HistoriaClinica>(`/historia-clinica/historias/${id}/`, data)
      return res.data
    },
    notas: async (id: string): Promise<NotaClinica[]> => {
      const res = await apiClient.get<NotaClinica[]>(`/historia-clinica/historias/${id}/notas/`)
      return res.data
    },
    /** Evolución fuera de una atención: queda firmada y cerrada al guardarla. */
    /** Evolución fuera de una atención; con fotos va en multipart y se guarda todo junto o nada. */
    agregarEvolucion: async (
      id: string,
      texto: string,
      fotos?: { archivos: File[]; tipo: TipoFoto; zona?: string },
    ): Promise<NotaClinica> => {
      const url = `/historia-clinica/historias/${id}/evoluciones/`
      if (!fotos?.archivos.length) {
        const res = await apiClient.post<NotaClinica>(url, { texto })
        return res.data
      }
      const fd = new FormData()
      fd.append('texto', texto)
      fd.append('tipo', fotos.tipo)
      if (fotos.zona) fd.append('zona', fotos.zona)
      fotos.archivos.forEach((archivo) => fd.append('fotos', archivo))
      const res = await apiClient.post<NotaClinica>(url, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
      return res.data
    },
    galeria: async (id: string, params?: { zona?: string; tipo?: string; cita?: string }): Promise<GaleriaResponse> => {
      const res = await apiClient.get<GaleriaResponse>(`/historia-clinica/historias/${id}/galeria/`, { params })
      return res.data
    },
    pdf: async (id: string, includeFotos = true): Promise<Blob> => {
      const res = await apiClient.get(`/historia-clinica/historias/${id}/pdf/`, {
        params: { include_fotos: includeFotos },
        responseType: 'blob',
      })
      return res.data as Blob
    },
    zonas: async (id: string): Promise<ZonasVisita[]> => {
      const res = await apiClient.get<ZonasVisita[]>(`/historia-clinica/historias/${id}/zonas/`)
      return res.data
    },
  },

  tiposHistoria: {
    list: async (params?: { uso?: UsoTipoHistoria; inactivos?: boolean }): Promise<TipoHistoria[]> => {
      const res = await apiClient.get<TipoHistoria[]>('/historia-clinica/tipos-historia/', {
        params: { uso: params?.uso, inactivos: params?.inactivos ? 1 : undefined },
      })
      return res.data
    },
    create: async (data: TipoHistoriaGuardar & { uso: UsoTipoHistoria }): Promise<TipoHistoria> => {
      const res = await apiClient.post<TipoHistoria>('/historia-clinica/tipos-historia/', data)
      return res.data
    },
    update: async (id: string, data: Partial<TipoHistoriaGuardar & { activo: boolean }>): Promise<TipoHistoria> => {
      const res = await apiClient.patch<TipoHistoria>(`/historia-clinica/tipos-historia/${id}/`, data)
      return res.data
    },
    plantillas: async (): Promise<PlantillaTipoHistoria[]> => {
      const res = await apiClient.get<PlantillaTipoHistoria[]>('/historia-clinica/tipos-historia/plantillas/')
      return res.data
    },
    desdePlantilla: async (plantilla: string, nombre?: string): Promise<TipoHistoria> => {
      const res = await apiClient.post<TipoHistoria>('/historia-clinica/tipos-historia/desde_plantilla/', { plantilla, nombre })
      return res.data
    },
    catalogo: async (): Promise<CatalogoTiposHistoria> => {
      const res = await apiClient.get<CatalogoTiposHistoria>('/historia-clinica/tipos-historia/catalogo/')
      return res.data
    },
  },

  notas: {
    list: async (): Promise<Paginated<NotaClinica>> => {
      const res = await apiClient.get<Paginated<NotaClinica>>('/historia-clinica/notas/')
      return res.data
    },
    // Legacy: usado por NuevaNotaForm hasta migración completa a H26
    create: async (data: Record<string, unknown>): Promise<NotaClinica> => {
      const res = await apiClient.post<NotaClinica>('/historia-clinica/notas/', data)
      return res.data
    },
    // H26: el backend devuelve el borrador de la cita si ya existe, o crea uno.
    // Antes se leía y luego se creaba aquí: dos pestañas o el doble efecto de la
    // pantalla creaban varios borradores (AT-04).
    createBorrador: async (historiaId: string, citaId: string): Promise<NotaClinica> => {
      const res = await apiClient.post<NotaClinica>('/historia-clinica/notas/', {
        historia: historiaId,
        cita: citaId,
      })
      return res.data
    },
    get: async (id: string): Promise<NotaClinica> => {
      const res = await apiClient.get<NotaClinica>(`/historia-clinica/notas/${id}/`)
      return res.data
    },
    // H26: auto-save parcial de campos de la nota. `respuestas` se mezcla con lo
    // guardado (null borra un campo); `tipo_historia` cambia el tipo del borrador.
    patch: async (
      id: string,
      data: Partial<{
        motivo_consulta: string | null
        plan_manejo: string | null
        tipo_historia: string
        respuestas: Record<string, ValorRespuesta | null>
        disponibilidad: DisponibilidadPaciente | null
      }>,
    ): Promise<NotaClinica> => {
      const res = await apiClient.patch<NotaClinica>(`/historia-clinica/notas/${id}/`, data)
      return res.data
    },
    // H26: finaliza la nota al completar la atención
    completar: async (id: string): Promise<NotaClinica> => {
      const res = await apiClient.post<NotaClinica>(`/historia-clinica/notas/${id}/completar/`, {})
      return res.data
    },
  },

  zonas: {
    get: async (notaId: string): Promise<ZonasNota> => {
      const res = await apiClient.get<ZonasNota>(`/historia-clinica/notas/${notaId}/zonas/`)
      return res.data
    },
    opciones: async (notaId: string): Promise<OpcionesZonas> => {
      const res = await apiClient.get<OpcionesZonas>(`/historia-clinica/notas/${notaId}/zonas/opciones/`)
      return res.data
    },
    agregar: async (notaId: string, diagramas: string[]): Promise<ZonasNota> => {
      const res = await apiClient.post<ZonasNota>(`/historia-clinica/notas/${notaId}/zonas/agregar/`, { diagramas })
      return res.data
    },
    quitar: async (notaId: string, diagrama: string): Promise<ZonasNota> => {
      const res = await apiClient.post<ZonasNota>(`/historia-clinica/notas/${notaId}/zonas/quitar/`, { diagrama })
      return res.data
    },
    create: async (data: { nota: string; diagrama: string; x: number; y: number; radio: number; texto: string; tipo_aplicacion?: string; parametros?: Record<string, string> }): Promise<AnotacionZona> => {
      const res = await apiClient.post<AnotacionZona>('/historia-clinica/anotaciones-zona/', data)
      return res.data
    },
    update: async (id: string, data: Partial<{ x: number; y: number; radio: number; texto: string; tipo_aplicacion: string; parametros: Record<string, string> }>): Promise<AnotacionZona> => {
      const res = await apiClient.patch<AnotacionZona>(`/historia-clinica/anotaciones-zona/${id}/`, data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/anotaciones-zona/${id}/`)
    },
  },

  consumosInsumo: {
    list: async (notaId: string): Promise<ConsumoInsumo[]> => {
      const res = await apiClient.get<Paginated<ConsumoInsumo>>('/historia-clinica/consumos-insumo/', { params: { nota: notaId } })
      return res.data.results
    },
    create: async (data: { nota: string; insumo: string; cantidad: number; notas?: string; sede?: string }): Promise<ConsumoInsumo> => {
      const res = await apiClient.post<ConsumoInsumo>('/historia-clinica/consumos-insumo/', data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/consumos-insumo/${id}/`)
    },
  },

  fotos: {
    create: async (data: FormData): Promise<FotoClinica> => {
      const res = await apiClient.post<FotoClinica>('/historia-clinica/fotos/', data, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/fotos/${id}/`)
    },
  },

  antecedentes: {
    get: async (pacienteId: string): Promise<AntecedentePaciente | null> => {
      try {
        const res = await apiClient.get<AntecedentePaciente>(`/pacientes/${pacienteId}/antecedentes/`)
        return res.data
      } catch (err: any) {
        if (err?.response?.status === 404) return null
        throw err
      }
    },
    upsert: async (pacienteId: string, data: AntecedentePacienteUpdate): Promise<AntecedentePaciente> => {
      const res = await apiClient.put<AntecedentePaciente>(`/pacientes/${pacienteId}/antecedentes/`, data)
      return res.data
    },
    patch: async (pacienteId: string, data: Partial<AntecedentePacienteUpdate>): Promise<AntecedentePaciente> => {
      const res = await apiClient.patch<AntecedentePaciente>(`/pacientes/${pacienteId}/antecedentes/`, data)
      return res.data
    },
  },

  consentimientosInformados: {
    resumen: async (pacienteId: string): Promise<ResumenConsentimiento[]> => {
      const res = await apiClient.get<ResumenConsentimiento[]>(`/historia-clinica/consentimientos/resumen/`, {
        params: { paciente: pacienteId },
      })
      return res.data
    },
    list: async (pacienteId: string): Promise<ConsentimientoInformado[]> => {
      const res = await apiClient.get<ConsentimientoInformado[] | { results: ConsentimientoInformado[] }>(
        `/historia-clinica/consentimientos/`,
        { params: { paciente: pacienteId } }
      )
      return Array.isArray(res.data) ? res.data : res.data.results
    },
    create: async (data: { paciente: string; documenso_template_token: string; documenso_template_nombre: string; vigencia_meses?: number; cita?: string; notas?: string }): Promise<ConsentimientoInformado> => {
      const res = await apiClient.post<ConsentimientoInformado>(`/historia-clinica/consentimientos/`, data)
      return res.data
    },
    iniciarFirma: async (id: string): Promise<{ signing_token: string; documenso_document_id: string }> => {
      const res = await apiClient.post<{ signing_token: string; documenso_document_id: string }>(
        `/historia-clinica/consentimientos/${id}/iniciar_firma/`,
        {}
      )
      return res.data
    },
    enviarLinkFirma: (id: string): Promise<{ enviado: boolean; signing_url: string; telefono: string }> =>
      enviarConConfirmacion(async (usar) => {
        const res = await apiClient.post<{ enviado: boolean; signing_url: string; telefono: string }>(
          `/historia-clinica/consentimientos/${id}/enviar_link_firma/`, cuerpoNumeroCliniq(usar),
        )
        return res.data
      }, linkSinEnviar),
    // Consulta a Documenso si ya firmó (p. ej. desde el link de WhatsApp); respaldo del webhook.
    /** Vuelve a traer de Documenso el PDF firmado cuando la descarga falló. */
    reintentarPdf: async (id: string): Promise<ConsentimientoInformado> => {
      const res = await apiClient.post<ConsentimientoInformado>(
        `/historia-clinica/consentimientos/${id}/reintentar_pdf/`,
        {}
      )
      return res.data
    },
    verificarFirma: async (id: string): Promise<ConsentimientoInformado> => {
      const res = await apiClient.post<ConsentimientoInformado>(
        `/historia-clinica/consentimientos/${id}/verificar_firma/`,
        {}
      )
      return res.data
    },
    completarFirma: async (id: string, documenso_document_id: string): Promise<ConsentimientoInformado> => {
      const res = await apiClient.patch<ConsentimientoInformado>(
        `/historia-clinica/consentimientos/${id}/completar_firma/`,
        { documenso_document_id }
      )
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/consentimientos/${id}/`)
    },
  },

  resultadosExamenes: {
    list: async (historiaId: string): Promise<ResultadoExamen[]> => {
      const res = await apiClient.get<ResultadoExamen[] | Paginated<ResultadoExamen>>('/historia-clinica/resultados-examenes/', {
        params: { historia: historiaId },
      })
      return Array.isArray(res.data) ? res.data : res.data.results
    },
    create: async (data: FormData, notaId?: string): Promise<ResultadoExamen> => {
      if (notaId) data.append('nota', notaId)
      const res = await apiClient.post<ResultadoExamen>('/historia-clinica/resultados-examenes/', data, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return res.data
    },
    patch: async (id: string, data: Partial<Pick<ResultadoExamen, 'titulo' | 'descripcion' | 'fecha'>>): Promise<ResultadoExamen> => {
      const res = await apiClient.patch<ResultadoExamen>(`/historia-clinica/resultados-examenes/${id}/`, data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/resultados-examenes/${id}/`)
    },
    agregarArchivos: async (id: string, archivos: File[]): Promise<ResultadoExamen> => {
      const fd = new FormData()
      archivos.forEach((a) => fd.append('adjuntos', a))
      const res = await apiClient.post<ResultadoExamen>(`/historia-clinica/resultados-examenes/${id}/archivos/`, fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return res.data
    },
    quitarArchivo: async (id: string, archivoId: string): Promise<void> => {
      await apiClient.delete(`/historia-clinica/resultados-examenes/${id}/archivos/${archivoId}/`)
    },
  },

  plantillasOrdenes: {
    list: async (): Promise<PlantillaOrden[]> => {
      const res = await apiClient.get<PlantillaOrden[]>('/historia-clinica/plantillas-ordenes/', {
        params: { activa: true },
      })
      return Array.isArray(res.data) ? res.data : (res.data as any).results ?? []
    },
    /** Las más usadas: primero en el procedimiento de la cita, luego por quien pide, luego en la clínica. */
    sugeridas: async (citaId?: string, limite = 5): Promise<PlantillaOrden[]> => {
      const res = await apiClient.get<PlantillaOrden[]>('/historia-clinica/plantillas-ordenes/sugeridas/', {
        params: { limite, ...(citaId ? { cita: citaId } : {}) },
      })
      return res.data
    },
    listAll: async (): Promise<PlantillaOrden[]> => {
      // Sin 'activa' el backend devuelve solo las activas: "Mostrar inactivas" salía vacío.
      const res = await apiClient.get<PlantillaOrden[]>('/historia-clinica/plantillas-ordenes/', {
        params: { activa: 'todas' },
      })
      return Array.isArray(res.data) ? res.data : (res.data as any).results ?? []
    },
    create: async (data: { nombre: string; contenido: string; permite_edicion_profesional: boolean; compartida?: boolean }): Promise<PlantillaOrden> => {
      const res = await apiClient.post<PlantillaOrden>('/historia-clinica/plantillas-ordenes/', data)
      return res.data
    },
    patch: async (id: string, data: Partial<{ nombre: string; contenido: string; permite_edicion_profesional: boolean; activa: boolean; compartida: boolean }>): Promise<PlantillaOrden> => {
      const res = await apiClient.patch<PlantillaOrden>(`/historia-clinica/plantillas-ordenes/${id}/`, data)
      return res.data
    },
    delete: async (id: string): Promise<void> => {
      await apiClient.patch(`/historia-clinica/plantillas-ordenes/${id}/`, { activa: false })
    },
  },

  ordenesMedicas: {
    list: async (historiaId: string): Promise<OrdenMedica[]> => {
      const res = await apiClient.get<OrdenMedica[]>('/historia-clinica/ordenes-medicas/', {
        params: { historia: historiaId },
      })
      return Array.isArray(res.data) ? res.data : (res.data as any).results ?? []
    },
    create: async (data: { historia: string; contenido: string; titulo?: string; cita?: string; nota?: string; plantilla_origen?: string }): Promise<OrdenMedica> => {
      const res = await apiClient.post<OrdenMedica>('/historia-clinica/ordenes-medicas/', data)
      return res.data
    },
    /** Crea una plantilla con el texto de una orden emitida (los datos del paciente pasan a variables). */
    guardarComoPlantilla: async (id: string, data: { nombre: string; compartida: boolean }): Promise<PlantillaOrden> => {
      const res = await apiClient.post<PlantillaOrden>(`/historia-clinica/ordenes-medicas/${id}/guardar_como_plantilla/`, data)
      return res.data
    },
    enviarWhatsapp: (id: string): Promise<{ enviado: boolean }> =>
      enviarConConfirmacion(async (usar) => {
        const res = await apiClient.post<{ enviado: boolean }>(
          `/historia-clinica/ordenes-medicas/${id}/enviar_whatsapp/`, cuerpoNumeroCliniq(usar),
        )
        return res.data
      }),
    descargarPdf: async (id: string): Promise<Blob> => {
      const res = await apiClient.get(`/historia-clinica/ordenes-medicas/${id}/pdf/`, { responseType: 'blob' })
      return res.data as Blob
    },
  },
}
