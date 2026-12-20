'use client'

import { useEffect, useState } from 'react'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, ArrowLeft, ArrowRight, Check, ChevronsUpDown, Info, Loader2, Search, X } from 'lucide-react'
import { colaboradoresApi } from '@/lib/api/colaboradores'
import { usuariosApi } from '@/lib/api/usuarios'
import { rolesApi } from '@/lib/api/roles'
import { clinicasApi } from '@/lib/api/clinicas'
import { authApi } from '@/lib/api/auth'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { PhoneInput } from '@/components/ui/phone-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { cn, todayISO } from '@/lib/utils'
import { useAuthStore } from '@/store/authStore'
import { hasPermission, PERM } from '@/lib/permissions'
import { GruposAtencionSelect, useGruposAtencion } from '@/components/colaboradores/GruposAtencionSelect'
import { PermisosExtraField, usePuedeAsignarPermisosExtra } from '@/components/colaboradores/PermisosExtraField'
import { toast } from '@/hooks/use-toast'
import type { Colaborador, HorarioColaborador } from '@/types/colaboradores'
import type { Rol, VistaAtencion } from '@/types/usuarios'
import { aValorLista, deValorLista, opcionesVista } from '@/components/configuracion/vistaAtencion'
import { useVistaAtencionClinica } from '@/hooks/usePestanasClinica'
import type { DiaSemana, HorarioSede } from '@/types/clinicas'

// ─── Constantes ───────────────────────────────────────────────

const DIAS: { value: DiaSemana; label: string }[] = [
  { value: 'lunes',     label: 'Lunes' },
  { value: 'martes',    label: 'Martes' },
  { value: 'miercoles', label: 'Miércoles' },
  { value: 'jueves',    label: 'Jueves' },
  { value: 'viernes',   label: 'Viernes' },
  { value: 'sabado',    label: 'Sábado' },
  { value: 'domingo',   label: 'Domingo' },
]

// ─── Schema ───────────────────────────────────────────────────

const createSchema = z.object({
  first_name: z.string().min(1, 'Requerido'),
  last_name: z.string().min(1, 'Requerido'),
  email: z.string().email('Correo inválido'),
  numero_documento: z.string().min(1, 'Requerido'),
  telefono: z.string().optional(),
  role_id: z.string().min(1, 'Selecciona un rol'),
  sede_principal: z.string().min(1, 'Selecciona una sede'),
  sedes_ids: z.array(z.string()),
  tipo_contrato: z.enum(['empleado', 'contratista', 'socio']),
  fecha_ingreso: z.string().min(1, 'Requerido'),
  especialidades: z.array(z.string()),
  es_profesional: z.boolean().optional(),
  grupos: z.array(z.string()),
})

const editSchema = createSchema.omit({ email: true, sede_principal: true }).extend({
  activo: z.boolean(),
  numero_documento: z.string().optional(),
  sede_principal: z.string().optional(), // puede ser null/vacío en colaboradores sin sede asignada
})

type CreateForm = z.infer<typeof createSchema>
type EditForm = z.infer<typeof editSchema>

// Mapea errores por campo devueltos por el backend (DRF) a los inputs del form
function applyServerFieldErrors(
  data: any,
  setError: (name: any, error: { message: string }) => void,
  knownFields: string[],
) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  for (const field of knownFields) {
    const msg = data[field]
    if (msg) setError(field, { message: Array.isArray(msg) ? String(msg[0]) : String(msg) })
  }
}


// ─── Multi-select buscable para especialidades ────────────────

function EspecialidadesSelect({
  value = [],
  onChange,
}: {
  value: string[]
  onChange: (v: string[]) => void
}) {
  const { data: servicios } = useQuery({
    queryKey: ['servicios', 'activos'],
    queryFn: () => clinicasApi.servicios.activos(),
  })
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')

  const opciones = servicios ?? []
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

  const termino = q.trim().toLowerCase()
  const filtradas = termino
    ? opciones.filter((s) => s.nombre.toLowerCase().includes(termino))
    : opciones
  const seleccionadas = opciones.filter((s) => value.includes(s.id))

  if (servicios && !servicios.length) return (
    <p className="text-xs text-muted-foreground">No hay procedimientos activos</p>
  )

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setQ('') }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" role="combobox"
            className="w-full justify-between font-normal">
            <span className={cn(!seleccionadas.length && 'text-muted-foreground')}>
              {seleccionadas.length
                ? `${seleccionadas.length} procedimiento${seleccionadas.length > 1 ? 's' : ''}`
                : 'Seleccionar procedimientos…'}
            </span>
            <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
          <div className="flex items-center border-b px-3">
            <Search className="h-4 w-4 shrink-0 opacity-50" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar procedimiento…"
              className="flex h-9 w-full bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted-foreground" />
          </div>
          <div className="max-h-60 overflow-y-auto p-1">
            {filtradas.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground text-center">Sin resultados</p>
            ) : filtradas.map((s) => {
              const checked = value.includes(s.id)
              return (
                <button key={s.id} type="button" onClick={() => toggle(s.id)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent',
                    checked && 'font-medium',
                  )}>
                  <Check className={cn('h-4 w-4 shrink-0', checked ? 'opacity-100 text-primary' : 'opacity-0')} />
                  <span className="truncate">{s.nombre}</span>
                </button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>

      {seleccionadas.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {seleccionadas.map((s) => (
            <Badge key={s.id} variant="secondary" className="gap-1 pr-1">
              {s.nombre}
              <button type="button" onClick={() => toggle(s.id)}
                className="rounded-sm hover:bg-muted-foreground/20" aria-label={`Quitar ${s.nombre}`}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Checkbox group para sedes ────────────────────────────────

function SedesCheckboxes({
  value = [],
  onChange,
  sedePrincipalId,
  sedes,
}: {
  value: string[]
  onChange: (v: string[]) => void
  sedePrincipalId: string
  sedes: { id: string; nombre: string }[]
}) {
  const toggle = (id: string) => {
    if (id === sedePrincipalId) return  // la sede principal no se puede quitar desde aquí
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  }

  if (!sedes.length) return (
    <p className="text-xs text-muted-foreground">No hay sedes activas</p>
  )

  return (
    <div className="grid grid-cols-2 gap-2">
      {sedes.map((s) => {
        const isPrincipal = s.id === sedePrincipalId
        const checked = isPrincipal || value.includes(s.id)
        return (
          <label
            key={s.id}
            className={cn(
              'flex items-center gap-2.5 rounded-lg border px-3 py-2 cursor-pointer text-sm transition-colors',
              isPrincipal
                ? 'border-primary/60 bg-primary/10 text-primary font-medium opacity-70 cursor-default'
                : checked
                  ? 'border-primary/40 bg-primary/5 text-primary font-medium'
                  : 'border-gray-200 hover:border-gray-300 text-muted-foreground'
            )}
          >
            <input
              type="checkbox"
              className="accent-primary"
              checked={checked}
              disabled={isPrincipal}
              onChange={() => toggle(s.id)}
            />
            <span className="truncate">
              {s.nombre}
              {isPrincipal && <span className="ml-1 text-xs opacity-70">(principal)</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}

// ─── Sección de horarios (solo en edición) ────────────────────
// Por defecto el colaborador atiende en el horario de la sede. Cada día se
// puede marcar como horario especial o como "no atiende"; volver a "Igual a la
// sede" borra el registro del día.

type ModoDia = 'sede' | 'especial' | 'no_atiende'

const hhmm = (t: string | null | undefined) => (t ?? '').slice(0, 5)

function errorHorario(err: unknown) {
  const data = (err as any)?.response?.data
  const primero = data && typeof data === 'object'
    ? Object.values(data).flat().find((v) => typeof v === 'string')
    : null
  return (primero as string) || 'No se pudo guardar el horario.'
}

function DiaHorarioRow({
  colaboradorId,
  sedeId,
  dia,
  rangoSede,
  horario,
}: {
  colaboradorId: string
  sedeId: string
  dia: { value: DiaSemana; label: string }
  rangoSede?: [string, string]
  horario?: HorarioColaborador
}) {
  const qc = useQueryClient()
  const modoGuardado: ModoDia = !horario ? 'sede' : horario.no_atiende ? 'no_atiende' : 'especial'
  const [modo, setModo] = useState<ModoDia>(modoGuardado)
  const [inicio, setInicio] = useState(hhmm(horario?.hora_inicio) || rangoSede?.[0] || '')
  const [fin, setFin] = useState(hhmm(horario?.hora_fin) || rangoSede?.[1] || '')

  useEffect(() => {
    setModo(modoGuardado)
    setInicio(hhmm(horario?.hora_inicio) || rangoSede?.[0] || '')
    setFin(hhmm(horario?.hora_fin) || rangoSede?.[1] || '')
  }, [horario?.id, horario?.no_atiende, horario?.hora_inicio, horario?.hora_fin]) // eslint-disable-line react-hooks/exhaustive-deps

  const guardarMut = useMutation({
    mutationFn: async (nuevo: ModoDia) => {
      if (nuevo === 'sede') {
        if (horario) await colaboradoresApi.horarios.delete(horario.id)
        return
      }
      const datos = nuevo === 'no_atiende'
        ? { no_atiende: true, hora_inicio: null, hora_fin: null }
        : { no_atiende: false, hora_inicio: inicio, hora_fin: fin }
      if (horario) await colaboradoresApi.horarios.update(horario.id, datos)
      else await colaboradoresApi.horarios.create({ colaborador: colaboradorId, sede: sedeId, dia_semana: dia.value, ...datos })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['colaborador-horarios', colaboradorId] }),
  })

  if (!rangoSede) {
    return (
      <div className="flex items-center gap-3 px-3 py-2 text-sm">
        <span className="w-24 shrink-0 font-medium text-muted-foreground">{dia.label}</span>
        <span className="text-xs text-muted-foreground">La sede no abre este día</span>
      </div>
    )
  }

  const cambiarModo = (nuevo: ModoDia) => {
    guardarMut.reset()
    setModo(nuevo)
    // El horario especial se guarda con su botón, después de elegir las horas.
    if (nuevo !== 'especial' && nuevo !== modoGuardado) guardarMut.mutate(nuevo)
  }

  const especialSinGuardar = modo === 'especial' && (
    modoGuardado !== 'especial' || inicio !== hhmm(horario?.hora_inicio) || fin !== hhmm(horario?.hora_fin)
  )

  return (
    <div className="space-y-1.5 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="w-24 shrink-0 font-medium text-muted-foreground">{dia.label}</span>
        <Select value={modo} onValueChange={(v) => cambiarModo(v as ModoDia)} disabled={guardarMut.isPending}>
          <SelectTrigger className="h-8 w-60 text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="sede">Igual a la sede ({rangoSede[0]}–{rangoSede[1]})</SelectItem>
            <SelectItem value="especial">Horario especial</SelectItem>
            <SelectItem value="no_atiende">No atiende</SelectItem>
          </SelectContent>
        </Select>
        {modo === 'especial' && (
          <div className="flex items-center gap-1.5">
            {/* El navegador muestra "07:00 a.m." más el reloj: con w-28 se cortaba. */}
            <Input type="time" className="h-8 w-[8.75rem] text-sm" value={inicio}
              onChange={(e) => { guardarMut.reset(); setInicio(e.target.value) }} />
            <span className="text-xs text-muted-foreground">a</span>
            <Input type="time" className="h-8 w-[8.75rem] text-sm" value={fin}
              onChange={(e) => { guardarMut.reset(); setFin(e.target.value) }} />
            {especialSinGuardar && (
              <Button type="button" size="sm" className="h-8 text-xs"
                disabled={!inicio || !fin || guardarMut.isPending}
                onClick={() => guardarMut.mutate('especial')}>
                Guardar
              </Button>
            )}
          </div>
        )}
        {guardarMut.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>
      {guardarMut.isError && (
        <p className="pl-[6.75rem] text-xs text-destructive">{errorHorario(guardarMut.error)}</p>
      )}
    </div>
  )
}

function HorariosSection({
  colaboradorId,
  sedes,
}: {
  colaboradorId: string
  sedes: { id: string; nombre: string; horario?: HorarioSede }[]
}) {
  const { data: horarios = [], isLoading } = useQuery({
    queryKey: ['colaborador-horarios', colaboradorId],
    queryFn: () => colaboradoresApi.horarios.list(colaboradorId),
    enabled: !!colaboradorId,
  })

  if (isLoading) return <p className="text-xs text-muted-foreground">Cargando horarios…</p>
  if (!sedes.length) return <p className="text-xs text-muted-foreground">Asígnale una sede para configurar su horario.</p>

  return (
    <div className="space-y-4">
      {sedes.map((sede) => (
        <div key={sede.id} className="space-y-1.5">
          {sedes.length > 1 && <p className="text-xs font-medium">{sede.nombre}</p>}
          <div className="divide-y rounded-lg border">
            {DIAS.map((dia) => (
              <DiaHorarioRow
                key={dia.value}
                colaboradorId={colaboradorId}
                sedeId={sede.id}
                dia={dia}
                rangoSede={sede.horario?.[dia.value]}
                horario={horarios.find((h) => h.sede === sede.id && h.dia_semana === dia.value)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── Layout del formulario ────────────────────────────────────

/** Sección con título y descripción a la izquierda y sus campos en dos columnas a la derecha. */
function Seccion({ titulo, descripcion, children }: { titulo: string; descripcion: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4 border-t pt-6 first:border-t-0 first:pt-0 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
      <div>
        <h3 className="text-sm font-semibold">{titulo}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{descripcion}</p>
      </div>
      <div className="grid content-start gap-4 sm:grid-cols-2">{children}</div>
    </section>
  )
}

function Campo({ label, ayuda, error, className, children }: {
  label: string
  ayuda?: string
  error?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label>{label}</Label>
      {children}
      {ayuda && <p className="text-xs leading-relaxed text-muted-foreground">{ayuda}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function iniciales(nombre: string) {
  const partes = nombre.trim().split(/\s+/).filter(Boolean)
  if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase()
  return nombre.slice(0, 2).toUpperCase()
}

// ─── Asistente de creación ────────────────────────────────────

type PasoId = 'personales' | 'acceso' | 'atencion' | 'sedes'

/** Pasos del asistente para crear un usuario; `campos` se validan al avanzar. */
const PASOS: { id: PasoId; titulo: string; explicacion: string; campos: string[] }[] = [
  {
    id: 'personales',
    titulo: 'Datos personales',
    explicacion: 'Cómo aparece en la agenda, las atenciones y los documentos. Al terminar le llegará un correo de invitación para crear su contraseña.',
    campos: ['first_name', 'last_name', 'numero_documento', 'telefono', 'email'],
  },
  {
    id: 'acceso',
    titulo: 'Rol y acceso',
    explicacion: 'El rol define qué puede ver y hacer en CliniQ (por ejemplo, recepción no ve la historia clínica). Que atienda pacientes es aparte: actívalo si debe aparecer en la agenda, sea cual sea su rol.',
    campos: ['role_id', 'es_profesional'],
  },
  {
    id: 'atencion',
    titulo: 'Qué atiende',
    explicacion: 'Los grupos de atención reúnen a quienes hacen lo mismo, como «Esteticistas» o «Médicos estéticos». En vez de marcar procedimiento por procedimiento, agrégalo a su grupo y realizará todo lo que tenga asignado el grupo.',
    campos: ['grupos', 'especialidades'],
  },
  {
    id: 'sedes',
    titulo: 'Sedes y vinculación',
    explicacion: 'Dónde trabaja, a qué sedes tiene acceso y desde cuándo. Las sedes también limitan lo que ve en el sistema, no solo dónde atiende.',
    campos: ['sede_principal', 'fecha_ingreso', 'tipo_contrato', 'sedes_ids'],
  },
]

function valoresIniciales(): CreateForm {
  return {
    first_name: '',
    last_name: '',
    email: '',
    telefono: '',
    role_id: '',
    numero_documento: '',
    sede_principal: '',
    tipo_contrato: 'empleado',
    especialidades: [],
    grupos: [],
    sedes_ids: [],
    fecha_ingreso: todayISO(),
    es_profesional: false,
  }
}

// ─── Modal ────────────────────────────────────────────────────

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  colaborador?: Colaborador | null
  puedeAgregar?: boolean
}

export function ColaboradorDialog({ open, onOpenChange, colaborador, puedeAgregar = true }: Props) {
  const qc = useQueryClient()
  const isEdit = !!colaborador

  // Fetch full detail when editing to ensure fresh sedes/especialidades/etc.
  const { data: colaboradorDetail, isLoading: isLoadingDetail } = useQuery({
    queryKey: ['colaborador-detail', colaborador?.id],
    queryFn: () => colaboradoresApi.get(colaborador!.id),
    enabled: open && !!colaborador?.id,
  })

  // Fetch user-level fields (first_name, last_name, telefono) from the usuarios
  // endpoint, since the colaboradores serializer may not expose them.
  const { data: usuarioDetail, isLoading: isLoadingUsuario } = useQuery({
    queryKey: ['usuario-detail-colab', colaborador?.user],
    queryFn: () => usuariosApi.get(colaborador!.user),
    enabled: open && !!colaborador?.user,
  })

  // Roles dinámicos — excluye superadmin
  const { data: rolesData = [] } = useQuery<Rol[]>({
    queryKey: ['roles'],
    queryFn: () => rolesApi.list(),
    staleTime: 5 * 60 * 1000,
    enabled: open,
  })
  const roles = rolesData.filter(r => r.activo && r.slug !== 'superadmin')

  // Vista al atender propia de esta persona (null = la de su rol). Se guarda en
  // el usuario, aparte del colaborador, al guardar el formulario: solo la ve
  // quien puede editar usuarios (gestionar colaboradores no alcanza).
  const puedeCambiarVista = hasPermission(useAuthStore((st) => st.user), PERM.USUARIOS_EDITAR)
  const puedeAsignarExtra = usePuedeAsignarPermisosExtra(usuarioDetail)
  const { vista: vistaClinica } = useVistaAtencionClinica()
  const vistaGuardada = usuarioDetail?.vista_atencion ?? null
  const [vistaUsuario, setVistaUsuario] = useState<VistaAtencion | null>(null)
  useEffect(() => { setVistaUsuario(vistaGuardada) }, [usuarioDetail?.id, vistaGuardada])

  // Sedes
  const { data: sedesData } = useQuery({
    queryKey: ['sedes'],
    queryFn: () => clinicasApi.sedes.list({ activa: true }),
    enabled: open,
  })
  const sedes = sedesData?.results ?? []

  // Colaborador-model fields come from the detail (or fall back to the list item).
  // User-model fields (first_name, last_name, telefono) come from /usuarios/{id}/
  // because the colaboradores serializer may not expose them individually.
  const editSrc = colaboradorDetail ?? (isEdit ? colaborador : null)
  const editValues: EditForm | undefined = editSrc ? {
    first_name:       usuarioDetail?.first_name       || editSrc.first_name       || '',
    last_name:        usuarioDetail?.last_name        || editSrc.last_name        || '',
    telefono:         usuarioDetail?.telefono         ?? editSrc.telefono         ?? '',
    numero_documento: editSrc.numero_documento ?? '',
    role_id:          editSrc.role_id          ?? usuarioDetail?.role_id ?? '',
    sede_principal:   editSrc.sede_principal   ?? '',
    sedes_ids:        editSrc.sedes            ?? [],
    tipo_contrato:    editSrc.tipo_contrato    ?? 'empleado',
    fecha_ingreso:    editSrc.fecha_ingreso    ?? '',
    especialidades:   editSrc.especialidades_detalle?.map((e) => e.id) ?? editSrc.especialidades ?? [],
    grupos:           editSrc.grupos           ?? [],
    activo:           editSrc.activo           ?? true,
    es_profesional:   editSrc.es_profesional   ?? false,
  } : undefined

  // Create form
  const createForm = useForm<CreateForm>({
    resolver: zodResolver(createSchema),
    defaultValues: valoresIniciales(),
  })

  // Edit form — `values` auto-syncs when editValues changes (no useEffect needed)
  const editForm = useForm<EditForm>({
    resolver: zodResolver(editSchema),
    values: editValues,
  })

  // Pasos del asistente de creación. "Qué atiende" solo aplica a quien atiende pacientes.
  const [paso, setPaso] = useState(0)
  const pasos = PASOS.filter((p) => p.id !== 'atencion' || !!createForm.watch('es_profesional'))
  const pasoActual = pasos[Math.min(paso, pasos.length - 1)]
  const esUltimoPaso = paso >= pasos.length - 1

  useEffect(() => {
    if (!open && !colaborador) {
      createForm.reset(valoresIniciales())
      setPaso(0)
    }
  }, [open, colaborador])

  // Cada paso abre con el cursor en su primer campo: se puede crear un usuario solo con teclado.
  useEffect(() => {
    if (!open || isEdit) return
    const t = setTimeout(() => {
      // Selects y selectores propios no exponen ref: ahí no hay a dónde mover el foco.
      try { createForm.setFocus(pasoActual.campos[0] as keyof CreateForm) } catch { /* sin ref */ }
    }, 50)
    return () => clearTimeout(t)
  }, [open, isEdit, paso]) // eslint-disable-line react-hooks/exhaustive-deps

  async function siguientePaso() {
    const ok = await createForm.trigger(pasoActual.campos as (keyof CreateForm)[])
    if (ok) setPaso((p) => Math.min(p + 1, pasos.length - 1))
  }

  // Grupos de atención (para mostrar lo que hereda y avisar antes de vaciar uno)
  const { data: gruposAtencion = [] } = useGruposAtencion(open)
  const filtroPorProcedimiento = Boolean(useAuthStore((st) => st.user?.filtrar_profesionales_por_procedimiento))
  const gruposAlAbrir = colaboradorDetail?.grupos_detalle ?? []
  // Grupos asignados a procedimientos en los que es el único miembro disponible.
  const gruposQueDependenDeEl = gruposAlAbrir.filter((g) => g.depende_de_el)

  const createMut = useMutation({
    mutationFn: colaboradoresApi.create,
    onSuccess: (data, variables) => {
      qc.invalidateQueries({ queryKey: ['colaboradores'] })
      qc.invalidateQueries({ queryKey: ['mi-plan'] })
      if (data.invitacion_error) {
        // Se creó igual; antes un correo caído impedía dar de alta (QA-12).
        toast({
          title: 'Colaborador creado, pero no salió la invitación',
          description: 'Reenvíala desde la lista de colaboradores cuando el correo funcione.',
        })
      } else {
        authApi.invitar(variables.email).catch(() => {})
      }
      onOpenChange(false)
    },
    onError: (err: any) => {
      const data = err?.response?.data
      applyServerFieldErrors(data, createForm.setError, Object.keys(createSchema.shape))
      // Lleva al paso donde está el primer campo con error (p. ej. correo repetido).
      if (data && typeof data === 'object') {
        const indice = pasos.findIndex((p) => p.campos.some((c) => c in data))
        if (indice >= 0) setPaso(indice)
      }
    },
  })

  const editMut = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: EditForm }) => {
      console.log('PATCH colaborador payload:', JSON.stringify(data, null, 2))
      const res = await colaboradoresApi.update(id, data)
      if (colaborador && puedeCambiarVista && vistaUsuario !== vistaGuardada) {
        await usuariosApi.update(colaborador.user, { vista_atencion: vistaUsuario })
      }
      return res
    },
    onSuccess: (res) => {
      console.log('PATCH colaborador response:', JSON.stringify(res, null, 2))
      qc.invalidateQueries({ queryKey: ['colaboradores'] })
      qc.invalidateQueries({ queryKey: ['usuario-detail-colab', colaborador?.user] })
      qc.invalidateQueries({ queryKey: ['colaborador-detail', colaborador?.id] })
      qc.invalidateQueries({ queryKey: ['mi-plan'] })
      onOpenChange(false)
    },
    onError: (err: any) => {
      console.error('PATCH colaborador error:', err?.response?.data)
      applyServerFieldErrors(err?.response?.data, editForm.setError, Object.keys(editSchema.shape))
    },
  })

  const onCreateSubmit = (data: CreateForm) => createMut.mutate(
    data.es_profesional ? data : { ...data, grupos: [], especialidades: [] },
  )
  // Si algo no pasa la validación, lleva al paso donde está el error: los demás
  // pasos no se ven y crear "no hacía nada".
  const onCreateInvalid = (errors: Record<string, unknown>) => {
    const indice = pasos.findIndex((p) => p.campos.some((c) => c in errors))
    if (indice >= 0) setPaso(indice)
    else toast({ title: 'Revisa los datos', description: 'Hay un campo con error que no se puede corregir en este paso.' })
  }
  const onEditSubmit = (data: EditForm) => {
    if (!colaborador) return
    // La API prohíbe enviar sedes_ids cuando sede_principal es null
    const payload: EditForm = !data.sede_principal
      ? { ...data, sedes_ids: [] }
      : data
    editMut.mutate({ id: colaborador.id, data: payload })
  }

  const isPending = createMut.isPending || editMut.isPending
  const serverError = (createMut.error || editMut.error) as any
  // Si el backend devolvió errores por campo (email, etc.) ya se muestran junto al input;
  // el mensaje genérico de abajo solo aplica cuando no hay un campo conocido que los muestre.
  const serverErrorData = serverError?.response?.data
  // Campos que se ven ahora mismo y muestran su error junto al input. Las sedes
  // adicionales solo aparecen con más de una sede; "Qué atiende", solo si atiende.
  const camposVisibles = (isEdit ? Object.keys(editSchema.shape) : pasoActual.campos).filter((c) =>
    (c !== 'sedes_ids' || sedes.length > 1) &&
    (!['grupos', 'especialidades'].includes(c) || !!(isEdit ? editForm.watch('es_profesional') : createForm.watch('es_profesional'))),
  )
  // Errores del backend sin un campo visible donde mostrarse: van al aviso general.
  const erroresSinCampo =
    serverErrorData && typeof serverErrorData === 'object' && !Array.isArray(serverErrorData)
      ? Object.entries(serverErrorData)
          .filter(([k]) => !camposVisibles.includes(k) && !['detail', 'error', 'code'].includes(k))
          .map(([, v]) => (Array.isArray(v) ? String(v[0]) : typeof v === 'string' ? v : ''))
          .filter(Boolean)
      : []
  const hasFieldSpecificError =
    !!serverErrorData &&
    typeof serverErrorData === 'object' &&
    !Array.isArray(serverErrorData) &&
    Object.keys(serverErrorData).some((k) => camposVisibles.includes(k)) &&
    erroresSinCampo.length === 0

  // Campos compartidos entre crear y editar, agrupados en bloques. La edición los
  // muestra como secciones de un formulario; la creación, como pasos de un asistente.
  // `camposExtra` agrega lo que solo existe en un modo (correo al crear, estado al editar).
  const renderBloques = (
    control: any,
    errors: any,
    watchRoleId: string,
    watchSedePrincipal: string,
    watchEsProfesional: boolean | undefined,
    watchGrupos: string[] | undefined,
    setEsProfesional: (value: boolean) => void,
    camposExtra: { personales?: React.ReactNode; acceso?: React.ReactNode; avisoEsProfesional?: React.ReactNode; avisoGrupos?: React.ReactNode },
  ) => {
    // "Atiende pacientes" lo decide solo el check del usuario, no el rol.
    const selectedRol = roles.find(r => r.id === watchRoleId)
    const gruposElegidos = gruposAtencion.filter((g) => (watchGrupos ?? []).includes(g.id))
    const heredados = Array.from(
      new Map(gruposElegidos.flatMap((g) => g.procedimientos_detalle).map((p) => [p.id, p])).values(),
    ).sort((a, b) => a.nombre.localeCompare(b.nombre))

    return {
      personales: (
        <>
          <Campo label="Nombres" error={errors.first_name?.message}>
            <Controller name="first_name" control={control}
              render={({ field }) => <Input {...field} value={field.value ?? ''} placeholder="Ana" />} />
          </Campo>
          <Campo label="Apellidos" error={errors.last_name?.message}>
            <Controller name="last_name" control={control}
              render={({ field }) => <Input {...field} value={field.value ?? ''} placeholder="García" />} />
          </Campo>
          <Campo label="Número de documento" error={errors.numero_documento?.message}>
            <Controller name="numero_documento" control={control}
              render={({ field }) => <Input {...field} value={field.value ?? ''} placeholder="CC / NIT / Pasaporte" />} />
          </Campo>
          <Campo label="Teléfono" error={errors.telefono?.message}>
            <Controller name="telefono" control={control}
              render={({ field }) => (
                <PhoneInput value={field.value ?? ''} onChange={field.onChange} error={Boolean(errors.telefono)} />
              )} />
          </Campo>
          {camposExtra.personales}
        </>
      ),

      acceso: (
        <>
          <Campo label="Rol" error={errors.role_id?.message}>
            <Controller name="role_id" control={control}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value)
                    // Al elegir el rol Profesional, "Atiende pacientes" se activa por
                    // defecto; se puede desmarcar.
                    if (roles.find(r => r.id === value)?.slug === 'profesional') setEsProfesional(true)
                  }}
                >
                  <SelectTrigger><SelectValue placeholder="Seleccionar rol" /></SelectTrigger>
                  <SelectContent>
                    {roles.map(r => <SelectItem key={r.id} value={r.id}>{r.nombre}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
          </Campo>
          {camposExtra.acceso}

          {/* ¿Atiende pacientes? Junto al rol, porque de esto depende aparecer en la agenda.
              Lo decide solo este check, sea cual sea el rol. */}
          {selectedRol && (
            <Controller name="es_profesional" control={control}
              render={({ field }) => (
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="flex items-center gap-3 rounded-lg border px-4 py-3 cursor-pointer select-none">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">Atiende pacientes</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Aparecerá en la agenda y podrá atender citas: escribir en la historia clínica,
                        editar antecedentes, subir fotos, gestionar consentimientos y registrar los
                        insumos que use, sin importar su rol.
                      </p>
                    </div>
                    <Switch checked={!!field.value} onCheckedChange={field.onChange} />
                  </label>
                  {camposExtra.avisoEsProfesional}
                </div>
              )} />
          )}
        </>
      ),

      atencion: (
        <>
          <Campo
            label="Grupos de atención"
            className="sm:col-span-2"
            error={errors.grupos?.message}
            ayuda="Realizará todos los procedimientos asignados a sus grupos, también los que se agreguen después. Si el grupo que necesitas no existe, escribe su nombre para crearlo."
          >
            <Controller name="grupos" control={control}
              render={({ field }) => (
                <GruposAtencionSelect modo="usuario" permitirCrear value={field.value ?? []} onChange={field.onChange} />
              )} />
            {camposExtra.avisoGrupos}
          </Campo>
          {gruposElegidos.length > 0 && (
            <div className="sm:col-span-2 rounded-lg border bg-muted/30 px-3.5 py-2.5">
              <p className="text-xs font-medium">Por sus grupos realizará</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {heredados.length
                  ? heredados.map((p) => p.nombre).join(', ')
                  : 'Sus grupos aún no tienen procedimientos asignados. Se asignan desde cada procedimiento o desde Grupos de atención.'}
              </p>
            </div>
          )}
          <Campo
            label="Otros procedimientos que realiza"
            className="sm:col-span-2"
            ayuda="Solo los que no vienen de sus grupos: algo puntual que hace esta persona y no el resto de su grupo."
          >
            <Controller name="especialidades" control={control}
              render={({ field }) => <EspecialidadesSelect value={field.value} onChange={field.onChange} />} />
          </Campo>
        </>
      ),

      sedes: (
        <>
          <Campo
            label="Sede principal"
            ayuda={sedes.length > 1 ? undefined : 'Solo verá la información de esta sede. Los administradores ven todas.'}
            error={errors.sede_principal?.message}
          >
            <Controller name="sede_principal" control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue placeholder="Sede" /></SelectTrigger>
                  <SelectContent>
                    {sedes.map((s) => <SelectItem key={s.id} value={s.id}>{s.nombre}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
          </Campo>
          <Campo label="Fecha de ingreso" error={errors.fecha_ingreso?.message}>
            <Controller name="fecha_ingreso" control={control}
              render={({ field }) => <Input type="date" {...field} value={field.value ?? ''} />} />
          </Campo>
          <Campo label="Tipo de contrato" error={errors.tipo_contrato?.message}>
            <Controller name="tipo_contrato" control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="empleado">Empleado</SelectItem>
                    <SelectItem value="contratista">Contratista</SelectItem>
                    <SelectItem value="socio">Socio</SelectItem>
                  </SelectContent>
                </Select>
              )} />
          </Campo>
          {/* Sedes adicionales — solo si hay más de una sede disponible */}
          {sedes.length > 1 && (
            <Campo
              label="Sedes a las que tiene acceso"
              ayuda="Además de atender en ellas, solo verá la agenda, caja, ingresos, inventario, compras y reportes de estas sedes. Los administradores ven todas."
              className="sm:col-span-2"
            >
              <Controller name="sedes_ids" control={control}
                render={({ field }) => (
                  <SedesCheckboxes value={field.value} onChange={field.onChange}
                    sedePrincipalId={watchSedePrincipal} sedes={sedes} />
                )} />
            </Campo>
          )}
        </>
      ),
    }
  }

  // Aviso cuando la clínica no filtra por procedimiento: los grupos aún no cambian la agenda.
  const avisoSinFiltro = !filtroPorProcedimiento && (
    <div className="sm:col-span-2 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        Hoy tu clínica ofrece todos los profesionales al agendar. Lo que elijas aquí se aplica cuando
        actives «Profesionales por procedimiento» en Configuración → Agenda y recordatorios.
      </span>
    </div>
  )

  const listaGrupos = (grupos: { nombre: string }[]) => grupos.map((g) => `«${g.nombre}»`).join(', ')

  const nombreEdit = [editForm.watch('first_name'), editForm.watch('last_name')].filter(Boolean).join(' ')
    || colaborador?.nombre_completo || ''
  const reactivacionBloqueada = isEdit && !colaborador?.activo && !puedeAgregar

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-3xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="px-6 py-4 pr-12 border-b shrink-0 space-y-0">
          {isEdit ? (
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                {iniciales(nombreEdit)}
              </div>
              <div className="min-w-0 text-left">
                <DialogTitle className="truncate">{nombreEdit || 'Editar colaborador'}</DialogTitle>
                <DialogDescription className="truncate">{colaborador?.email}</DialogDescription>
              </div>
            </div>
          ) : (
            <div className="text-left">
              <DialogTitle>Nuevo colaborador</DialogTitle>
              <DialogDescription>Le llegará un correo de invitación para crear su contraseña.</DialogDescription>
            </div>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          {isEdit ? (
            // ── EDIT FORM ──
            (isLoadingDetail || isLoadingUsuario) ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <form id="colaborador-form" onSubmit={editForm.handleSubmit(onEditSubmit)} className="space-y-6">
                {(() => {
                  const b = renderBloques(
                  editForm.control,
                  editForm.formState.errors,
                  editForm.watch('role_id'),
                  editForm.watch('sede_principal') ?? '',
                  editForm.watch('es_profesional'),
                  editForm.watch('grupos'),
                  (value) => editForm.setValue('es_profesional', value, { shouldDirty: true }),
                  {
                    avisoEsProfesional: !editForm.watch('es_profesional') && colaboradorDetail?.es_profesional && gruposQueDependenDeEl.length > 0 && (
                      <p className="text-xs text-amber-700">
                        Es el único miembro de {listaGrupos(gruposQueDependenDeEl)}, que está asignado a procedimientos.
                        No podrá dejar de atender pacientes hasta que el grupo tenga otro miembro o se quite de esos procedimientos.
                      </p>
                    ),
                    avisoGrupos: (() => {
                      const quitados = gruposQueDependenDeEl.filter((g) => !(editForm.watch('grupos') ?? []).includes(g.id))
                      return quitados.length > 0 && (
                        <p className="text-xs text-amber-700">
                          Es el único miembro de {listaGrupos(quitados)}: no se puede quitar mientras el grupo esté asignado a procedimientos.
                        </p>
                      )
                    })(),
                    acceso: (
                      <Controller name="activo" control={editForm.control}
                        render={({ field }) => (
                          <Campo label="Estado">
                            <label className={cn(
                              'flex h-10 items-center justify-between gap-3 rounded-md border px-3',
                              reactivacionBloqueada && !field.value ? 'cursor-not-allowed opacity-70' : 'cursor-pointer',
                            )}>
                              <span className="text-sm">{field.value ? 'Activo' : 'Inactivo'}</span>
                              <Switch
                                checked={field.value}
                                onCheckedChange={field.onChange}
                                disabled={reactivacionBloqueada && !field.value}
                              />
                            </label>
                            {reactivacionBloqueada && (
                              <p className="text-xs text-amber-600">
                                Límite de usuarios activos alcanzado. No es posible reactivarlo.
                              </p>
                            )}
                            {/* Desactivar no se bloquea (la persona pudo haberse ido), pero se avisa. */}
                            {!field.value && colaborador?.activo && gruposQueDependenDeEl.length > 0 && (
                              <p className="text-xs text-amber-700">
                                {listaGrupos(gruposQueDependenDeEl)} quedará sin miembros y sus procedimientos no se podrán agendar.
                              </p>
                            )}
                          </Campo>
                        )} />
                    ),
                  },
                  )
                  return (
                    <>
                      <Seccion titulo="Datos personales" descripcion="Cómo aparece en la agenda, las atenciones y los documentos.">
                        {b.personales}
                      </Seccion>
                      <Seccion titulo="Rol y acceso" descripcion="Qué puede ver y hacer en CliniQ, y si atiende pacientes.">
                        {b.acceso}
                        {editForm.watch('es_profesional') && puedeCambiarVista && (
                          <Campo
                            label="Vista al atender"
                            ayuda="Con qué pantalla registra sus atenciones. Las dos guardan lo mismo."
                          >
                            <Select value={aValorLista(vistaUsuario)} onValueChange={(v) => setVistaUsuario(deValorLista(v))}>
                              <SelectTrigger aria-label="Vista al atender"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {opcionesVista(
                                  roles.find((r) => r.id === editForm.watch('role_id'))?.vista_atencion ?? vistaClinica,
                                  'de su rol',
                                ).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </Campo>
                        )}
                        {usuarioDetail && puedeAsignarExtra && (
                          <PermisosExtraField
                            usuario={usuarioDetail}
                            rol={roles.find((r) => r.id === usuarioDetail.role_id)}
                          />
                        )}
                      </Seccion>
                      {editForm.watch('es_profesional') && (
                        <Seccion titulo="Qué atiende" descripcion="Los procedimientos que realiza: los de sus grupos de atención y, si hace falta, otros sueltos.">
                          {avisoSinFiltro}
                          {b.atencion}
                        </Seccion>
                      )}
                      <Seccion
                        titulo="Sedes y vinculación"
                        descripcion="Dónde trabaja, a qué sedes tiene acceso y desde cuándo. Las sedes también limitan lo que ve en el sistema, no solo dónde atiende."
                      >
                        {b.sedes}
                      </Seccion>
                    </>
                  )
                })()}

                {/* ── Horarios por sede (solo en edición) ── */}
                {colaborador && (
                  <Seccion titulo="Horarios" descripcion="Por defecto atiende en el horario de cada sede. Cambia solo los días en que tiene un horario especial o no atiende.">
                    <div className="sm:col-span-2">
                      <HorariosSection
                        colaboradorId={colaborador.id}
                        sedes={
                          // solo mostrar sedes a las que el colaborador pertenece
                          sedes.filter((s) => {
                            const sedesIds = editForm.watch('sedes_ids') ?? []
                            return s.id === editForm.watch('sede_principal') || sedesIds.includes(s.id)
                          })
                        }
                      />
                    </div>
                  </Seccion>
                )}
              </form>
            )
          ) : (
            // ── CREATE: asistente por pasos ──
            <form
              id="colaborador-form"
              onSubmit={(e) => {
                // Enter en un paso intermedio avanza en vez de crear.
                if (!esUltimoPaso) { e.preventDefault(); siguientePaso(); return }
                createForm.handleSubmit(onCreateSubmit, onCreateInvalid)(e)
              }}
              className="space-y-6"
            >
              {/* Bloqueo por límite de plan */}
              {!puedeAgregar && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3">
                  <AlertCircle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-sm text-amber-800">
                    Has alcanzado el límite de usuarios activos de tu plan. Desactiva un usuario existente o actualiza tu plan para agregar uno nuevo.
                  </p>
                </div>
              )}

              <ol className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                {pasos.map((p, i) => (
                  <li key={p.id} className="flex items-center gap-2">
                    {i > 0 && <span className="h-px w-5 bg-border" />}
                    <span className={cn(
                      'flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
                      i === paso ? 'bg-primary text-primary-foreground' : i < paso ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                    )}>
                      {i < paso ? <Check className="h-3 w-3" /> : <span className="tabular-nums">{i + 1}</span>}
                      {p.titulo}
                    </span>
                  </li>
                ))}
              </ol>

              {(() => {
                const b = renderBloques(
                  createForm.control,
                  createForm.formState.errors,
                  createForm.watch('role_id'),
                  createForm.watch('sede_principal'),
                  createForm.watch('es_profesional'),
                  createForm.watch('grupos'),
                  (value) => createForm.setValue('es_profesional', value, { shouldDirty: true }),
                  {
                    personales: (
                      <Campo label="Correo electrónico" className="sm:col-span-2" error={createForm.formState.errors.email?.message}>
                        <Input type="email" {...createForm.register('email')} placeholder="colaborador@clinica.com" />
                      </Campo>
                    ),
                  },
                )
                return (
                  <div className="space-y-5">
                    <div>
                      <h3 className="text-base font-semibold">{pasoActual.titulo}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{pasoActual.explicacion}</p>
                    </div>
                    {/* `key` por paso: sin ella React reutiliza los Controller por posición
                        y se cruzan los valores (el UUID del rol terminaba en «Nombres»). */}
                    <div key={pasoActual.id} className="grid content-start gap-4 sm:grid-cols-2">
                      {pasoActual.id === 'atencion' && avisoSinFiltro}
                      {b[pasoActual.id]}
                    </div>
                  </div>
                )
              })()}
            </form>
          )}

          {serverError && !hasFieldSpecificError && (
            <div className="mt-4 rounded-lg bg-destructive/8 border border-destructive/15 px-3.5 py-2.5">
              <p className="text-sm text-destructive">
                {serverError?.response?.data?.detail ||
                  serverError?.response?.data?.error ||
                  erroresSinCampo.join(' ') ||
                  'Ocurrió un error. Verifica los datos e intenta de nuevo.'}
              </p>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t px-6 py-4 flex items-center gap-3 bg-white sm:rounded-b-lg">
          {!isEdit && paso > 0 && (
            <Button variant="ghost" onClick={() => setPaso((p) => p - 1)} disabled={isPending}>
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Atrás
            </Button>
          )}
          <div className="ml-auto flex gap-3">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
              Cancelar
            </Button>
            {!isEdit && !esUltimoPaso ? (
              // `key` distinta al botón de crear: si React reutiliza el mismo <button>,
              // al llegar al último paso se vuelve submit antes de terminar el clic y envía.
              <Button key="siguiente" type="button" onClick={siguientePaso} disabled={!puedeAgregar}>
                Siguiente
                <ArrowRight className="h-4 w-4 ml-1.5" />
              </Button>
            ) : (
              <Button
                key="guardar"
                form="colaborador-form"
                type="submit"
                disabled={
                  isPending ||
                  (isEdit && (isLoadingDetail || isLoadingUsuario)) ||
                  (!isEdit && !puedeAgregar) ||
                  (reactivacionBloqueada && editForm.watch('activo') === true)
                }
              >
                {isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                {isEdit ? 'Guardar cambios' : 'Crear colaborador'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
