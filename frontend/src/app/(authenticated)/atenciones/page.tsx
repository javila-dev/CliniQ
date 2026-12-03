'use client'

import { Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useAuthStore } from '@/store/authStore'
import { agendaApi } from '@/lib/api/agenda'
import { PacienteActivo } from '@/components/atenciones/PacienteActivo'
import { ColaEspera } from '@/components/atenciones/ColaEspera'
import { ResumenDia } from '@/components/atenciones/ResumenDia'
import { HistorialCitas } from '@/components/atenciones/HistorialCitas'
import { TodasLasAtenciones } from '@/components/atenciones/TodasLasAtenciones'
import { PorCerrar } from '@/components/atenciones/PorCerrar'
import { usePorCerrarConteo } from '@/hooks/usePorCerrarConteo'
import { LoadingState } from '@/components/shared/LoadingState'
import { ErrorState } from '@/components/shared/ErrorState'
import { mensajeDeError } from '@/lib/errores'
import { RoleGuard } from '@/components/shared/RoleGuard'
import { canAccess, hasPermission, isAdminOrSuperAdmin, PERM } from '@/lib/permissions'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Card, CardContent } from '@/components/ui/card'
import { Stethoscope, AlertTriangle } from 'lucide-react'
import { todayISO } from '@/lib/utils'
import { HelpButton } from '@/components/ayuda/HelpButton'

export default function AtencionesPage() {
  return (
    <RoleGuard check={canAccess.atenciones}>
      <Suspense fallback={<LoadingState rows={4} />}><AtencionesContent /></Suspense>
    </RoleGuard>
  )
}

function AtencionesContent() {
  const { user } = useAuthStore()
  const hoy = todayISO()
  const esAdmin = isAdminOrSuperAdmin(user)
  const veTodosPorCerrar = esAdmin || hasPermission(user, PERM.AGENDA_POR_CERRAR_TODOS)
  const { total: porCerrar } = usePorCerrarConteo()

  // La pestaña va en la URL: desde la atención se vuelve a "Por cerrar".
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const tab = searchParams.get('tab') ?? 'hoy'
  const cambiarTab = (v: string) => {
    const p = new URLSearchParams(searchParams.toString())
    if (v === 'hoy') p.delete('tab')
    else p.set('tab', v)
    router.replace(p.toString() ? `${pathname}?${p.toString()}` : pathname, { scroll: false })
  }

  // Citas de hoy — polling cada 30s
  const { data: citasData, isLoading: loadingCitas, isError: errorCitas, error: errCitas, refetch: recargarCitas } = useQuery({
    queryKey: ['citas', 'atenciones', user?.id, hoy],
    queryFn: () => agendaApi.citas.list({
      profesional: user!.id,
      fecha_inicio__date: hoy,
      page_size: 50,
    }),
    enabled: Boolean(user?.id && user.es_profesional),
    refetchInterval: 30_000,
  })

  const citas = citasData?.results ?? []
  const citasEnCursoHoy = citas.filter(c => c.estado === 'en_curso')
  const cola = citas
    .filter(c => ['pendiente', 'confirmada', 'en_espera'].includes(c.estado))
    .sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))

  if (loadingCitas && (user?.es_profesional || !esAdmin)) return <LoadingState rows={4} />
  // Sin esto, un error se veía como "No hay más pacientes" (AG-08).
  if (errorCitas && !citasData && user?.es_profesional) {
    return <ErrorState message={mensajeDeError(errCitas, 'No se pudo cargar la cola de hoy.')} onRetry={() => recargarCitas()} />
  }

  if (!user?.es_profesional && !esAdmin && veTodosPorCerrar) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Citas por cerrar</h1>
          <p className="text-sm text-muted-foreground mt-0.5">Lo que los profesionales dejaron sin cerrar o sin nota.</p>
        </div>
        <PorCerrar />
      </div>
    )
  }

  if (!user?.es_profesional && !esAdmin) {
    return (
      <Card>
        <CardContent className="py-16 text-center">
          <Stethoscope className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-muted-foreground">
            Tu cuenta no está vinculada a un perfil profesional.
            Contacta al administrador.
          </p>
        </CardContent>
      </Card>
    )
  }

  // Admin sin perfil profesional: solo tiene sentido la vista de toda la clínica.
  if (!user?.es_profesional && esAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-2xl font-semibold">Atenciones</h1>
            <HelpButton slug="como-funciona-la-cola-de-atencion" />
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            Lo que quedó sin cerrar y todas las atenciones de la clínica.
          </p>
        </div>
        <Tabs value={tab === 'clinica' ? 'clinica' : 'por-cerrar'} onValueChange={cambiarTab}>
          <TabsList>
            <TabsTrigger value="por-cerrar">Por cerrar<ContadorTab n={porCerrar} /></TabsTrigger>
            <TabsTrigger value="clinica">Toda la clínica</TabsTrigger>
          </TabsList>
          <TabsContent value="por-cerrar" className="mt-4"><PorCerrar /></TabsContent>
          <TabsContent value="clinica" className="mt-4"><TodasLasAtenciones /></TabsContent>
        </Tabs>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-2xl font-semibold">Atenciones</h1>
            <HelpButton slug="como-funciona-la-cola-de-atencion" />
          </div>
          <p className="text-sm text-muted-foreground mt-0.5 capitalize">
            {new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/50 border rounded-full px-3 py-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
          Actualización automática
        </div>
      </div>

      <Tabs value={tab} onValueChange={cambiarTab}>
        <TabsList>
          <TabsTrigger value="hoy">Hoy</TabsTrigger>
          <TabsTrigger value="por-cerrar">Por cerrar<ContadorTab n={porCerrar} /></TabsTrigger>
          {esAdmin && <TabsTrigger value="clinica">Toda la clínica</TabsTrigger>}
          <TabsTrigger value="historial">Historial</TabsTrigger>
        </TabsList>

        <TabsContent value="hoy" className="mt-4 space-y-6">
          <ResumenDia citas={citas} />

          {porCerrar > 0 && (
            <button
              type="button"
              onClick={() => cambiarTab('por-cerrar')}
              className="flex w-full items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-left transition-colors hover:bg-amber-100/70"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <p className="flex-1 text-sm text-amber-900">
                <span className="font-semibold">{porCerrar} {porCerrar === 1 ? 'cita espera' : 'citas esperan'}</span> que la cierres
                (de días anteriores o sin nota).
              </p>
              <span className="text-xs font-medium text-amber-800">Ver →</span>
            </button>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Paciente activo hoy */}
            <div>
              {citasEnCursoHoy.length > 0 ? (
                <div className="space-y-3">
                  {citasEnCursoHoy.map(cita => <PacienteActivo key={cita.id} cita={cita} />)}
                </div>
              ) : (
                <Card className="border-dashed">
                  <CardContent className="py-10 text-center">
                    <Stethoscope className="h-8 w-8 text-muted-foreground/25 mx-auto mb-3" />
                    <p className="text-sm text-muted-foreground">
                      Sin paciente activo — recepción activará al siguiente cuando llegue
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>

            <ColaEspera citas={cola} citaActiva={citasEnCursoHoy[0]} />
          </div>
        </TabsContent>

        {esAdmin && (
          <TabsContent value="clinica" className="mt-4">
            <TodasLasAtenciones />
          </TabsContent>
        )}

        <TabsContent value="por-cerrar" className="mt-4">
          <PorCerrar />
        </TabsContent>

        <TabsContent value="historial" className="mt-4">
          <HistorialCitas />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function ContadorTab({ n }: { n: number }) {
  if (!n) return null
  return <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold leading-4 text-white">{n > 99 ? '99+' : n}</span>
}
