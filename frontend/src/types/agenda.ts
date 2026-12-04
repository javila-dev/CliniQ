export type EstadoCita = 'pendiente' | 'confirmada' | 'en_espera' | 'en_curso' | 'completada' | 'cancelada' | 'no_asistio'
export type FirmaAsistenciaEstado = 'sin_firma' | 'enviada' | 'firmada' | 'rechazada'
export type EstadoConfirmacion = 'sin_enviar' | 'enviado' | 'confirmado' | 'sin_respuesta'
export type CanalOrigen = 'presencial' | 'telefono' | 'web' | 'redes'

export interface ConsentimientoInfoItem {
  template_token: string
  template_nombre: string
  vigente: boolean
  consentimiento_id: string | null
  archivo_url: string | null
  /** Firmado, pero el PDF sellado aún no se guardó: se puede reintentar. */
  pdf_pendiente?: boolean
  requiere_firma_cada_vez: boolean
  /** El documento lo firma también el profesional que atiende (firma diferida). */
  requiere_firma_profesional?: boolean
  firmado_profesional?: boolean
  fecha_firma_paciente?: string | null
}

export interface ConsentimientoInfo {
  todos_firmados: boolean
  consentimientos: ConsentimientoInfoItem[]
}

export interface CotizacionResumenCita {
  cotizacion_id: string
  /** Quien la vendió: sin él no se puede saber si el usuario la puede abrir. */
  profesional_id?: string | null
  descripcion: string
  num_citas: number
  citas_agendadas: number
  citas_restantes: number
  /** El paciente dejó la venta: esta cita se atiende, pero no se agenda la siguiente. */
  venta_terminada?: boolean
}

export interface SesionTratamientoProc {
  id: string
  nombre: string
  duracion_min: number
}

export interface SesionTratamientoContexto {
  sesion_id: string
  tratamiento_id: string
  tratamiento_nombre: string
  tipo_sesion_id: string
  tipo_sesion_nombre: string
  numero: number
  total: number
  estado: 'pendiente' | 'completado' | 'inasistencia'
  procedimientos: SesionTratamientoProc[]
  tiene_zonas: boolean
}

export interface Cita {
  id: string
  paciente: string
  paciente_nombre: string
  sede: string
  sede_nombre: string
  servicio: string | null
  servicio_nombre: string
  profesional: string
  profesional_nombre: string
  /** false si se desactivó al profesional dejándole sus citas: hay que cambiarlo antes de recibir. */
  profesional_activo?: boolean
  fecha_inicio: string
  fecha_fin: string
  estado: EstadoCita
  estado_confirmacion: EstadoConfirmacion
  canal_origen: CanalOrigen
  notas_internas: string | null
  motivo_cancelacion: string | null
  motivo: string | null
  duracion_min: number | null
  fecha_inicio_real: string | null
  fecha_fin_real: string | null
  ultimo_registro_confirmacion?: RegistroConfirmacion | null
  consentimiento_info?: ConsentimientoInfo
  item_cotizacion_id?: string | null
  sesion_ejecutada_id?: string | null
  sesion_tratamiento?: SesionTratamientoContexto | null
  cotizacion_resumen?: CotizacionResumenCita | null
  servicio_precio?: string | null
  servicio_precio_base?: string | null
  checkin_metodo?: 'otp_whatsapp' | 'foto_presencial' | null
  checkin_en?: string | null
  checkin_foto_url?: string | null
  firma_asistencia_estado?: FirmaAsistenciaEstado
  firma_asistencia_documento_id?: string | null
  firma_asistencia_signing_token?: string | null
  firma_asistencia_archivo_url?: string | null
  cobro_id?: string | null
  /** Estado del cobro de la cita: el paso "Pago" solo está hecho si tiene pagos. */
  cobro_estado?: 'pendiente' | 'pagado_parcial' | 'pagado' | 'anulado' | null
  /** Presente solo si la clínica bloquea por deuda y el paciente tiene cuotas vencidas. */
  deuda_info?: DeudaInfo | null
  /** Hay un intento de verificación facial (o un salto registrado) para esta cita. */
  verificacion_identidad_registrada?: boolean
  /** Sala y equipos asignados. */
  recursos?: RecursoCita[]
  /** Sala o equipo que necesita y no tiene ("Falta sala"). */
  falta?: { tipo: 'sala' | 'equipo'; recursos: string[] }[]
  created_at: string
}

export interface RecursoCita {
  id: string
  nombre: string
  tipo: 'sala' | 'equipo'
  /** El procedimiento no lo pedía: se agregó al agendar. */
  elegido_a_mano: boolean
}

/** Por qué se descartaron horarios por una sala o un equipo. */
export interface MotivoHorarios {
  tipo: 'sala' | 'equipo'
  causa: 'ocupado' | 'fuera_de_horario' | 'bloqueado' | 'sin_compatible'
  recursos: string[]
  a_mano: boolean
  mensaje: string
}

export interface HorariosDetalle {
  horarios: string[]
  motivo: MotivoHorarios | null
  /** Primer horario libre de los próximos días, si hoy no hay por la sala o el equipo. */
  proximo: string | null
}

export interface RecursoLibre {
  id: string
  nombre: string
  tipo: 'sala' | 'equipo'
}

export interface RecursosLibres {
  /** Lo que pide el procedimiento: las unidades que sirven, las libres y la sugerida. */
  necesarios: { tipo: 'sala' | 'equipo'; recursos: RecursoLibre[]; libres: RecursoLibre[]; sugerido: string | null }[]
  /** Las demás salas y equipos libres a esa hora (para agregar a mano). */
  otros: RecursoLibre[]
  /** Lo que ya tiene la cita (al editar). */
  actuales: (RecursoLibre & { elegido_a_mano: boolean })[]
}

export interface DeudaInfo {
  cuotas_vencidas: number
  monto_total: string
  cuota_ids: string[]
}

/** Aviso de mora al agendar: la clínica puede bloquear recibir al paciente. */
export interface AvisoDeuda extends DeudaInfo {
  bloquea_recepcion: boolean
}

export interface CreateCitaRequest {
  /** El paciente ya tiene otra cita en ese horario y quien agenda lo confirmó. */
  confirmar_cruce_paciente?: boolean
  paciente: string
  sede: string
  profesional: string
  fecha_inicio: string
  canal_origen: CanalOrigen
  notas_internas?: string
  // Exactamente uno de los tres (backend valida):
  servicio?: string | null
  item_cotizacion?: string | null
  duracion_min?: number | null
  motivo?: string
  // H30: pre-vincula la SesionEjecutada al crear la cita (ignorado hasta que H30 aterrice)
  sesion_ejecutada?: string | null
  /** Sala elegida (la pedida por el procedimiento o una a mano). null: quitar la elegida a mano. */
  sala?: string | null
  /** Equipos elegidos. []: quitar los elegidos a mano. */
  equipos?: string[]
}

export type MedioConfirmacion = 'whatsapp' | 'llamada' | 'sms' | 'presencial' | 'link' | 'email'

export interface CambiarEstadoRequest {
  estado: EstadoCita
  motivo_cancelacion?: string
  /** Al cancelar una cita ya cobrada: qué hacer con el cobro. */
  accion_cobro?: 'mantener' | 'anular'
  medio?: MedioConfirmacion | ''
  nota?: string
}

export interface RegistroConfirmacion {
  id: string
  /** 'no_confirmo': se contactó al paciente y no confirmó (la cita no cambia de estado). */
  estado_resultante: EstadoCita | 'no_confirmo'
  usuario_nombre: string
  medio: MedioConfirmacion | ''
  nota: string
  created_at: string
}

export interface RecordatorioPendiente {
  id: string
  clinica_id: string
  clinica_nombre: string
  sede_id: string
  sede_nombre: string
  sede_telefono: string
  paciente_nombre: string
  paciente_telefono: string
  paciente_email: string
  servicio_nombre: string
  profesional_nombre: string
  fecha_inicio: string
  fecha_fin: string
  canal_confirmacion: string
  tipo_recordatorio: 'automatico' | 'manual'
  estado: EstadoCita
  estado_confirmacion: EstadoConfirmacion
  recordatorio_enviado: boolean
}

export interface Bloqueo {
  id: string
  profesional: string
  sede: string | null
  fecha_inicio: string
  fecha_fin: string
  motivo: string | null
}

export type EstadoBloqueo = 'pendiente' | 'aprobado' | 'rechazado'

export interface BloqueoAgenda {
  id: string
  sede: string | null
  sede_nombre?: string | null
  /** Bloqueo de una sala o un equipo ("No disponible…"). */
  recurso?: string | null
  recurso_nombre?: string | null
  profesional: string | null
  profesional_nombre: string | null
  fecha_inicio: string
  fecha_fin: string
  motivo: string
  estado: EstadoBloqueo
  creado_por: string | null
  creado_por_nombre: string
  aprobado_por_nombre: string | null
  aprobado_en: string | null
}

export interface CreateBloqueoRequest {
  sede?: string | null
  profesional?: string | null
  fecha_inicio: string
  fecha_fin: string
  motivo?: string
  /** Crear aunque haya citas en ese horario (el backend avisa primero). */
  confirmar_citas_afectadas?: boolean
}

/** Cita que queda dentro de un bloqueo nuevo (respuesta 400 BLOQUEO_CON_CITAS). */
export interface CitaAfectadaBloqueo {
  id: string
  paciente: string
  fecha_inicio: string
}

// ── Atenciones › Por cerrar (/agenda/citas/por_cerrar/) ──

export type GrupoPorCerrar = 'sin_cerrar' | 'falta_nota'
/** sin_registro: pendiente o confirmada que ya pasó y nadie registró si vino. */
export type SituacionPorCerrar = 'en_curso' | 'en_espera' | 'sin_registro' | 'nota_borrador' | 'sin_nota'
export type AccionPorCerrar =
  | 'terminar' | 'registrar' | 'solicitar_aprobacion' | 'completar_nota'
  | 'no_asistio' | 'cancelar' | 'aprobar' | 'rechazar'

export interface AprobacionCierreMora {
  id: string
  estado: 'pendiente' | 'aprobada' | 'rechazada'
  solicitada_por: string
  solicitada_en: string
  decidida_por: string
  motivo_rechazo: string
  deuda: Partial<DeudaInfo>
}

export interface CitaPorCerrar {
  id: string
  grupo: GrupoPorCerrar
  situacion: SituacionPorCerrar
  estado: EstadoCita
  fecha_inicio: string
  fecha_fin: string
  paciente_id: string
  paciente: string
  servicio: string
  profesional_id: string
  profesional: string
  sede_id: string
  sede: string
  /** Mora que frena registrarla (solo en las que no se iniciaron). */
  mora: DeudaInfo | null
  aprobacion: AprobacionCierreMora | null
  acciones: AccionPorCerrar[]
}

export interface ResumenPorCerrar {
  profesional_id: string
  profesional: string
  sin_cerrar: number
  falta_nota: number
  mas_antigua: string
}

export interface PorCerrar {
  puede_ver_todos: boolean
  es_admin: boolean
  total: number
  limite: number
  profesionales: ResumenPorCerrar[]
  citas: CitaPorCerrar[]
}

export interface ConteoPorCerrar {
  mias: number
  aprobaciones: number
}
