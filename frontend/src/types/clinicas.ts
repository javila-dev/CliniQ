export interface WizardConfig {
  paso_checkin:             boolean
  paso_pago:                boolean
  paso_firma_asistencia:    boolean
  paso_verificacion_facial: boolean
  /** Si true, la foto de control al registrar un paciente no se puede omitir. */
  foto_control_obligatoria: boolean
}

export interface ConfiguracionCartera {
  /** Pese al nombre, activa el COMPROMISO DE PAGO (nombre histórico). */
  requiere_consentimiento_promocional: boolean
  /** Condiciones de compra promocional en toda venta (no devolución, plazo, etc.). */
  exige_condiciones_compra_promocional: boolean
  plazo_inicio_promocional_dias: number
  updated_at: string
}

export interface WhatsAppUso {
  habilitado: boolean
  envios_incluidos: number       // 0 = sin límite
  envios_realizados: number      // del mes calendario actual
  envios_restantes: number | null  // null si sin límite
  sin_limite: boolean
  envios_numero_propio?: number  // enviados desde los números de la clínica (no cuentan en el cupo)
}

export interface Clinica {
  id: string
  nombre: string
  nit: string | null
  email: string | null
  telefono: string | null
  logo: string | null          // valor crudo del ImageField (no confiable para <img>)
  logo_url: string | null      // URL pública del bucket estático — usar esta para renderizar
  slot_interval_min: number
  activo: boolean
  wizard?: WizardConfig
  registro_publico_token?: string | null
  tab_personal_requerido?: boolean
  tab_salud_requerido?: boolean
  onboarding_completado: boolean
  facial_verificacion_habilitada?: boolean
  modulo_estetico_habilitado?: boolean
  whatsapp_habilitado?: boolean
  whatsapp_uso?: WhatsAppUso
  whatsapp_numero_propio_habilitado?: boolean
  modo_puesta_en_marcha?: boolean
  filtrar_profesionales_por_procedimiento?: boolean
  /** No recibir ni atender pacientes con cuotas vencidas (se agenda con aviso). */
  bloquear_agenda_por_deuda?: boolean
  dias_gracia_deuda?: number
  /** WhatsApp al profesional cuando su paciente queda listo para atención. */
  avisar_profesional_paciente_listo?: boolean
  created_at: string
  updated_at: string
}

export interface UpdateClinicaRequest {
  nombre?: string
  nit?: string
  telefono?: string
  slot_interval_min?: number
  filtrar_profesionales_por_procedimiento?: boolean
  bloquear_agenda_por_deuda?: boolean
  dias_gracia_deuda?: number
  avisar_profesional_paciente_listo?: boolean
  activo?: boolean
  tab_personal_requerido?: boolean
  tab_salud_requerido?: boolean
}

export interface SlotIntervalResponse {
  id: string
  nombre: string
  slot_interval_min: number
}

export type DiaSemana = 'lunes' | 'martes' | 'miercoles' | 'jueves' | 'viernes' | 'sabado' | 'domingo'
export type HorarioSede = Partial<Record<DiaSemana, [string, string]>>

export interface SedesLimite {
  max_sedes: number | null
  sedes_activas?: number
  puede_agregar: boolean
  sin_limite: boolean
}

export interface Sede {
  id: string
  nombre: string
  ciudad: string
  direccion: string
  telefono: string | null
  horario: HorarioSede
  activo: boolean
  clinica: string
  nombre_clinica?: string
}

export interface CreateSedeRequest {
  nombre: string
  ciudad: string
  direccion: string
  telefono?: string
  horario?: HorarioSede
}

export type UpdateSedeRequest = Partial<CreateSedeRequest> & { activo?: boolean }

export interface DocumensoTemplateDisponible {
  id: number | string | null
  nombre: string
  token: string
}

export interface PasoProtocolo {
  id: string
  servicio: string
  orden: number
  nombre: string
  semana: number | null
  es_control: boolean
  cantidad: number        // cuántas sesiones genera este paso al iniciar un tratamiento (default 1)
  activo: boolean
  created_at: string
}

export interface ServicioDiagrama {
  id: string
  diagrama: string
  diagrama_nombre: string
  imagen_url: string | null
  orden: number
  activo: boolean
}

export interface ServicioGrupoZonas {
  id: string
  grupo: string
  grupo_nombre: string
  grupo_diagramas: { id: string; diagrama: string; diagrama_nombre: string; imagen_url: string | null; orden: number }[]
  orden: number
  activo: boolean
}

export interface ServicioConsentimientoRequerido {
  id: string
  template_id: string
  template_token: string
  template_nombre: string
  orden: number
  activo: boolean
  requiere_firma_cada_vez: boolean
}

export interface Servicio {
  id: string
  nombre: string
  nombre_clinica?: string
  descripcion: string | null
  duracion_min: number
  precio?: string | null               // deprecated; usar precio_referencia (H26)
  precio_referencia?: string | null    // H26: referencia interna, no comercial
  precio_base?: string | null          // H31: precio fijo del catálogo
  descuento_maximo_pct?: string | null // tope de descuento en cotizaciones sobre precio_base
  /** Precio propio en algunas sedes; las demás usan el general. */
  precios_sede?: PrecioSede[]
  requiere_consentimiento?: boolean        // legacy; derivar de consentimientos_requeridos
  documenso_template_token?: string | null // legacy
  documenso_template_nombre?: string | null // legacy
  vigencia_meses: number
  /** Días entre sesiones (ritmo): sirve para avisar cuándo debería agendar. */
  cada_dias?: number | null
  activo: boolean
  clinica: string
  tiene_protocolo?: boolean
  pasos_protocolo?: PasoProtocolo[]
  consentimientos_requeridos?: ServicioConsentimientoRequerido[]
  diagramas?: { id: string; nombre: string; imagen_url: string | null }[]
  profesionales_detalle?: { id: string; nombre: string }[]  // solo procedimientos: profesionales que lo realizan
  grupos?: string[]                                         // solo procedimientos: grupos de atención asignados
  grupos_detalle?: { id: string; nombre: string }[]
  /** Profesionales disponibles que lo realizan, directos o por grupo. */
  cobertura?: number
  /** Salas y equipos que ocupa al agendarse (docs/plan-salas-y-equipos.md). */
  necesita_sala?: NecesitaSala
  salas?: string[]
  salas_detalle?: RecursoResumen[]
  equipos?: string[]
  equipos_detalle?: RecursoResumen[]
}

// ── Salas y equipos ────────────────────────────────────────────

export type TipoRecurso = 'sala' | 'equipo'
export type NecesitaSala = 'no' | 'cualquiera' | 'algunas'

export interface RecursoResumen {
  id: string
  nombre: string
  sede: string
  sede_nombre: string
  activo: boolean
}

export interface HorarioRecurso {
  dia_semana: DiaSemana
  no_disponible: boolean
  hora_inicio: string | null
  hora_fin: string | null
}

/** Sala (cabina, consultorio) o equipo de una sede. */
export interface Recurso {
  id: string
  sede: string
  sede_nombre: string
  nombre: string
  tipo: TipoRecurso
  orden: number
  activo: boolean
  /** Sin registros: disponible todo el horario de la sede. */
  horarios: HorarioRecurso[]
  /** Solo equipos: procedimientos que lo usan. */
  procedimientos: string[]
  total_procedimientos: number
}

export interface RecursoInput {
  sede?: string
  nombre?: string
  tipo?: TipoRecurso
  orden?: number
  activo?: boolean
  /** Reemplaza todos los días. Sin registros: disponible todo el horario de la sede. */
  horarios?: HorarioRecurso[]
  procedimientos?: string[]
}

export interface FaltaRecursoDetalle {
  tipo: TipoRecurso
  causa: 'ocupado' | 'fuera_de_horario' | 'bloqueado' | 'sin_compatible'
  recursos: string[]
  a_mano: boolean
  mensaje: string
}

/** Qué pasaría con las citas ya agendadas al guardar un cambio. */
export interface PrevisualizacionRecursos {
  citas_revisadas: number
  total_sin_lugar: number
  sin_lugar: {
    cita_id: string
    paciente: string
    fecha_inicio: string
    servicio: string
    faltan: FaltaRecursoDetalle[]
  }[]
}

/** Alias semántico post-H26 */
export type Procedimiento = Servicio

/** Precio de un procedimiento o tratamiento en una sede (backend: clinicas.PrecioSede). */
export interface PrecioSede {
  sede: string
  sede_nombre?: string
  precio: string            // Decimal como string (DRF)
}

/** Lo que se envía al guardar: solo las sedes con precio propio. */
export interface PrecioSedeInput {
  sede: string
  precio: number
}

export interface CreateServicioRequest {
  nombre: string
  descripcion?: string
  duracion_min: number
  precio?: number | null
  requiere_consentimiento: boolean
  documenso_template_token?: string | null
  documenso_template_nombre?: string | null
  vigencia_meses?: number
}

/** POST/PATCH /clinicas/procedimientos/ — usa precio_referencia (H26) */
export interface CreateProcedimientoRequest {
  nombre: string
  descripcion?: string
  duracion_min: number
  precio_referencia?: number | null
  precio_base?: number | null           // precio de lista para cotizaciones (bloquea el precio)
  descuento_maximo_pct?: number | null  // tope de descuento sobre precio_base (0 = sin descuento)
  vigencia_meses?: number
  cada_dias?: number | null             // días entre sesiones (ritmo)
  precios_sede?: PrecioSedeInput[]      // reemplaza la lista completa
  profesionales?: string[]   // ids de Colaborador que realizan el procedimiento
  grupos?: string[]          // ids de GrupoAtencion asignados
  necesita_sala?: NecesitaSala
  salas?: string[]
  equipos?: string[]
}
export type UpdateProcedimientoRequest = Partial<CreateProcedimientoRequest> & { activo?: boolean }

// ── Catálogo de Tratamientos (H27) ────────────────────────────

export interface TipoSesionProcedimiento {
  id: string
  procedimiento: string                // UUID
  nombre: string                       // procedimiento.nombre (read-only)
  duracion_min: number                 // procedimiento.duracion_min (read-only)
  orden: number
}

export interface TipoSesion {
  id: string
  nombre: string               // ej: "Sesión Tensamax + Nutrición"
  cantidad: number             // cuántas veces aparece en el plan
  orden: number
  es_compromiso: boolean       // si genera sesión trackeable (default true)
  duracion_min: number
  cada_dias?: number | null    // días desde la sesión anterior (ritmo del bloque)
  procedimientos: TipoSesionProcedimiento[]
}

export interface TratamientoCatalogo {
  id: string
  nombre: string
  descripcion: string | null
  precio_estimado: string | null  // Decimal como string (DRF)
  descuento_maximo_pct?: string | null // tope de descuento en cotizaciones sobre precio_estimado
  precios_sede?: PrecioSede[]     // precio propio en algunas sedes
  total_sesiones: number          // sum(tipo.cantidad) donde es_compromiso=true
  pacientes_con_tratamiento?: number  // pacientes que ya lo tienen; cambiar sus sesiones altera las que les quedan
  activo: boolean
  tipos_sesion: TipoSesion[]
  created_at: string
  updated_at: string
}

/** Duración de una sesión de tratamiento y de dónde sale (backend: clinicas/duraciones.py). */
export interface OrigenDuracion {
  minutos: number
  /** procedimientos: suma de los de la sesión · sesion: escrita a mano en la sesión · procedimiento: la de un procedimiento suelto. */
  fuente: 'procedimientos' | 'sesion' | 'procedimiento'
  procedimientos: { id: string; nombre: string; minutos: number }[]
  sesion_nombre: string
  tratamiento_id: string | null
  tratamiento_nombre: string | null
  /** El paquete sigue en una sesión que el tratamiento ya no tiene (se recreó al editarlo). */
  version_anterior: boolean
  /** Con version_anterior: lo que dura hoy la sesión equivalente (null si no hay una). */
  minutos_vigentes: number | null
}

export interface CitaDuracionVendida {
  id: string
  paciente: string
  fecha_inicio: string
  profesional: string
  sede: string
  minutos_antes: number
  minutos_hoy: number
}

/** GET /clinicas/tratamientos/{id}/duracion-vendidos/ */
export interface RevisionDuracionVendidos {
  bloques: {
    sesion: string
    minutos_antes: number
    sesion_hoy: string | null
    minutos_hoy: number | null
    paquetes: number
    sesiones_pendientes: number
  }[]
  citas: CitaDuracionVendida[]
  hay_cambios: boolean
}

/** POST /clinicas/tratamientos/{id}/duracion-vendidos/ */
export interface ResultadoDuracionVendidos {
  paquetes_actualizados: number
  sesiones_actualizadas: number
  sesiones_sin_equivalente: string[]
  citas_ajustadas: CitaDuracionVendida[]
  citas_no_ajustadas: (CitaDuracionVendida & { motivo: string })[]
}

export interface TipoSesionProcedimientoInput {
  id?: string          // UUID del TipoSesionProcedimiento — solo al editar uno existente
  procedimiento: string  // UUID del procedimiento
  orden: number
}

export interface CreateTipoSesionRequest {
  /** Id del bloque si ya existe: se envía para actualizarlo en lugar de recrearlo. */
  id?: string
  nombre: string
  cantidad: number
  orden: number
  es_compromiso?: boolean
  duracion_min: number
  procedimientos: TipoSesionProcedimientoInput[]
}

export interface CreateTratamientoCatalogoRequest {
  nombre: string
  descripcion?: string
  precio_estimado?: number | null
  descuento_maximo_pct?: number | null  // tope de descuento sobre precio_estimado (0 = sin descuento)
  precios_sede?: PrecioSedeInput[]      // reemplaza la lista completa
  tipos_sesion: CreateTipoSesionRequest[]
}

/** @deprecated — usar TipoSesion (H27) */
export interface TratamientoProcedimientoItem {
  id: string
  procedimiento: string
  procedimiento_nombre: string
  procedimiento_duracion_min: number
  cantidad: number
  orden: number
}

export type UpdateServicioRequest = Partial<CreateServicioRequest> & { activo?: boolean }

// ── Recordatorios de citas ─────────────────────────────────────

export interface RecordatorioConfig {
  id: string
  nombre: string
  recordatorios_automaticos: boolean
  intervalo_recordatorio_horas: number
}

export interface UpdateRecordatorioConfigRequest {
  recordatorios_automaticos?: boolean
  intervalo_recordatorio_horas?: number
}

export interface ConfiguracionFacial {
  umbral_alta: number
  umbral_media: number
  checkin_automatico: boolean
  min_det_score: number
  min_blur_score: number
  min_brightness: number
  max_brightness: number
  max_yaw: number
  max_pitch: number
  max_roll: number
  min_face_area_pct: number
  min_resolution: number
  updated_at: string
}

export type UpdateConfiguracionFacialRequest = Partial<Omit<ConfiguracionFacial, 'updated_at'>>

// ── Plantillas de asistencia (Documenso) ────────────────────────

export interface PlantillaAsistencia {
  id: string
  nombre: string
  documenso_template_token: string
  activo: boolean
}

export interface CreatePlantillaAsistenciaRequest {
  nombre: string
  documenso_template_token: string
  activo?: boolean
}
