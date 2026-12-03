'use client'

import { useEffect, useState } from 'react'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { Plus, MoreHorizontal, Pencil, Power, Clock, FileText, ShieldCheck, Loader2, CheckCircle2, XCircle, Trash2, Search, SearchX, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { clinicasApi } from '@/lib/api/clinicas'
import { ProcedimientoDialog } from '@/components/configuracion/ProcedimientoDialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState } from '@/components/shared/ErrorState'
import { useAuthStore } from '@/store/authStore'
import { useDebounce } from '@/hooks/useDebounce'
import { useAbrirDesdeUrl } from '@/hooks/useAbrirDesdeUrl'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { mensajeDeError } from '@/lib/errores'
import { hasPermission, PERM } from '@/lib/permissions'
import type { Servicio } from '@/types/clinicas'

const PAGE_SIZE = 25 // Tamaño de página fijo del backend (PageNumberPagination)

function ProcedimientosTable({
  servicios, onEdit, onToggle, onDelete, fetching,
}: {
  servicios: Servicio[]
  onEdit: (s: Servicio) => void
  onToggle: (s: Servicio) => void
  onDelete: (s: Servicio) => void
  fetching: boolean
}) {
  const { user } = useAuthStore()
  // Con el filtro por procedimiento, uno sin profesionales asociados no se puede agendar.
  const filtroActivo = Boolean(user?.filtrar_profesionales_por_procedimiento)
  const puedeGestionar = hasPermission(user, PERM.SERVICIOS_GESTIONAR)

  return (
    <div className={cn('rounded-xl border bg-white overflow-hidden transition-opacity', fetching && 'opacity-60')}>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b bg-gray-50/60">
            <th className="px-4 py-2 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide">Procedimiento</th>
            <th className="px-4 py-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide w-24">Duración</th>
            <th className="px-4 py-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide w-20 hidden sm:table-cell">Zonas</th>
            <th className="px-4 py-2 text-right text-xs font-semibold text-muted-foreground uppercase tracking-wide w-32 hidden md:table-cell">Precio ref.</th>
            <th className="px-4 py-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide w-52 hidden sm:table-cell">Consentimiento</th>
            <th className="px-4 py-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide w-20">Estado</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {servicios.map((s) => (
            <tr key={s.id} className={cn('hover:bg-gray-50/50 transition-colors', !s.activo && 'opacity-55')}>
              <td className="px-4 py-2">
                <p className="font-medium text-gray-900 leading-tight uppercase">{s.nombre}</p>
                {s.descripcion && <p className="text-xs text-muted-foreground truncate max-w-xs mt-0.5">{s.descripcion}</p>}
                {filtroActivo && s.activo && (s.profesionales_detalle?.length ?? 0) === 0 && (
                  <button
                    type="button"
                    onClick={puedeGestionar ? () => onEdit(s) : undefined}
                    disabled={!puedeGestionar}
                    title={puedeGestionar
                      ? 'Sin profesionales asociados no se puede agendar. Abre el procedimiento para asignarlos.'
                      : 'Sin profesionales asociados no se puede agendar.'}
                    className="mt-1 inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800 enabled:hover:bg-amber-100 transition-colors"
                  >
                    Falta: profesional
                  </button>
                )}
              </td>
              <td className="px-4 py-2 text-center">
                <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                  <Clock className="h-3.5 w-3.5" />{s.duracion_min} min
                </span>
              </td>
              <td className="px-4 py-2 text-center hidden sm:table-cell">
                {(s.diagramas?.length ?? 0) > 0
                  ? <CheckCircle2 className="h-4 w-4 text-green-500 mx-auto" />
                  : <XCircle className="h-4 w-4 text-red-400 mx-auto" />}
              </td>
              <td className="px-4 py-2 text-right hidden md:table-cell">
                {s.precio
                  ? (
                    <div className="leading-tight">
                      <span className="text-sm font-medium tabular-nums">{new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(parseFloat(s.precio))}</span>
                      {(s.precios_sede?.length ?? 0) > 0 && (
                        <p
                          className="text-[11px] text-primary"
                          title={s.precios_sede!.map((p) => `${p.sede_nombre ?? 'Sede'}: ${new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(Number(p.precio))}`).join(' · ')}
                        >
                          {s.precios_sede!.length === 1 ? '1 sede con precio propio' : `${s.precios_sede!.length} sedes con precio propio`}
                        </p>
                      )}
                    </div>
                  )
                  : <span className="text-xs text-muted-foreground">—</span>}
              </td>
              <td className="px-4 py-2 text-center hidden sm:table-cell">
                {(s.consentimientos_requeridos?.length ?? 0) > 0
                  ? (
                    <Badge variant="outline" className="text-[10px] gap-1 max-w-full truncate">
                      <ShieldCheck className="h-3 w-3 shrink-0" />
                      <span className="truncate">{s.consentimientos_requeridos![0].template_nombre ?? 'Sin plantilla'}</span>
                    </Badge>
                  )
                  : <span className="text-xs text-muted-foreground">—</span>}
              </td>
              <td className="px-4 py-2 text-center">
                <Badge variant={s.activo ? 'default' : 'secondary'} className="text-[10px]">
                  {s.activo ? 'Activo' : 'Inactivo'}
                </Badge>
              </td>
              <td className="px-2 py-2">
                {puedeGestionar && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="h-7 w-7">
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => onEdit(s)}>
                      <Pencil className="h-4 w-4 mr-2" />Editar
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => onToggle(s)}>
                      <Power className="h-4 w-4 mr-2" />
                      {s.activo ? 'Desactivar' : 'Activar'}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onDelete(s)} className="text-destructive focus:text-destructive">
                      <Trash2 className="h-4 w-4 mr-2" />Eliminar
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ProcedimientosCatalogo() {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const puedeGestionar = hasPermission(user, PERM.SERVICIOS_GESTIONAR)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<Servicio | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Servicio | null>(null)
  const { toast } = useToast()

  const [search, setSearch] = useState('')
  const [filtroEstado, setFiltroEstado] = useState('todos')
  const [filtroConsentimiento, setFiltroConsentimiento] = useState('todos')
  const [filtroZonas, setFiltroZonas] = useState('todos')
  const [page, setPage] = useState(1)
  const debouncedSearch = useDebounce(search, 350)

  // Cada cambio de filtro o búsqueda vuelve a la primera página.
  const reset = (fn: () => void) => { fn(); setPage(1) }
  const hayFiltros = search.trim() !== '' || filtroEstado !== 'todos' || filtroConsentimiento !== 'todos' || filtroZonas !== 'todos'
  const limpiarFiltros = () => {
    setSearch(''); setFiltroEstado('todos'); setFiltroConsentimiento('todos'); setFiltroZonas('todos'); setPage(1)
  }

  const params = {
    search: debouncedSearch.trim() || undefined,
    activo: filtroEstado !== 'todos' ? filtroEstado === 'activos' : undefined,
    tiene_consentimiento: filtroConsentimiento !== 'todos' ? filtroConsentimiento === 'con' : undefined,
    tiene_zonas: filtroZonas !== 'todos' ? filtroZonas === 'con' : undefined,
    page,
  }

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['procedimientos', 'all', params],
    queryFn: () => clinicasApi.procedimientos.list(params),
    placeholderData: keepPreviousData,
  })

  // Si la página pedida ya no existe (p. ej. se desactivó el último ítem de la última página con un filtro activo).
  useEffect(() => {
    if (isError && page > 1) setPage(1)
  }, [isError, page])

  const toggleMut = useMutation({
    mutationFn: ({ id, activo }: { id: string; activo: boolean }) =>
      clinicasApi.procedimientos.update(id, { activo }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procedimientos', 'all'] })
      qc.invalidateQueries({ queryKey: ['procedimientos-activos'] })
    },
  })

  const deleteMut = useMutation({
    mutationFn: (id: string) => clinicasApi.procedimientos.delete(id),
    onSuccess: () => {
      toast({ title: 'Procedimiento eliminado' })
      qc.invalidateQueries({ queryKey: ['procedimientos'] })
      qc.invalidateQueries({ queryKey: ['procedimientos-activos'] })
    },
    onError: (err: any) => {
      toast({
        title: err?.response?.data?.detail ?? 'No se pudo eliminar el procedimiento',
        variant: 'destructive',
      })
    },
    onSettled: () => setDeleteTarget(null),
  })

  const servicios = data?.results ?? []
  const total = data?.count ?? 0
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const abrirNuevo = () => { setEditTarget(null); setDialogOpen(true) }
  useAbrirDesdeUrl(clinicasApi.procedimientos.get, (s: Servicio) => { setEditTarget(s); setDialogOpen(true) }, puedeGestionar)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Lo que ofreces en una cita: duración, precio, consentimientos y zonas.
        </p>
        {puedeGestionar && (
          <Button onClick={abrirNuevo}>
            <Plus className="h-4 w-4 mr-2" />
            Nuevo procedimiento
          </Button>
        )}
      </div>

      {/* Buscador y filtros: se mantienen visibles aunque el filtro no devuelva nada, para poder limpiarlos */}
      {(hayFiltros || total > 0) && (
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar por nombre o descripción…"
              value={search}
              onChange={(e) => reset(() => setSearch(e.target.value))}
              className="pl-9 bg-white"
            />
          </div>
          <Select value={filtroEstado} onValueChange={(v) => reset(() => setFiltroEstado(v))}>
            <SelectTrigger className="w-40 bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los estados</SelectItem>
              <SelectItem value="activos">Activos</SelectItem>
              <SelectItem value="inactivos">Inactivos</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filtroConsentimiento} onValueChange={(v) => reset(() => setFiltroConsentimiento(v))}>
            <SelectTrigger className="w-52 bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Consentimiento: todos</SelectItem>
              <SelectItem value="con">Con consentimiento</SelectItem>
              <SelectItem value="sin">Sin consentimiento</SelectItem>
            </SelectContent>
          </Select>
          <Select value={filtroZonas} onValueChange={(v) => reset(() => setFiltroZonas(v))}>
            <SelectTrigger className="w-44 bg-white"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Zonas: todas</SelectItem>
              <SelectItem value="con">Con zonas</SelectItem>
              <SelectItem value="sin">Sin zonas</SelectItem>
            </SelectContent>
          </Select>
          {hayFiltros && (
            <Button variant="ghost" size="sm" onClick={limpiarFiltros}>
              <X className="h-4 w-4 mr-1" />Limpiar
            </Button>
          )}
        </div>
      )}

      {isLoading && (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      )}

      {!isLoading && isError && (
        <ErrorState message={mensajeDeError(error, 'No se pudieron cargar los procedimientos.')} onRetry={() => refetch()} />
      )}

      {!isLoading && !isError && servicios.length === 0 && !hayFiltros && (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <FileText className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-sm font-medium text-muted-foreground">No hay procedimientos configurados</p>
          {puedeGestionar && (
            <>
              <p className="text-xs text-muted-foreground mt-1">Crea el primer procedimiento para empezar a agendar citas</p>
              <Button className="mt-4" onClick={abrirNuevo}>
                <Plus className="h-4 w-4 mr-2" />Nuevo procedimiento
              </Button>
            </>
          )}
        </div>
      )}

      {!isLoading && !isError && servicios.length === 0 && hayFiltros && (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <SearchX className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-sm font-medium text-muted-foreground">Ningún procedimiento coincide con los filtros</p>
          <Button variant="outline" className="mt-4" onClick={limpiarFiltros}>Limpiar filtros</Button>
        </div>
      )}

      {!isLoading && !isError && servicios.length > 0 && (
        <ProcedimientosTable
          servicios={servicios}
          fetching={isFetching}
          onEdit={(s) => { setEditTarget(s); setDialogOpen(true) }}
          onToggle={(s) => toggleMut.mutate({ id: s.id, activo: !s.activo })}
          onDelete={setDeleteTarget}
        />
      )}

      {!isLoading && !isError && total > 0 && (
        <div className="flex items-center justify-between text-sm">
          <p className="text-muted-foreground">
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total}
          </p>
          <div className={cn('flex items-center gap-2', totalPages <= 1 && 'hidden')}>
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-muted-foreground tabular-nums">{page} / {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(v) => { if (!v && !deleteMut.isPending) setDeleteTarget(null) }}
        title="Eliminar procedimiento"
        description={
          <>
            Se eliminará <strong>{deleteTarget?.nombre}</strong> junto con sus zonas y consentimientos
            configurados. Solo es posible si no está asociado a citas, cotizaciones, tratamientos u otros registros;
            en ese caso puedes desactivarlo.
          </>
        }
        confirmLabel="Eliminar"
        variant="destructive"
        loading={deleteMut.isPending}
        onConfirm={() => deleteTarget && deleteMut.mutate(deleteTarget.id)}
      />

      <ProcedimientoDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        servicio={editTarget}
      />
    </div>
  )
}
