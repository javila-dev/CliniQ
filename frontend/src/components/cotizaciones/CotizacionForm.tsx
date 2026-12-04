'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm, useFieldArray, Controller, useWatch, type FieldErrors } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Loader2, Download, Send, Save, ArrowLeft, X, Maximize2, Package2, Stethoscope, FileText, Receipt, Lock, Zap, FileSignature, ClipboardList, Eye, Trash2, CheckCircle2, Circle, Clock, MessageCircle, MapPin, AlertTriangle } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { PacienteSearchInput } from '@/components/pacientes/PacienteSearchInput'
import { PacienteForm } from '@/components/pacientes/PacienteForm'
import { CotizacionEnviadaChip, CotizacionEstadoBadge } from './CotizacionEstadoBadge'
import { EnviarCotizacionModal } from './EnviarCotizacionModal'
import { HistorialEnvios } from './HistorialEnvios'
import { SesionesCotizacionPanel } from './SesionesCotizacionPanel'
import { DetalleSesionesTratamientoModal } from './DetalleSesionesTratamientoModal'
import { CompromisoPagoFirmaContent } from '@/components/consentimientos/CompromisoPagoFirmaContent'
import { CobrosCotizacionModal } from './CobrosCotizacionPanel'
import { DatosClinicosCotizacionModal } from './DatosClinicosCotizacionModal'
import { CarteraAvanceCotizacionPanel } from './CarteraAvanceCotizacionPanel'
import { FirmarConsentimientosCotizacionWizard, CONSENTIMIENTOS_PENDIENTES_KEY, CONSENTIMIENTOS_COTIZACION_KEY } from './FirmarConsentimientosCotizacionWizard'
import { ConsentimientosCotizacionPanel } from './ConsentimientosCotizacionPanel'
import { FirmaProfesionalModal } from '@/components/atenciones/FirmaProfesionalModal'
import { CapturaFirmaProfesional } from '@/components/firma/CapturaFirmaProfesional'
import { precioEnSede, precioGeneralProcedimiento, precioPropioSede } from '@/lib/precios'
import { ObsequiosCotizacionSection, nuevaClave } from './ObsequiosCotizacionSection'
import { DescartarCotizacionDialog } from './DescartarCotizacionDialog'
import { CotizacionVencidaDialog } from './CotizacionVencidaDialog'
import { TerminarVentaDialog, VentaTerminadaBanner } from './TerminarVentaDialog'
import { AutorizacionPrecioBanner, SolicitarAutorizacionDialog, type ItemPorAutorizar } from './AutorizacionPrecioPanel'
import { BuscadorPopover } from '@/components/ui/buscador-popover'
import { cotizacionesApi } from '@/lib/api/cotizaciones'
import { consentimientosApi } from '@/lib/api/consentimientos'
import { clinicasApi } from '@/lib/api/clinicas'
import { pacientesApi } from '@/lib/api/pacientes'
import { useAuthStore } from '@/store/authStore'
import { useUserSedes } from '@/hooks/useUserSedes'
import { useFormasPago } from '@/hooks/useFormasPago'
import { toast } from '@/hooks/use-toast'
import { hasPermission, isAdminOrSuperAdmin, PERM } from '@/lib/permissions'
import { mensajeDeError } from '@/lib/errores'
import { cn, formatFechaLocal, formatDateTime } from '@/lib/utils'
import type { Cotizacion, EstadoAutorizacionCotizacion, EstadoCotizacion, MotivoDescarte, TipoItemApi, TipoItemCotizacion } from '@/types/cotizaciones'
import type { TratamientoCatalogo, Procedimiento, PrecioSede } from '@/types/clinicas'
import type { BusquedaPaciente, CreatePacienteRequest } from '@/types/pacientes'

// ── Schema ─────────────────────────────────────────────────────────────────────

const itemSchema = z.object({
  // 'insumo' solo existe como obsequio de producto
  tipo: z.enum(['tratamiento', 'procedimiento', 'libre', 'insumo']),
  tratamiento: z.string().nullable().optional(),
  procedimiento: z.string().nullable().optional(),
  descripcion: z.string().min(1, 'Requerido'),
  num_citas: z.number().int().min(1),
  duracion_estimada: z.string(),
  periodicidad: z.string(),
  cada_dias: z.number().int().min(1).max(730).nullable().optional(),
  valor_unitario: z.number().min(0),
  descuento_porcentaje: z.number().min(0).max(100),
  precio_bloqueado: z.boolean().optional(),
  // Campos de campaña: sólo lectura (no se envían al backend)
  _id: z.string().optional(),
  precio_campana_disponible: z.string().nullable().optional(),
  campana_nombre: z.string().nullable().optional(),
  // Obsequios (valor cobrado 0; el valor de referencia es solo informativo)
  es_obsequio: z.boolean().optional(),
  agendable: z.boolean().optional(),
  valor_referencia: z.number().min(0).optional(),
  tipo_sesion_origen: z.string().nullable().optional(),
  insumo: z.string().nullable().optional(),
  cantidad_insumo: z.number().nullable().optional(),
  // Solo de la UI (no se envían): clave estable de la fila, clave del tratamiento
  // de origen de una sesión clonada y datos del producto para mostrar el stock.
  _clave: z.string().optional(),
  // Forma elegida en la fila de obsequio; sin ella, "sesión clonada sin elegir" y
  // "solo informativo" serían indistinguibles (ambas son libre sin origen).
  _modo: z.enum(['procedimiento', 'tratamiento', 'clon', 'informativo', 'producto']).optional(),
  origen_clave: z.string().nullable().optional(),
  insumo_nombre: z.string().nullable().optional(),
  insumo_unidad: z.string().nullable().optional(),
  insumo_stock: z.string().nullable().optional(),
})

const pagoSchema = z.object({
  fecha: z.string().nullable(),
  tipo: z.string().min(1, 'Selecciona una forma de pago'),
  descripcion: z.string(),
  valor: z.number().min(0),
})

const schema = z.object({
  paciente: z.object({
    id: z.string(), nombre_completo: z.string(),
    numero_documento: z.string(), tipo_documento: z.string(),
    telefono: z.string(), canal_confirmacion: z.string(),
  }).nullable(),
  sede: z.string().nullable(),
  validez_dias: z.number().int().min(1),
  notas: z.string(),
  items: z.array(itemSchema).min(1, 'Agrega al menos un ítem a la cotización.'),
  formas_pago: z.array(pagoSchema),
}).superRefine((data, ctx) => {
  // Reglas de obsequios (van antes del plan de pagos, que puede terminar la validación).
  // Una cotización puede ser solo de obsequios: total 0 y sin plan de pagos.
  data.items.forEach((it, idx) => {
    if (!it.es_obsequio) return
    if (it.tipo === 'insumo') {
      if (!it.insumo) ctx.addIssue({ code: 'custom', message: 'Selecciona el producto', path: ['items', idx, 'insumo'] })
      if (!it.cantidad_insumo || it.cantidad_insumo <= 0) {
        ctx.addIssue({ code: 'custom', message: 'Cantidad inválida', path: ['items', idx, 'cantidad_insumo'] })
      }
    } else if (it.tipo === 'procedimiento') {
      if (!it.procedimiento) ctx.addIssue({ code: 'custom', message: 'Selecciona el procedimiento', path: ['items', idx, 'procedimiento'] })
    } else if (it.tipo === 'tratamiento') {
      if (!it.tratamiento) ctx.addIssue({ code: 'custom', message: 'Selecciona el tratamiento', path: ['items', idx, 'tratamiento'] })
    } else if (it.tipo_sesion_origen) {
      const origen = data.items.find((x) => !x.es_obsequio && x.tipo === 'tratamiento' && x.tratamiento && x._clave && x._clave === it.origen_clave)
      if (!origen) {
        ctx.addIssue({ code: 'custom', message: 'El tratamiento de origen ya no está en la cotización', path: ['items', idx, 'origen_clave'] })
      }
    } else if (it.agendable) {
      ctx.addIssue({ code: 'custom', message: 'Elige una sesión de un tratamiento cotizado', path: ['items', idx, 'origen_clave'] })
    }
  })
  if (data.formas_pago.length === 0) return
  const totalItems = data.items.reduce((acc, i) => acc + (i.valor_unitario || 0) * (i.num_citas || 1) * (1 - (i.descuento_porcentaje || 0) / 100), 0)
  const sumPagos = data.formas_pago.reduce((acc, p) => acc + (p.valor || 0), 0)
  if (Math.abs(sumPagos - totalItems) > 1) {
    ctx.addIssue({
      code: 'custom',
      message: `La suma de las formas de pago (${new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(sumPagos)}) no coincide con el total (${new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(totalItems)})`,
      path: ['formas_pago'],
    })
  }
})

export type FormValues = z.infer<typeof schema>

// ── TratamientoSelector ────────────────────────────────────────────────────────

function TratamientoSelector({
  value, tratamientos, onSelect, sedeId,
}: {
  value: string
  tratamientos: TratamientoCatalogo[]
  onSelect: (t: TratamientoCatalogo) => void
  sedeId?: string | null
}) {
  const selected = tratamientos.find((t) => t.id === value)
  return (
    <BuscadorPopover
      etiqueta={selected?.nombre}
      placeholder="Seleccionar tratamiento…"
      icono={Package2}
      opciones={tratamientos.map((t) => ({
        id: t.id,
        label: t.nombre,
        hint: (() => {
          const precio = precioEnSede(t, t.precio_estimado, sedeId)
          return precio !== null
            ? new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(precio)
            : undefined
        })(),
      }))}
      onSelect={(id) => {
        const t = tratamientos.find((x) => x.id === id)
        if (t) onSelect(t)
      }}
    />
  )
}


// ── ProcedimientoSelector ──────────────────────────────────────────────────────

function ProcedimientoSelector({
  value, procedimientos, onSelect, sedeId,
}: {
  value: string
  procedimientos: Procedimiento[]
  onSelect: (p: Procedimiento) => void
  sedeId?: string | null
}) {
  const selected = procedimientos.find((p) => p.id === value)
  return (
    <BuscadorPopover
      etiqueta={selected?.nombre}
      placeholder="Seleccionar procedimiento…"
      icono={Stethoscope}
      opciones={procedimientos.map((p) => ({
        id: p.id,
        label: p.nombre,
        hint: (() => {
          const precio = precioEnSede(p, precioGeneralProcedimiento(p), sedeId)
          return precio !== null
            ? new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(precio)
            : undefined
        })(),
      }))}
      onSelect={(id) => {
        const p = procedimientos.find((x) => x.id === id)
        if (p) onSelect(p)
      }}
    />
  )
}


/** "Precio de sede Norte": el ítem usa el precio propio de la sede de la cotización. */
function MarcaPrecioSede({ catalogo, sedeId, sedeNombre, valor }: {
  catalogo: { precios_sede?: PrecioSede[] | null } | undefined
  sedeId: string | null | undefined
  sedeNombre: string | undefined
  valor: number | undefined
}) {
  const propio = precioPropioSede(catalogo, sedeId)
  if (propio === null || valor !== propio) return null
  return (
    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-primary">
      <MapPin className="h-3 w-3" />
      Precio de {sedeNombre ?? 'esta sede'}
    </p>
  )
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function calcSubtotal(valor: number, citas: number, desc: number) {
  return valor * citas * (1 - desc / 100)
}

function cop(value: number) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency', currency: 'COP', minimumFractionDigits: 0,
  }).format(value)
}

function fechaVencimiento(dias: number): string {
  const d = new Date()
  d.setDate(d.getDate() + dias)
  return d.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' })
}

function hoy(): string {
  return new Date().toLocaleDateString('en-CA') // YYYY-MM-DD en horario local
}

function getPrecioMinimoItem(
  tipo: string | undefined,
  procedimientoId: string | null | undefined,
  tratamientoId: string | null | undefined,
  precioCampana: string | null | undefined,
  procedimientos: Procedimiento[],
  tratamientos: TratamientoCatalogo[],
  sedeId?: string | null,
): number | null {
  if (tipo === 'libre') return null
  if (precioCampana) return parseFloat(precioCampana)
  if (tipo === 'procedimiento' && procedimientoId) {
    const p = procedimientos.find((x) => x.id === procedimientoId)
    return p ? precioEnSede(p, precioGeneralProcedimiento(p), sedeId) : null
  }
  if (tipo === 'tratamiento' && tratamientoId) {
    const t = tratamientos.find((x) => x.id === tratamientoId)
    return t ? precioEnSede(t, t.precio_estimado, sedeId) : null
  }
  return null
}

/** Misma regla que el backend (_hydrate_from_*): un ítem de catálogo con precio de lista
 * queda con precio fijo salvo que admita 100 % de descuento (precio libre). Sin el permiso
 * cotizaciones.cambiar_precio el backend rechaza cualquier otro valor (PRECIO_BLOQUEADO). */
function precioBloqueadoCatalogo(precioLista: string | null | undefined, descMaxPct: string | null | undefined): boolean {
  if (precioLista == null || precioLista === '') return false
  return parseFloat(descMaxPct ?? '0') < 100
}

/** Tope de descuento del catálogo para un ítem: precio de lista + % máx. */
function getDescMaxItem(
  tipo: string | undefined,
  procedimientoId: string | null | undefined,
  tratamientoId: string | null | undefined,
  procedimientos: Procedimiento[],
  tratamientos: TratamientoCatalogo[],
  sedeId?: string | null,
): { precioLista: number; descMaxPct: number } | null {
  // El descuento máximo es el general y se aplica sobre el precio de la sede.
  if (tipo === 'procedimiento' && procedimientoId) {
    const p = procedimientos.find((x) => x.id === procedimientoId)
    if (p?.precio_base) return { precioLista: precioEnSede(p, p.precio_base, sedeId)!, descMaxPct: parseFloat(p.descuento_maximo_pct ?? '0') }
    return null
  }
  if (tipo === 'tratamiento' && tratamientoId) {
    const t = tratamientos.find((x) => x.id === tratamientoId)
    if (t?.precio_estimado) return { precioLista: precioEnSede(t, t.precio_estimado, sedeId)!, descMaxPct: parseFloat(t.descuento_maximo_pct ?? '0') }
    return null
  }
  return null
}

// ── Props ──────────────────────────────────────────────────────────────────────

/** Primer mensaje legible de una respuesta de error de DRF, también dentro de
 * errores anidados de ítems o formas de pago (`{items: {valor_unitario: "..."}}`). */
function primerMensaje(data: unknown): string | null {
  if (typeof data === 'string') return data
  if (Array.isArray(data)) {
    for (const v of data) {
      const m = primerMensaje(v)
      if (m) return m
    }
    return null
  }
  if (data && typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      if (k === 'code') continue
      const m = primerMensaje(v)
      if (m) return m
    }
  }
  return null
}

/** El backend guardaría el precio si se pide autorización (asesor sin cotizaciones.cambiar_precio). */
function pideAutorizacion(error: unknown): boolean {
  return (error as { response?: { data?: { code?: string } } })?.response?.data?.code === 'PRECIO_REQUIERE_AUTORIZACION'
}

/** Título y detalle del toast al fallar crear/guardar una cotización. */
function errorGuardado(error: unknown): { titulo: string; mensaje: string } {
  const res = (error as { response?: { status?: number; data?: unknown } })?.response
  if (!res) return { titulo: 'No se pudo guardar', mensaje: 'No hay conexión con el servidor. Intenta de nuevo.' }
  if (res.status === 403) {
    return { titulo: 'Sin permiso', mensaje: primerMensaje(res.data) ?? 'Tu rol no tiene permiso para esta acción.' }
  }
  if (res.status >= 500) {
    return { titulo: 'No se pudo guardar', mensaje: 'Error del servidor. Si se repite, avísale a soporte.' }
  }
  return { titulo: 'No se pudo guardar', mensaje: primerMensaje(res.data) ?? 'Revisa los datos e intenta de nuevo.' }
}

interface CotizacionFormProps {
  cotizacion?: Cotizacion | null
  pacienteInicial?: BusquedaPaciente | null
  /** 'venta' cuando se abre desde /ventas/[id] (cotización aceptada). */
  vista?: 'cotizacion' | 'venta'
}

// ── Componente ─────────────────────────────────────────────────────────────────

export function CotizacionForm({ cotizacion, pacienteInicial, vista = 'cotizacion' }: CotizacionFormProps) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const { user } = useAuthStore()
  const puedeCrearPaciente = hasPermission(user, PERM.PACIENTES_CREAR)
  const esNueva = !cotizacion
  const esVistaVenta = vista === 'venta'
  // Una aceptada se muestra como venta (título, regreso a /ventas).
  const esVenta = cotizacion?.estado === 'aceptada'
  const rutaVolver = esVenta ? '/ventas' : '/cotizaciones'
  const canEditPrice = hasPermission(user, PERM.COTIZACIONES_CAMBIAR_PRECIO)
  // Precio bloqueado = el de catálogo (o el de campaña) es un mínimo para quien no tiene
  // cotizaciones.cambiar_precio: puede subirlo, no bajarlo. Mismo criterio que el backend.
  const precioMinimoDe = (item: { tipo?: string; procedimiento?: string | null; tratamiento?: string | null; precio_campana_disponible?: string | null; precio_bloqueado?: boolean }) =>
    item.precio_bloqueado && !canEditPrice
      ? getPrecioMinimoItem(item.tipo, item.procedimiento, item.tratamiento, item.precio_campana_disponible, procedimientos ?? [], tratamientos ?? [], sedeSeleccionada)
      : null
  const tienePermisoGestionar = hasPermission(user, PERM.COTIZACIONES_GESTIONAR)
  // Quien solo ve su actividad comercial puede abrir la cotización de otro
  // profesional (desde el paciente o la cartera), pero no cambiarla: el backend
  // responde 403 (M5-29). Se muestra como de solo lectura.
  const esAjena = !!cotizacion && !!user?.ve_solo_su_actividad_comercial && (cotizacion.profesional ?? null) !== user?.id
  // Una cotización de una sede a la que el usuario no tiene acceso (se ve desde la
  // ficha del paciente) es de solo lectura: el backend responde 403 a todo (CT-11).
  const esDeOtraSede = !!cotizacion?.sede && !isAdminOrSuperAdmin(user) && Array.isArray(user?.sedes)
    && !user.sedes.some((s) => s.id === cotizacion.sede)
  const canGestionar = tienePermisoGestionar && !esAjena && !esDeOtraSede
  // Terminar una venta que el paciente deja a medias: permiso propio, mismas reglas de sede.
  const puedeTerminar = hasPermission(user, PERM.COTIZACIONES_TERMINAR) && !esAjena && !esDeOtraSede
  const terminada = !!cotizacion?.terminada_en
  // Sin cobros.ver el panel decía "Sin cobros registrados" aunque los hubiera.
  const canVerCobros = hasPermission(user, PERM.COBROS_VER)
  const canFirmarConsentimientos = hasPermission(user, 'historia.consentimientos.gestionar')
  // Quien puede gestionar la cotización puede dejar la mini-atención (motivo,
  // seguimiento, fotos) aunque su rol no tenga permisos clínicos generales —
  // el backend acepta lo mismo (cotizaciones.gestionar) para estas notas.
  const puedeDatosClinicos = tienePermisoGestionar || hasPermission(user, 'historia.notas.crear')
  // Sin cotizaciones.gestionar el formulario es de solo lectura (p. ej. recepción,
  // que tiene cotizaciones.ver pero no puede crear/editar). El backend responde 403
  // a create/patch/cambiar_estado, así que aquí evitamos la UI editable + submit fallido.
  const soloLectura = !!(cotizacion && cotizacion.estado !== 'borrador') || !canGestionar
  const [descModal, setDescModal] = useState<{ idx: number; texto: string } | null>(null)
  const [pagoObsModal, setPagoObsModal] = useState<{ idx: number; texto: string } | null>(null)
  const [crearPacienteOpen, setCrearPacienteOpen] = useState(false)
  const [crearPacienteNombre, setCrearPacienteNombre] = useState('')
  const [crearPacienteLoading, setCrearPacienteLoading] = useState(false)
  const [enviarOpen, setEnviarOpen] = useState(false)
  const [descargandoPdf, setDescargandoPdf] = useState(false)
  const pdfRegistradoRef = useRef(false)
  const [cobrosOpen, setCobrosOpen] = useState(false)
  const [terminarOpen, setTerminarOpen] = useState(false)
  const [datosClinicosOpen, setDatosClinicosOpen] = useState(false)
  const [detalleSesiones, setDetalleSesiones] = useState<TratamientoCatalogo | null>(null)

  const { data: tratamientos } = useQuery({
    queryKey: ['tratamientos-activos'],
    queryFn: () => clinicasApi.tratamientos.activos(),
    retry: 1,
    select: (d) => d,
  })

  const { data: procedimientos } = useQuery({
    queryKey: ['procedimientos-activos'],
    queryFn: () => clinicasApi.procedimientos.activos(),
    retry: 1,
    select: (d) => d,
  })

  const { sedes, isAllSedes } = useUserSedes()
  const { formasPago } = useFormasPago()

  const pagosRef = useRef<HTMLDivElement>(null)
  const { register, control, handleSubmit, reset, setValue, getValues, setError, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      paciente: pacienteInicial ?? null,
      sede: user?.sede_id ?? null,
      validez_dias: 30,
      notas: '',
      items: [],
      formas_pago: [],
    },
  })

  const { fields: itemFields, append: addItem, remove: removeItem } = useFieldArray({ control, name: 'items' })
  const { fields: pagoFields, append: addPago, remove: removePago } = useFieldArray({ control, name: 'formas_pago' })


  const items = useWatch({ control, name: 'items' })
  const validez = useWatch({ control, name: 'validez_dias' })
  const sedeSeleccionada = useWatch({ control, name: 'sede' })

  // Toda cotización lleva sede: si el usuario no tiene una propia (o es una
  // cotización antigua sin sede), se propone la primera disponible.
  useEffect(() => {
    if (!soloLectura && !sedeSeleccionada && sedes.length > 0) {
      setValue('sede', sedes[0].id)
    }
  }, [soloLectura, sedeSeleccionada, sedes, setValue])

  // Precios de campaña vigentes para la sede elegida. El backend solo calcula
  // precio_campana_disponible sobre ítems ya guardados, así que aquí lo
  // resolvemos en cliente para que el banner "precio especial" y el mínimo
  // permitido funcionen también al crear/editar en borrador.
  const puedeEditarItems = canGestionar && (esNueva || cotizacion?.estado === 'borrador')
  const { data: preciosCampana } = useQuery({
    queryKey: ['precios-campana', sedeSeleccionada ?? null],
    queryFn: () => cotizacionesApi.preciosCampana(sedeSeleccionada),
    enabled: puedeEditarItems,
    staleTime: 5 * 60_000,
  })

  const campanaDeCatalogo = (
    tipo: TipoItemApi | undefined,
    tratamientoId: string | null | undefined,
    procedimientoId: string | null | undefined,
  ) => {
    if (!preciosCampana) return null
    if (tipo === 'tratamiento' && tratamientoId) return preciosCampana.tratamientos[tratamientoId] ?? null
    if (tipo === 'procedimiento' && procedimientoId) return preciosCampana.procedimientos[procedimientoId] ?? null
    return null
  }

  const subtotalBruto = items.reduce((a, i) => a + (i.valor_unitario || 0) * (i.num_citas || 1), 0)
  const totalDescuentos = items.reduce((a, i) => a + (i.valor_unitario || 0) * (i.num_citas || 1) * ((i.descuento_porcentaje || 0) / 100), 0)
  const total = subtotalBruto - totalDescuentos
  // Requisitos visibles en la card de aceptación (el backend vuelve a validarlos).
  const formasPagoForm = useWatch({ control, name: 'formas_pago' })
  const sumaPagosForm = formasPagoForm.reduce((a, p) => a + (p.valor || 0), 0)
  // Solo obsequios (total 0): no hay nada que cobrar, así que no hace falta plan de pagos.
  const sinCobro = total <= 0
  const pagosCuadran = (formasPagoForm.length > 0 || sinCobro) && Math.abs(sumaPagosForm - total) <= 1
  // El error guarda la suma del momento en que se validó: se muestra con la suma actual
  // (al agregar o borrar filas) y desaparece en cuanto los pagos cuadran.
  const errorPagos = errors.formas_pago?.root?.message ?? (errors.formas_pago as any)?.message
  const mensajeErrorPagos = !errorPagos || pagosCuadran
    ? null
    : formasPagoForm.length === 0
      ? errorPagos
      : `La suma de las formas de pago (${cop(sumaPagosForm)}) no coincide con el total (${cop(total)}).`
  const tieneItems = items.length > 0
  // Valor de lista de lo obsequiado (informativo: nunca entra al total).
  const valorObsequios = items.reduce(
    (a, i) => a + (i.es_obsequio ? (i.valor_referencia || 0) * (i.tipo === 'insumo' ? 1 : (i.num_citas || 1)) : 0),
    0,
  )

  // Valores con los que se cargó el formulario: permite saber si hay cambios sin
  // guardar (setValue no marca isDirty en todos los campos).
  const valoresCargadosRef = useRef<string | null>(null)

  useEffect(() => {
    if (cotizacion) {
      reset({
        paciente: null,
        sede: cotizacion.sede ?? null,
        validez_dias: cotizacion.validez_dias,
        notas: cotizacion.notas,
        items: cotizacion.items.map((i) => ({
          tipo: (i.tipo ?? 'libre') as TipoItemApi,
          tratamiento: i.tratamiento ?? null,
          procedimiento: i.procedimiento ?? null,
          descripcion: i.descripcion,
          num_citas: i.num_citas,
          duracion_estimada: i.duracion_estimada,
          periodicidad: i.periodicidad ?? '',
          cada_dias: i.cada_dias ?? null,
          valor_unitario: parseFloat(i.valor_unitario),
          descuento_porcentaje: parseFloat(i.descuento_porcentaje),
          precio_bloqueado: i.precio_bloqueado ?? false,
          _id:              i.id,
          precio_campana_disponible: i.precio_campana_disponible ?? null,
          campana_nombre:   i.campana_nombre ?? null,
          es_obsequio:      i.es_obsequio ?? false,
          agendable:        i.agendable ?? false,
          valor_referencia: i.valor_referencia ? parseFloat(i.valor_referencia) : 0,
          tipo_sesion_origen: i.tipo_sesion_origen ?? null,
          insumo:           i.insumo ?? null,
          cantidad_insumo:  i.cantidad_insumo ? parseFloat(i.cantidad_insumo) : null,
          // Los ítems se recrean con id nuevo al guardar: el id vigente hace de clave
          // y el origen de una sesión clonada apunta al id de su tratamiento.
          _clave:           i.id,
          origen_clave:     i.item_origen ?? null,
          insumo_nombre:    i.insumo_nombre ?? null,
          insumo_unidad:    i.insumo_unidad ?? null,
          insumo_stock:     i.stock_disponible ?? null,
        })),
        formas_pago: cotizacion.formas_pago.map((p) => ({
          fecha: p.fecha ? p.fecha.slice(0, 10) : null,
          tipo: p.tipo,
          descripcion: p.descripcion,
          valor: parseFloat(p.valor),
        })),
      })
      valoresCargadosRef.current = JSON.stringify(getValues())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cotizacion, reset])

  // Al cargar los precios de campaña (o al cambiar de sede) re-sincroniza los
  // ítems ya agregados: los recién seleccionados los cubre onTratamiento/
  // onProcedimientoChange.
  useEffect(() => {
    if (!preciosCampana) return
    getValues('items').forEach((it, idx) => {
      if (it.es_obsequio) return
      const camp = campanaDeCatalogo(it.tipo, it.tratamiento, it.procedimiento)
      const nuevoPrecio = camp?.precio_campana ?? null
      const nuevoNombre = camp?.campana_nombre ?? null
      if ((it.precio_campana_disponible ?? null) !== nuevoPrecio) {
        setValue(`items.${idx}.precio_campana_disponible`, nuevoPrecio)
        setValue(`items.${idx}.campana_nombre`, nuevoNombre)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preciosCampana])

  // Al cambiar la sede, los ítems de catálogo que seguían con el precio de la
  // sede anterior pasan al de la nueva; los que se cambiaron a mano no se tocan.
  // Solo cuando la persona elige otra sede (no al cargar la cotización).
  const sedeAnteriorRef = useRef<string | null | undefined>(undefined)
  const sedeCambiadaAMano = useRef(false)
  useEffect(() => {
    const anterior = sedeAnteriorRef.current
    sedeAnteriorRef.current = sedeSeleccionada
    const aMano = sedeCambiadaAMano.current
    sedeCambiadaAMano.current = false
    if (!aMano || anterior === undefined || anterior === sedeSeleccionada || !puedeEditarItems) return
    let actualizados = 0
    const conPromoAntes: number[] = []
    getValues('items').forEach((it, idx) => {
      if (it.es_obsequio) return
      const catalogo = it.tipo === 'procedimiento'
        ? procedimientos?.find((p) => p.id === it.procedimiento)
        : it.tipo === 'tratamiento' ? tratamientos?.find((t) => t.id === it.tratamiento) : undefined
      if (!catalogo) return
      const general = it.tipo === 'procedimiento'
        ? precioGeneralProcedimiento(catalogo as Procedimiento)
        : (catalogo as TratamientoCatalogo).precio_estimado
      const antes = precioEnSede(catalogo, general, anterior)
      const ahora = precioEnSede(catalogo, general, sedeSeleccionada)
      if (antes === null || ahora === null) return
      // Con la promoción de la sede anterior aplicada: pasa al precio de la nueva
      // y, si allá también hay promoción, se le aplica (abajo, al consultarla).
      const conPromo = !!it.precio_campana_disponible && it.valor_unitario === parseFloat(it.precio_campana_disponible)
      if (conPromo) {
        conPromoAntes.push(idx)
      } else if (antes === ahora || it.valor_unitario !== antes) {
        return
      }
      setValue(`items.${idx}.valor_unitario`, ahora, { shouldDirty: true })
      actualizados += 1
    })
    if (conPromoAntes.length > 0) {
      queryClient
        .fetchQuery({
          queryKey: ['precios-campana', sedeSeleccionada ?? null],
          queryFn: () => cotizacionesApi.preciosCampana(sedeSeleccionada),
          staleTime: 5 * 60_000,
        })
        .then((precios) => {
          for (const idx of conPromoAntes) {
            const it = getValues(`items.${idx}`)
            const camp = it?.tipo === 'tratamiento' && it.tratamiento
              ? precios.tratamientos[it.tratamiento]
              : it?.tipo === 'procedimiento' && it.procedimiento ? precios.procedimientos[it.procedimiento] : null
            if (camp) setValue(`items.${idx}.valor_unitario`, parseFloat(camp.precio_campana), { shouldDirty: true })
          }
        })
        .catch(() => null)
    }
    if (actualizados > 0) {
      const nombre = sedes.find((x) => x.id === sedeSeleccionada)?.nombre ?? 'la nueva sede'
      toast.success(
        'Precios actualizados',
        `${actualizados === 1 ? 'Un ítem quedó' : `${actualizados} ítems quedaron`} con el precio (o la promoción) de ${nombre}. Los que cambiaste a mano se mantienen.`,
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sedeSeleccionada])

  function onTratamientoChange(idx: number, t: TratamientoCatalogo) {
    setValue(`items.${idx}.tipo`, 'tratamiento')
    setValue(`items.${idx}.tratamiento`, t.id)
    setValue(`items.${idx}.procedimiento`, null)
    const sesionesLabel = t.total_sesiones > 0 ? ` (${t.total_sesiones} sesiones)` : ''
    setValue(`items.${idx}.descripcion`, `${t.nombre}${sesionesLabel}`)
    setValue(`items.${idx}.num_citas`, 1)
    const camp = preciosCampana?.tratamientos[t.id] ?? null
    setValue(`items.${idx}.precio_campana_disponible`, camp?.precio_campana ?? null)
    setValue(`items.${idx}.campana_nombre`, camp?.campana_nombre ?? null)
    const precioT = precioEnSede(t, t.precio_estimado, sedeSeleccionada)
    if (precioT !== null) setValue(`items.${idx}.valor_unitario`, precioT)
    setValue(`items.${idx}.precio_bloqueado`, precioBloqueadoCatalogo(t.precio_estimado, t.descuento_maximo_pct))
  }

  function onProcedimientoChange(idx: number, p: Procedimiento) {
    setValue(`items.${idx}.tipo`, 'procedimiento')
    setValue(`items.${idx}.procedimiento`, p.id)
    setValue(`items.${idx}.tratamiento`, null)
    setValue(`items.${idx}.descripcion`, p.nombre)
    setValue(`items.${idx}.cada_dias`, p.cada_dias ?? null)
    const camp = preciosCampana?.procedimientos[p.id] ?? null
    setValue(`items.${idx}.precio_campana_disponible`, camp?.precio_campana ?? null)
    setValue(`items.${idx}.campana_nombre`, camp?.campana_nombre ?? null)
    const precio = precioEnSede(p, precioGeneralProcedimiento(p), sedeSeleccionada)
    if (precio !== null) setValue(`items.${idx}.valor_unitario`, precio)
    setValue(`items.${idx}.precio_bloqueado`, precioBloqueadoCatalogo(p.precio_base, p.descuento_maximo_pct))
  }

async function handleCrearPaciente(data: CreatePacienteRequest) {
    setCrearPacienteLoading(true)
    try {
      const nuevo = await pacientesApi.create(data)
      setValue('paciente', {
        id: nuevo.id,
        nombre_completo: nuevo.nombre_completo,
        numero_documento: nuevo.numero_documento,
        tipo_documento: nuevo.tipo_documento,
        telefono: nuevo.telefono,
        canal_confirmacion: nuevo.canal_confirmacion,
      })
      setCrearPacienteOpen(false)
    } finally {
      setCrearPacienteLoading(false)
    }
  }

  // Mutations
  const avisarCamposInvalidos = (errs: FieldErrors<FormValues>) => {
    if (errs.paciente) {
      toast.error('Falta el cliente', 'Selecciona un cliente para continuar.')
      return
    }
    const filas = Array.isArray(errs.items) ? errs.items : []
    const i = filas.findIndex(Boolean)
    if (i >= 0) {
      const fila = filas[i] as Record<string, { message?: string } | undefined>
      const detalle = fila.descripcion
        ? 'Elige qué se cotiza en esa fila o escribe su descripción.'
        : 'Revisa los valores de esa fila (cantidad, precio o descuento).'
      toast.error(`Revisa el ítem ${i + 1}`, detalle)
      return
    }
    if (errs.items?.message) {
      toast.error('Faltan ítems', errs.items.message)
      return
    }
    if (errs.validez_dias) {
      toast.error('Revisa la validez', 'Escribe cuántos días es válida la cotización.')
      return
    }
    if (errs.formas_pago) {
      toast.error('Revisa el plan de pagos', 'Cada forma de pago necesita tipo y valor.')
      return
    }
    toast.error('Faltan datos', 'Revisa los campos marcados en rojo.')
  }

  const buildPayload = (values: FormValues) => {
    const payload = {
      paciente: values.paciente?.id ?? cotizacion!.paciente,
      // Sin sede elegida el backend asigna la principal al crear; al editar no se puede quitar.
      ...(values.sede ? { sede: values.sede } : {}),
      validez_dias: values.validez_dias,
      notas: values.notas,
      items: values.items.map((i) => {
        const base = {
          tipo: i.tipo,
          tratamiento: i.tratamiento ?? null,
          procedimiento: i.procedimiento ?? null,
          descripcion: i.descripcion,
          num_citas: i.num_citas,
          duracion_estimada: i.duracion_estimada,
          // El texto del PDF sale del ritmo (solo si hay más de una sesión). Sin
          // ritmo se conserva el texto escrito a mano en cotizaciones antiguas,
          // pero no un "Cada N días" generado antes y ya borrado.
          periodicidad: i.cada_dias && i.num_citas > 1
            ? `Cada ${i.cada_dias} días`
            : /^Cada \d+ días$/.test(i.periodicidad ?? '') ? '' : i.periodicidad,
          cada_dias: i.cada_dias ?? null,
          valor_unitario: i.valor_unitario,
          descuento_porcentaje: i.descuento_porcentaje,
        }
        if (!i.es_obsequio) return base
        // Obsequio: el backend fuerza valor 0; el origen viaja como posición del
        // tratamiento dentro de `items` (los ids cambian en cada guardado).
        const origenIndice = i.origen_clave
          ? values.items.findIndex((x) => !x.es_obsequio && x._clave === i.origen_clave)
          : -1
        return {
          ...base,
          valor_unitario: 0,
          descuento_porcentaje: 0,
          es_obsequio: true,
          agendable: !!i.agendable,
          valor_referencia: i.valor_referencia ?? 0,
          tipo_sesion_origen: i.tipo_sesion_origen ?? null,
          origen_indice: origenIndice >= 0 ? origenIndice : null,
          insumo: i.insumo ?? null,
          cantidad_insumo: i.cantidad_insumo ?? null,
        }
      }),
      formas_pago: values.formas_pago.map((p) => ({ ...p, fecha: p.fecha || null })),
    }
    return payload
  }

  // Valores que esperan el motivo para guardarse pidiendo autorización de precio.
  const [porSolicitar, setPorSolicitar] = useState<FormValues | null>(null)

  const { mutate: crear, isPending: creando } = useMutation({
    mutationFn: (values: FormValues) => cotizacionesApi.create(buildPayload(values)),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      router.replace(`/cotizaciones/${data.id}`)
    },
    onError: (error, values) => {
      if (pideAutorizacion(error)) {
        setPorSolicitar(values)
        return
      }
      const { titulo, mensaje } = errorGuardado(error)
      toast.error(titulo === 'No se pudo guardar' ? 'No se pudo crear la cotización' : titulo, mensaje)
    },
  })

  const { mutate: actualizar, mutateAsync: actualizarAsync, isPending: actualizando } = useMutation({
    mutationFn: (values: FormValues) => cotizacionesApi.patch(cotizacion!.id, buildPayload(values)),
    onSuccess: (data) => {
      queryClient.setQueryData(['cotizacion', cotizacion!.id], data)
      sincronizarAutorizacion(data)
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      toast.success('Cotización guardada')
    },
    onError: (error, values) => {
      if (pideAutorizacion(error)) {
        setPorSolicitar(values)
        return
      }
      const { titulo, mensaje } = errorGuardado(error)
      toast.error(titulo, mensaje)
    },
  })

  // Guarda y pide autorización en el mismo paso (el motivo viaja con el guardado).
  const { mutate: solicitarAutorizacion, isPending: solicitando } = useMutation({
    mutationFn: ({ values, motivo }: { values: FormValues; motivo: string }) => {
      const payload = { ...buildPayload(values), solicitar_autorizacion: motivo }
      return esNueva ? cotizacionesApi.create(payload) : cotizacionesApi.patch(cotizacion!.id, payload)
    },
    onSuccess: (data) => {
      setPorSolicitar(null)
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      queryClient.invalidateQueries({ queryKey: ['autorizaciones-precio'] })
      toast.success('Autorización pedida', 'La cotización quedó guardada. Aquí verás la respuesta apenas decidan.')
      if (esNueva) {
        router.replace(`/cotizaciones/${data.id}`)
        return
      }
      queryClient.setQueryData(['cotizacion', cotizacion!.id], data)
      sincronizarAutorizacion(data)
    },
    onError: (error) => {
      const { titulo, mensaje } = errorGuardado(error)
      toast.error(titulo, mensaje)
    },
  })

  // ── Autorización de precios ──
  // Su propia consulta (no la de la cotización, que reiniciaría el formulario):
  // cada 10 s mientras espera, para que la decisión aparezca sola.
  const autorizacionKey = ['cotizacion-autorizacion', cotizacion?.id]
  const { data: estadoAutorizacion } = useQuery({
    queryKey: autorizacionKey,
    queryFn: () => cotizacionesApi.autorizacionPrecio(cotizacion!.id),
    enabled: cotizacion?.estado === 'borrador',
    initialData: cotizacion
      ? { precio_por_autorizar: !!cotizacion.precio_por_autorizar, solicitud: cotizacion.autorizacion_precio ?? null }
      : undefined,
    refetchInterval: (q) => (q.state.data?.solicitud?.estado === 'pendiente' ? 10_000 : false),
  })
  function sincronizarAutorizacion(data: Cotizacion) {
    queryClient.setQueryData<EstadoAutorizacionCotizacion>(['cotizacion-autorizacion', data.id], {
      precio_por_autorizar: !!data.precio_por_autorizar,
      solicitud: data.autorizacion_precio ?? null,
    })
  }
  const solicitudPrecio = estadoAutorizacion?.solicitud ?? null
  const porAutorizar = cotizacion?.estado === 'borrador' && !!estadoAutorizacion?.precio_por_autorizar
  const motivoBloqueo = porAutorizar
    ? solicitudPrecio?.estado === 'rechazada'
      ? 'No se autorizó el precio: corrígelo o pide autorización de nuevo.'
      : 'Esperando la autorización del precio.'
    : undefined

  // Aviso cuando llega la decisión (la que tome otro; la propia ya avisa al decidir).
  const estadoSolicitudPrevio = useRef<string | undefined>(undefined)
  useEffect(() => {
    const actual = solicitudPrecio?.estado
    const previo = estadoSolicitudPrevio.current
    estadoSolicitudPrevio.current = actual
    if (previo !== 'pendiente' || !actual || actual === 'pendiente' || !solicitudPrecio) return
    queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
    if (solicitudPrecio.resuelta_por === user?.id) return
    if (actual === 'autorizada') {
      toast.success('¡Precio autorizado!', `${solicitudPrecio.resuelta_por_nombre ?? 'Quien autoriza'} lo aprobó. Ya puedes enviar la cotización.`)
    } else if (actual === 'rechazada') {
      toast.error('No se autorizó el precio', solicitudPrecio.comentario || 'Revisa el aviso en la cotización.')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solicitudPrecio?.estado])

  /** Cómo está el precio de un ítem frente a la regla: libre, por autorizar, esperando o autorizado. */
  function coberturaPrecio(item: FormValues['items'][number], efectivo: number): 'pendiente' | 'autorizado' | null {
    if (!solicitudPrecio || (solicitudPrecio.estado !== 'pendiente' && solicitudPrecio.estado !== 'autorizada')) return null
    const clave = item.tipo === 'tratamiento' ? `t:${item.tratamiento}` : `p:${item.procedimiento}`
    const cubre = solicitudPrecio.items.some((e) => e.clave === clave && efectivo >= Number(e.precio_efectivo) - 1)
    if (!cubre) return null
    return solicitudPrecio.estado === 'pendiente' ? 'pendiente' : 'autorizado'
  }

  /** Ítems bajo lo permitido, para mostrar en el diálogo (el backend hace el cálculo oficial). */
  function itemsPorAutorizar(values: FormValues): ItemPorAutorizar[] {
    return values.items.flatMap((item) => {
      if (item.es_obsequio) return []
      const valor = item.valor_unitario || 0
      const efectivo = valor * (1 - (item.descuento_porcentaje || 0) / 100)
      const info = getDescMaxItem(item.tipo, item.procedimiento, item.tratamiento, procedimientos ?? [], tratamientos ?? [], values.sede)
      const piso = info ? info.precioLista * (1 - info.descMaxPct / 100) : null
      if (piso !== null && efectivo < piso - 1) return [{ descripcion: item.descripcion, minimo: piso, pedido: efectivo }]
      const min = precioMinimoDe(item)
      if (min !== null && valor < min) return [{ descripcion: item.descripcion, minimo: min, pedido: valor }]
      return []
    })
  }

  /** Rechazada: deja cada ítem en lo máximo que se puede cotizar sin autorización y guarda. */
  function volverAlPrecioPermitido() {
    getValues('items').forEach((item, idx) => {
      if (item.es_obsequio) return
      let valor = item.valor_unitario || 0
      const min = precioMinimoDe(item)
      if (min !== null && valor < min) {
        valor = min
        setValue(`items.${idx}.valor_unitario`, min, { shouldDirty: true })
      }
      const info = getDescMaxItem(item.tipo, item.procedimiento, item.tratamiento, procedimientos ?? [], tratamientos ?? [], sedeSeleccionada)
      if (!info || valor <= 0) return
      const piso = info.precioLista * (1 - info.descMaxPct / 100)
      const desc = item.descuento_porcentaje || 0
      const campanaExacta = !!item.precio_campana_disponible && desc === 0 && valor === parseFloat(item.precio_campana_disponible)
      if (!campanaExacta && valor * (1 - desc / 100) < piso - 1) {
        // El descuento más alto que deja el precio en el mínimo (redondeado hacia abajo).
        const maximo = Math.max(0, Math.floor((1 - piso / valor) * 10000) / 100)
        setValue(`items.${idx}.descuento_porcentaje`, Math.min(desc, maximo), { shouldDirty: true })
      }
    })
    actualizar(getValues())
  }

  const [compromisoPagoId, setCompromisoPagoId] = useState<string | null>(null)
  const [recuperandoCompromiso, setRecuperandoCompromiso] = useState(false)
  const [consentimientosWizardOpen, setConsentimientosWizardOpen] = useState(false)
  const [firmaProfesionalOpen, setFirmaProfesionalOpen] = useState(false)

  const {
    data: consentimientosRequeridos, isError: errorConsentimientos, refetch: recargarConsentimientos,
  } = useQuery({
    queryKey: [CONSENTIMIENTOS_COTIZACION_KEY, cotizacion?.id],
    queryFn: () => cotizacionesApi.consentimientos(cotizacion!.id),
    enabled: cotizacion?.estado === 'aceptada',
  })
  const hayConsentimientos = cotizacion?.estado === 'aceptada' && (consentimientosRequeridos?.length ?? 0) > 0
  const mostrarCompromiso = Boolean(cotizacion?.compromiso_pago) && (cotizacion?.estado === 'aceptada' || cotizacion?.estado === 'borrador')

  // Link de firma enviado por WhatsApp y modal cerrado: el webhook de Documenso
  // acepta la cotización en el backend. Aquí solo se consulta el compromiso (no
  // la cotización, que reiniciaría el formulario) para refrescar al firmarse.
  const compromisoEnEspera = cotizacion?.compromiso_pago?.estado === 'pendiente' && Boolean(cotizacion.compromiso_pago.link_enviado_en)
    ? cotizacion.compromiso_pago.id
    : null
  const { data: compromisoVigilado } = useQuery({
    queryKey: ['compromiso-vigilado', compromisoEnEspera],
    queryFn: () => consentimientosApi.get(compromisoEnEspera!),
    enabled: Boolean(compromisoEnEspera) && !compromisoPagoId,
    refetchInterval: 15000,
  })
  // Si la firma ya se vio en el modal (que avisa por su cuenta), no repetir el aviso.
  const firmaVistaEnModalRef = useRef(false)
  useEffect(() => {
    if (compromisoVigilado?.estado !== 'firmado' || !cotizacion) return
    const id = cotizacion.id
    // El aviso sale del estado real tras la firma: la aceptación automática se
    // frena si hay precio por autorizar o el plan no cuadra, y antes decía
    // "quedó aceptada" igual (CT-01).
    queryClient.fetchQuery({ queryKey: ['cotizacion', id], queryFn: () => cotizacionesApi.get(id), staleTime: 0 })
      .then((actual) => {
        if (firmaVistaEnModalRef.current) return
        toast.success(
          'El paciente firmó',
          actual.estado === 'aceptada'
            ? 'La cotización quedó aceptada.'
            : actual.precio_por_autorizar
              ? 'Falta que autoricen el precio para registrar la venta.'
              : 'El documento de aceptación quedó firmado.',
        )
      })
      .catch(() => queryClient.invalidateQueries({ queryKey: ['cotizacion', id] }))
    queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
    queryClient.invalidateQueries({ queryKey: ['ventas'] })
    queryClient.invalidateQueries({ queryKey: ['seguimiento'] })
    queryClient.invalidateQueries({ queryKey: ['cotizaciones-aceptadas'] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compromisoVigilado?.estado])

  // Compromiso de pago firmado sin PDF cacheado (el webhook de Documenso no llegó):
  // reconcilia contra Documenso, recupera el PDF y lo abre.
  async function verCompromisoFirmado(cpId: string) {
    setRecuperandoCompromiso(true)
    try {
      const actualizado = await consentimientosApi.verificarFirmaDocumenso(cpId)
      if (cotizacion) {
        queryClient.setQueryData<Cotizacion>(['cotizacion', cotizacion.id], (prev) =>
          prev ? { ...prev, compromiso_pago: { ...prev.compromiso_pago, ...actualizado } } : prev,
        )
      }
      if (actualizado.pdf_url) {
        window.open(actualizado.pdf_url, '_blank', 'noopener,noreferrer')
      } else {
        toast.error('Documento no disponible', 'El PDF firmado aún no está listo en Documenso. Inténtalo de nuevo en unos segundos.')
      }
    } catch {
      toast.error('No se pudo obtener el documento', 'Vuelve a intentarlo en un momento.')
    } finally {
      setRecuperandoCompromiso(false)
    }
  }

  const [descartarOpen, setDescartarOpen] = useState(false)
  // Fecha de vencimiento cuando el backend pide confirmar la aceptación de una vencida.
  const [vencidaAlAceptar, setVencidaAlAceptar] = useState<string | null>(null)
  // Condiciones de compra promocional: quien cotizó firma con la firma de su
  // perfil. Si no la tiene, se le pide aquí y se reintenta la aceptación.
  const [firmaVendedorPara, setFirmaVendedorPara] = useState<{ confirmar_vencida?: boolean } | null>(null)

  const { mutate: cambiarEstadoMut, isPending: cambiando } = useMutation({
    mutationFn: ({ estado, extra }: {
      estado: EstadoCotizacion
      extra?: { motivo_descarte?: MotivoDescarte; nota_descarte?: string; confirmar_vencida?: boolean; cerrar_oportunidad?: boolean }
    }) => cotizacionesApi.cambiarEstado(cotizacion!.id, estado, extra),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      queryClient.invalidateQueries({ queryKey: ['ventas'] })
      queryClient.invalidateQueries({ queryKey: ['seguimiento'] })
      // Nueva cita y la cartera leen la venta recién aceptada (CT-13).
      queryClient.invalidateQueries({ queryKey: ['cotizaciones-aceptadas'] })
      queryClient.invalidateQueries({ queryKey: ['cartera'] })
      queryClient.setQueryData(['cotizacion', cotizacion!.id], data)
      setDescartarOpen(false)
      setVencidaAlAceptar(null)
      if (data.compromiso_pago?.estado === 'pendiente' && data.compromiso_pago.id) {
        setCompromisoPagoId(data.compromiso_pago.id)
      } else if (data.estado === 'aceptada' && canFirmarConsentimientos && (data.consentimientos_pendientes?.length ?? 0) > 0) {
        queryClient.setQueryData([CONSENTIMIENTOS_PENDIENTES_KEY, data.id], data.consentimientos_pendientes)
        setConsentimientosWizardOpen(true)
      } else if (data.estado === 'aceptada' && !esVistaVenta) {
        // Aceptada = venta: se sigue en su pantalla. Con el asistente de
        // consentimientos abierto se queda aquí (la misma vista, sin perderlo).
        toast.success('¡Venta registrada!', 'La cotización quedó aceptada.')
        router.replace(`/ventas/${data.id}`)
        return
      }
      router.refresh()
    },
    onError: (err: any, variables) => {
      const data = err?.response?.data
      if (data?.code === 'COTIZACION_VENCIDA') {
        setVencidaAlAceptar(data.fecha_vencimiento ?? cotizacion?.fecha_vencimiento ?? '')
        return
      }
      if (data?.code === 'FIRMA_VENDEDOR_REQUERIDA') {
        setVencidaAlAceptar(null)
        setFirmaVendedorPara({ confirmar_vencida: variables.extra?.confirmar_vencida })
        return
      }
      toast.error('No se pudo cambiar el estado', data?.error ?? data?.detail ?? 'Vuelve a intentarlo en un momento.')
    },
  })
  const cambiarEstado = (estado: EstadoCotizacion, extra?: { confirmar_vencida?: boolean }) =>
    cambiarEstadoMut({ estado, extra })

  const { mutate: renovar, isPending: renovando } = useMutation({
    mutationFn: () => cotizacionesApi.renovar(cotizacion!.id),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      queryClient.setQueryData<Cotizacion>(['cotizacion', cotizacion!.id], (prev) => (prev ? { ...prev, ...data } : data))
      setVencidaAlAceptar(null)
      toast.success('Vigencia renovada', `Ahora vence el ${formatFechaLocal(data.fecha_vencimiento)}.`)
      router.refresh()
    },
    onError: (err: any) => {
      const data = err?.response?.data
      toast.error('No se pudo renovar', data?.error ?? data?.detail ?? 'Vuelve a intentarlo en un momento.')
    },
  })

  // Solo borrador o descartada: no tienen cartera ni citas (eso nace al aceptar).
  const puedeEliminar = !!cotizacion && canGestionar && (cotizacion.estado === 'borrador' || cotizacion.estado === 'descartada')
  const [confirmarEliminar, setConfirmarEliminar] = useState(false)
  const { mutate: eliminar, isPending: eliminando } = useMutation({
    mutationFn: () => cotizacionesApi.delete(cotizacion!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
      queryClient.removeQueries({ queryKey: ['cotizacion', cotizacion!.id] })
      toast.success('Cotización eliminada')
      router.push('/cotizaciones')
    },
    onError: (err: any) => {
      const data = err?.response?.data
      setConfirmarEliminar(false)
      toast.error('No se pudo eliminar', data?.error ?? data?.detail ?? 'Vuelve a intentarlo en un momento.')
    },
  })

  function aplicarPrecioCampana({ idx, precio }: { idx: number; itemId?: string; precio: number }) {
    setValue(`items.${idx}.valor_unitario`, precio, { shouldDirty: true })
    toast.success('Precio de promoción aplicado', 'Guarda la cotización para confirmar el cambio.')
  }
  const aplicandoCampana = false

  async function handleAceptar() {
    const values = getValues()
    const { formas_pago, items } = values
    if (porAutorizar) {
      toast.error('Falta la autorización del precio', motivoBloqueo)
      return
    }
    // Un precio bajo lo permitido lo detecta el guardado: abre el diálogo para pedir autorización.

    const totalItems = items.reduce((acc, i) => acc + (i.valor_unitario || 0) * (i.num_citas || 1) * (1 - (i.descuento_porcentaje || 0) / 100), 0)
    const sumPagos = formas_pago.reduce((acc, p) => acc + (p.valor || 0), 0)

    // Solo obsequios (total 0): se acepta sin plan de pagos.
    if ((formas_pago.length === 0 && totalItems > 0) || Math.abs(sumPagos - totalItems) > 1) {
      const msg = formas_pago.length === 0
        ? 'Debes registrar al menos una forma de pago antes de aprobar.'
        : `La suma de formas de pago (${cop(sumPagos)}) no coincide con el total (${cop(totalItems)}).`
      setError('formas_pago', { type: 'manual', message: msg })
      pagosRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }

    try {
      await actualizarAsync(values)
    } catch {
      return
    }
    cambiarEstado('aceptada')
  }

  async function descargarPdf() {
    // Un clic a la vez: antes cada clic descargaba y registraba otro envío (M5-21).
    if (!cotizacion || descargandoPdf) return
    setDescargandoPdf(true)
    try {
      await descargarYRegistrarPdf(cotizacion)
    } finally {
      setDescargandoPdf(false)
    }
  }

  async function descargarYRegistrarPdf(cotizacion: Cotizacion) {
    // El PDF sale de lo guardado: si hay cambios en pantalla, se guardan antes
    // para que el paciente reciba lo mismo que se ve (y no se pierdan al recargar).
    const enBorrador = cotizacion.estado === 'borrador'
    if (enBorrador && puedeEditarItems && JSON.stringify(getValues()) !== valoresCargadosRef.current) {
      try {
        await actualizarAsync(getValues())
      } catch {
        return
      }
    }
    let blob: Blob
    try {
      blob = await cotizacionesApi.descargarPdf(cotizacion.id)
    } catch (err) {
      // Antes un fallo no mostraba nada (M5-21).
      toast.error('No se pudo descargar el PDF', mensajeDeError(err))
      return
    }
    const url = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), {
      href: url,
      download: `cotizacion-${cotizacion.id.slice(0, 8)}.pdf`,
    }).click()
    URL.revokeObjectURL(url)
    // Descargar el PDF de una propuesta cuenta como enviarla: se suele compartir
    // por el WhatsApp de la clínica. Queda en el historial de envíos y marca la
    // cotización como enviada. Sin bloquear la descarga si el registro falla.
    // Solo propuestas abiertas y vigentes (el backend rechaza las demás, M5-17),
    // y una vez por visita: volver a descargar no es otro envío (M5-21).
    if (cotizacion.estado_comercial === 'borrador' && canGestionar && !pdfRegistradoRef.current) {
      pdfRegistradoRef.current = true
      cotizacionesApi.registrarEnvioPdf(cotizacion.id)
        .then(() => {
          if (!cotizacion.enviada_en) toast.success('PDF descargado', 'La cotización quedó marcada como enviada.')
          queryClient.invalidateQueries({ queryKey: ['cotizacion', cotizacion.id] })
          queryClient.invalidateQueries({ queryKey: ['cotizacion-envios', cotizacion.id] })
          queryClient.invalidateQueries({ queryKey: ['cotizaciones'] })
          queryClient.invalidateQueries({ queryKey: ['seguimiento'] })
        })
        .catch(() => { pdfRegistradoRef.current = false })
    }
  }

  const guardando = creando || actualizando

  // Tarjeta de "Aceptación y compromiso de pago": se calcula una sola vez para
  // no duplicar su JSX entre el layout de cotización aceptada (comparte fila
  // con Seguimiento de sesiones) y el de borrador (compromiso pendiente, sola).
  // Qué documento pedirá aceptar el borrador (para avisarlo antes de pulsar).
  const requisitos = cotizacion?.requisitos_aceptacion ?? null

  const compromisoCard = mostrarCompromiso && cotizacion?.compromiso_pago && (() => {
    const cp = cotizacion.compromiso_pago!
    const enBorrador = cotizacion.estado === 'borrador'
    const linkEnviado = cp.estado === 'pendiente' && Boolean(cp.link_enviado_en)
    const label = cp.estado === 'firmado' ? 'Firmado' : cp.estado === 'revocado' ? 'Revocado' : linkEnviado ? 'Link enviado' : 'Pendiente'
    const tone = cp.estado === 'firmado'
      ? { badge: 'bg-green-50 text-green-700 ring-green-200/60', dot: 'bg-green-500' }
      : cp.estado === 'revocado'
        ? { badge: 'bg-gray-100 text-gray-500 ring-gray-200/60', dot: 'bg-gray-400' }
        : linkEnviado
          ? { badge: 'bg-sky-50 text-sky-700 ring-sky-200/60', dot: 'bg-sky-500' }
          : { badge: 'bg-amber-50 text-amber-700 ring-amber-200/60', dot: 'bg-amber-500' }
    return (
      <div className="bg-white rounded-xl border p-4 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileSignature className="h-4 w-4 text-primary shrink-0" />
            <p className="text-sm font-medium">{cp.titulo_documento ?? 'Aceptación y compromiso de pago'}</p>
          </div>
          <span className={cn('inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium ring-1 shrink-0', tone.badge)}>
            <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
            {label}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 pl-6">
            <p className="text-xs text-muted-foreground">
              {cp.estado === 'firmado'
                ? `Firmado${cp.firmado_en ? ' · ' + formatDateTime(cp.firmado_en) : ''}`
                : cp.estado === 'revocado'
                  ? 'Revocado'
                  : enBorrador
                    ? 'Firma pendiente — al firmarlo, la cotización pasa a venta automáticamente'
                    : 'Pendiente de firma'}
            </p>
            {linkEnviado && (
              <p className="text-xs text-sky-700 flex items-center gap-1 mt-0.5">
                <MessageCircle className="h-3 w-3 shrink-0" />
                Link enviado por WhatsApp{cp.link_enviado_a ? ` al ${cp.link_enviado_a}` : ''} · {formatDateTime(cp.link_enviado_en!)} — esperando la firma
              </p>
            )}
            {cp.estado === 'pendiente' && cp.firma_desactualizada_en && (
              <p className="text-xs text-amber-700 flex items-center gap-1 mt-0.5">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>
                  Firmó una versión anterior · {formatDateTime(cp.firma_desactualizada_en)} — envíale el link nuevo
                  {cp.firma_desactualizada_pdf_url && (
                    <>
                      {' · '}
                      <a
                        href={cp.firma_desactualizada_pdf_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 hover:text-amber-900"
                      >
                        ver lo que firmó
                      </a>
                    </>
                  )}
                </span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {cp.pdf_url ? (
              <Button variant="outline" size="sm" asChild>
                <a href={cp.pdf_url} target="_blank" rel="noopener noreferrer">
                  <FileText className="h-3.5 w-3.5 mr-1.5" />
                  Ver PDF
                </a>
              </Button>
            ) : cp.estado === 'firmado' ? (
              <Button variant="outline" size="sm" disabled={recuperandoCompromiso} onClick={() => verCompromisoFirmado(cp.id)}>
                {recuperandoCompromiso
                  ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  : <FileText className="h-3.5 w-3.5 mr-1.5" />}
                Ver documento firmado
              </Button>
            ) : cp.estado === 'pendiente' && canGestionar ? (
              <Button variant="outline" size="sm" onClick={() => setCompromisoPagoId(cp.id)}>
                <FileSignature className="h-3.5 w-3.5 mr-1.5" />
                {linkEnviado ? 'Firmar o reenviar' : 'Firmar'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    )
  })()

  // Crear una cotización requiere cotizaciones.gestionar. Sin ese permiso no
  // mostramos el formulario vacío (terminaría en un 403 silencioso al enviar).
  if (esNueva && !canGestionar) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="sticky top-0 z-20 bg-white border-b shadow-sm">
          <div className="max-w-5xl mx-auto px-4 h-14 flex items-center gap-3">
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" asChild>
              <Link href="/cotizaciones"><ArrowLeft className="h-4 w-4" /></Link>
            </Button>
            <p className="text-sm font-semibold">Nueva cotización</p>
          </div>
        </div>
        <div className="max-w-5xl mx-auto px-4 py-16">
          <div className="mx-auto max-w-md rounded-xl border bg-white p-8 text-center space-y-3">
            <Lock className="h-8 w-8 text-muted-foreground/40 mx-auto" />
            <p className="text-sm font-medium">No tienes permiso para crear cotizaciones</p>
            <p className="text-xs text-muted-foreground">
              Tu rol puede consultar cotizaciones existentes, pero no crearlas ni editarlas.
            </p>
            <Button variant="outline" size="sm" asChild>
              <Link href="/cotizaciones">Volver a cotizaciones</Link>
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* ── Topbar ─────────────────────────────────────────────────────────── */}
      <div className="sticky top-0 z-20 bg-white border-b shadow-sm">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" asChild>
              <Link href={rutaVolver}><ArrowLeft className="h-4 w-4" /></Link>
            </Button>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">
                {esNueva
                  ? 'Nueva cotización'
                  : `${esVenta ? 'Venta' : 'Cotización'} · ${cotizacion?.paciente_nombre}`}
              </p>
              {cotizacion && (
                <p className="text-xs text-muted-foreground">
                  {esVenta && cotizacion.aceptada_en
                    ? `Vendida el ${new Date(cotizacion.aceptada_en).toLocaleDateString('es-CO')} · cotizada el ${new Date(cotizacion.created_at).toLocaleDateString('es-CO')}`
                    : cotizacion.estado === 'borrador' && cotizacion.fecha_vencimiento
                      ? `Creada el ${new Date(cotizacion.created_at).toLocaleDateString('es-CO')} · ${cotizacion.estado_comercial === 'vencida' ? 'venció' : 'vence'} el ${formatFechaLocal(cotizacion.fecha_vencimiento)}`
                      : `Creada el ${new Date(cotizacion.created_at).toLocaleDateString('es-CO')}`}
                </p>
              )}
            </div>
            {cotizacion && !esVenta && <CotizacionEstadoBadge estado={cotizacion.estado_comercial ?? cotizacion.estado} />}
            {cotizacion && esVenta && !terminada && (
              <span className="hidden sm:inline-flex shrink-0 items-center rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-inset ring-green-200/60">
                Venta en firme
              </span>
            )}
            {cotizacion && esVenta && terminada && (
              <span className="hidden sm:inline-flex shrink-0 items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600 ring-1 ring-inset ring-gray-500/15">
                Terminada
              </span>
            )}
            {cotizacion?.estado === 'borrador' && <CotizacionEnviadaChip enviadaEn={cotizacion.enviada_en} />}
            {cotizacion?.es_migracion && (
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                Datos previos
              </span>
            )}
          </div>

          {/* Acciones topbar */}
          <div className="flex items-center gap-2 shrink-0">
            {cotizacion && (
              <Button
                variant="outline"
                size="sm"
                onClick={descargarPdf}
                disabled={descargandoPdf || porAutorizar}
                title={motivoBloqueo}
              >
                {descargandoPdf
                  ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  : <Download className="h-3.5 w-3.5 mr-1.5" />}
                PDF
              </Button>
            )}
            {cotizacion?.estado === 'aceptada' && puedeDatosClinicos && (
              <Button variant="outline" size="sm" onClick={() => setDatosClinicosOpen(true)}>
                <ClipboardList className="h-3.5 w-3.5 mr-1.5" />
                Datos clínicos
              </Button>
            )}
            {cotizacion?.estado === 'aceptada' && canVerCobros && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCobrosOpen(true)}
              >
                <Receipt className="h-3.5 w-3.5 mr-1.5" />
                Cobros
              </Button>
            )}
            {cotizacion?.estado === 'aceptada' && !terminada && puedeTerminar && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground hover:bg-red-50 hover:text-red-700"
                onClick={() => setTerminarOpen(true)}
              >
                Terminar venta
              </Button>
            )}
            {cotizacion?.estado_comercial === 'vencida' && canGestionar && (
              <Button
                size="sm"
                variant="outline"
                className="text-amber-700 border-amber-200 hover:bg-amber-50"
                disabled={renovando}
                onClick={() => renovar()}
                title={`Venció el ${formatFechaLocal(cotizacion.fecha_vencimiento)}: vuelve a contar ${cotizacion.validez_dias} días desde hoy`}
              >
                {renovando ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Clock className="h-3.5 w-3.5 mr-1.5" />}
                Renovar vigencia
              </Button>
            )}
            {/* Solo propuestas abiertas y vigentes: enviar una descartada reactivaba el
                seguimiento, y una vencida se renueva antes (M5-17, igual que el backend). */}
            {cotizacion && canGestionar && cotizacion.estado_comercial === 'borrador' && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEnviarOpen(true)}
                disabled={porAutorizar}
                title={motivoBloqueo}
              >
                <Send className="h-3.5 w-3.5 mr-1.5" />
                Enviar
              </Button>
            )}
            {puedeEliminar && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground hover:bg-red-50 hover:text-red-700"
                disabled={eliminando || cambiando}
                onClick={() => setConfirmarEliminar(true)}
                aria-label="Eliminar cotización"
                title="Eliminar cotización"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
            {cotizacion?.estado === 'borrador' && canGestionar && (
              <Button
                size="sm"
                variant="outline"
                className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                disabled={cambiando}
                onClick={() => setDescartarOpen(true)}
              >
                Descartar
              </Button>
            )}
            {!soloLectura && (
              <Button
                size="sm"
                disabled={guardando || solicitando}
                onClick={handleSubmit((v) => {
                  if (esNueva && !v.paciente) {
                    setError('paciente', { type: 'required', message: 'Selecciona un cliente para continuar' })
                    return
                  }
                  // Un precio bajo lo permitido no se bloquea aquí: el backend
                  // responde PRECIO_REQUIERE_AUTORIZACION y se ofrece pedirla.
                  esNueva ? crear(v) : actualizar(v)
                }, avisarCamposInvalidos)}
              >
                {guardando
                  ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  : <Save className="h-3.5 w-3.5 mr-1.5" />}
                {esNueva ? 'Crear cotización' : 'Guardar borrador'}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      <div className="max-w-6xl mx-auto px-4 py-6 space-y-4">

        {cotizacion && terminada && <VentaTerminadaBanner cotizacion={cotizacion} puedeGestionar={puedeTerminar} />}

        {esDeOtraSede && tienePermisoGestionar && (
          <p className="rounded-lg border bg-muted/50 px-4 py-2.5 text-sm text-muted-foreground">
            Esta cotización es de {cotizacion?.sede_nombre ? <span className="font-medium text-foreground">{cotizacion.sede_nombre}</span> : 'otra sede'}:
            puedes verla, pero la gestiona esa sede.
          </p>
        )}

        {/* ── Autorización de precio (pendiente, rechazada o recién autorizada) ── */}
        {cotizacion?.estado === 'borrador' && (
          <AutorizacionPrecioBanner
            estado={estadoAutorizacion}
            // Autoriza en sus sedes (el backend aplica el mismo alcance).
            puedeDecidir={canEditPrice && (isAllSedes || sedes.some((s) => s.id === cotizacion.sede))}
            puedeEditar={canGestionar}
            corrigiendo={actualizando || solicitando}
            onVolverAlPermitido={volverAlPrecioPermitido}
            onPedirDeNuevo={() => setPorSolicitar(getValues())}
          />
        )}

        {/* ── Aceptación del cliente (solo borrador ya creado) ─────────────── */}
        {cotizacion?.estado === 'borrador' && canGestionar && (
          <div className="bg-white rounded-xl border border-green-200 p-5 flex flex-col md:flex-row md:items-center gap-4">
            <div className="flex-1 min-w-0 space-y-2">
              <p className="text-sm font-semibold text-foreground">Cuando el cliente acepte, regístralo aquí</p>
              <p className="text-xs text-muted-foreground">
                Pulsa <span className="font-medium text-foreground">Registrar aceptación</span> y la cotización pasa a
                ser una <span className="font-medium text-foreground">venta en firme</span>: aparece en Ventas, se crea la
                cartera con las cuotas y se habilita agendar las sesiones. Después ya no se puede editar.
              </p>
              <ul className="space-y-1 text-xs">
                <li className={cn('flex items-center gap-1.5', tieneItems ? 'text-green-700' : 'text-muted-foreground')}>
                  {tieneItems ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
                  Al menos un ítem cotizado
                </li>
                <li className={cn('flex items-center gap-1.5', pagosCuadran ? 'text-green-700' : 'text-muted-foreground')}>
                  {pagosCuadran ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
                  {pagosCuadran
                    ? sinCobro && formasPagoForm.length === 0
                      ? 'Sin cobro: todo es obsequio'
                      : 'Las formas de pago suman el total'
                    : formasPagoForm.length === 0
                      ? 'Falta registrar las formas de pago'
                      : `Las formas de pago (${cop(sumaPagosForm)}) no suman el total (${cop(total)})`}
                </li>
                {porAutorizar && (
                  <li className="flex items-center gap-1.5 text-amber-700">
                    <Clock className="h-3.5 w-3.5" />
                    {solicitudPrecio?.estado === 'rechazada'
                      ? 'No se autorizó el precio: corrígelo o pide autorización de nuevo'
                      : 'Falta que autoricen el precio'}
                  </li>
                )}
                {cotizacion.compromiso_pago?.estado === 'pendiente' ? (
                  <li className="flex items-center gap-1.5 text-amber-700">
                    <Clock className="h-3.5 w-3.5" />
                    Falta la firma del documento de aceptación: pasa a venta cuando el cliente firme
                  </li>
                ) : requisitos && (
                  <>
                    <li className="flex items-center gap-1.5 text-muted-foreground">
                      <FileSignature className="h-3.5 w-3.5 shrink-0" />
                      Al registrarla, el paciente firma el {requisitos.titulo.toLowerCase()}: pasa a venta cuando firme
                    </li>
                    {requisitos.incluye_promocional && requisitos.vendedor_nombre && (
                      requisitos.vendedor_tiene_firma ? (
                        <li className="flex items-center gap-1.5 text-green-700">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          {requisitos.vendedor_es_usted
                            ? 'Tu firma de asesor ya está guardada'
                            : `La firma de ${requisitos.vendedor_nombre} ya está guardada`}
                        </li>
                      ) : (
                        <li className="flex items-center gap-1.5 text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {requisitos.vendedor_es_usted
                            ? 'Falta tu firma de asesor: te la pedimos al registrar la aceptación'
                            : `${requisitos.vendedor_nombre} hizo la cotización y no tiene su firma guardada: debe cargarla en su perfil`}
                        </li>
                      )
                    )}
                  </>
                )}
              </ul>
            </div>
            <Button
              className="bg-green-600 hover:bg-green-700 shrink-0"
              disabled={cambiando || actualizando || porAutorizar}
              onClick={handleAceptar}
              title={motivoBloqueo}
            >
              {cambiando
                ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                : <CheckCircle2 className="h-4 w-4 mr-1.5" />}
              Registrar aceptación
            </Button>
          </div>
        )}

        {/* ── Fila 1: Cliente + Sede/Detalles ──────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Cliente */}
          <div className="bg-white rounded-xl border p-5 space-y-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Cliente</p>
            {esNueva ? (
              <Controller
                control={control}
                name="paciente"
                render={({ field }) => (
                  <PacienteSearchInput
                    selected={field.value as BusquedaPaciente | null}
                    onSelect={field.onChange}
                    onClear={() => field.onChange(null)}
                    placeholder="Buscar cliente por nombre o documento..."
                    // Crear la ficha aquí mismo solo con permiso de crear pacientes.
                    onCreateNew={puedeCrearPaciente ? (nombre) => {
                      setCrearPacienteNombre(nombre ?? '')
                      setCrearPacienteOpen(true)
                    } : undefined}
                  />
                )}
              />
            ) : (
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-rose-100 text-rose-600 font-semibold flex items-center justify-center text-sm shrink-0">
                  {cotizacion?.paciente_nombre.split(' ').slice(0, 2).map((n) => n[0]).join('').toUpperCase()}
                </div>
                <div>
                  <p className="font-semibold text-sm">{cotizacion?.paciente_nombre}</p>
                  {cotizacion?.profesional_nombre && (
                    <p className="text-xs text-muted-foreground">Profesional: {cotizacion.profesional_nombre}</p>
                  )}
                </div>
              </div>
            )}
            {errors.paciente && (
              <p className="text-xs text-destructive">Selecciona un cliente para continuar</p>
            )}
          </div>

          {/* Meta cotización */}
          <div className="bg-white rounded-xl border p-5 space-y-3">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Detalles</p>
            <div className="space-y-2">
              {/* Con una sola sede se asigna sola; con varias es obligatorio elegir. */}
              {sedes.length > 1 && (
                <div className="flex items-center justify-between gap-3">
                  <Label className="text-sm text-muted-foreground shrink-0">Sede</Label>
                  <Controller
                    control={control}
                    name="sede"
                    render={({ field }) => (
                      <Select
                        value={field.value ?? undefined}
                        onValueChange={(v) => { sedeCambiadaAMano.current = true; field.onChange(v) }}
                        disabled={soloLectura}
                      >
                        <SelectTrigger className="h-8 text-sm w-auto min-w-[11rem] max-w-[65%] gap-2">
                          <SelectValue placeholder="Elige una sede" />
                        </SelectTrigger>
                        <SelectContent>
                          {sedes.map((s) => (
                            <SelectItem key={s.id} value={s.id}>{s.nombre}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
              )}
              <div className="flex items-center justify-between">
                <Label className="text-sm text-muted-foreground">Validez</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    className="w-20 h-8 text-sm text-right"
                    disabled={soloLectura}
                    {...register('validez_dias', { valueAsNumber: true })}
                  />
                  <span className="text-sm text-muted-foreground">días</span>
                </div>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Vence el</span>
                <span className="font-medium">
                  {cotizacion?.fecha_vencimiento
                    ? formatFechaLocal(cotizacion.fecha_vencimiento, { day: '2-digit', month: 'long', year: 'numeric' })
                    : fechaVencimiento(validez || 30)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* ── Fila 2: Seguimiento de sesiones + (Avance de cartera, Compromiso, Consentimientos) ── */}
        {cotizacion?.estado === 'aceptada' && (
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 md:items-stretch">
            <SesionesCotizacionPanel cotizacionId={cotizacion.id} pacienteId={cotizacion.paciente} sedeId={cotizacion.sede} />
            {/* Misma columna/ancho para las tres: Avance de cartera siempre está
               (cotización aceptada), Compromiso y Consentimientos son opcionales.
               La columna toma la altura de Seguimiento de sesiones y Avance de
               cartera + Compromiso se la reparten mitad y mitad (contenido centrado). */}
            <div className="flex flex-col gap-4">
              <div className="flex-1 [&>*]:h-full [&>*]:flex [&>*]:flex-col [&>*]:justify-center">
                <CarteraAvanceCotizacionPanel cotizacion={cotizacion} />
              </div>
              {compromisoCard && (
                <div className="flex-1 [&>*]:h-full">
                  {compromisoCard}
                </div>
              )}
              {/* Antes un error ocultaba el panel sin aviso (CT-12). */}
              {cotizacion?.estado === 'aceptada' && errorConsentimientos && !consentimientosRequeridos && (
                <div className="bg-white rounded-xl border p-4 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">No se pudieron cargar los consentimientos de esta venta.</p>
                  <Button variant="outline" size="sm" onClick={() => recargarConsentimientos()}>Reintentar</Button>
                </div>
              )}
              {hayConsentimientos && consentimientosRequeridos && (
                <ConsentimientosCotizacionPanel
                  consentimientos={consentimientosRequeridos}
                  canFirmar={canFirmarConsentimientos}
                  onFirmar={() => setConsentimientosWizardOpen(true)}
                  canFirmarProfesional={!!user?.es_profesional}
                  onFirmarProfesional={() => setFirmaProfesionalOpen(true)}
                />
              )}
            </div>
          </div>
        )}

        {/* ── Compromiso de pago pendiente en borrador (aún no aceptada) ──── */}
        {cotizacion?.estado !== 'aceptada' && compromisoCard}

        {/* ── Ítems de cotización (3 secciones) ──────────────────────────── */}
        <div className="bg-white rounded-xl border overflow-hidden">

          {/* Columnas compartidas para tratamientos y procedimientos */}
          {/* grid: [selector_2fr][desc_3fr][citas_60px][precio_120px][desc%_70px][period_130px][subtotal_100px][del_36px] */}

          {(['tratamiento', 'procedimiento', 'libre'] as TipoItemCotizacion[]).map((seccion) => {
            const SECCION_CONFIG = {
              tratamiento:   { label: 'Tratamientos',      icon: Package2,     selectorLabel: 'Tratamiento',   placeholder: '' },
              procedimiento: { label: 'Procedimientos',    icon: Stethoscope,  selectorLabel: 'Procedimiento', placeholder: '' },
              libre:         { label: 'Ítems adicionales', icon: FileText,     selectorLabel: null,            placeholder: 'Descripción…' },
            }
            // Columnas y encabezados por sección
            const GRID: Record<TipoItemCotizacion, string> = {
              tratamiento:   'md:grid-cols-[minmax(0,1fr)_90px_160px_70px_110px_36px]',
              procedimiento: 'md:grid-cols-[2fr_60px_120px_70px_130px_100px_36px]',
              libre:         'md:grid-cols-[1fr_60px_120px_70px_130px_100px_36px]',
            }
            const HEADERS: Record<TipoItemCotizacion, React.ReactNode> = {
              tratamiento: (
                <>
                  <span>Tratamiento</span>
                  <span className="text-center">Sesiones</span>
                  <span className="text-right">Precio</span>
                  <span className="text-right">Desc %</span>
                  <span className="text-right">Subtotal</span>
                  <span />
                </>
              ),
              procedimiento: (
                <>
                  <span>Procedimiento</span>
                  <span className="text-center">Citas</span>
                  <span className="text-right">Precio unit.</span>
                  <span className="text-right">Desc %</span>
                  <span className="text-center" title="Días entre sesiones para este paciente">Cada</span>
                  <span className="text-right">Subtotal</span>
                  <span />
                </>
              ),
              libre: (
                <>
                  <span>Descripción</span>
                  <span className="text-center">Citas</span>
                  <span className="text-right">Precio unit.</span>
                  <span className="text-right">Desc %</span>
                  <span className="text-center" title="Días entre sesiones para este paciente">Cada</span>
                  <span className="text-right">Subtotal</span>
                  <span />
                </>
              ),
            }
            const cfg = SECCION_CONFIG[seccion]
            const Icon = cfg.icon
            const filas = itemFields
              .map((f, i) => ({ field: f, idx: i }))
              .filter(({ idx }) => !items[idx]?.es_obsequio && (items[idx]?.tipo ?? 'libre') === seccion)

            return (
              <div key={seccion} className="border-b last:border-b-0">
                {/* Header de sección */}
                <div className="px-5 py-3 bg-gray-50 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{cfg.label}</p>
                  </div>
                  {!soloLectura && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-primary"
                      onClick={() => addItem({
                        tipo: seccion,
                        tratamiento: null,
                        procedimiento: null,
                        descripcion: '',
                        num_citas: 1,
                        duracion_estimada: '',
                        periodicidad: '',
                        valor_unitario: 0,
                        descuento_porcentaje: 0,
                        precio_bloqueado: false,
                        _id:              undefined,
                        _clave:           nuevaClave(),
                        precio_campana_disponible: null,
                        campana_nombre:   null,
                      })}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Agregar
                    </Button>
                  )}
                </div>

                {/* Header de columnas */}
                {filas.length > 0 && (
                  <div className={`hidden md:grid gap-x-3 px-5 py-2 border-b text-xs font-medium text-muted-foreground ${GRID[seccion]}`}>
                    {HEADERS[seccion]}
                  </div>
                )}

                {/* Filas de esta sección */}
                <div className="divide-y">
                  {filas.length === 0 && (
                    <p className="px-5 py-3 text-xs text-muted-foreground italic">
                      {soloLectura ? 'Sin ítems.' : `Sin ${cfg.label.toLowerCase()} — usa el botón Agregar.`}
                    </p>
                  )}
                  {filas.map(({ field, idx }) => {
                    const val = items[idx]?.valor_unitario ?? 0
                    const citas = items[idx]?.num_citas ?? 1
                    const desc = items[idx]?.descuento_porcentaje ?? 0
                    const sub = calcSubtotal(val, citas, desc)

                    const itemPrecioLocked = items[idx]?.precio_bloqueado ?? false
                    const isLocked = itemPrecioLocked && !canEditPrice

                    const precioCampana = items[idx]?.precio_campana_disponible
                    const precioMinimo = soloLectura || !items[idx] ? null : precioMinimoDe(items[idx])
                    const bajoPrecioMin = !soloLectura && precioMinimo !== null && val < precioMinimo

                    // Tope de descuento del catálogo: el precio efectivo por unidad
                    // no puede bajar de precioLista * (1 - descMaxPct/100).
                    const descMaxInfo = soloLectura || canEditPrice ? null : getDescMaxItem(
                      items[idx]?.tipo, items[idx]?.procedimiento, items[idx]?.tratamiento,
                      procedimientos ?? [], tratamientos ?? [], sedeSeleccionada,
                    )
                    const precioEfectivo = val * (1 - desc / 100)
                    const pisoDescuento = descMaxInfo ? descMaxInfo.precioLista * (1 - descMaxInfo.descMaxPct / 100) : null
                    const precioCampanaExacto = !!precioCampana && desc === 0 && val === parseFloat(precioCampana)
                    const descExcedido = pisoDescuento !== null && !precioCampanaExacto && precioEfectivo < pisoDescuento - 1
                    // Bajo lo permitido no es un error: se guarda pidiendo autorización.
                    const cobertura = (bajoPrecioMin || descExcedido) && items[idx] ? coberturaPrecio(items[idx], precioEfectivo) : null
                    const avisoPrecio = cobertura === 'autorizado'
                      ? { texto: 'Autorizado', clase: 'text-green-700' }
                      : cobertura === 'pendiente'
                        ? { texto: 'Esperando autorización', clase: 'text-amber-700' }
                        : { texto: 'Requiere autorización', clase: 'text-amber-700' }
                    const bordePrecio = cobertura === 'autorizado' ? null : 'border-amber-400 focus-visible:ring-amber-400'

                    const campanaDisponible = !!precioCampana && !soloLectura
                    const campanaAplicada = !!precioCampana &&
                      parseFloat(precioCampana) === (items[idx]?.valor_unitario ?? -1)

                    const campaignBanner = campanaDisponible && !campanaAplicada && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs mt-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Zap className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          <span className="text-amber-800 font-medium truncate">
                            Promoción {items[idx]?.campana_nombre && `"${items[idx].campana_nombre}"`} —&nbsp;
                            precio especial: {cop(parseFloat(precioCampana))}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={aplicandoCampana}
                          onClick={() => aplicarPrecioCampana({
                            idx,
                            itemId: items[idx]?._id,
                            precio: parseFloat(precioCampana),
                          })}
                          className="shrink-0 text-amber-700 font-semibold hover:underline whitespace-nowrap"
                        >
                          Aplicar
                        </button>
                      </div>
                    )

                    const precioField = (label: string) => (
                      <div>
                        <p className="text-xs text-muted-foreground md:hidden mb-1">{label}</p>
                        <Controller
                          control={control}
                          name={`items.${idx}.valor_unitario`}
                          render={({ field: f }) => {
                            const inputEl = (
                              <div className="relative">
                                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none select-none">$</span>
                                <Input
                                  inputMode="numeric"
                                  className={cn(
                                    'h-8 text-sm text-right pl-6',
                                    itemPrecioLocked && 'pr-7',
                                    bajoPrecioMin && bordePrecio,
                                  )}
                                  disabled={soloLectura}
                                  value={f.value ? new Intl.NumberFormat('es-CO').format(f.value) : ''}
                                  onChange={(e) => { const raw = e.target.value.replace(/\D/g, ''); f.onChange(raw ? Number(raw) : 0) }}
                                  placeholder="0"
                                />
                                {itemPrecioLocked && (
                                  <Lock className={cn(
                                    'absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 pointer-events-none',
                                    isLocked ? 'text-amber-500' : 'text-muted-foreground/40'
                                  )} />
                                )}
                              </div>
                            )
                            const withTooltip = (content: string) => (
                              <TooltipProvider delayDuration={300}>
                                <Tooltip>
                                  <TooltipTrigger asChild>{inputEl}</TooltipTrigger>
                                  <TooltipContent side="top">{content}</TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )
                            return (
                              <div>
                                {bajoPrecioMin
                                  ? withTooltip(`Mínimo sin autorización: ${cop(precioMinimo!)}. ${cobertura ? avisoPrecio.texto : 'Al guardar podrás pedir que lo autoricen.'}`)
                                  : isLocked
                                  ? withTooltip(`Precio de catálogo: puedes subirlo, no bajarlo${precioMinimo !== null ? ` de ${cop(precioMinimo)}` : ''}`)
                                  : itemPrecioLocked
                                  ? withTooltip('Precio de catálogo')
                                  : inputEl
                                }
                                {bajoPrecioMin && (
                                  <p className={cn('text-[10px] mt-0.5 text-right', avisoPrecio.clase)}>
                                    {avisoPrecio.texto} · mín {cop(precioMinimo!)}
                                  </p>
                                )}
                              </div>
                            )
                          }}
                        />
                      </div>
                    )

                    const descField = (
                      <div>
                        <p className="text-xs text-muted-foreground md:hidden mb-1">Desc %</p>
                        <Input
                          type="number" min={0} max={descMaxInfo ? descMaxInfo.descMaxPct : 100}
                          className={cn(
                            'h-8 text-sm text-right',
                            descExcedido && bordePrecio,
                          )}
                          disabled={soloLectura}
                          {...register(`items.${idx}.descuento_porcentaje`, { valueAsNumber: true })}
                        />
                        {descExcedido && (
                          <p className={cn('text-[10px] mt-0.5 text-right', avisoPrecio.clase)}>
                            {descMaxInfo && descMaxInfo.descMaxPct > 0
                              ? `Máx ${descMaxInfo.descMaxPct}% · ${avisoPrecio.texto.toLowerCase()}`
                              : `Sin descuento · ${avisoPrecio.texto.toLowerCase()}`}
                          </p>
                        )}
                      </div>
                    )

                    const subtotalField = (
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground md:hidden mb-1">Subtotal</p>
                        <span className="text-sm font-semibold tabular-nums">{cop(sub)}</span>
                        {campanaAplicada && (
                          <div className="flex items-center justify-end gap-1 mt-0.5">
                            <Zap className="h-3 w-3 text-amber-500" />
                            <span className="text-[10px] text-amber-600 font-medium">Promoción aplicada</span>
                          </div>
                        )}
                      </div>
                    )

                    const deleteBtn = (
                      <div className="flex justify-end">
                        {!soloLectura && itemFields.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground/50 hover:text-destructive hover:bg-destructive/5 transition-colors"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )

                    return (
                      <div
                        key={field.id}
                        className={`px-5 py-3 grid grid-cols-1 gap-3 items-center ${GRID[seccion]}`}
                      >
                        {/* ── TRATAMIENTO ── selector | precio | desc% | subtotal | del */}
                        {seccion === 'tratamiento' && <>
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Tratamiento</p>
                            {!soloLectura ? (
                              <TratamientoSelector
                                value={items[idx]?.tratamiento ?? ''}
                                tratamientos={tratamientos ?? []}
                                onSelect={(t) => onTratamientoChange(idx, t)}
                                sedeId={sedeSeleccionada}
                              />
                            ) : (
                              <span className="text-xs">{items[idx]?.descripcion ?? '—'}</span>
                            )}
                            <MarcaPrecioSede
                              catalogo={tratamientos?.find((x) => x.id === items[idx]?.tratamiento)}
                              sedeId={sedeSeleccionada}
                              sedeNombre={sedes.find((x) => x.id === sedeSeleccionada)?.nombre}
                              valor={items[idx]?.valor_unitario}
                            />
                          </div>
                          <div className="text-center">
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Sesiones</p>
                            {(() => {
                              const t = tratamientos?.find((x) => x.id === items[idx]?.tratamiento)
                              if (!t) return <span className="text-sm">—</span>
                              return (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="text-sm tabular-nums">{t.total_sesiones}</span>
                                  <button
                                    type="button"
                                    onClick={() => setDetalleSesiones(t)}
                                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                                    aria-label={`Ver las sesiones de ${t.nombre}`}
                                    title="Ver detalle de sesiones"
                                  >
                                    <Eye className="h-3.5 w-3.5" />
                                  </button>
                                </span>
                              )
                            })()}
                          </div>
                          {precioField('Precio')}
                          {descField}
                          {subtotalField}
                          {deleteBtn}
                          {campaignBanner && <div className="col-span-full -mt-1">{campaignBanner}</div>}
                        </>}

                        {/* ── PROCEDIMIENTO ── selector | citas | precio | desc% | periodicidad | subtotal | del */}
                        {seccion === 'procedimiento' && <>
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Procedimiento</p>
                            {!soloLectura ? (
                              <ProcedimientoSelector
                                value={items[idx]?.procedimiento ?? ''}
                                procedimientos={procedimientos ?? []}
                                onSelect={(p) => onProcedimientoChange(idx, p)}
                                sedeId={sedeSeleccionada}
                              />
                            ) : (
                              <span className="text-xs">{items[idx]?.descripcion ?? '—'}</span>
                            )}
                            <MarcaPrecioSede
                              catalogo={procedimientos?.find((x) => x.id === items[idx]?.procedimiento)}
                              sedeId={sedeSeleccionada}
                              sedeNombre={sedes.find((x) => x.id === sedeSeleccionada)?.nombre}
                              valor={items[idx]?.valor_unitario}
                            />
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Citas</p>
                            <Input type="number" min={1} className="h-8 text-sm text-center" disabled={soloLectura}
                              {...register(`items.${idx}.num_citas`, { valueAsNumber: true })} />
                          </div>
                          {precioField('Precio unit.')}
                          {descField}
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Repetir cada</p>
                            <Controller control={control} name={`items.${idx}.cada_dias`} render={({ field }) => (
                              <div className="relative">
                                <Input inputMode="numeric" className="h-8 text-sm text-center pr-8" placeholder="—" disabled={soloLectura}
                                  title="Días entre sesiones para este paciente. Sirve para avisar cuándo ya debió agendar."
                                  value={field.value ?? ''}
                                  onChange={(e) => { const raw = e.target.value.replace(/\D/g, '').slice(0, 3); field.onChange(raw ? Math.min(730, Number(raw)) || null : null) }} />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">días</span>
                              </div>
                            )} />
                          </div>
                          {subtotalField}
                          {deleteBtn}
                          {campaignBanner && <div className="col-span-full -mt-1">{campaignBanner}</div>}
                        </>}

                        {/* ── LIBRE ── descripción | citas | precio | desc% | periodicidad | subtotal | del */}
                        {seccion === 'libre' && <>
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Descripción</p>
                            <div className="relative group">
                              <Input
                                className="h-8 text-sm pr-7"
                                placeholder="Descripción…"
                                disabled={soloLectura}
                                {...register(`items.${idx}.descripcion`)}
                              />
                              {!soloLectura && (
                                <button
                                  type="button"
                                  title="Ampliar"
                                  onClick={() => setDescModal({ idx, texto: items[idx]?.descripcion ?? '' })}
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 h-5 w-5 flex items-center justify-center rounded text-muted-foreground/25 hover:text-muted-foreground/60 hover:bg-muted/60 transition-all"
                                >
                                  <Maximize2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            {errors.items?.[idx]?.descripcion && (
                              <p className="text-[10px] text-destructive mt-0.5">Requerido</p>
                            )}
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Citas</p>
                            <Input type="number" min={1} className="h-8 text-sm text-center" disabled={soloLectura}
                              {...register(`items.${idx}.num_citas`, { valueAsNumber: true })} />
                          </div>
                          {precioField('Precio unit.')}
                          {descField}
                          <div>
                            <p className="text-xs text-muted-foreground md:hidden mb-1">Repetir cada</p>
                            <Controller control={control} name={`items.${idx}.cada_dias`} render={({ field }) => (
                              <div className="relative">
                                <Input inputMode="numeric" className="h-8 text-sm text-center pr-8" placeholder="—" disabled={soloLectura}
                                  title="Días entre sesiones para este paciente. Sirve para avisar cuándo ya debió agendar."
                                  value={field.value ?? ''}
                                  onChange={(e) => { const raw = e.target.value.replace(/\D/g, '').slice(0, 3); field.onChange(raw ? Math.min(730, Number(raw)) || null : null) }} />
                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground pointer-events-none">días</span>
                              </div>
                            )} />
                          </div>
                          {subtotalField}
                          {deleteBtn}
                        </>}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}

          {/* Obsequios: no suman al total; el valor de referencia es solo informativo.
             En lectura (cotización guardada) también vive aquí la entrega de productos. */}
          <ObsequiosCotizacionSection
            control={control}
            register={register}
            setValue={setValue}
            itemFields={itemFields}
            items={items}
            errors={errors}
            soloLectura={soloLectura}
            procedimientos={procedimientos ?? []}
            tratamientos={tratamientos ?? []}
            sedeId={sedeSeleccionada ?? null}
            onAdd={(item) => addItem(item)}
            onRemove={(idx) => removeItem(idx)}
            cotizacion={cotizacion}
          />

          {(errors.items?.root?.message || (errors.items as any)?.message) && (
            <p className="px-5 py-2 text-xs text-destructive border-t">
              {errors.items?.root?.message ?? (errors.items as any)?.message}
            </p>
          )}

          {/* Totales */}
          <div className="px-5 py-4 bg-gray-50 border-t">
            <div className="flex justify-end">
              <div className="w-60 space-y-1.5">
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{cop(subtotalBruto)}</span>
                </div>
                {totalDescuentos > 0 && (
                  <div className="flex justify-between text-sm text-green-600">
                    <span>Descuentos</span>
                    <span className="tabular-nums">−{cop(totalDescuentos)}</span>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-1.5 border-t mt-1.5">
                  <span className="text-sm font-semibold">Total</span>
                  <span className="text-2xl font-bold tabular-nums">{cop(total)}</span>
                </div>
                {valorObsequios > 0 && (
                  <p className="text-xs text-amber-700 text-right pt-1">
                    Incluye obsequios por {cop(valorObsequios)} sin costo
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── Fila final: Formas de pago (60%) + Notas (40%) ──────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-[3fr_2fr] gap-4 items-start">
        <div ref={pagosRef} className="bg-white rounded-xl border p-5 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Formas de pago</p>
            {!soloLectura && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-primary"
                // La nueva fila trae lo que falta por cubrir, no el total completo.
                onClick={() => addPago({
                  fecha: hoy(), tipo: formasPago[0]?.id ?? '', descripcion: '',
                  valor: Math.max(0, Math.round(total - sumaPagosForm)),
                })}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Agregar
              </Button>
            )}
          </div>

          {mensajeErrorPagos && (
            <p className="text-xs text-destructive -mt-1">{mensajeErrorPagos}</p>
          )}

          {pagoFields.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">Sin formas de pago especificadas</p>
          ) : (
            <div>
              {/* Encabezado columnas */}
              <div className="hidden md:grid grid-cols-[120px_130px_1fr_160px_32px] gap-2 mb-1.5 px-1 text-xs font-medium text-muted-foreground">
                <span>Fecha</span>
                <span>Forma</span>
                <span>Observaciones</span>
                <span className="text-right">Valor</span>
                <span />
              </div>

              <div className="space-y-2">
                {pagoFields.map((field, idx) => (
                  <div key={field.id} className="grid grid-cols-1 md:grid-cols-[120px_130px_1fr_160px_32px] gap-2 items-center">
                    {/* Fecha */}
                    <div>
                      <p className="text-xs text-muted-foreground md:hidden mb-1">Fecha</p>
                      <Input
                        type="date"
                        className="h-8 text-xs"
                        disabled={soloLectura}
                        {...register(`formas_pago.${idx}.fecha`)}
                      />
                    </div>

                    {/* Forma */}
                    <div>
                      <p className="text-xs text-muted-foreground md:hidden mb-1">Forma</p>
                      <Controller
                        control={control}
                        name={`formas_pago.${idx}.tipo`}
                        render={({ field: f }) => (
                          <Select value={f.value} onValueChange={f.onChange} disabled={soloLectura}>
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {formasPago.map((forma) => (
                                <SelectItem key={forma.id} value={forma.id}>{forma.nombre}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>

                    {/* Observaciones: abre un modal porque no cabe mucho texto en el input */}
                    <div>
                      <p className="text-xs text-muted-foreground md:hidden mb-1">Observaciones</p>
                      <Controller
                        control={control}
                        name={`formas_pago.${idx}.descripcion`}
                        render={({ field: f }) => (
                          <button
                            type="button"
                            disabled={soloLectura}
                            onClick={() => setPagoObsModal({ idx, texto: f.value ?? '' })}
                            className={cn(
                              'flex h-8 w-full items-center rounded-md border border-input bg-transparent px-2.5 text-xs text-left transition-colors',
                              soloLectura ? 'opacity-60' : 'hover:border-primary/50 cursor-pointer',
                            )}
                          >
                            <span className={cn('truncate', !f.value && 'text-muted-foreground')}>
                              {f.value || 'Agregar observación…'}
                            </span>
                          </button>
                        )}
                      />
                    </div>

                    {/* Valor formateado */}
                    <div>
                      <p className="text-xs text-muted-foreground md:hidden mb-1">Valor</p>
                      <Controller
                        control={control}
                        name={`formas_pago.${idx}.valor`}
                        render={({ field: f }) => (
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none select-none">$</span>
                            <Input
                              inputMode="numeric"
                              className="h-8 text-xs text-right pl-6"
                              disabled={soloLectura}
                              value={f.value ? new Intl.NumberFormat('es-CO').format(f.value) : ''}
                              onChange={(e) => {
                                const raw = e.target.value.replace(/\D/g, '')
                                f.onChange(raw ? Number(raw) : 0)
                              }}
                              placeholder="0"
                            />
                          </div>
                        )}
                      />
                    </div>

                    {/* Eliminar */}
                    <div className="flex justify-end md:justify-center">
                      {!soloLectura && (
                        <button
                          type="button"
                          onClick={() => removePago(idx)}
                          className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground/50 hover:text-destructive hover:bg-destructive/5 transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ── Notas ──────────────────────────────────────────────────────── */}
        <div className="bg-white rounded-xl border p-5 space-y-2">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Notas</p>
          <Textarea
            rows={3}
            placeholder="Condiciones especiales, vigencia de precios, términos de la propuesta…"
            disabled={soloLectura}
            className="resize-none text-sm"
            {...register('notas')}
          />
        </div>
        </div>

        {/* ── Historial de envíos ────────────────────────────────────────── */}
        {cotizacion && (
          <HistorialEnvios
            cotizacionId={cotizacion.id}
            initialEnvios={cotizacion.envios}
          />
        )}

        <div className="pb-8" />
      </div>

      {/* ── Modal datos clínicos (mini-atención sin cita) ─────────────────── */}
      {cotizacion && (
        <DatosClinicosCotizacionModal
          cotizacionId={cotizacion.id}
          pacienteId={cotizacion.paciente}
          open={datosClinicosOpen}
          onOpenChange={setDatosClinicosOpen}
        />
      )}

      {cotizacion?.estado === 'borrador' && canGestionar && (
        <>
          <DescartarCotizacionDialog
            open={descartarOpen}
            onOpenChange={setDescartarOpen}
            pacienteNombre={cotizacion.paciente_nombre}
            conSeguimiento={!!cotizacion.oportunidad}
            otrasAbiertas={cotizacion.oportunidad_otras_abiertas ?? 0}
            loading={cambiando}
            onConfirm={(extra) => cambiarEstadoMut({ estado: 'descartada', extra })}
          />
          <CotizacionVencidaDialog
            fechaVencimiento={vencidaAlAceptar}
            onOpenChange={(v) => { if (!v) setVencidaAlAceptar(null) }}
            loading={cambiando}
            onAceptarIgual={() => cambiarEstado('aceptada', { confirmar_vencida: true })}
          />
          <Dialog open={firmaVendedorPara !== null} onOpenChange={(v) => { if (!v) setFirmaVendedorPara(null) }}>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>Tu firma para las condiciones de compra promocional</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                La clínica pide que quien hace la venta firme las condiciones de compra promocional.
                Dibújala una vez: queda guardada en tu perfil y se usa en tus próximas ventas.
              </p>
              <CapturaFirmaProfesional
                onGuardada={() => {
                  const extra = firmaVendedorPara ?? {}
                  setFirmaVendedorPara(null)
                  cambiarEstado('aceptada', extra.confirmar_vencida ? { confirmar_vencida: true } : undefined)
                }}
              />
            </DialogContent>
          </Dialog>
        </>
      )}

      {puedeEliminar && (
        <ConfirmDialog
          open={confirmarEliminar}
          onOpenChange={(o) => { if (!eliminando) setConfirmarEliminar(o) }}
          title="Eliminar cotización"
          description={
            cotizacion?.estado === 'borrador'
              ? `Se eliminará la cotización de ${cotizacion?.paciente_nombre}. Si tiene un compromiso de pago pendiente de firma, se anula. No se puede deshacer.`
              : `Se eliminará la cotización descartada de ${cotizacion?.paciente_nombre}. No se puede deshacer.`
          }
          confirmLabel="Eliminar"
          variant="destructive"
          loading={eliminando}
          onConfirm={() => eliminar()}
        />
      )}

      {/* ── Modal detalle de sesiones de un tratamiento (informativo) ─── */}
      <DetalleSesionesTratamientoModal tratamiento={detalleSesiones} onClose={() => setDetalleSesiones(null)} />

      {/* ── Modal cobros ───────────────────────────────────────────────── */}
      {cotizacion?.estado === 'aceptada' && (
        <CobrosCotizacionModal
          cotizacionId={cotizacion.id}
          open={cobrosOpen}
          onClose={() => setCobrosOpen(false)}
        />
      )}

      {/* ── Terminar venta (el paciente la deja a medias) ─────────────── */}
      {cotizacion?.estado === 'aceptada' && puedeTerminar && !terminada && (
        <TerminarVentaDialog cotizacion={cotizacion} open={terminarOpen} onOpenChange={setTerminarOpen} />
      )}

      {/* ── Modal enviar cotización ────────────────────────────────────── */}
      {cotizacion && (
        <EnviarCotizacionModal
          open={enviarOpen}
          onClose={() => setEnviarOpen(false)}
          cotizacionId={cotizacion.id}
          pacienteTelefono={cotizacion.paciente_telefono}
          pacienteEmail={cotizacion.paciente_email}
        />
      )}

{/* ── Wizard firma de consentimientos de la cotización ───────────── */}
      {cotizacion?.estado === 'aceptada' && (
        <FirmarConsentimientosCotizacionWizard
          open={consentimientosWizardOpen}
          onOpenChange={setConsentimientosWizardOpen}
          cotizacionId={cotizacion.id}
          pacienteId={cotizacion.paciente}
          pacienteNombre={cotizacion.paciente_nombre}
        />
      )}

      {cotizacion && (
        <FirmaProfesionalModal
          citaId={null}
          cotizacionId={firmaProfesionalOpen ? cotizacion.id : null}
          pacienteNombre={cotizacion.paciente_nombre}
          // También al cerrar: si la firma falló a medias, algunos documentos sí quedaron firmados.
          onClose={() => {
            setFirmaProfesionalOpen(false)
            queryClient.invalidateQueries({ queryKey: [CONSENTIMIENTOS_COTIZACION_KEY, cotizacion.id] })
          }}
          onFirmado={() => {
            setFirmaProfesionalOpen(false)
            queryClient.invalidateQueries({ queryKey: [CONSENTIMIENTOS_COTIZACION_KEY, cotizacion.id] })
          }}
        />
      )}

{/* ── Modal firma compromiso de pago (Documenso) ────────────────── */}
      <Dialog
        open={Boolean(compromisoPagoId)}
        onOpenChange={(v) => {
          if (v) return
          setCompromisoPagoId(null)
          // Refresca la tarjeta: si se envió el link, debe verse "Link enviado".
          if (cotizacion) queryClient.invalidateQueries({ queryKey: ['cotizacion', cotizacion.id] })
        }}
      >
        {/* Con una tableta de firma el lápiz apunta a toda la pantalla: tocar fuera no debe cerrar. */}
        <DialogContent
          className="max-w-4xl w-[95vw]"
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSignature className="h-4.5 w-4.5 text-primary" />
              {cotizacion?.compromiso_pago?.titulo_documento ?? 'Aceptación y compromiso de pago'}
            </DialogTitle>
          </DialogHeader>
          {compromisoPagoId && (
            <CompromisoPagoFirmaContent
              consentimientoId={compromisoPagoId}
              documentoLabel={cotizacion?.compromiso_pago?.titulo_documento ?? undefined}
              onFirmado={() => {
                firmaVistaEnModalRef.current = true
                setCompromisoPagoId(null)
                if (cotizacion) queryClient.invalidateQueries({ queryKey: ['cotizacion', cotizacion.id] })
              }}
              onCancel={() => {
                setCompromisoPagoId(null)
                if (cotizacion) queryClient.invalidateQueries({ queryKey: ['cotizacion', cotizacion.id] })
              }}
            />
          )}
        </DialogContent>
      </Dialog>

{/* ── Modal crear paciente ───────────────────────────────────────── */}
      <Dialog open={crearPacienteOpen} onOpenChange={setCrearPacienteOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Nuevo paciente</DialogTitle>
          </DialogHeader>
          <PacienteForm
            onSubmit={handleCrearPaciente}
            isLoading={crearPacienteLoading}
            submitLabel="Crear y seleccionar"
            initialNombre={crearPacienteNombre}
            compact
          />
        </DialogContent>
      </Dialog>

      {/* ── Modal observaciones de forma de pago ──────────────────────────── */}
      <Dialog open={!!pagoObsModal} onOpenChange={(open) => !open && setPagoObsModal(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">Observaciones de la forma de pago</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={6}
            className="resize-none text-sm mt-1"
            placeholder="Referencia de la transacción, banco, últimos dígitos de la tarjeta…"
            value={pagoObsModal?.texto ?? ''}
            onChange={(e) => setPagoObsModal((d) => d ? { ...d, texto: e.target.value } : d)}
            autoFocus
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setPagoObsModal(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                if (pagoObsModal !== null) {
                  setValue(`formas_pago.${pagoObsModal.idx}.descripcion`, pagoObsModal.texto, { shouldDirty: true })
                }
                setPagoObsModal(null)
              }}
            >
              Aplicar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <SolicitarAutorizacionDialog
        open={!!porSolicitar}
        items={porSolicitar ? itemsPorAutorizar(porSolicitar) : []}
        enviando={solicitando}
        onOpenChange={(open) => !open && setPorSolicitar(null)}
        onConfirmar={(motivo) => porSolicitar && solicitarAutorizacion({ values: porSolicitar, motivo })}
      />

      {/* ── Modal descripción ampliada ──────────────────────────────────── */}
      <Dialog open={!!descModal} onOpenChange={(open) => !open && setDescModal(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">Descripción del procedimiento</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={6}
            className="resize-none text-sm mt-1"
            placeholder="Escribe una descripción detallada del procedimiento o condiciones especiales…"
            value={descModal?.texto ?? ''}
            onChange={(e) => setDescModal((d) => d ? { ...d, texto: e.target.value } : d)}
            autoFocus
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDescModal(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                if (descModal !== null) {
                  setValue(`items.${descModal.idx}.descripcion`, descModal.texto, { shouldDirty: true })
                }
                setDescModal(null)
              }}
            >
              Aplicar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

