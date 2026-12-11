'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { agendaApi } from '@/lib/api/agenda'
import { clinicasApi } from '@/lib/api/clinicas'
import { carteraApi } from '@/lib/api/cartera'
import { cotizacionesApi } from '@/lib/api/cotizaciones'
import { useSesionesDelItem } from './useSesionesDelItem'
import { OrigenDuracionSesion } from './OrigenDuracionSesion'
import { useAuthStore } from '@/store/authStore'
import { hasPermission, PERM } from '@/lib/permissions'
import { todayISO } from '@/lib/utils'
import { ProfesionalSelect } from './ProfesionalSelect'
import { ServicioSelect } from './ServicioSelect'
import { SedeSelect } from './SedeSelect'
import { SlotPicker } from './SlotPicker'
import { ELECCION_AUTOMATICA, RecursosDeLaCita, recursosParaEnviar, useSedeConRecursos, type EleccionRecursos } from './RecursosDeLaCita'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { primerTexto } from '@/lib/errores'
import type { Cita } from '@/types/agenda'

const schema = z.object({
  sede: z.string().min(1, 'Selecciona una sede'),
  profesional: z.string().min(1, 'Selecciona un profesional'),
  // Obligatorio solo en citas de procedimiento (ver superRefine en el formulario).
  servicio: z.string().optional(),
  fecha: z.string().min(1, 'Selecciona una fecha'),
  slot: z.string().min(1, 'Selecciona un horario'),
  canal_origen: z.enum(['presencial', 'telefono', 'web', 'redes']),
  notas_internas: z.string().optional(),
})

type FormValues = z.infer<typeof schema>

interface EditarCitaFormProps {
  cita: Cita
  onCancel: () => void
  onSuccess: () => void
}

type DeudaError = { cuotas: number; total: string; cuotaIds: string[] }

const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })

export function EditarCitaForm({ cita, onCancel, onSuccess }: EditarCitaFormProps) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const { user } = useAuthStore()
  const canAprobarExcepcion = hasPermission(user, PERM.CARTERA_APROBAR_EXCEPCION)
  const [deudaError, setDeudaError] = useState<DeudaError | null>(null)
  const [recursos, setRecursos] = useState<EleccionRecursos>(ELECCION_AUTOMATICA)

  // Una cita de paquete (ítem de cotización), de sesión o de consulta libre
  // tiene la duración fija: se reprograma sin pedir un procedimiento.
  const conProcedimiento = Boolean(cita.servicio)
  // Las citas viejas pueden no tener duracion_min: se usa la que ocupan en la agenda.
  const duracionFija = cita.duracion_min
    || Math.round((new Date(cita.fecha_fin).getTime() - new Date(cita.fecha_inicio).getTime()) / 60000)
    || undefined

  const { control, register, handleSubmit, watch, setValue, formState: { errors } } = useForm<FormValues>({
    resolver: zodResolver(
      schema.superRefine((v, ctx) => {
        if (conProcedimiento && !v.servicio) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['servicio'], message: 'Selecciona un procedimiento' })
        }
      }),
    ),
    defaultValues: {
      sede: cita.sede,
      profesional: cita.profesional,
      servicio: cita.servicio ?? '',
      fecha: cita.fecha_inicio.split('T')[0],
      slot: cita.fecha_inicio,
      canal_origen: cita.canal_origen,
      notas_internas: cita.notas_internas ?? '',
    },
  })

  const sedeId = watch('sede')
  const conSalas = useSedeConRecursos(sedeId)
  const profesionalId = watch('profesional')
  const servicioId = watch('servicio')
  const fecha = watch('fecha')
  const slot = watch('slot')

  // Con el filtro por procedimiento activo, el profesional se elige después del procedimiento
  // y solo aparecen quienes lo realizan.
  const filtroActivo = Boolean(user?.filtrar_profesionales_por_procedimiento)

  const { data: sedesData } = useQuery({
    queryKey: ['sedes'],
    queryFn: () => clinicasApi.sedes.list({ activa: true }),
  })
  const clinicaId = sedesData?.results.find((s) => s.id === sedeId)?.clinica ?? user?.clinica_id ?? undefined

  // ── Cita de una venta: se corrige el ítem (otro procedimiento o tratamiento
  // de lo vendido) y la sesión del tratamiento elegida por error.
  const itemOriginal = cita.item_cotizacion_id ?? null
  const sesionOriginal = cita.sesion_ejecutada_id ?? null
  const deVenta = Boolean(itemOriginal)
  const [itemId, setItemId] = useState<string | null>(itemOriginal)
  const [sesionId, setSesionId] = useState<string | null>(sesionOriginal)
  const cambiaItem = itemId !== itemOriginal
  const cambiaSesion = sesionId !== sesionOriginal
  const cambiaForma = cambiaItem || cambiaSesion

  const { data: cotizacionesPaciente } = useQuery({
    queryKey: ['cotizaciones-aceptadas', cita.paciente],
    queryFn: () => cotizacionesApi.list({ estado: 'aceptada', paciente: cita.paciente }),
    enabled: deVenta,
  })
  const sesionesQueries = useQueries({
    queries: (cotizacionesPaciente?.results ?? []).map((c) => ({
      queryKey: ['cotizacion-sesiones', c.id],
      queryFn: () => cotizacionesApi.sesiones(c.id),
    })),
  })
  // Lo que se puede elegir: los ítems con sesiones por agendar de ventas sin
  // terminar, y siempre el de esta cita.
  const itemsDeVenta = sesionesQueries.flatMap((q) => {
    if (!q.data) return []
    return q.data.items
      .filter((i) => i.item_id === itemOriginal || (!q.data!.terminada && i.citas_restantes > 0))
      .map((i) => ({ ...i, actual: i.item_id === itemOriginal }))
  })
  const itemElegido = itemsDeVenta.find((i) => i.item_id === itemId)
  // Mientras cargan las ventas, el tipo del ítem actual se deduce de la cita.
  const esTratamiento = itemElegido
    ? itemElegido.tipo === 'tratamiento'
    : itemId === itemOriginal && Boolean(cita.sesion_tratamiento || sesionOriginal)
  const { sesiones, cargando: cargandoSesiones } = useSesionesDelItem({
    pacienteId: cita.paciente,
    itemId: esTratamiento ? itemId : null,
    habilitado: deVenta,
    citaId: cita.id,
  })
  const duracionSesionElegida = sesiones.find((s) => s.id === sesionId)?.duracion ?? null

  const { mutate, isPending, error } = useMutation({
    mutationFn: ({ values, confirmarCruce = false }: { values: FormValues; confirmarCruce?: boolean }) =>
      agendaApi.citas.update(cita.id, {
        ...(confirmarCruce && { confirmar_cruce_paciente: true }),
        sede: values.sede,
        profesional: values.profesional,
        ...(conProcedimiento && { servicio: values.servicio }),
        // Solo lo que cambió: reenviar el ítem de una venta terminada se rechaza.
        ...(cambiaItem && { item_cotizacion: itemId }),
        ...(cambiaSesion && { sesion_ejecutada: sesionId }),
        fecha_inicio: values.slot,
        canal_origen: values.canal_origen,
        notas_internas: values.notas_internas || undefined,
        ...recursosParaEnviar(recursos),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['citas'] })
      queryClient.invalidateQueries({ queryKey: ['slots'] })
      if (cambiaForma) {
        // Sesiones libres del paquete y del tratamiento: la anterior quedó libre.
        queryClient.invalidateQueries({ queryKey: ['cotizacion-sesiones'] })
        queryClient.invalidateQueries({ queryKey: ['tratamiento-modal-detalle'] })
        queryClient.invalidateQueries({ queryKey: ['tratamientos'] })
      }
      onSuccess()
    },
    onError: (err: any) => {
      const data = err?.response?.data
      if (data?.code === 'PACIENTE_CON_DEUDA') {
        setDeudaError({
          cuotas:   data.detalle?.cuotas_vencidas ?? 0,
          total:    data.detalle?.monto_total ?? '0',
          cuotaIds: data.detalle?.cuota_ids ?? [],
        })
      }
    },
  })

  const serverError = (() => {
    if (!error) return null
    const data = (error as any)?.response?.data
    if (!data) return 'Error al guardar los cambios'
    if (data.code === 'PACIENTE_CON_DEUDA') return null
    if (data.error) return String(data.error)
    if (data.detail) return String(data.detail)
    const entries = Object.entries(data)
    if (entries.length > 0) {
      const labels: Record<string, string> = {
        sede: 'Sede', profesional: 'Profesional', servicio: 'Procedimiento',
        fecha_inicio: 'Fecha/Hora', canal_origen: '¿Cómo agendó el paciente?',
      }
      return entries.map(([f, m]) => `${labels[f] ?? f}: ${primerTexto(m) ?? String(m)}`).join(' | ')
    }
    return 'Error al guardar los cambios'
  })()

  const { mutate: ejecutarAprobarExcepcion, isPending: aprobandoExcepcion } = useMutation({
    mutationFn: (cuotaIds: string[]) => Promise.all(cuotaIds.map((id) => carteraApi.aprobarExcepcion(id))),
    onSuccess: () => setDeudaError(null),
  })

  function handleAprobarExcepcion() {
    if (!deudaError?.cuotaIds.length) return
    if (!window.confirm(
      `¿Aprobar excepción de deuda para este paciente? Esto permitirá reagendar la cita a pesar de las ${deudaError.cuotas} cuotas vencidas.`
    )) return
    ejecutarAprobarExcepcion(deudaError.cuotaIds)
  }

  // Qué hace la cita: decide qué sala y equipo necesita.
  const forma = conProcedimiento ? { servicioId }
    : itemId ? { itemCotizacionId: itemId, sesionEjecutadaId: sesionId ?? undefined }
    : { duracionMin: duracionFija }
  // Horarios: con otra sesión u otro ítem, la duración de lo nuevo; si no, la
  // que la cita ya ocupa (el backend no la recalcula si no cambia nada).
  const slotsPorForma = deVenta && cambiaForma && itemId
    ? { itemCotizacionId: itemId, sesionEjecutadaId: sesionId ?? undefined }
    : { duracionMin: conProcedimiento ? undefined : duracionFija }
  const filtroProfesional = servicioId ? { servicioIds: [servicioId] }
    : cambiaForma && itemId ? { itemCotizacionId: itemId, sesionEjecutadaId: sesionId }
    : undefined

  const elegirItem = (valor: string) => {
    setItemId(valor)
    // La sesión era del ítem anterior; al volver al original se recupera la suya.
    setSesionId(valor === itemOriginal ? sesionOriginal : null)
    setValue('slot', '')
    if (filtroActivo) setValue('profesional', '')
  }

  return (
    <form onSubmit={handleSubmit((v) => mutate({ values: v }))} className="space-y-4">
      {/* Mismo orden que al agendar: qué, dónde y con quién, sala y equipo, cuándo, detalles. */}
      <div className="space-y-1.5">
        <Label>{deVenta && !conProcedimiento ? 'Qué se hace (de la venta)' : 'Procedimiento'}{conProcedimiento && ' *'}</Label>
        {conProcedimiento ? (
          <Controller
            name="servicio"
            control={control}
            render={({ field }) => (
              <ServicioSelect
                value={field.value ?? ''}
                onValueChange={(v) => {
                  field.onChange(v)
                  setValue('slot', '')
                  if (filtroActivo) setValue('profesional', '')
                }}
                clinicaId={clinicaId}
              />
            )}
          />
        ) : deVenta ? (
          <Select value={itemId ?? ''} onValueChange={elegirItem}>
            <SelectTrigger>
              <SelectValue placeholder={cita.servicio_nombre || 'Ítem de la venta'}>
                {itemElegido?.descripcion ?? cita.servicio_nombre}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {itemsDeVenta.length === 0 && itemOriginal && (
                <SelectItem value={itemOriginal}>{cita.servicio_nombre || 'Ítem actual'}</SelectItem>
              )}
              {itemsDeVenta.map((i) => (
                <SelectItem key={i.item_id} value={i.item_id}>
                  {i.descripcion}{i.es_obsequio ? ' (obsequio)' : ''}
                  <span className="ml-1 text-xs text-muted-foreground">
                    {i.actual ? '· el de esta cita' : `· ${i.citas_restantes} de ${i.num_citas} por agendar`}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
            <p className="truncate">{cita.servicio_nombre || 'Consulta libre'}</p>
            {duracionFija ? (
              <p className="text-xs text-muted-foreground">{duracionFija} min</p>
            ) : null}
          </div>
        )}
        {errors.servicio && <p className="text-xs text-destructive">{errors.servicio.message}</p>}
      </div>

      {deVenta && esTratamiento && (
        <div className="space-y-1.5">
          <Label>Sesión del tratamiento</Label>
          {cargandoSesiones ? (
            <p className="py-1 text-xs text-muted-foreground">Cargando sesiones…</p>
          ) : (
            <Select
              value={sesionId ?? 'none'}
              onValueChange={(v) => {
                setSesionId(v === 'none' ? null : v)
                setValue('slot', '')
                if (filtroActivo) setValue('profesional', '')
              }}
            >
              <SelectTrigger><SelectValue placeholder="Sin asignar sesión" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— Sin asignar sesión —</SelectItem>
                {sesiones.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                    {s.procedimientos.length > 0 && (
                      <span className="ml-1 text-xs text-muted-foreground">({s.procedimientos.join(', ')})</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {cambiaSesion && duracionSesionElegida && duracionSesionElegida.minutos > 0 && (
            <OrigenDuracionSesion origen={duracionSesionElegida} />
          )}
        </div>
      )}

      {deVenta && cambiaForma && (
        <p className="text-xs text-muted-foreground">
          Cambia lo que se hace en la cita: elige de nuevo la hora, con la duración de lo nuevo.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Sede *</Label>
          <Controller
            name="sede"
            control={control}
            render={({ field }) => (
              <SedeSelect
                value={field.value}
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
                value={field.value}
                onValueChange={(v) => { field.onChange(v); setValue('slot', '') }}
                sedeId={sedeId}
                disabled={!sedeId}
                filtro={filtroProfesional}
                esperando={filtroActivo && conProcedimiento && (!sedeId || !servicioId) ? 'Elige sede y procedimiento primero' : undefined}
              />
            )}
          />
          {errors.profesional && <p className="text-xs text-destructive">{errors.profesional.message}</p>}
        </div>
      </div>

      {conSalas && (
        <div className="space-y-1.5">
          <Label>Cabina/consultorio y equipo</Label>
          <RecursosDeLaCita
            sedeId={sedeId}
            fechaInicio={slot || undefined}
            forma={forma}
            citaId={cita.id}
            value={recursos}
            onChange={setRecursos}
          />
        </div>
      )}

      <div className="space-y-1.5">
        <Label>Fecha *</Label>
        <Input
          type="date"
          min={todayISO()}
          className="max-w-[12rem]"
          {...register('fecha', { onChange: () => setValue('slot', '') })}
        />
        {errors.fecha && <p className="text-xs text-destructive">{errors.fecha.message}</p>}
      </div>

      <div className="space-y-1.5">
        <Label>Hora *</Label>
        <div className="rounded-md border p-2 bg-muted/20">
          <SlotPicker
            profesionalId={profesionalId}
            sedeId={sedeId}
            servicioId={conProcedimiento ? servicioId : undefined}
            {...slotsPorForma}
            fecha={fecha}
            value={slot}
            onSelect={(s) => setValue('slot', s)}
            onIrA={(s) => { setValue('fecha', s.slice(0, 10)); setValue('slot', s) }}
            citaId={cita.id}
            {...recursosParaEnviar(recursos)}
          />
        </div>
        {errors.slot && <p className="text-xs text-destructive">{errors.slot.message}</p>}
      </div>

      <div className="space-y-1.5">
        <Label>¿Cómo agendó el paciente? *</Label>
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
        <Label>Notas internas</Label>
        <Textarea rows={2} placeholder="Observaciones..." {...register('notas_internas')} />
      </div>

      {serverError && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 space-y-2">
          <p className="text-sm text-destructive">{serverError}</p>
          {/* El paciente ya tiene otra cita a esa hora: es un aviso, se puede guardar igual (M3-30). */}
          {(error as any)?.response?.data?.code === 'PACIENTE_CON_OTRA_CITA' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={handleSubmit((v) => mutate({ values: v, confirmarCruce: true }))}
            >
              Guardar de todas formas
            </Button>
          )}
        </div>
      )}

      {deudaError && (
        <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-3 space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-amber-900">No se puede reagendar</p>
              <p className="text-sm text-amber-800">
                El paciente tiene {deudaError.cuotas} {deudaError.cuotas === 1 ? 'cuota vencida' : 'cuotas vencidas'} por un total de {COP.format(parseFloat(deudaError.total))}.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                router.push(`/cartera?paciente=${cita.paciente}`)
                onCancel()
              }}
            >
              Ver cartera del paciente
            </Button>
            {canAprobarExcepcion && deudaError.cuotaIds.length > 0 && (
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

      <div className="flex gap-2 pt-1">
        <Button type="submit" size="sm" disabled={isPending}>
          {isPending ? 'Guardando...' : 'Guardar cambios'}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  )
}
