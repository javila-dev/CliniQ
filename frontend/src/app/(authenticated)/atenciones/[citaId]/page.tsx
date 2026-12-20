'use client'

import { use, useState, useRef, useEffect, useTransition } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, CheckCircle, Clock, ChevronLeft, ChevronRight, XCircle, Loader2, AlertTriangle, Stethoscope,
  MessageSquare, ClipboardList, Activity, FlaskConical, ListChecks, FileText, Camera, Package,
  PersonStanding, CheckCircle2, LayoutList, PenLine,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { agendaApi } from '@/lib/api/agenda'
import { pacientesApi } from '@/lib/api/pacientes'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { clinicasApi } from '@/lib/api/clinicas'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { LoadingState } from '@/components/shared/LoadingState'
import { PanelPaciente } from '@/components/atenciones/PanelPaciente'
import { TabMotivoConsulta } from '@/components/historia/TabMotivoConsulta'
import { TabAntecedentes } from '@/components/historia/TabAntecedentes'
import { TabExamenes } from '@/components/historia/TabExamenes'
import { TabPlanManejo } from '@/components/historia/TabPlanManejo'
import { TabOrdenesMedicas } from '@/components/historia/TabOrdenesMedicas'
import { TabFotos } from '@/components/historia/TabFotos'
import { TabMediciones } from '@/components/obesidad/TabMediciones'
import { TabZonas } from '@/components/historia/TabZonas'
import { TabInsumos } from '@/components/historia/TabInsumos'
import { SeccionPropia } from '@/components/historia/SeccionPropia'
import { FotosPorAngulo } from '@/components/historia/FotosPorAngulo'
import { guardarBorradoresDeNota, useRespuestasNota } from '@/components/historia/useBorradorNota'
import { camposFaltantes } from '@/components/historia/camposFaltantes'
import { IniciarAtencionWizard } from '@/components/atenciones/IniciarAtencionWizard'
import { AtencionSencilla } from '@/components/atenciones/sencilla/AtencionSencilla'
import { SelectorPlantilla } from '@/components/atenciones/SelectorPlantilla'
import { authApi } from '@/lib/api/auth'
import {
  FirmaProfesionalModal,
  citaRequiereFirmaProfesional,
  esErrorFirmaProfesional,
} from '@/components/atenciones/FirmaProfesionalModal'
import { useAtencionConfig } from '@/hooks/usePestanasClinica'
import { useNotaEnProgreso } from '@/store/notaEnProgresoStore'
import { useAuthStore } from '@/store/authStore'
import { canIniciarAtencion, hasPermission, PERM } from '@/lib/permissions'
import { estadoOperativo, progresoRecepcion } from '@/lib/recepcion'
import { EnlaceCambiarPasos, EtiquetaEstadoOperativo, PasosRecepcion, QueFalta } from '@/components/atenciones/EstadoPreparacion'
import { toast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import { cn, formatDate as formatFecha, formatTime, formatDuracion } from '@/lib/utils'
import type { CampoFaltante, NotaClinica } from '@/types/historia'

interface Props {
  params: Promise<{ citaId: string }>
}

// Pestañas del sistema: las de siempre, que un tipo de historia puede incluir.
const PESTANAS_SISTEMA: Record<string, { label: string; icon: typeof MessageSquare }> = {
  'motivo-consulta': { label: 'Motivo de Consulta', icon: MessageSquare },
  antecedentes: { label: 'Antecedentes', icon: ClipboardList },
  mediciones: { label: 'Seguimiento', icon: Activity },
  examenes: { label: 'Exámenes', icon: FlaskConical },
  'plan-manejo': { label: 'Plan de Manejo', icon: ListChecks },
  ordenes: { label: 'Órdenes Médicas', icon: FileText },
  fotos: { label: 'Fotos', icon: Camera },
  insumos: { label: 'Insumos', icon: Package },
  zonas: { label: 'Zonas', icon: PersonStanding },
}

const ATENCION_TAB_CARD_SCOPE =
  '[&_.rounded-lg.border]:bg-white [&_.rounded-lg.border]:shadow-sm [&_.rounded-lg.border]:transition-all [&_.rounded-lg.border]:duration-200 [&_.rounded-lg.border]:ease-out [&_.rounded-lg.border:hover]:-translate-y-0.5 [&_.rounded-lg.border:hover]:shadow-md [&_.aspect-square.rounded-md]:border [&_.aspect-square.rounded-md]:bg-white [&_.aspect-square.rounded-md]:shadow-sm [&_.aspect-square.rounded-md]:transition-all [&_.aspect-square.rounded-md]:duration-200 [&_.aspect-square.rounded-md]:ease-out [&_.aspect-square.rounded-md:hover]:-translate-y-0.5 [&_.aspect-square.rounded-md:hover]:shadow-md'

function getPacienteId(cita: { paciente?: unknown } | null | undefined): string | undefined {
  if (typeof cita?.paciente === 'string') return cita.paciente
  if (cita?.paciente && typeof cita.paciente === 'object' && 'id' in cita.paciente) {
    const id = (cita.paciente as { id?: unknown }).id
    return typeof id === 'string' ? id : undefined
  }
  return undefined
}

export default function AtencionCitaPage({ params }: Props) {
  const { citaId } = use(params)
  const router = useRouter()
  const searchParams = useSearchParams()
  const [isNavigating, startTransition] = useTransition()
  const queryClient = useQueryClient()
  const { tabsActivos } = useAtencionConfig()
  const { notaId: notaIdStore, citaId: citaDeLaNota, setNota, clear: clearNota } = useNotaEnProgreso()
  // Solo la nota de ESTA cita: una respuesta tardía de otra atención podía dejar
  // el borrador de otro paciente en el store y documentar en él (AT-05).
  const notaId = citaDeLaNota === citaId ? notaIdStore : null
  const { user } = useAuthStore()

  // ── Queries ────────────────────────────────────────────────────────────────

  const { data: cita, isLoading: loadingCita } = useQuery({
    queryKey: ['citas', citaId],
    queryFn: () => agendaApi.citas.get(citaId),
  })

  const { data: wizardConfig } = useQuery({
    queryKey: ['wizard-config'],
    queryFn: () => clinicasApi.wizardConfig.get(),
  })

  const pacienteId = getPacienteId(cita)

  const { data: paciente, isLoading: loadingPaciente } = useQuery({
    queryKey: ['pacientes', pacienteId],
    queryFn: () => pacientesApi.get(pacienteId!),
    enabled: Boolean(pacienteId),
  })

  // Zonas aparece en toda atención (antes solo si el procedimiento tenía grupos
  // de zonas); la clínica la puede apagar en Configuración.
  const tieneZonas = tabsActivos.zonas ?? true

  const { data: historiaData } = useQuery({
    queryKey: ['historias', pacienteId],
    queryFn: () => historiaClinicaApi.historias.list({ paciente: pacienteId! }),
    enabled: Boolean(pacienteId),
  })
  const historia = historiaData?.results[0]

  const { data: antecedentes } = useQuery({
    queryKey: ['antecedentes', pacienteId],
    queryFn: () => historiaClinicaApi.antecedentes.get(pacienteId!),
    enabled: Boolean(pacienteId),
  })

  const { data: notas } = useQuery({
    queryKey: ['historia', historia?.id, 'notas'],
    queryFn: () => historiaClinicaApi.historias.notas(historia!.id),
    enabled: Boolean(historia?.id),
  })

  // La nota en curso: su tipo de historia arma las pestañas.
  const { data: notaEnCurso } = useQuery({
    queryKey: ['notas', notaId],
    queryFn: () => historiaClinicaApi.notas.get(notaId!),
    enabled: Boolean(notaId),
  })
  const { data: tiposAtencion } = useQuery({
    queryKey: ['tipos-historia', 'atencion'],
    queryFn: () => historiaClinicaApi.tiposHistoria.list({ uso: 'atencion' }),
    enabled: Boolean(notaId),
    staleTime: 5 * 60_000,
  })
  const respuestas = useRespuestasNota(notaEnCurso)
  // La pantalla con que se atiende: la vista de la plantilla; se cambia cambiando de plantilla.
  const vista = notaEnCurso?.vista ?? 'completa'
  // Obligatorios que faltaban al intentar cerrar: se marcan en sus campos.
  const [faltan, setFaltan] = useState<CampoFaltante[]>([])
  const [verFaltan, setVerFaltan] = useState(false)

  const { mutate: cambiarTipo, isPending: cambiandoTipo } = useMutation({
    mutationFn: async (tipoId: string) => {
      await guardarBorradoresDeNota(notaId!)
      await historiaClinicaApi.notas.patch(notaId!, { tipo_historia: tipoId })
      // El PATCH devuelve solo lo editable: las secciones y la vista del tipo nuevo
      // vienen en la nota completa.
      return historiaClinicaApi.notas.get(notaId!)
    },
    onSuccess: (nota) => {
      queryClient.setQueryData(['notas', nota.id], nota)
      setFaltan([])
    },
    onError: (err) => toast.error('No se pudo cambiar el tipo de historia', mensajeDeError(err)),
  })

  // ── Crear borrador de nota al entrar a la atención ─────────────────────────
  const [notaFallo, setNotaFallo] = useState(false)

  // La pantalla clínica solo aplica cuando la atención está realmente en curso.
  // Para cualquier otro estado se muestra un gate (ver más abajo) y no se crea
  // borrador de nota.
  const enCurso = cita?.estado === 'en_curso'
  // Por cerrar › Falta la nota: la cita ya está completada y se documenta
  // después. "Completar atención" cierra la nota; la cita no cambia.
  const completandoNota = cita?.estado === 'completada' && searchParams.get('completar_nota') === '1'
  // Lo registrado después de la cita (o la nota pendiente) vuelve a Por cerrar.
  const volverA = completandoNota || searchParams.get('desde') === 'por-cerrar' ? '/atenciones?tab=por-cerrar' : '/atenciones'
  const documentable = enCurso || completandoNota
  const isReady = !loadingCita && !loadingPaciente && Boolean(cita) && Boolean(historia) && documentable

  useEffect(() => {
    if (!isReady || !historia || !cita) return
    if (notaId) return   // ya existe borrador para esta sesión
    let vigente = true
    historiaClinicaApi.notas.createBorrador(historia.id, cita.id)
      .then((nota) => {
        if (!vigente) return
        setNota(nota.id, cita.id)
        // Las pestañas leen las notas de la caché: sin esto, la primera vez
        // apuntaban a la nota de la visita anterior (p. ej. al subir fotos).
        queryClient.invalidateQueries({ queryKey: ['historia', historia.id, 'notas'] })
      })
      .catch((err) => {
        // Sin nota no se puede documentar: avisar en vez de dejar las pestañas en blanco.
        if (!vigente) return
        toast.error('No se pudo abrir la nota de esta atención', mensajeDeError(err, 'Recarga la página e intenta de nuevo.'))
        setNotaFallo(true)
      })
    return () => { vigente = false }
  }, [isReady, historia?.id, cita?.id])

  // Limpiar store al desmontar
  useEffect(() => () => clearNota(), [])

  // ── Sesión de tratamiento vinculada a esta cita ───────────────────────────

  const sesionCtx = cita?.sesion_tratamiento ?? null
  const [procsSel, setProcsSel] = useState<string[]>([])
  const [showSesionProcs, setShowSesionProcs] = useState(false)

  useEffect(() => {
    if (sesionCtx) setProcsSel(sesionCtx.procedimientos.map((p) => p.id))
  }, [sesionCtx?.sesion_id])

  function toggleProc(id: string) {
    setProcsSel((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])
  }

  // ── Completar atención ─────────────────────────────────────────────────────

  const { mutate: completar, isPending: completando } = useMutation({
    // Una sola llamada: el backend marca la sesión del tratamiento, completa la
    // nota y cierra la cita en una transacción. Antes eran tres y, si fallaba la
    // última, la atención quedaba trabada (AT-03). Reintentar es seguro.
    mutationFn: async () => {
      // Lo último escrito se guarda antes de cerrar la nota (AT-13).
      if (notaId) await guardarBorradoresDeNota(notaId)
      return agendaApi.citas.completarAtencion(citaId, {
        nota: notaId ?? undefined,
        ...(sesionCtx && sesionCtx.estado === 'pendiente' ? { procedimientos_ejecutados: procsSel } : {}),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['citas'] })
      clearNota()
      startTransition(() => router.push(volverA))
    },
    onError: (err: any) => {
      const data = err?.response?.data ?? {}
      if (data.code === 'CONSENTIMIENTOS_FALTANTES') {
        toast.error('Consentimientos faltantes', 'La sesión tiene consentimientos vencidos o sin firmar. Fírmalos antes de completar.')
      } else if (data.code === 'CAMPOS_OBLIGATORIOS' && Array.isArray(data.faltan)) {
        // El tipo pudo cambiar mientras se atendía: el servidor dice qué falta.
        setFaltan(data.faltan)
        setVerFaltan(true)
        queryClient.invalidateQueries({ queryKey: ['notas', notaId] })
      } else {
        toast.error('No se pudo completar la atención', mensajeDeError(err, 'Intenta de nuevo.'))
      }
    },
  })

  // ── Confirmar / bloquear completar ───────────────────────────────────────

  const [showBloqueoVacio, setShowBloqueoVacio] = useState(false)
  const [showConfirmCompletar, setShowConfirmCompletar] = useState(false)
  const [verificando, setVerificando] = useState(false)

  function handleCompletar() {
    // Sesión de tratamiento pendiente → primero confirmar qué procedimientos se hicieron
    if (sesionCtx && sesionCtx.estado === 'pendiente') { setShowSesionProcs(true); return }
    proceedCompletar()
  }

  async function proceedCompletar() {
    // Sin borrador de nota no hay nada documentado → bloqueo.
    if (!notaId) { setShowBloqueoVacio(true); return }
    setVerificando(true)
    try {
      // Sin esto, lo escrito hace menos de dos segundos no contaba como contenido.
      await guardarBorradoresDeNota(notaId)
    } catch (err) {
      setVerificando(false)
      toast.error('No se guardó lo último escrito', mensajeDeError(err, 'Revisa tu conexión y vuelve a intentar.'))
      return
    }
    try {
      const nota = await historiaClinicaApi.notas.get(notaId)
      queryClient.setQueryData(['notas', notaId], nota)
      const falta = camposFaltantes(nota)
      if (falta.length > 0) {
        setFaltan(falta)
        setVerFaltan(true)
        return
      }
      const tieneContenido =
        Object.keys(nota.respuestas ?? {}).length > 0 ||
        nota.motivo_consulta?.trim() ||
        nota.plan_manejo?.trim() ||
        (nota.examenes?.length ?? 0) > 0 ||
        (nota.ordenes?.length ?? 0) > 0 ||
        (nota.fotos?.length ?? 0) > 0 ||
        // Zonas, insumos y mediciones también son contenido (AT-15).
        (nota.otros_registros ?? 0) > 0
      // Si la clínica apagó todas las pestañas donde se escribe, no hay cómo
      // agregar contenido: antes la atención no se podía completar nunca.
      const dondeSeEscribe = ['motivo-consulta', 'plan-manejo', 'examenes', 'ordenes', 'fotos', 'zonas']
      const hayDondeDocumentar = nota.secciones?.length
        ? nota.secciones.some((sec) => !sec.archivada && (sec.clase === 'propia' || dondeSeEscribe.includes(sec.clave ?? '')))
        : dondeSeEscribe.some((tab) => tabsActivos[tab] ?? true) || tieneZonas
      if (!tieneContenido && hayDondeDocumentar) {
        // Nota vacía → no se puede completar (salida: Descartar).
        setShowBloqueoVacio(true)
        return
      }
      // Con contenido → siempre pedir confirmación explícita.
      setShowConfirmCompletar(true)
    } catch {
      // No se pudo verificar la nota → confirmación explícita igualmente.
      setShowConfirmCompletar(true)
    } finally {
      setVerificando(false)
    }
  }

  // ── Descartar atención ─────────────────────────────────────────────────────

  const [showDescartar, setShowDescartar] = useState(false)

  const { mutate: descartar, isPending: descartando } = useMutation({
    mutationFn: async (accion: 'cancelar' | 'desiniciar') => {
      const estado = accion === 'cancelar' ? 'cancelada' : 'en_espera'
      return agendaApi.citas.cambiarEstado(citaId, { estado })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['citas'] })
      clearNota()
      startTransition(() => router.push(volverA))
    },
    onError: (err) => toast.error('No se pudo descartar la atención', mensajeDeError(err)),
  })

  // ── Gate: atención aún no en curso ─────────────────────────────────────────

  const [wizardAbierto, setWizardAbierto] = useState(false)
  const [firmaProfesionalAbierta, setFirmaProfesionalAbierta] = useState(false)

  const { mutate: iniciarAtencion, isPending: iniciando } = useMutation({
    mutationFn: () => agendaApi.citas.cambiarEstado(citaId, { estado: 'en_curso' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['citas'] })
      queryClient.invalidateQueries({ queryKey: ['citas', citaId] })
    },
    onError: (err: any) => {
      const data = err?.response?.data ?? {}
      // El estado mostrado pudo quedar viejo (otra pestaña, la cola): se vuelve a cargar.
      queryClient.invalidateQueries({ queryKey: ['citas', citaId] })
      if (esErrorFirmaProfesional(err)) {
        setFirmaProfesionalAbierta(true)
      } else if (data.code === 'CONSENTIMIENTO_REQUERIDO') {
        toast.error('Consentimientos pendientes', `Falta firmar: ${(data.pendientes ?? []).join(', ')}`)
      } else if (data.code === 'PASOS_RECEPCION_PENDIENTES') {
        toast.error('Falta preparar al paciente', `Falta: ${(data.pendientes ?? []).join(', ')}. Lo completa recepción.`)
      } else {
        toast.error('No se pudo iniciar la atención', data.error ?? 'Revisa el estado de la cita.')
      }
    },
  })

  // ── Tab scroll carousel ────────────────────────────────────────────────────

  const [tabActivo, setTabActivo] = useState('motivo-consulta')
  const tabsScrollRef = useRef<HTMLDivElement>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)

  useEffect(() => {
    if (!isReady) return
    const el = tabsScrollRef.current
    if (!el) return
    const check = () => {
      setCanScrollLeft(el.scrollLeft > 0)
      setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    check()
    el.addEventListener('scroll', check)
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', check); ro.disconnect() }
  }, [isReady])

  // Alinea al borde del tab siguiente/anterior en vez de saltar un valor fijo
  // de píxeles, para no dejarlo cortado a la mitad. Nota: NO usar CSS
  // scroll-snap acá — "mandatory" pelea con el scrollTo/scrollBy programático
  // (el navegador reasienta a mitad de la animación) y el scroll se queda
  // trabado sin moverse; por eso la alineación se calcula a mano.
  function scrollTabs(dir: 'left' | 'right') {
    const el = tabsScrollRef.current
    if (!el) return
    const tabEls = Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]'))
    if (tabEls.length === 0) {
      el.scrollBy({ left: dir === 'left' ? -160 : 160, behavior: 'smooth' })
      return
    }
    const visibleStart = Math.round(el.scrollLeft)
    const visibleEnd = visibleStart + el.clientWidth
    const maxScroll = el.scrollWidth - el.clientWidth
    if (dir === 'right') {
      const next = tabEls.find((t) => t.offsetLeft + t.offsetWidth > visibleEnd + 2)
      const target = next ? next.offsetLeft - 4 : maxScroll
      el.scrollTo({ left: Math.min(maxScroll, target), behavior: 'smooth' })
    } else {
      const prev = [...tabEls].reverse().find((t) => t.offsetLeft < visibleStart - 2)
      el.scrollTo({ left: prev ? Math.max(0, prev.offsetLeft - 4) : 0, behavior: 'smooth' })
    }
  }

  // ── Render guard ───────────────────────────────────────────────────────────

  const minutosTranscurridos = cita?.fecha_inicio_real && !completandoNota
    ? Math.floor((Date.now() - new Date(cita.fecha_inicio_real).getTime()) / 60000)
    : null
  // Registrada días después: el reloj de la atención no dice nada útil.
  const registradaDespues = minutosTranscurridos !== null && minutosTranscurridos > 12 * 60

  // La vista va con la plantilla (tipo de historia) de la nota: se espera la nota
  // para no mostrar una vista y saltar a otra.
  const esperandoVista = documentable && !completandoNota && !registradaDespues && !notaFallo && !notaEnCurso
  if (loadingCita || (pacienteId && loadingPaciente) || esperandoVista) return <LoadingState rows={6} />
  if (!cita) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">No se pudo cargar esta atención.</p>
      </div>
    )
  }

  // La pantalla clínica solo se abre para citas en curso. Cualquier otra vía
  // (p.ej. el link "Ver" de la tabla de admin sobre una cita en espera) cae
  // aquí en vez de saltarse el wizard.
  if (!documentable) {
    const cerrada = ['completada', 'cancelada', 'no_asistio'].includes(cita.estado)
    // Sin los pasos de recepción no se inicia (el backend también lo exige).
    const progreso = progresoRecepcion(cita, wizardConfig)
    const estado = estadoOperativo(cita, progreso)
    const enEspera = cita.estado === 'en_espera'
    const lista = enEspera && progreso.listo
    const puedeIniciar = canIniciarAtencion(user) && lista
    const puedeCambiarPasos = hasPermission(user, PERM.CLINICAS_EDITAR)
    const onIniciar = () => {
      if (citaRequiereFirmaProfesional(cita)) setFirmaProfesionalAbierta(true)
      else iniciarAtencion()
    }

    const titulo = cerrada
      ? 'Esta atención ya está cerrada'
      : lista ? 'Listo para atender' : enEspera ? 'Faltan pasos de recepción' : 'Falta preparar al paciente'
    const detalle = cerrada
      ? 'No se puede documentar una atención en este estado.'
      : lista
        ? puedeIniciar
          ? 'Recepción terminó. Inicia la atención para empezar a documentar.'
          : 'Recepción terminó. El profesional puede iniciar la atención.'
        : null

    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="max-w-md w-full text-center space-y-4 rounded-xl border bg-white p-8 shadow-sm">
          <div className={cn(
            'mx-auto h-12 w-12 rounded-full flex items-center justify-center',
            lista ? 'bg-emerald-50' : 'bg-amber-50',
          )}>
            {lista
              ? <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              : <AlertTriangle className="h-6 w-6 text-amber-500" />}
          </div>
          <div className="space-y-1">
            <p className="text-base font-semibold">{titulo}</p>
            <p className="text-sm text-muted-foreground">
              {cita.paciente_nombre} · <span className="uppercase">{cita.servicio_nombre}</span>
            </p>
            <div className="flex justify-center pt-1">
              <EtiquetaEstadoOperativo estado={estado} />
            </div>
            {detalle && <p className="text-sm text-muted-foreground">{detalle}</p>}
          </div>

          {!cerrada && (
            <div className="space-y-2 rounded-lg bg-muted/40 px-3 py-3 text-left">
              <PasosRecepcion progreso={progreso} />
              <QueFalta progreso={progreso} />
            </div>
          )}

          {!cerrada && (
            <div className="flex flex-col gap-2">
              {lista ? (
                <>
                  {puedeIniciar && (
                    <Button onClick={onIniciar} disabled={iniciando}>
                      {iniciando && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
                      Iniciar atención
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => setWizardAbierto(true)}>
                    Revisar preparación
                  </Button>
                </>
              ) : (
                <Button onClick={() => setWizardAbierto(true)}>Preparar paciente</Button>
              )}
              {puedeCambiarPasos && <EnlaceCambiarPasos className="justify-center pt-1" />}
            </div>
          )}

          <Button variant="ghost" size="sm" asChild>
            <Link href="/atenciones">Volver a atenciones</Link>
          </Button>
        </div>

        <IniciarAtencionWizard
          citaId={wizardAbierto ? citaId : null}
          onIniciarAtencion={onIniciar}
          onClose={() => {
            setWizardAbierto(false)
            queryClient.invalidateQueries({ queryKey: ['citas', citaId] })
          }}
        />

        <FirmaProfesionalModal
          citaId={firmaProfesionalAbierta ? citaId : null}
          pacienteNombre={cita.paciente_nombre}
          onClose={() => setFirmaProfesionalAbierta(false)}
          onFirmado={() => {
            setFirmaProfesionalAbierta(false)
            iniciarAtencion()
          }}
        />
      </div>
    )
  }

  if (!pacienteId || !paciente) {
    return (
      <div className="p-6 space-y-3">
        <p className="text-sm font-medium">No se pudo cargar el paciente de esta atención.</p>
        <p className="text-sm text-muted-foreground">La cita cargó, pero falta la referencia del paciente o la consulta del paciente falló.</p>
        <Button variant="outline" size="sm" asChild>
          <Link href="/atenciones">Volver a atenciones</Link>
        </Button>
      </div>
    )
  }

  const dialogoDescartar = (
    <Dialog open={showDescartar} onOpenChange={setShowDescartar}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Descartar atención</DialogTitle>
          <DialogDescription>
            ¿Qué deseas hacer con esta atención?
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <button
            className="w-full text-left rounded-lg border p-3 hover:bg-muted/50 transition-colors space-y-0.5 disabled:opacity-50"
            disabled={descartando || isNavigating}
            onClick={() => descartar('desiniciar')}
          >
            <p className="text-sm font-medium">Desiniciar atención</p>
            <p className="text-xs text-muted-foreground">
              La cita vuelve a "En espera" para iniciarla después. Lo que ya registraste (nota, fotos, insumos) se conserva.
            </p>
          </button>
          <button
            className="w-full text-left rounded-lg border border-destructive/30 p-3 hover:bg-destructive/5 transition-colors space-y-0.5 disabled:opacity-50"
            disabled={descartando || isNavigating}
            onClick={() => descartar('cancelar')}
          >
            <p className="text-sm font-medium text-destructive">Cancelar cita</p>
            <p className="text-xs text-muted-foreground">
              La cita queda cancelada y no se podrá recuperar. Los insumos registrados vuelven al inventario.
            </p>
          </button>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setShowDescartar(false)} disabled={descartando}>
            Volver
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  const totalNotas = notas?.length ?? 0
  const totalFotos = notas?.reduce((acc, n) => acc + (n.fotos?.length ?? 0), 0) ?? 0

  const mostrarDatosGenerales = tabsActivos['datos-generales'] ?? true

  // Pestañas: las secciones del tipo de historia de la nota. Sin tipo (mientras
  // carga), las que la clínica dejó activas, como antes.
  const seccionesTipo = (notaEnCurso?.secciones ?? []).filter((sec) => !sec.archivada)
  type Pestana = { value: string; label: string; icon: typeof MessageSquare; clave?: string; seccionId?: string }
  const tabs: Pestana[] =
    seccionesTipo.length > 0
      ? seccionesTipo.flatMap((sec): Pestana[] => {
        if (sec.clase === 'propia') {
          return [{ value: `propia-${sec.id}`, label: sec.titulo, icon: PenLine, seccionId: sec.id }]
        }
        const base = sec.clave ? PESTANAS_SISTEMA[sec.clave] : undefined
        return base ? [{ value: sec.clave!, label: sec.titulo || base.label, icon: base.icon, clave: sec.clave }] : []
      })
      : Object.entries(PESTANAS_SISTEMA)
        .filter(([clave]) => (clave === 'zonas' ? tieneZonas : tabsActivos[clave] ?? true))
        .map(([clave, base]) => ({ value: clave, label: base.label, icon: base.icon, clave }))
  const tabValor = tabs.some((t) => t.value === tabActivo) ? tabActivo : tabs[0]?.value ?? 'motivo-consulta'
  const otrosTipos = (tiposAtencion ?? []).filter((t) => t.activo)
  const faltanIds = new Set(faltan.map((f) => f.campo_id))
  const seccionesConFaltantes = [...new Map(faltan.map((f) => [f.seccion_id, f.seccion])).entries()]

  function contenidoSistema(clave: string) {
    switch (clave) {
      case 'motivo-consulta':
        return historia && <TabMotivoConsulta historia={historia} notas={notas ?? []} notaId={notaId ?? undefined} />
      case 'antecedentes':
        return <TabAntecedentes pacienteId={paciente!.id} modoAtencion />
      case 'mediciones':
        return pacienteId && <TabMediciones pacienteId={pacienteId} notaId={notaId ?? undefined} citaId={citaId} />
      case 'examenes':
        return historia && <TabExamenes historia={historia} notaId={notaId ?? undefined} />
      case 'plan-manejo':
        return historia && <TabPlanManejo historia={historia} notas={notas ?? []} notaId={notaId ?? undefined} />
      case 'ordenes':
        return historia && <TabOrdenesMedicas historia={historia} notaId={notaId ?? undefined} citaId={citaId} />
      case 'fotos': {
        if (!historia) return null
        // Con ángulos (Frente, Perfil…), una casilla por ángulo arriba y la galería debajo.
        const angulos = seccionesTipo.find((sec) => sec.clave === 'fotos')?.config?.angulos ?? []
        return (
          <div className="space-y-6">
            {angulos.length > 0 && notaEnCurso && (
              <FotosPorAngulo
                notaId={notaEnCurso.id}
                historiaId={historia.id}
                angulos={angulos}
                fotos={notaEnCurso.fotos ?? []}
                editable={notaEnCurso.estado === 'borrador'}
                onCambio={() => queryClient.invalidateQueries({ queryKey: ['notas', notaEnCurso.id] })}
              />
            )}
            <TabFotos historia={historia} notas={notas ?? []} notaId={notaId ?? undefined} modoAtencion />
          </div>
        )
      }
      case 'insumos':
        return notaId && <TabInsumos notaId={notaId} sedeId={cita?.sede} />
      case 'zonas':
        return notaId && <TabZonas notaId={notaId} />
      default:
        return null
    }
  }

  // Completar la nota pendiente o registrar una atención pasada se hace en la
  // vista completa: la sencilla es la sesión de hoy, con su reloj.
  if (vista !== 'completa' && !completandoNota && !registradaDespues) {
    if (!historia) return <LoadingState rows={6} />
    return (
      <>
        <AtencionSencilla
          cita={cita}
          historia={historia}
          notas={notas ?? []}
          notaId={notaId}
          notaEnCurso={notaEnCurso}
          tipos={otrosTipos}
          cambiarTipo={cambiarTipo}
          cambiandoTipo={cambiandoTipo}
          respuestas={respuestas}
          contenidoSeccion={contenidoSistema}
          modo={vista}
          alergias={antecedentes?.personales?.alergicos ?? ''}
          onDescartar={() => setShowDescartar(true)}
          onTerminada={() => {
            queryClient.invalidateQueries({ queryKey: ['citas'] })
            clearNota()
            startTransition(() => router.push(volverA))
          }}
          navegando={isNavigating}
        />
        {dialogoDescartar}
      </>
    )
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-6 py-3 border-b bg-background sticky top-0 z-10 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="ghost" size="sm" asChild className="shrink-0">
            <Link href={volverA} aria-label="Volver a atenciones">
              <ArrowLeft className="h-4 w-4 xl:mr-1" />
              <span className="hidden xl:inline">Atenciones</span>
            </Link>
          </Button>
          <div className="h-4 w-px bg-border shrink-0" />
          {/* Una sola línea: con poco ancho se recorta en vez de partirse y montarse sobre lo demás. */}
          <div className="min-w-0 truncate text-sm">
            <span className="font-semibold">{cita.paciente_nombre}</span>
            <span className="text-muted-foreground ml-2 uppercase">· {cita.servicio_nombre}</span>
          </div>
          {completandoNota ? (
            <Badge variant="secondary" className="text-xs bg-amber-50 text-amber-800 border-amber-200 shrink-0">
              Nota pendiente · {formatFecha(cita.fecha_inicio)}
            </Badge>
          ) : registradaDespues ? (
            <Badge variant="secondary" className="text-xs bg-amber-50 text-amber-800 border-amber-200 shrink-0">
              Registrada después · {formatFecha(cita.fecha_inicio)}
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-xs bg-rose-50 text-rose-700 border-rose-200 shrink-0">
              En atención
            </Badge>
          )}
          {minutosTranscurridos !== null && !registradaDespues && (
            <span className="text-xs text-muted-foreground flex items-center gap-1 shrink-0">
              <Clock className="h-3 w-3" />
              {formatDuracion(minutosTranscurridos)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          {/* La plantilla: mismo lugar en las tres vistas. */}
          {!completandoNota && (
            <SelectorPlantilla nota={notaEnCurso} tipos={otrosTipos} onCambiar={cambiarTipo} cambiando={cambiandoTipo} />
          )}
          <span className="hidden text-xs text-muted-foreground 2xl:inline">{formatTime(cita.fecha_inicio)}</span>
          {/* La cita ya está completada: no hay nada que descartar. */}
          {!completandoNota && (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => setShowDescartar(true)}
              aria-label="Descartar"
              title="Descartar"
            >
              <XCircle className="h-4 w-4 xl:mr-1.5" />
              <span className="hidden xl:inline">Descartar</span>
            </Button>
          )}
          <Button size="sm" onClick={handleCompletar} disabled={completando || verificando || isNavigating}>
            {(completando || verificando || isNavigating)
              ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
              : <CheckCircle className="h-4 w-4 mr-1.5" />}
            {completando ? 'Completando…' : verificando ? 'Verificando…' : isNavigating ? 'Redirigiendo…' : completandoNota ? 'Cerrar nota' : 'Completar atención'}
          </Button>
        </div>
      </div>

      {/* Contexto de sesión de tratamiento */}
      {sesionCtx && (
        <div className="flex items-center gap-2 px-6 py-2 border-b bg-primary/5 text-xs min-w-0">
          <Stethoscope className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="font-medium shrink-0">
            Sesión {sesionCtx.numero}/{sesionCtx.total} · <span className="uppercase">{sesionCtx.tratamiento_nombre}</span>
          </span>
          {sesionCtx.procedimientos.length > 0 && (
            <span className="text-muted-foreground truncate">
              · incluye {sesionCtx.procedimientos.map((p) => p.nombre).join(', ')}
            </span>
          )}
        </div>
      )}

      {/* Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left — resumen clínico siempre visible */}
        <div className="w-52 shrink-0 border-r overflow-y-auto bg-muted/20">
          <PanelPaciente
            paciente={paciente}
            cita={cita}
            historia={historia}
            totalNotas={totalNotas}
            totalFotos={totalFotos}
            mostrarDatosGenerales={mostrarDatosGenerales}
          />
        </div>

        {/* Main — tabs */}
        <div className="flex-1 overflow-hidden flex flex-col min-w-0">
          <Tabs
            value={tabValor}
            onValueChange={setTabActivo}
            className={['flex flex-col flex-1 overflow-hidden', ATENCION_TAB_CARD_SCOPE].join(' ')}
          >
            {/* Tab bar con carousel — las flechas quedan siempre montadas (solo
                se atenúan/deshabilitan) para que no empujen el layout al
                aparecer o desaparecer; eso era lo que se sentía como un salto. */}
            <div className="bg-muted/20 flex items-center gap-1.5 overflow-hidden min-w-0 px-3 py-2">
              <button
                type="button"
                onClick={() => scrollTabs('left')}
                disabled={!canScrollLeft}
                className="shrink-0 h-8 w-8 rounded-full flex items-center justify-center border bg-white text-muted-foreground transition-opacity duration-200 hover:text-foreground hover:bg-muted disabled:opacity-0 disabled:pointer-events-none"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div
                ref={tabsScrollRef}
                className="flex-1 min-w-0 overflow-x-auto scroll-smooth"
                style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              >
                <TabsList className="h-auto bg-white rounded-full p-1 gap-1 w-max flex mx-auto">
                  {/* Solo el ícono; el nombre se ve en la pestaña activa y se
                      despliega al pasar el mouse o al llegar con el teclado. En
                      pantallas táctiles (sin hover) se ven todos los nombres. */}
                  {tabs.map((t) => (
                    <TabsTrigger
                      key={t.value}
                      value={t.value}
                      className="group rounded-full px-2.5 py-1.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors duration-200 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:px-3.5 [@media(hover:none)]:px-3.5 data-[state=active]:text-white data-[state=active]:font-semibold"
                    >
                      <t.icon className="h-4 w-4 shrink-0" />
                      <span className="max-w-0 overflow-hidden opacity-0 transition-[max-width,opacity,margin] duration-[350ms] ease-out group-hover:ml-1.5 group-hover:max-w-[12rem] group-hover:opacity-100 group-focus-visible:ml-1.5 group-focus-visible:max-w-[12rem] group-focus-visible:opacity-100 group-data-[state=active]:ml-1.5 group-data-[state=active]:max-w-[12rem] group-data-[state=active]:opacity-100 [@media(hover:none)]:ml-1.5 [@media(hover:none)]:max-w-[12rem] [@media(hover:none)]:opacity-100">
                        {t.label}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <button
                type="button"
                onClick={() => scrollTabs('right')}
                disabled={!canScrollRight}
                className="shrink-0 h-8 w-8 rounded-full flex items-center justify-center border bg-white text-muted-foreground transition-opacity duration-200 hover:text-foreground hover:bg-muted disabled:opacity-0 disabled:pointer-events-none"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* Datos Generales — se movió al botón "Datos generales" debajo
                del nombre en el panel lateral (PanelPaciente); ya no es tab. */}
            {tabs.map((t) => {
              const sinMargen = t.clave === 'insumos' || t.clave === 'zonas'
              const seccion = t.seccionId ? seccionesTipo.find((sec) => sec.id === t.seccionId) : undefined
              return (
                <TabsContent
                  key={t.value}
                  value={t.value}
                  className={cn('flex-1 overflow-y-auto mt-0', !sinMargen && 'px-6 py-5')}
                >
                  {seccion ? (
                    <SeccionPropia
                      seccion={seccion}
                      valores={respuestas.valores}
                      onCambio={respuestas.setValor}
                      estado={respuestas.estado}
                      faltan={faltanIds}
                    />
                  ) : contenidoSistema(t.clave!)}
                </TabsContent>
              )
            })}

          </Tabs>
        </div>
      </div>

      {dialogoDescartar}

      {/* Dialog: procedimientos ejecutados en la sesión */}
      <Dialog open={showSesionProcs} onOpenChange={setShowSesionProcs}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Stethoscope className="h-5 w-5 text-primary" />
              Procedimientos realizados
            </DialogTitle>
            <DialogDescription className="pt-1">
              {sesionCtx
                ? `Sesión ${sesionCtx.numero}/${sesionCtx.total} · ${sesionCtx.tratamiento_nombre}. Marca lo que se realizó en esta sesión.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-1">
            {sesionCtx && sesionCtx.procedimientos.length === 0 && (
              <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                Este tipo de sesión no tiene procedimientos en el catálogo: se registra la sesión completa.
              </p>
            )}
            {sesionCtx?.procedimientos.map((p) => (
              <label key={p.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2 cursor-pointer hover:bg-muted/50 transition-colors">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={procsSel.includes(p.id)}
                  onChange={() => toggleProc(p.id)}
                />
                <span className="text-sm flex-1">{p.nombre}</span>
                <span className="text-xs text-muted-foreground">{p.duracion_min} min</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowSesionProcs(false)}>Cancelar</Button>
            <Button
              // Sin procedimientos configurados no hay nada que marcar: antes el botón
              // quedaba deshabilitado y la atención no se podía cerrar.
              disabled={(sesionCtx?.procedimientos.length ?? 0) > 0 && procsSel.length === 0}
              onClick={() => { setShowSesionProcs(false); proceedCompletar() }}
            >
              Completar sesión y atención
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: faltan campos obligatorios del tipo de historia */}
      <Dialog open={verFaltan} onOpenChange={setVerFaltan}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Faltan campos obligatorios
            </DialogTitle>
            <DialogDescription className="pt-1">
              Llena estos campos para {completandoNota ? 'cerrar la nota' : 'completar la atención'}:
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            {faltan.map((f) => (
              <li key={f.campo_id}>
                <span className="font-medium">{f.campo}</span>
                <span className="text-muted-foreground"> · {f.seccion}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            {seccionesConFaltantes.length > 0 && (
              <Button onClick={() => {
                // Se va a la primera sección con faltantes; los campos quedan marcados.
                setTabActivo(`propia-${seccionesConFaltantes[0][0]}`)
                setVerFaltan(false)
              }}>
                Ir a {seccionesConFaltantes[0][1]}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: nota vacía → bloqueo total */}
      <Dialog open={showBloqueoVacio} onOpenChange={setShowBloqueoVacio}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Nota sin contenido
            </DialogTitle>
            <DialogDescription className="pt-1">
              No has documentado nada en esta atención. Registra al menos el motivo de consulta,
              el plan de manejo, exámenes, órdenes o fotos antes de completarla.
              Si necesitas cerrarla sin documentar, usa <strong>Descartar</strong>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setShowBloqueoVacio(false)}>Entendido</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: confirmar completar atención */}
      <Dialog open={showConfirmCompletar} onOpenChange={setShowConfirmCompletar}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle className="h-5 w-5 text-primary" />
              {completandoNota ? 'Cerrar nota' : 'Terminar atención'}
            </DialogTitle>
            <DialogDescription className="pt-1">
              {completandoNota
                ? '¿Cerrar la nota de esta atención? Ya no se podrá cambiar.'
                : '¿Estás seguro que deseas terminar esta atención? La nota quedará cerrada y la cita pasará a completada.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowConfirmCompletar(false)} disabled={completando}>
              Cancelar
            </Button>
            <Button onClick={() => { setShowConfirmCompletar(false); completar() }} disabled={completando}>
              {completandoNota ? 'Sí, cerrar nota' : 'Sí, terminar atención'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
