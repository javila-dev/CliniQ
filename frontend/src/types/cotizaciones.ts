import type { Consentimiento } from './consentimientos'
import type { DisponibilidadPaciente } from './historia'

export type EstadoCotizacion = 'borrador' | 'aceptada' | 'vencida' | 'descartada'
// Estado que ve la clínica: "vencida" se deriva en el backend de la vigencia;
// `estado` sigue siendo el guardado. Haber sido enviada es la marca `enviada`.
export type EstadoComercial = 'borrador' | 'vencida' | 'aceptada' | 'descartada'
export type MotivoDescarte = 'precio' | 'otra_clinica' | 'no_responde' | 'no_candidato' | 'otro'

export const MOTIVOS_DESCARTE: { value: MotivoDescarte; label: string }[] = [
  { value: 'precio',       label: 'Precio' },
  { value: 'otra_clinica', label: 'Eligió otra clínica' },
  { value: 'no_responde',  label: 'No responde' },
  { value: 'no_candidato', label: 'No es candidato' },
  { value: 'otro',         label: 'Otro' },
]
export type CanalEnvio = 'whatsapp' | 'email' | 'pdf'
export type TipoItemCotizacion = 'tratamiento' | 'procedimiento' | 'libre'
/** Un obsequio de producto usa `insumo`; solo existe como obsequio (es_obsequio = true). */
export type TipoItemApi = TipoItemCotizacion | 'insumo'

export interface CotizacionEnvio {
  id: string
  canal: CanalEnvio
  destinatario: string
  enviado_por_nombre: string
  notas: string
  created_at: string
}

export interface ItemCotizacion {
  id: string
  tipo: TipoItemApi
  tratamiento?: string | null         // UUID FK a TratamientoCatalogo (H27.1)
  tratamiento_nombre?: string | null
  procedimiento?: string | null       // UUID FK a Procedimiento (H27.1)
  procedimiento_nombre?: string | null
  descripcion: string
  num_citas: number
  duracion_estimada: string
  periodicidad: string
  cada_dias?: number | null      // ritmo para este paciente (días entre sesiones)
  valor_unitario: string        // Decimal como string (DRF)
  descuento_porcentaje: string  // Decimal como string (DRF)
  subtotal: string              // Calculado por el backend
  precio_bloqueado?: boolean            // H31: precio fijo del catálogo
  descuento_maximo_pct?: string | null  // tope de descuento del catálogo (null si no aplica)
  precio_lista?: string | null          // precio de lista del catálogo (precio_base / precio_estimado)
  precio_campana_disponible?: string | null  // H32: precio de campaña activa
  campana_id?: string | null            // H32: UUID de la campaña activa
  campana_nombre?: string | null        // H32: nombre de la campaña activa
  // Contadores de sesiones (H20)
  citas_agendadas?: number
  citas_completadas?: number
  citas_restantes?: number
  // Obsequios: valor cobrado 0 y valor de referencia solo informativo
  es_obsequio?: boolean
  agendable?: boolean                   // sesión obsequio que consume una sesión real
  valor_referencia?: string             // precio de lista del obsequio
  item_origen?: string | null           // ítem tratamiento del que se clona la sesión
  tipo_sesion_origen?: string | null    // UUID de la TipoSesion clonada
  tipo_sesion_origen_nombre?: string | null
  insumo?: string | null                // UUID del producto obsequiado
  insumo_nombre?: string | null
  insumo_unidad?: string | null
  cantidad_insumo?: string | null       // Decimal como string
  stock_disponible?: string | null      // stock en la sede de la cotización (aviso antes de entregar)
  entregado_at?: string | null
  entregado_por_nombre?: string | null
  sede_entrega?: string | null
  sede_entrega_nombre?: string | null
}

export interface CitaSesion {
  cita_id: string
  fecha_inicio: string
  estado: string
  profesional_nombre: string
  sede_nombre: string
}

export interface ItemSesiones {
  item_id: string
  tipo?: TipoItemCotizacion
  descripcion: string
  num_citas: number
  periodicidad: string
  citas_agendadas: number
  citas_completadas: number
  citas_restantes: number
  es_obsequio?: boolean         // sesión obsequio con cupo propio (procedimiento del catálogo)
  sesiones_obsequio?: number    // en un tratamiento: sesiones regaladas que suman a su cupo
  citas: CitaSesion[]
  ritmo?: RitmoPaquete | null   // cuándo debería ser la siguiente sesión (solo vendidas)
}

// Ritmo de un paquete vendido (backend: seguimiento/ritmo.py).
export interface RitmoPaquete {
  estado: 'completo' | 'pausado' | 'agendada' | 'a_tiempo' | 'pronto' | 'atrasada'
  proxima_esperada: string | null   // YYYY-MM-DD
  dias_atraso: number
  cada_dias: number | null
  sin_ritmo: boolean                // se usó el valor genérico de la clínica
  total: number
  realizadas: number
  ultima_realizada?: string | null
  no_asistio?: boolean
}

export interface SesionesCotizacion {
  cotizacion_id: string
  paciente_nombre: string
  /** Venta terminada: no se agendan más sesiones. */
  terminada?: boolean
  /** Lo que el paciente dijo en la valoración; se muestra al agendar. */
  disponibilidad?: DisponibilidadPaciente | null
  items: ItemSesiones[]
}

export interface HistorialSesionEvento {
  tipo: string          // agendada | reagendada | confirmada | en_espera | en_curso | checkin | atendida | cancelada | no_asistio
  fecha: string
  usuario: string
  detalle: string
}

export interface HistorialSesion {
  item_id: string
  item_descripcion: string
  cita_id: string
  sesion_numero: number
  fecha_inicio: string
  estado_actual: string
  profesional_nombre: string
  sede_nombre: string
  eventos: HistorialSesionEvento[]
}

export interface HistorialSesionesCotizacion {
  cotizacion_id: string
  sesiones: HistorialSesion[]
}

export interface FormaPagoCotizacion {
  id: string
  tipo: string                  // id de FormaDePago
  tipo_nombre?: string
  descripcion: string
  valor: string                 // Decimal como string (DRF)
  fecha: string | null
}

export interface Cotizacion {
  id: string
  paciente: string
  paciente_nombre: string
  paciente_telefono?: string
  paciente_email?: string
  profesional?: string | null      // id de quien la creó (vendedor)
  profesional_nombre: string | null
  sede: string | null
  sede_nombre?: string | null
  estado: EstadoCotizacion
  estado_comercial: EstadoComercial
  enviada?: boolean
  enviada_en?: string | null       // primer envío al paciente (WhatsApp, correo o PDF)
  validez_dias: number
  fecha_vencimiento: string | null
  vigente_desde?: string | null
  aceptada_en?: string | null      // fecha de venta
  aceptada_por_nombre?: string | null
  descartada_en?: string | null
  motivo_descarte?: MotivoDescarte | ''
  nota_descarte?: string
  oportunidad?: string | null      // oportunidad del seguimiento de la que nace
  oportunidad_otras_abiertas?: number  // otras propuestas abiertas de esa oportunidad
  notas: string
  items: ItemCotizacion[]
  formas_pago: FormaPagoCotizacion[]
  total: string                 // Calculado por el backend
  total_pagado: string | null   // Abonado en cartera; null si aún no hay cartera (p. ej. borrador)
  es_migracion?: boolean
  saldo_pendiente: string | null // Saldo por cobrar; null si aún no hay cartera
  cartera_id?: string | null    // id de la cartera asociada; null si aún no hay cartera
  // Terminación: el paciente dejó la venta a medias (docs/plan-terminacion-ventas.md).
  terminada_en?: string | null
  terminada_por_nombre?: string | null
  motivo_terminacion?: MotivoTerminacion | ''
  motivo_terminacion_display?: string
  nota_terminacion?: string
  saldo_al_terminar?: string | null
  valor_perdonado?: string
  puede_reanudar?: boolean
  envios?: CotizacionEnvio[]
  compromiso_pago?: Consentimiento | null  // solo en el detalle (retrieve); consentimiento sin plantilla atado a esta cotización
  /** Solo en borrador (detalle, guardado y aceptación): qué documento pedirá
   *  aceptarla. null si la clínica no exige ninguno. */
  requisitos_aceptacion?: RequisitosAceptacion | null
  /** Tiene precios fuera de regla sin autorizar: no se envía, no sale el PDF ni se acepta. */
  precio_por_autorizar?: boolean
  /** Última solicitud de autorización de precios (sin las canceladas). Solo en el detalle. */
  autorizacion_precio?: SolicitudAutorizacionPrecio | null
  created_at: string
  updated_at: string
}

// ── Autorización de precios (docs/plan-autorizacion-precios.md) ──────────────

export type EstadoAutorizacionPrecio = 'pendiente' | 'autorizada' | 'rechazada' | 'cancelada'

/** Ítem fuera de regla tal como se pidió. Montos en string (Decimal). */
export interface ItemAutorizacionPrecio {
  clave: string
  descripcion: string
  num_citas: number
  /** 'precio': bajó el precio de catálogo; 'descuento': pasó el descuento máximo. */
  regla: 'precio' | 'descuento'
  precio_lista: string
  descuento_maximo_pct: string
  valor_unitario: string
  descuento_porcentaje: string
  precio_efectivo: string
  minimo: string
  precio_pedido: string
  diferencia: string
  diferencia_pct: string
}

export interface SolicitudAutorizacionPrecio {
  id: string
  cotizacion: string
  estado: EstadoAutorizacionPrecio
  directa: boolean
  motivo: string
  comentario: string
  solicitada_por: string | null
  solicitada_por_nombre: string | null
  resuelta_por: string | null
  resuelta_por_nombre: string | null
  resuelta_en: string | null
  items: ItemAutorizacionPrecio[]
  total_pedido: string
  total_permitido: string
  paciente_nombre: string
  sede_nombre: string | null
  created_at: string
}

export interface EstadoAutorizacionCotizacion {
  precio_por_autorizar: boolean
  solicitud: SolicitudAutorizacionPrecio | null
}

// H32: precio de campaña vigente por id de catálogo, para poblar el formulario
// antes de guardar (el backend solo lo calcula sobre ítems ya persistidos).
export interface PrecioCampanaEntry {
  precio_campana: string   // Decimal como string (DRF)
  campana_id: string
  campana_nombre: string
}

export interface PreciosCampanaMap {
  tratamientos: Record<string, PrecioCampanaEntry>
  procedimientos: Record<string, PrecioCampanaEntry>
}

export interface CreateItemCotizacion {
  tipo: TipoItemApi
  tratamiento?: string | null
  procedimiento?: string | null
  descripcion: string
  num_citas: number
  duracion_estimada: string
  periodicidad: string
  valor_unitario: number
  descuento_porcentaje: number
  // Obsequios (el backend fuerza valor_unitario = 0)
  es_obsequio?: boolean
  agendable?: boolean
  valor_referencia?: number
  tipo_sesion_origen?: string | null
  /** Posición (base 0) del ítem tratamiento del que se clona la sesión, dentro de `items`. */
  origen_indice?: number | null
  insumo?: string | null
  cantidad_insumo?: number | null
}

export interface EntregarObsequioRequest {
  sede: string
}

export interface CreateFormaPago {
  tipo: string                  // id de FormaDePago
  descripcion: string
  valor: number
  fecha?: string | null
}

export interface CreateCotizacionRequest {
  paciente: string
  sede?: string | null
  validez_dias: number
  notas: string
  items: CreateItemCotizacion[]
  formas_pago: CreateFormaPago[]
  /** Motivo: guarda los precios fuera de regla y pide autorizarlos. */
  solicitar_autorizacion?: string
}

// Venta = cotización aceptada (GET /ventas/). El detalle es el de la cotización.
export interface Venta {
  id: string
  paciente: string
  paciente_nombre: string
  profesional: string | null
  vendedor_nombre: string | null
  sede: string | null
  sede_nombre: string | null
  aceptada_en: string | null
  total: string
  total_pagado: string
  saldo_pendiente: string
  en_mora: boolean
  cartera_id: string | null
  sesiones: { completadas: number; total: number } | null
  terminada_en?: string | null
  valor_perdonado?: string
}

/** Tratamiento o procedimiento que aparece en las ventas (opciones del filtro). */
export interface CatalogoVendido {
  id: string
  nombre: string
  tipo: 'tratamiento' | 'procedimiento'
}

// ── Terminación de ventas (docs/plan-terminacion-ventas.md) ─────────────────

export type MotivoTerminacion = 'economico' | 'insatisfaccion' | 'salud' | 'traslado' | 'no_responde' | 'otro'

export interface CitaSinCerrar {
  id: string
  fecha_inicio: string
  estado: string
  profesional_nombre: string | null
  sede_nombre: string | null
  descripcion: string
}

export interface VistaPreviaTerminacion {
  terminada: boolean
  puede_reanudar: boolean
  sesiones: { item_id: string; descripcion: string; total: number; hechas: number; pendientes: number }[]
  citas: { agendadas: CitaSinCerrar[]; sin_cerrar: CitaSinCerrar[]; en_atencion: CitaSinCerrar[] }
  oportunidades_abiertas: number
  saldo: string
  cuotas_pendientes: { id: string; descripcion: string; fecha_esperada: string | null; saldo: string; vencida: boolean }[]
  forma_pago_sugerida: string | null
  acuerdo_pendiente: boolean
  motivos: { value: MotivoTerminacion; label: string }[]
}

export interface TerminarVentaRequest {
  motivo: MotivoTerminacion
  nota?: string
  citas?: 'cancelar' | 'manual' | null
  modo?: 'perdonar' | 'cobrar' | null
  valor?: string | null
  fecha?: string | null
  forma_pago?: string | null
}

/** Documento de aceptación que pedirá la cotización y firma de quien vendió. */
export interface RequisitosAceptacion {
  alcance: 'compromiso' | 'promocional' | 'ambos'
  titulo: string
  incluye_promocional: boolean
  /** Solo con condiciones de compra promocional. */
  vendedor_nombre: string | null
  vendedor_tiene_firma: boolean | null
  vendedor_es_usted: boolean | null
}
