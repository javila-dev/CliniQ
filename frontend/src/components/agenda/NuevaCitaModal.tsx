'use client'

import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileCheck, Stethoscope, Clock, AlertTriangle } from 'lucide-react'
import { agendaApi } from '@/lib/api/agenda'
import { clinicasApi } from '@/lib/api/clinicas'
import { pacientesApi } from '@/lib/api/pacientes'
import { cotizacionesApi } from '@/lib/api/cotizaciones'
import { protocolosApi } from '@/lib/api/protocolos'
import { carteraApi } from '@/lib/api/cartera'
import { textoDeudaBloqueante } from '@/lib/deuda'
import { mensajeDeError } from '@/lib/errores'
import { toast } from '@/hooks/use-toast'
import { useAuthStore } from '@/store/authStore'
import { hasPermission, isAdminOrSuperAdmin, PERM } from '@/lib/permissions'
import type { TipoItemCotizacion } from '@/types/cotizaciones'
import { PacienteSearchInput } from '@/components/pacientes/PacienteSearchInput'
import { PacienteForm } from '@/components/pacientes/PacienteForm'
import { ProfesionalSelect, type ProfesionalFiltro } from './ProfesionalSelect'
import { ServicioSelect } from './ServicioSelect'
import { SedeSelect } from './SedeSelect'
import { SlotPicker } from './SlotPicker'
import { ELECCION_AUTOMATICA, RecursosDeLaCita, recursosParaEnviar, useSedeConRecursos, type EleccionRecursos } from './RecursosDeLaCita'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { cn, formatTime, todayISO } from '@/lib/utils'
import type { BusquedaPaciente, CreatePacienteRequest } from '@/types/pacientes'
import type { OrigenDuracion } from '@/types/clinicas'
import { OrigenDuracionSesion } from './OrigenDuracionSesion'

type ModoCita = 'cotizacion' | 'servicio' | 'libre'

const DURACIONES_MIN = [15, 30, 45, 60, 90, 120]

const schema = z.object({
  sede:           z.string().min(1, 'Selecciona una sede'),
  profesional:    z.string().min(1, 'Selecciona un profesional'),
  servicio:       z.string().optional(),
  fecha:          z.string().min(1, 'Selecciona una fecha'),
  slot:           z.string().min(1, 'Selecciona un horario'),
  canal_origen:   z.enum(['presencial', 'telefono', 'web', 'redes']),
  notas_internas: z.string().optional(),
  motivo:         z.string().optional(),
})

type FormValues = z.infer<typeof schema>

interface NuevaCitaModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultFecha?: string
  /** Clic en un hueco de la agenda: hora (0-23) y profesional de la columna (M3-30). */
  defaultHora?: number
  defaultProfesional?: string
  /** Pre-carga el modal para agendar una sesión concreta de una cotización. */
  defaultPaciente?: BusquedaPaciente | null
  defaultModo?: ModoCita
  defaultItemCotizacion?: string | null
  defaultItemCotizacionTipo?: TipoItemCotizacion | null
  defaultSesionEjecutada?: string | null
  /** Sede con la que abre (p. ej. la de la venta). */
  defaultSede?: string | null
  /** Se dispara tras crear la cita con éxito (para invalidar queries del origen). */
  onCreated?: () => void
}

type CitaCruzada = { id: string; fecha_inicio: string; servicio: string; profesional: string }

export function NuevaCitaModal({
  open,
  onOpenChange,
  defaultFecha,
  defaultHora,
  defaultProfesional,
  defaultPaciente = null,
  defaultModo = 'servicio',
  defaultItemCotizacion = null,
  defaultItemCotizacionTipo = null,
  defaultSesionEjecutada = null,
  defaultSede = null,
  onCreated,
}: NuevaCitaModalProps) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const { user } = useAuthStore()
  const puedeCrearPaciente = hasPermission(user, PERM.PACIENTES_CREAR)
  const canAprobarExcepcion = hasPermission(user, PERM.CARTERA_APROBAR_EXCEPCION)

  // Estado del paciente
  const [paciente, setPaciente] = useState<BusquedaPaciente | null>(defaultPaciente)
  const [pacienteError, setPacienteError] = useState(false)

  // Estado del modo
  const [modo, setModo] = useState<ModoCita>(defaultModo)

  // Estado específico por modo
  const [itemCotizacion, setItemCotizacion] = useState<string | null>(defaultItemCotizacion)
  const [itemCotizacionTipo, setItemCotizacionTipo] = useState<TipoItemCotizacion | null>(defaultItemCotizacionTipo)
  const [itemCotizacionError, setItemCotizacionError] = useState(false)
  const [sesionEjecutada, setSesionEjecutada] = useState<string | null>(defaultSesionEjecutada)
  const [duracionLibre, setDuracionLibre] = useState(0)
  const [duracionError, setDuracionError] = useState(false)

  // Errores de servidor
  const [serverError, setServerError] = useState<string | null>(null)
  // El paciente ya tiene otra cita a esa hora: se avisa y se puede agendar igual (M3-30).
  const [cruce, setCruce] = useState<CitaCruzada[] | null>(null)
  const confirmarCruce = useRef(false)
  // Sala y equipo: los elige la app; solo se envían si la persona los cambió.
  const [recursos, setRecursos] = useState<EleccionRecursos>(ELECCION_AUTOMATICA)

  // Creación de paciente inline
  const [crearPacienteOpen, setCrearPacienteOpen] = useState(false)
  const [crearPacienteNombre, setCrearPacienteNombre] = useState('')
  const [crearPacienteLoading, setCrearPacienteLoading] = useState(false)

  const { control, register, handleSubmit, watch, setValue, reset, formState: { errors } } =
    useForm<FormValues>({
      resolver: zodResolver(schema),
      defaultValues: {
        fecha: defaultFecha ?? todayISO(),
        canal_origen: 'telefono',
      },
    })

  const sedeId      = watch('sede')
  const profesionalId = watch('profesional')
  const servicioId  = watch('servicio')
  const fecha       = watch('fecha')
  const slot        = watch('slot')

  // Filtro por procedimiento (parámetro de la clínica): el profesional se elige después
  // de la sede y del procedimiento, y solo aparecen quienes lo realizan. En consulta libre
  // no hay procedimiento, así que no se filtra.
  const filtroActivo = Boolean(user?.filtrar_profesionales_por_procedimiento)
  const filtroProfesional: ProfesionalFiltro | undefined =
    modo === 'servicio' && servicioId ? { servicioIds: [servicioId] }
    : modo === 'cotizacion' && itemCotizacion ? { itemCotizacionId: itemCotizacion, sesionEjecutadaId: sesionEjecutada }
    : undefined
  const esperandoProfesional =
    filtroActivo && modo === 'servicio' && (!sedeId || !servicioId) ? 'Elige sede y procedimiento primero'
    : filtroActivo && modo === 'cotizacion' && (!sedeId || !itemCotizacion) ? 'Elige sede e ítem primero'
    : undefined
  // Al cambiar el procedimiento el profesional elegido puede dejar de ser válido.
  const limpiarProfesionalSiFiltra = () => { if (filtroActivo) setValue('profesional', '') }

  // Sincroniza la fecha y la pre-carga cada vez que el modal se abre
  useEffect(() => {
    if (!open) return
    setValue('fecha', defaultFecha ?? todayISO())
    setValue('slot', '')
    if (defaultProfesional) setValue('profesional', defaultProfesional)
    // La sede de la venta, o la única del usuario: antes había que elegirla
    // aunque no hubiera opción (QF-04).
    const sedeInicial = defaultSede ?? (user?.sedes?.length === 1 ? user.sedes[0].id : null)
    if (sedeInicial) setValue('sede', sedeInicial)
    setPaciente(defaultPaciente)
    setModo(defaultModo)
    setItemCotizacion(defaultItemCotizacion)
    setItemCotizacionTipo(defaultItemCotizacionTipo)
    setSesionEjecutada(defaultSesionEjecutada)
  }, [
    open, defaultFecha, defaultProfesional, defaultPaciente, defaultModo, defaultItemCotizacion,
    defaultItemCotizacionTipo, defaultSesionEjecutada, defaultSede, setValue,
  ])

  const { data: sedesData } = useQuery({
    queryKey: ['sedes'],
    queryFn: () => clinicasApi.sedes.list({ activa: true }),
  })
  // El procedimiento se elige antes que la sede: la clínica sale de la sede si
  // ya hay, o de cualquiera de las sedes (todas son de la clínica activa).
  const clinicaId = sedesData?.results.find((s) => s.id === sedeId)?.clinica
    ?? user?.clinica_id ?? sedesData?.results[0]?.clinica
  // Sedes que la persona puede usar: con una sola, se elige sola y no se pregunta.
  const idsUsuario = isAdminOrSuperAdmin(user) ? null : (user?.sedes?.map((s) => s.id) ?? null)
  const sedesVisibles = (sedesData?.results ?? []).filter((s) => !idsUsuario || idsUsuario.includes(s.id))
  const unaSola = sedesVisibles.length === 1
  useEffect(() => {
    if (open && unaSola && !sedeId) setValue('sede', sedesVisibles[0].id)
  }, [open, unaSola, sedeId, sedesVisibles, setValue])
  const conSalas = useSedeConRecursos(sedeId)

  const { data: serviciosActivos } = useQuery({
    queryKey: ['servicios', 'activos', clinicaId],
    queryFn: () => clinicasApi.servicios.activos(clinicaId),
    enabled: !!clinicaId && modo === 'servicio',
  })

  const { data: cotizacionesPaciente } = useQuery({
    queryKey: ['cotizaciones-aceptadas', paciente?.id],
    queryFn: () => cotizacionesApi.list({ estado: 'aceptada', paciente: paciente!.id }),
    enabled: Boolean(paciente?.id),
  })

  const cotizacionIds = cotizacionesPaciente?.results.map((c) => c.id) ?? []
  const sesionesQueries = useQueries({
    queries: cotizacionIds.map((id) => ({
      queryKey: ['cotizacion-sesiones', id],
      queryFn: () => cotizacionesApi.sesiones(id),
    })),
  })

  const hasCotizaciones = (cotizacionesPaciente?.results.length ?? 0) > 0

  // ── Queries para sesiones del tratamiento (H30) ───────────────
  const { data: tratamientosPaciente } = useQuery({
    queryKey: ['tratamientos-modal', paciente?.id],
    queryFn: () => protocolosApi.tratamientos.list({ paciente: paciente!.id, estado: 'activo' }),
    enabled: Boolean(paciente?.id) && modo === 'cotizacion',
  })

  const tratamientoResumen = (itemCotizacion && itemCotizacionTipo === 'tratamiento')
    ? (tratamientosPaciente?.find((t) => t.cotizacion_item === itemCotizacion) ?? null)
    : null

  const { data: tratamientoDetalle, isLoading: loadingTratamiento } = useQuery({
    queryKey: ['tratamiento-modal-detalle', tratamientoResumen?.id],
    queryFn: () => protocolosApi.tratamientos.get(tratamientoResumen!.id),
    enabled: Boolean(tratamientoResumen?.id),
  })

  const sesionesPendientes = useMemo(() => {
    if (!tratamientoDetalle) return []
    // Solo las que se pueden agendar: pendientes y sin cita. Una pendiente con
    // cita ya está agendada otro día y el backend la rechaza (SESION_YA_VINCULADA).
    if (tratamientoDetalle.grupos?.length) {
      // Numeración corrida en todo el tratamiento, como en la pantalla de
      // atención: con un tipo de sesión por sesión, contar por grupo daba "1/1".
      const todas = tratamientoDetalle.grupos.flatMap((g) => g.sesiones.map((s) => ({ s, g })))
      return todas
        .map(({ s, g }, i) => ({ s, g, posicion: i + 1 }))
        .filter(({ s }) => s.estado === 'pendiente' && !s.cita)
        .map(({ s, g, posicion }) => ({
          id: s.id,
          label: `Sesión ${posicion}/${todas.length} · ${g.tipo_sesion_nombre}${s.es_obsequio ? ' (obsequio)' : ''}`,
          procedimientos: g.procedimientos,
          duracion: g.duracion ?? null,
        }))
    }
    return (tratamientoDetalle.sesiones ?? [])
      .filter((s) => s.estado === 'pendiente' && !s.cita)
      .map((s) => ({
        id: s.id,
        label: `Sesión ${s.sesion_numero} · ${s.paso_nombre}`,
        procedimientos: [] as string[],
        duracion: null as OrigenDuracion | null,
      }))
  }, [tratamientoDetalle])
  const duracionSesionElegida = sesionesPendientes.find((s) => s.id === sesionEjecutada)?.duracion ?? null

  const { mutateAsync, isPending } = useMutation({
    meta: { errorManejado: true }, // el try/catch muestra el error
    mutationFn: agendaApi.citas.create,
    // Si el horario se ocupó mientras tanto, la lista de horarios se refresca.
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ['slots'] })
      queryClient.invalidateQueries({ queryKey: ['recursos-libres'] })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['citas'] })
      queryClient.invalidateQueries({ queryKey: ['seguimiento'] })
      // Sesiones restantes del paquete, aviso de sin confirmar y asistencias del
      // paciente: con caché vieja el modal volvía a ofrecer una sesión ya tomada (AG-09).
      queryClient.invalidateQueries({ queryKey: ['cotizacion-sesiones'] })
      queryClient.invalidateQueries({ queryKey: ['citas-sin-confirmar-proximo-dia-habil'] })
      queryClient.invalidateQueries({ queryKey: ['citas-asistencias'] })
      onCreated?.()
      handleClose()
    },
  })

  // ── Helpers ──────────────────────────────────────────────────

  function cambiarModo(nuevoModo: ModoCita) {
    setModo(nuevoModo)
    setValue('slot', '')
    setValue('servicio', '')
    limpiarProfesionalSiFiltra()
    setItemCotizacion(null)
    setItemCotizacionTipo(null)
    setItemCotizacionError(false)
    setSesionEjecutada(null)
    setDuracionLibre(0)
    setDuracionError(false)
    setServerError(null)
  }

  const handleClose = () => {
    reset()
    setCruce(null)
    setRecursos(ELECCION_AUTOMATICA)
    setPaciente(null)
    setPacienteError(false)
    setModo('servicio')
    setItemCotizacion(null)
    setItemCotizacionTipo(null)
    setItemCotizacionError(false)
    setSesionEjecutada(null)
    setDuracionLibre(0)
    setDuracionError(false)
    setServerError(null)
    onOpenChange(false)
  }

  const handleCreatePaciente = async (data: CreatePacienteRequest) => {
    setCrearPacienteLoading(true)
    try {
      const nuevo = await pacientesApi.create(data)
      setPaciente({
        id: nuevo.id,
        nombre_completo: nuevo.nombre_completo,
        numero_documento: nuevo.numero_documento,
        tipo_documento: nuevo.tipo_documento,
        telefono: nuevo.telefono,
        canal_confirmacion: nuevo.canal_confirmacion,
      })
      setPacienteError(false)
      setCrearPacienteOpen(false)
    } finally {
      setCrearPacienteLoading(false)
    }
  }

  const onSubmit = async (values: FormValues) => {
    if (!paciente) { setPacienteError(true); return }
    setPacienteError(false)

    // Validaciones específicas por modo
    if (modo === 'cotizacion' && !itemCotizacion) {
      setItemCotizacionError(true); return
    }
    if (modo === 'servicio' && !values.servicio) {
      setServerError('Selecciona un procedimiento'); return
    }
    if (modo === 'libre' && !duracionLibre) {
      setDuracionError(true); return
    }

    setItemCotizacionError(false)
    setDuracionError(false)
    setServerError(null)
    setCruce(null)
    const confirmoCruce = confirmarCruce.current
    confirmarCruce.current = false

    const base = {
      ...(confirmoCruce ? { confirmar_cruce_paciente: true } : {}),
      paciente:       paciente.id,
      sede:           values.sede,
      profesional:    values.profesional,
      fecha_inicio:   values.slot,
      canal_origen:   values.canal_origen,
      notas_internas: values.notas_internas || undefined,
      ...recursosParaEnviar(recursos),
    }

    try {
      if (modo === 'cotizacion') {
        await mutateAsync({
          ...base,
          item_cotizacion: itemCotizacion!,
          ...(sesionEjecutada ? { sesion_ejecutada: sesionEjecutada } : {}),
        })
      } else if (modo === 'servicio') {
        await mutateAsync({ ...base, servicio: values.servicio! })
      } else {
        await mutateAsync({
          ...base,
          duracion_min: duracionLibre,
          motivo: values.motivo || undefined,
        })
      }
    } catch (err: any) {
      const data = err?.response?.data
      if (data) {
        if (data.code === 'PACIENTE_CON_OTRA_CITA') {
          setCruce(Array.isArray(data.citas) ? data.citas : [])
          return
        }
        if (data.error)  { setServerError(String(data.error));  return }
        if (data.detail) { setServerError(String(data.detail)); return }
        const fieldLabels: Record<string, string> = {
          paciente: 'Paciente', sede: 'Sede', profesional: 'Profesional',
          servicio: 'Procedimiento', fecha_inicio: 'Fecha/Hora', canal_origen: '¿Cómo agendó el paciente?',
          duracion_min: 'Duración', item_cotizacion: 'Ítem de cotización',
        }
        const entries = Object.entries(data)
        if (entries.length > 0) {
          setServerError(
            entries.map(([field, msgs]) => {
              const label = fieldLabels[field] || field
              const text = Array.isArray(msgs) ? msgs[0] : String(msgs)
              return `${label}: ${text}`
            }).join(' | ')
          )
          return
        }
      }
      setServerError('Error al crear la cita')
    }
  }

  // Mora del paciente: se agenda igual, pero se avisa (12/11/2026). Si la
  // clínica bloquea por mora, recepción no lo podrá recibir hasta que pague.
  const { data: avisoDeuda } = useQuery({
    queryKey: ['deuda-paciente', paciente?.id],
    queryFn: () => agendaApi.citas.deudaPaciente(paciente!.id),
    enabled: open && Boolean(paciente?.id),
    staleTime: 30_000,
  })

  const { mutate: ejecutarAprobarExcepcion, isPending: aprobandoExcepcion } = useMutation({
    mutationFn: (cuotaIds: string[]) => Promise.all(cuotaIds.map((id) => carteraApi.aprobarExcepcion(id))),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['deuda-paciente', paciente?.id] }),
    onError: (err) => toast.error('No se aprobó la excepción', mensajeDeError(err)),
  })

  function handleAprobarExcepcion() {
    if (!avisoDeuda?.cuota_ids.length) return
    if (!window.confirm(
      `¿Aprobar excepción de deuda para este paciente? Podrá recibirse y atenderse a pesar de ${avisoDeuda.cuotas_vencidas === 1 ? 'la cuota vencida' : `las ${avisoDeuda.cuotas_vencidas} cuotas vencidas`}.`
    )) return
    ejecutarAprobarExcepcion(avisoDeuda.cuota_ids)
  }

  // Props dinámicos para SlotPicker según el modo activo
  const slotPickerProps = (() => {
    if (modo === 'cotizacion' && itemCotizacion)
      return { itemCotizacionId: itemCotizacion, sesionEjecutadaId: sesionEjecutada ?? undefined } as const
    if (modo === 'servicio' && servicioId)
      return { servicioId } as const
    if (modo === 'libre' && duracionLibre > 0)
      return { duracionMin: duracionLibre } as const
    // Sin fuente de duración → SlotPicker mostrará placeholder
    return { servicioId: '' } as const
  })()

  const elegirHora = useCallback((s: string) => setValue('slot', s), [setValue])

  // Resumen del pie: quién, qué y cuándo, en una línea.
  const resumen = (() => {
    if (!paciente) return null
    const que = modo === 'servicio'
      ? serviciosActivos?.find((s) => s.id === servicioId)?.nombre
      : modo === 'cotizacion'
        ? sesionesQueries.flatMap((q) => q.data?.items ?? []).find((i) => i.item_id === itemCotizacion)?.descripcion
        : duracionLibre ? `Consulta de ${duracionLibre} min` : null
    const cuando = slot
      ? new Date(slot).toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
      : null
    return {
      quien: paciente.nombre_completo,
      resto: [que, cuando].filter(Boolean).map((t) => ` · ${t}`).join(''),
    }
  })()

  // ── Render ────────────────────────────────────────────────────

  return (
    <>
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nueva cita</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 py-2">

          {/* 1 · Paciente */}
          <Paso n={1} titulo="Paciente">
            <PacienteSearchInput
              onSelect={(p) => {
                setPaciente(p)
                setPacienteError(false)
                setItemCotizacion(null)
                setValue('slot', '')
              }}
              selected={paciente}
              onClear={() => {
                setPaciente(null)
                setItemCotizacion(null)
                setValue('slot', '')
                if (modo === 'cotizacion') cambiarModo('servicio')
              }}
              // Crear la ficha aquí mismo solo con permiso de crear pacientes.
              onCreateNew={puedeCrearPaciente ? (nombre) => {
                setCrearPacienteNombre(nombre ?? '')
                setCrearPacienteOpen(true)
              } : undefined}
            />
            {paciente && avisoDeuda && (
              <div
                role="status"
                className={cn(
                  'mt-2 rounded-md border px-3 py-3 space-y-2',
                  avisoDeuda.bloquea_recepcion ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200',
                )}
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className={cn('h-4 w-4 mt-0.5 shrink-0', avisoDeuda.bloquea_recepcion ? 'text-red-600' : 'text-amber-600')} />
                  <div>
                    <p className={cn('text-sm font-medium', avisoDeuda.bloquea_recepcion ? 'text-red-900' : 'text-amber-900')}>
                      Paciente en mora
                    </p>
                    <p className={cn('text-sm', avisoDeuda.bloquea_recepcion ? 'text-red-800' : 'text-amber-800')}>
                      {textoDeudaBloqueante(avisoDeuda)}{' '}
                      {avisoDeuda.bloquea_recepcion
                        ? 'Puedes agendar, pero el día de la cita no se podrá recibir hasta que pague o se apruebe una excepción.'
                        : 'Puedes agendar y atenderlo; conviene recordarle el pago.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 sm:pl-6">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      router.push(`/cartera?paciente=${paciente.id}`)
                      handleClose()
                    }}
                  >
                    Ver cartera del paciente
                  </Button>
                  {canAprobarExcepcion && avisoDeuda.bloquea_recepcion && avisoDeuda.cuota_ids.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleAprobarExcepcion}
                      disabled={aprobandoExcepcion}
                    >
                      {aprobandoExcepcion ? 'Aprobando...' : 'Aprobar excepción'}
                    </Button>
                  )}
                </div>
              </div>
            )}
            {pacienteError && <p className="text-xs text-destructive">Selecciona un paciente</p>}
          </Paso>

          {/* 2 · Qué se va a hacer */}
          <Paso n={2} titulo="¿Qué se va a hacer?">
            <div className="grid grid-cols-3 gap-2">
              <ModoBtn
                activo={modo === 'cotizacion'}
                disabled={!hasCotizaciones}
                onClick={() => cambiarModo('cotizacion')}
                icon={<FileCheck className="h-4 w-4" />}
                label={<>Sesión de un<br/>paquete vendido</>}
                tooltip={!paciente ? 'Elige primero el paciente' : !hasCotizaciones ? 'El paciente no tiene cotizaciones aceptadas' : undefined}
              />
              <ModoBtn
                activo={modo === 'servicio'}
                onClick={() => cambiarModo('servicio')}
                icon={<Stethoscope className="h-4 w-4" />}
                label={<>Un<br/>procedimiento</>}
              />
              <ModoBtn
                activo={modo === 'libre'}
                onClick={() => cambiarModo('libre')}
                icon={<Clock className="h-4 w-4" />}
                label={<>Consulta<br/>libre</>}
              />
            </div>

            {modo === 'servicio' && (
              <div className="space-y-1.5">
                <Label>Procedimiento *</Label>
                <Controller
                  name="servicio"
                  control={control}
                  render={({ field }) => (
                    <ServicioSelect
                      value={field.value ?? ''}
                      onValueChange={(v) => { field.onChange(v); setValue('slot', ''); limpiarProfesionalSiFiltra() }}
                      clinicaId={clinicaId}
                    />
                  )}
                />
              </div>
            )}

            {modo === 'cotizacion' && (
              <div className="space-y-1.5">
                <Label>Ítem de cotización *</Label>
                <Select
                  value={itemCotizacion ?? 'none'}
                  onValueChange={(v) => {
                    const val = v === 'none' ? null : v
                    setItemCotizacion(val)
                    setSesionEjecutada(null)
                    const found = sesionesQueries.flatMap((q) => q.data?.items ?? []).find((i) => i.item_id === val)
                    setItemCotizacionTipo(found?.tipo ?? null)
                    setItemCotizacionError(false)
                    setValue('slot', '')
                    limpiarProfesionalSiFiltra()
                  }}
                >
                  <SelectTrigger className={itemCotizacionError ? 'border-destructive' : ''}>
                    <SelectValue placeholder="Selecciona un ítem" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— Selecciona un ítem —</SelectItem>
                    {sesionesQueries.flatMap((q, idx) => {
                      if (!q.data) return []
                      const cotiz = cotizacionesPaciente!.results[idx]
                      const TIPO_LABELS: Record<string, string> = {
                        tratamiento:   'Tratamientos',
                        procedimiento: 'Procedimientos',
                        libre:         'Ítems adicionales',
                      }
                      // Venta terminada: lo que quedaba ya no se agenda.
                      if (q.data.terminada) return []
                      const disponibles = q.data.items.filter((i) => i.citas_restantes > 0)
                      if (!disponibles.length) return []
                      return (['tratamiento', 'procedimiento', 'libre'] as const).flatMap((tipo) => {
                        const del_tipo = disponibles.filter((i) => (i.tipo ?? 'libre') === tipo)
                        if (!del_tipo.length) return []
                        return [
                          <SelectItem
                            key={`${cotiz.id}-lbl-${tipo}`}
                            value={`__lbl_${cotiz.id}_${tipo}`}
                            disabled
                            className="text-xs font-semibold text-muted-foreground py-1"
                          >
                            {TIPO_LABELS[tipo]}
                          </SelectItem>,
                          ...del_tipo.map((item) => (
                            <SelectItem key={item.item_id} value={item.item_id} className="pl-5">
                              {item.descripcion}{item.es_obsequio ? ' (obsequio)' : ''} — {item.citas_restantes} de {item.num_citas} restantes
                            </SelectItem>
                          )),
                        ]
                      })
                    })}
                  </SelectContent>
                </Select>
                {itemCotizacionError && (
                  <p className="text-xs text-destructive">Selecciona un ítem de cotización</p>
                )}
              </div>
            )}

            {modo === 'cotizacion' && itemCotizacion && itemCotizacionTipo === 'tratamiento' && (
              <div className="space-y-1.5">
                <Label>Sesión a consumir</Label>
                {loadingTratamiento ? (
                  <p className="text-xs text-muted-foreground py-1">Cargando sesiones…</p>
                ) : sesionesPendientes.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-1">Sin sesiones pendientes para este tratamiento.</p>
                ) : (
                  <Select
                    value={sesionEjecutada ?? 'none'}
                    onValueChange={(v) => { setSesionEjecutada(v === 'none' ? null : v); setValue('slot', ''); limpiarProfesionalSiFiltra() }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecciona la sesión (opcional)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— Sin asignar sesión —</SelectItem>
                      {sesionesPendientes.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.label}
                          {s.procedimientos.length > 0 && (
                            <span className="text-xs text-muted-foreground ml-1">
                              ({s.procedimientos.join(', ')})
                            </span>
                          )}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {duracionSesionElegida && duracionSesionElegida.minutos > 0 && (
                  <OrigenDuracionSesion origen={duracionSesionElegida} />
                )}
              </div>
            )}

            {modo === 'libre' && (
              <>
                <div className="space-y-1.5">
                  <Label>Duración *</Label>
                  <div className="flex gap-2 flex-wrap">
                    {DURACIONES_MIN.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setDuracionLibre(d)
                          setDuracionError(false)
                          setValue('slot', '')
                        }}
                        className={cn(
                          'px-3 py-1.5 rounded-md border text-sm font-medium transition-colors',
                          duracionLibre === d
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-background hover:bg-accent'
                        )}
                      >
                        {d} min
                      </button>
                    ))}
                  </div>
                  {duracionError && (
                    <p className="text-xs text-destructive">Selecciona una duración</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="motivo">
                    Motivo{' '}
                    <span className="text-muted-foreground font-normal">(opcional)</span>
                  </Label>
                  <Textarea
                    id="motivo"
                    placeholder="Ej: Evaluación inicial, control post-procedimiento..."
                    rows={2}
                    {...register('motivo')}
                  />
                </div>
              </>
            )}
          </Paso>

          {/* 3 · Dónde y con quién */}
          <Paso n={3} titulo={unaSola ? '¿Con quién?' : '¿Dónde y con quién?'}>
            <div className={cn('grid grid-cols-1 gap-4', !unaSola && 'sm:grid-cols-2')}>
              {/* Con una sola sede no se pregunta: ya está elegida. */}
              <div className={cn('space-y-1.5', unaSola && 'hidden')}>
                <Label>Sede *</Label>
                <Controller
                  name="sede"
                  control={control}
                  render={({ field }) => (
                    <SedeSelect
                      value={field.value ?? ''}
                      onValueChange={(v) => {
                        field.onChange(v)
                        setValue('profesional', '')
                        setValue('slot', '')
                      }}
                    />
                  )}
                />
                {errors.sede && <p className="text-xs text-destructive">{errors.sede.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Profesional *</Label>
                <Controller
                  name="profesional"
                  control={control}
                  render={({ field }) => (
                    <ProfesionalSelect
                      value={field.value ?? ''}
                      onValueChange={(v) => { field.onChange(v); setValue('slot', '') }}
                      sedeId={sedeId}
                      disabled={!sedeId}
                      filtro={filtroProfesional}
                      esperando={esperandoProfesional}
                    />
                  )}
                />
                {errors.profesional && (
                  <p className="text-xs text-destructive">{errors.profesional.message}</p>
                )}
              </div>
            </div>
          </Paso>

          {/* 4 · Sala y equipo (solo en sedes que los tienen) */}
          {conSalas && (
            <Paso n={4} titulo="Cabina/consultorio y equipo">
              <RecursosDeLaCita
                sedeId={sedeId!}
                fechaInicio={slot || undefined}
                forma={slotPickerProps}
                value={recursos}
                onChange={setRecursos}
              />
            </Paso>
          )}

          {/* 5 · Cuándo */}
          <Paso n={conSalas ? 5 : 4} titulo="¿Cuándo?">
            <div className="space-y-1.5">
              <Label htmlFor="fecha">Fecha *</Label>
              <Input
                id="fecha"
                type="date"
                min={todayISO()}
                {...register('fecha', { onChange: () => setValue('slot', '') })}
                className="max-w-xs"
              />
              {errors.fecha && <p className="text-xs text-destructive">{errors.fecha.message}</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Hora *</Label>
              <div className="rounded-lg border p-3 bg-muted/20">
                <SlotPicker
                  profesionalId={profesionalId ?? ''}
                  sedeId={sedeId ?? ''}
                  fecha={fecha ?? ''}
                  value={slot ?? ''}
                  onSelect={elegirHora}
                  horaPreferida={defaultHora}
                  onIrA={(s) => { setValue('fecha', s.slice(0, 10)); setValue('slot', s) }}
                  {...slotPickerProps}
                  {...recursosParaEnviar(recursos)}
                />
              </div>
              {errors.slot && <p className="text-xs text-destructive">{errors.slot.message}</p>}
            </div>
          </Paso>

          {/* 6 · Detalles administrativos */}
          <Paso n={conSalas ? 6 : 5} titulo="Detalles">
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,14rem)_1fr] gap-4">
              <div className="space-y-1.5">
                <Label>¿Cómo agendó? *</Label>
                <Controller
                  name="canal_origen"
                  control={control}
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="telefono">Teléfono</SelectItem>
                        <SelectItem value="presencial">Presencial</SelectItem>
                        <SelectItem value="web">Web</SelectItem>
                        <SelectItem value="redes">Redes sociales</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="notas_internas">Notas internas <span className="text-muted-foreground font-normal">(opcional)</span></Label>
                <Textarea
                  id="notas_internas"
                  placeholder="Observaciones para el equipo..."
                  rows={2}
                  {...register('notas_internas')}
                />
              </div>
            </div>
          </Paso>

          {serverError && (
            <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2">
              <p className="text-sm text-destructive">{serverError}</p>
            </div>
          )}

          {cruce && (
            <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-3 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-amber-900">El paciente ya tiene otra cita a esa hora</p>
                  <ul className="text-sm text-amber-800 space-y-0.5">
                    {cruce.map((c) => (
                      <li key={c.id}>
                        {formatTime(c.fecha_inicio)} · {c.servicio || 'Cita'}{c.profesional ? ` con ${c.profesional}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setCruce(null)}>
                  Elegir otro horario
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isPending}
                  onClick={() => { confirmarCruce.current = true; handleSubmit(onSubmit)() }}
                >
                  Agendar de todas formas
                </Button>
              </div>
            </div>
          )}

          {/* Pie fijo: lo que se va a agendar, para leerlo antes de confirmar. */}
          <div className="sticky -bottom-6 -mx-6 -mb-6 border-t bg-background px-6 py-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 text-sm text-muted-foreground" aria-live="polite">
                {resumen
                  ? <><span className="font-medium text-foreground">{resumen.quien}</span>{resumen.resto}</>
                  : 'Completa los pasos para agendar.'}
              </p>
              <DialogFooter className="shrink-0">
                <Button type="button" variant="outline" onClick={handleClose}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending ? 'Agendando...' : 'Agendar cita'}
                </Button>
              </DialogFooter>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>

    <Dialog open={crearPacienteOpen} onOpenChange={setCrearPacienteOpen}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Nuevo paciente</DialogTitle>
        </DialogHeader>
        <PacienteForm
          onSubmit={handleCreatePaciente}
          isLoading={crearPacienteLoading}
          submitLabel="Crear y seleccionar"
          initialNombre={crearPacienteNombre}
          compact
        />
      </DialogContent>
    </Dialog>
    </>
  )
}

// ── Paso numerado: se llena en el orden en que se atiende la llamada ──

function Paso({ n, titulo, children }: { n: number; titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
          {n}
        </span>
        {titulo}
      </h3>
      <div className="space-y-4 sm:pl-8">{children}</div>
    </section>
  )
}

// ── Componente auxiliar para los botones de modo ──────────────

function ModoBtn({
  activo,
  disabled,
  onClick,
  icon,
  label,
  tooltip,
}: {
  activo: boolean
  disabled?: boolean
  onClick: () => void
  icon: React.ReactNode
  label: React.ReactNode
  tooltip?: string
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={tooltip}
      className={cn(
        'flex flex-col items-center gap-1.5 rounded-lg border px-3 py-2.5 text-center text-xs font-medium leading-tight transition-colors',
        activo
          ? 'border-primary bg-primary/5 text-primary'
          : 'border-input bg-background hover:bg-accent',
        disabled && 'opacity-40 cursor-not-allowed hover:bg-background'
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}
