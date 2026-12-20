'use client'

import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Eye, FileStack, LayoutGrid, Loader2, PenLine, Plus, Search } from 'lucide-react'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LoadingState } from '@/components/shared/LoadingState'
import { SeccionPropia } from '@/components/historia/SeccionPropia'
import { toast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import { DESCRIPCION_VISTA, NOMBRE_VISTA, VISTAS } from '../vistaAtencion'
import { MiniVista } from './MiniVista'
import { avisarGuardado, BarraGuardado, EtiquetaAjuste, FilaAjuste, NotaAjuste, SeccionAjustes } from '../ajustes'
import { EditorSecciones, nuevoId } from './EditorSecciones'
import type {
  CatalogoTiposHistoria, PlantillaTipoHistoria, VistaPlantilla, SeccionHistoria, TipoHistoria, TipoHistoriaGuardar, UsoTipoHistoria,
  ValorRespuesta,
} from '@/types/historia'

const USOS: { uso: UsoTipoHistoria; titulo: string; descripcion: string }[] = [
  { uso: 'atencion', titulo: 'Al atender', descripcion: 'Lo que llena el profesional en la atención.' },
  { uso: 'cotizacion', titulo: 'En la cotización', descripcion: 'La valoración que se llena al cotizar.' },
]

function paraGuardar(tipo: TipoHistoria): TipoHistoriaGuardar {
  return { nombre: tipo.nombre, vista: tipo.vista, secciones: tipo.secciones, roles: tipo.roles, servicios: tipo.servicios }
}

export function TiposHistoriaAjustes() {
  const queryClient = useQueryClient()
  const { data: tipos, isLoading } = useQuery({
    queryKey: ['tipos-historia', 'todos'],
    queryFn: () => historiaClinicaApi.tiposHistoria.list({ inactivos: true }),
  })
  const { data: catalogo } = useQuery({
    queryKey: ['tipos-historia', 'catalogo'],
    queryFn: historiaClinicaApi.tiposHistoria.catalogo,
    staleTime: 5 * 60_000,
  })
  const { data: plantillas } = useQuery({
    queryKey: ['tipos-historia', 'plantillas'],
    queryFn: historiaClinicaApi.tiposHistoria.plantillas,
    staleTime: Infinity,
  })

  // Lista de tipos a todo el ancho; al abrir uno, su editor ocupa la pantalla.
  const [elegidoId, setElegidoId] = useState<string | null>(null)
  const elegido = elegidoId ? tipos?.find((t) => t.id === elegidoId) : undefined
  const [borrador, setBorrador] = useState<TipoHistoriaGuardar | null>(null)
  // Solo al abrir otro tipo o al guardarse: volver a leer la lista no borra lo editado.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setBorrador(elegido ? paraGuardar(elegido) : null) }, [elegido?.id, elegido?.updated_at])
  const hayCambios = Boolean(elegido && borrador && JSON.stringify(borrador) !== JSON.stringify(paraGuardar(elegido)))

  const refrescar = (tipo: TipoHistoria) => {
    queryClient.setQueryData<TipoHistoria[]>(['tipos-historia', 'todos'], (lista) => {
      if (!lista) return [tipo]
      return lista.some((t) => t.id === tipo.id) ? lista.map((t) => (t.id === tipo.id ? tipo : t)) : [...lista, tipo]
    })
    // La pantalla de atención lee los tipos activos.
    queryClient.invalidateQueries({ queryKey: ['tipos-historia', 'atencion'] })
  }

  const guardar = useMutation({
    mutationFn: () => historiaClinicaApi.tiposHistoria.update(elegido!.id, borrador!),
    onSuccess: (tipo) => { refrescar(tipo); avisarGuardado(undefined, 'Tipo guardado') },
    onError: (err) => toast.error('No se guardó el tipo', mensajeDeError(err)),
  })
  const cambiarActivo = useMutation({
    mutationFn: (activo: boolean) => historiaClinicaApi.tiposHistoria.update(elegido!.id, { activo }),
    onSuccess: (tipo) => { refrescar(tipo); avisarGuardado() },
    onError: (err) => toast.error('No se pudo cambiar', mensajeDeError(err)),
  })
  const [creando, setCreando] = useState(false)
  const [previa, setPrevia] = useState(false)

  function volver() {
    if (hayCambios) {
      toast.error('Tienes cambios sin guardar', 'Guárdalos o descártalos antes de volver a la lista.')
      return
    }
    setElegidoId(null)
  }

  if (isLoading || !catalogo) return <LoadingState rows={6} />

  const nombres = (ids: string[], opciones: { id: string; nombre: string }[]) =>
    ids.map((id) => opciones.find((o) => o.id === id)?.nombre).filter(Boolean) as string[]

  if (!elegido || !borrador) {
    const menuAgregar = (
      <Button size="sm" onClick={() => setCreando(true)} className="shrink-0">
        <Plus className="mr-1.5 h-3.5 w-3.5" /> Agregar tipo
      </Button>
    )

    return (
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Al abrir una atención se usa el tipo del servicio de la cita; si no hay, el del rol de quien atiende;
            si tampoco, el primero de la lista.
          </p>
          {menuAgregar}
        </div>

        {USOS.map((u) => {
          const delUso = (tipos ?? []).filter((t) => t.uso === u.uso)
          if (delUso.length === 0) return null
          return (
            <SeccionAjustes key={u.uso} titulo={u.titulo} descripcion={u.descripcion}>
              {delUso.map((t) => {
                const servicios = nombres(t.servicios, catalogo.servicios)
                const roles = nombres(t.roles, catalogo.roles)
                const propuesto = [...servicios, ...roles]
                const visibles = t.secciones.filter((sec) => !sec.archivada).length
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setElegidoId(t.id)}
                    className="group flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-muted/50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className={cn('flex items-center gap-2 text-sm font-medium', !t.activo && 'text-muted-foreground')}>
                        <span className="truncate">{t.nombre}</span>
                        {!t.activo && <EtiquetaAjuste>Inactivo</EtiquetaAjuste>}
                      </p>
                      {u.uso === 'atencion' && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {propuesto.length > 0 ? `Se propone para ${propuesto.join(', ')}` : 'Sin servicios ni roles asignados'}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {u.uso === 'atencion' && `Vista ${NOMBRE_VISTA[t.vista].toLowerCase()} · `}
                      {visibles} {visibles === 1 ? 'sección' : 'secciones'}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </button>
                )
              })}
            </SeccionAjustes>
          )
        })}

        <NuevoTipoDialog
          abierto={creando}
          plantillas={plantillas ?? []}
          onCerrar={() => setCreando(false)}
          onCreado={(tipo) => { refrescar(tipo); setElegidoId(tipo.id); setCreando(false) }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Una línea: de dónde viene, qué tipo es y la vista previa. */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          <button
            type="button"
            onClick={volver}
            className="inline-flex shrink-0 items-center gap-1 text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" /> Tipos de historia
          </button>
          <span className="text-muted-foreground">/</span>
          <h2 className="truncate font-semibold">{borrador.nombre || 'Sin nombre'}</h2>
          <span className="shrink-0 text-muted-foreground">· {elegido.uso === 'atencion' ? 'al atender' : 'en la cotización'}</span>
          {!elegido.activo && <EtiquetaAjuste>Inactivo</EtiquetaAjuste>}
        </div>
        <Button variant="outline" size="sm" onClick={() => setPrevia(true)}>
          <Eye className="mr-1.5 h-3.5 w-3.5" /> Vista previa
        </Button>
      </div>

      <SeccionAjustes titulo="Datos del tipo">
        {/* El nombre va junto a su etiqueta, en un campo de solo línea inferior. */}
        <div className="px-4 py-3">
          <div className="flex items-center gap-3 sm:gap-4">
            <label htmlFor="nombre-tipo" className="shrink-0 text-sm font-medium">Nombre</label>
            <input
              id="nombre-tipo"
              value={borrador.nombre}
              onChange={(e) => setBorrador({ ...borrador, nombre: e.target.value })}
              maxLength={80}
              placeholder="Ponle un nombre"
              className="h-8 min-w-0 flex-1 border-0 border-b border-input bg-transparent px-0.5 text-sm outline-none transition-colors placeholder:text-muted-foreground hover:border-foreground/30 focus:border-primary"
            />
            <div className="h-6 w-px shrink-0 bg-border" />
            <label className="flex shrink-0 items-center gap-2 text-sm" title="Un tipo inactivo no se ofrece al atender ni al cotizar.">
              Activo
              <Switch
                checked={elegido.activo}
                disabled={cambiarActivo.isPending || hayCambios}
                onCheckedChange={(v) => cambiarActivo.mutate(v)}
                aria-label="Tipo activo"
              />
            </label>
          </div>
          {!elegido.activo && (
            <p className="mt-1.5 text-xs text-muted-foreground">Inactivo: no se ofrece. Las notas que ya lo usaron se siguen viendo igual.</p>
          )}
        </div>
        {elegido.uso === 'atencion' && (
          <FilaAjuste
            titulo="Se propone para"
            descripcion="Al abrir una atención se usa el tipo del servicio de la cita; si no hay, el del rol de quien atiende; si tampoco, el primero de la lista."
            contenido={(
              <div className="divide-y">
                <ElegirVarios
                  titulo="Servicios"
                  opciones={catalogo.servicios}
                  elegidos={borrador.servicios}
                  onCambiar={(servicios) => setBorrador({ ...borrador, servicios })}
                  ocupados={ocupadosPorOtros(tipos ?? [], elegido.id, 'servicios')}
                  grupos={catalogo.tratamientos}
                />
                <ElegirVarios
                  titulo="Roles"
                  opciones={catalogo.roles}
                  elegidos={borrador.roles}
                  onCambiar={(roles) => setBorrador({ ...borrador, roles })}
                  ocupados={ocupadosPorOtros(tipos ?? [], elegido.id, 'roles')}
                />
              </div>
            )}
          />
        )}
        {elegido.uso === 'atencion' && (
          <FilaAjuste
            titulo="Vista al atender"
            descripcion={`${DESCRIPCION_VISTA[borrador.vista]} Pasa el mouse por cada opción para ver el esquema.`}
          >
            <div className="inline-flex shrink-0 rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Vista al atender">
              {VISTAS.map((v) => (
                <OpcionVista
                  key={v}
                  vista={v}
                  elegida={borrador.vista === v}
                  onElegir={() => setBorrador({ ...borrador, vista: v })}
                />
              ))}
            </div>
          </FilaAjuste>
        )}
      </SeccionAjustes>

      <SeccionAjustes
        titulo="Secciones"
        descripcion="Cada sección es una pestaña. Arrástralas para ordenarlas."
        accion={(
          <AgregarSeccion
            uso={elegido.uso}
            catalogo={catalogo}
            secciones={borrador.secciones}
            onAgregar={(sec) => setBorrador({ ...borrador, secciones: [...borrador.secciones, sec] })}
          />
        )}
      >
        <EditorSecciones
          secciones={borrador.secciones}
          catalogo={catalogo}
          onCambiar={(secciones) => setBorrador({ ...borrador, secciones })}
        />
        <NotaAjuste>
          Quitar un campo o una sección no borra lo que ya se escribió: las notas cerradas se siguen viendo como se llenaron.
        </NotaAjuste>
      </SeccionAjustes>

      <BarraGuardado
        visible={hayCambios}
        guardando={guardar.isPending}
        onGuardar={() => guardar.mutate()}
        onDescartar={() => setBorrador(paraGuardar(elegido))}
      />

      <VistaPrevia abierta={previa} onCerrar={() => setPrevia(false)} nombre={borrador.nombre} secciones={borrador.secciones} />
    </div>
  )
}

/** Una vista para elegir, como segmento. Al pasar el mouse (o llegar con el
 *  teclado) muestra el esquema de la pantalla. */
function OpcionVista({ vista, elegida, onElegir }: { vista: VistaPlantilla; elegida: boolean; onElegir: () => void }) {
  const [verEsquema, setVerEsquema] = useState(false)
  return (
    // Lo abren y cierran el mouse y el foco; el clic solo elige la vista.
    <Popover open={verEsquema} onOpenChange={() => undefined}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="radio"
          aria-checked={elegida}
          onClick={() => { onElegir(); setVerEsquema(false) }}
          onMouseEnter={() => setVerEsquema(true)}
          onMouseLeave={() => setVerEsquema(false)}
          // Solo con el teclado: un clic también enfoca, y dejaba el esquema abierto.
          onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setVerEsquema(true) }}
          onBlur={() => setVerEsquema(false)}
          className={cn(
            'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
            elegida ? 'bg-white text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {NOMBRE_VISTA[vista]}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="center"
        className="pointer-events-none w-[22rem] p-3"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <p className="text-sm font-medium">Vista {NOMBRE_VISTA[vista].toLowerCase()}</p>
        <p className="mb-2 text-xs text-muted-foreground">{DESCRIPCION_VISTA[vista]}</p>
        <MiniVista vista={vista} className="h-48" />
      </PopoverContent>
    </Popover>
  )
}

/** Servicios o roles que ya proponen otro tipo activo (se avisa, no se impide). */
function ocupadosPorOtros(tipos: TipoHistoria[], propioId: string, campo: 'roles' | 'servicios') {
  const ocupados = new Map<string, string>()
  for (const t of tipos) {
    if (t.id === propioId || !t.activo || t.uso !== 'atencion') continue
    for (const id of t[campo]) if (!ocupados.has(id)) ocupados.set(id, t.nombre)
  }
  return ocupados
}

function ElegirVarios({
  titulo, opciones, elegidos, onCambiar, ocupados, grupos = [],
}: {
  titulo: string
  opciones: { id: string; nombre: string }[]
  elegidos: string[]
  onCambiar: (ids: string[]) => void
  ocupados: Map<string, string>
  /** Atajos que marcan varias opciones de una vez (los procedimientos de un tratamiento). */
  grupos?: { id: string; nombre: string; procedimientos: string[] }[]
}) {
  const [buscar, setBuscar] = useState('')
  const nombres = useMemo(() => new Map(opciones.map((o) => [o.id, o.nombre])), [opciones])
  const termino = buscar.trim().toLowerCase()
  const filtradas = opciones.filter((o) => o.nombre.toLowerCase().includes(termino))
  // Solo los grupos con alguna opción activa; los ids de procedimientos inactivos se ignoran.
  const gruposValidos = grupos
    .map((g) => ({ ...g, ids: g.procedimientos.filter((id) => nombres.has(id)) }))
    .filter((g) => g.ids.length > 0 && g.nombre.toLowerCase().includes(termino))
  const alternar = (id: string) => onCambiar(elegidos.includes(id) ? elegidos.filter((x) => x !== id) : [...elegidos, id])
  const alternarGrupo = (ids: string[]) => {
    const todos = ids.every((id) => elegidos.includes(id))
    onCambiar(todos ? elegidos.filter((x) => !ids.includes(x)) : [...new Set([...elegidos, ...ids])])
  }

  return (
    <div className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
      <Label className="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">{titulo}</Label>
      <div className="flex min-h-[2rem] min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {elegidos.length === 0 && <span className="text-xs text-muted-foreground">Ninguno</span>}
        {elegidos.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => alternar(id)}
            className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/15"
            title="Quitar"
          >
            {nombres.get(id) ?? 'Inactivo'} ×
          </button>
        ))}
      </div>
      <Popover onOpenChange={(abierto) => { if (!abierto) setBuscar('') }}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs">
            <Plus className="mr-1 h-3 w-3" /> Elegir
          </Button>
        </PopoverTrigger>
        {/* El alto se ajusta al espacio que queda en pantalla: la lista hace scroll
            y el buscador queda fijo arriba. */}
        <PopoverContent
          align="end"
          collisionPadding={12}
          className="flex w-[min(20rem,calc(100vw-1.5rem))] flex-col p-2"
          style={{ maxHeight: 'min(24rem, var(--radix-popover-content-available-height))' }}
        >
          <div className="relative mb-2 shrink-0">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={buscar}
              onChange={(e) => setBuscar(e.target.value)}
              placeholder={`Buscar ${titulo.toLowerCase()}`}
              className="h-8 pl-7 text-sm"
              autoFocus
            />
          </div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
            {gruposValidos.length > 0 && (
              <>
                <p className="px-2 pb-0.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Procedimientos de un tratamiento
                </p>
                {gruposValidos.map((g) => {
                  const marcados = g.ids.filter((id) => elegidos.includes(id)).length
                  return (
                    <label key={g.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-primary"
                        checked={marcados === g.ids.length}
                        ref={(el) => { if (el) el.indeterminate = marcados > 0 && marcados < g.ids.length }}
                        onChange={() => alternarGrupo(g.ids)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate">{g.nombre}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {g.ids.map((id) => nombres.get(id)).join(', ')}
                        </span>
                      </span>
                    </label>
                  )
                })}
                <p className="px-2 pb-0.5 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p>
              </>
            )}
            {filtradas.length === 0 && gruposValidos.length === 0 && (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">Sin resultados.</p>
            )}
            {filtradas.map((o) => (
              <label key={o.id} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={elegidos.includes(o.id)}
                  onChange={() => alternar(o.id)}
                />
                <span className="min-w-0">
                  <span className="block truncate">{o.nombre}</span>
                  {ocupados.has(o.id) && (
                    <span className="block text-xs text-muted-foreground">Ya propone {ocupados.get(o.id)}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function AgregarSeccion({
  uso, catalogo, secciones, onAgregar,
}: {
  uso: UsoTipoHistoria
  catalogo: CatalogoTiposHistoria
  secciones: SeccionHistoria[]
  onAgregar: (s: SeccionHistoria) => void
}) {
  const usadas = new Set(secciones.filter((s) => s.clase === 'sistema').map((s) => s.clave))
  const disponibles = catalogo.secciones_sistema.filter((s) => s.usos.includes(uso) && !usadas.has(s.clave))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Plus className="mr-1.5 h-3.5 w-3.5" /> Sección
          <ChevronDown className="ml-1 h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onSelect={() => onAgregar({
          id: nuevoId(), clase: 'propia', titulo: 'Nueva sección',
          campos: [{ id: nuevoId(), etiqueta: '', tipo: 'texto_largo', obligatorio: false }],
        })}>
          <PenLine className="mr-2 h-3.5 w-3.5 text-primary" /> Sección propia (con tus campos)
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Del sistema</DropdownMenuLabel>
        {disponibles.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">Ya están todas.</p>
        )}
        {disponibles.map((s) => (
          <DropdownMenuItem key={s.clave} onSelect={() => onAgregar({ id: nuevoId(), clase: 'sistema', clave: s.clave, titulo: s.titulo })}>
            <LayoutGrid className="mr-2 h-3.5 w-3.5 text-muted-foreground" /> {s.titulo}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Nuevo tipo: en blanco (y se le pone nombre) o desde una plantilla, que se crea de una vez. */
function NuevoTipoDialog({
  abierto, plantillas, onCerrar, onCreado,
}: {
  abierto: boolean
  plantillas: PlantillaTipoHistoria[]
  onCerrar: () => void
  onCreado: (tipo: TipoHistoria) => void
}) {
  const [uso, setUso] = useState<UsoTipoHistoria | null>(null)
  const [nombre, setNombre] = useState('')
  useEffect(() => { if (abierto) { setUso(null); setNombre('') } }, [abierto])

  const crear = useMutation({
    // Empieza con una sección para que sea válido; se cambia en el editor.
    mutationFn: () => historiaClinicaApi.tiposHistoria.create({
      nombre: nombre.trim(),
      uso: uso!,
      vista: 'completa',
      roles: [],
      servicios: [],
      secciones: [uso === 'cotizacion'
        ? { id: nuevoId(), clase: 'sistema', clave: 'protocolo-vendido', titulo: 'Protocolo vendido' }
        : { id: nuevoId(), clase: 'sistema', clave: 'motivo-consulta', titulo: 'Motivo de consulta' }],
    }),
    onSuccess: onCreado,
    onError: (err) => toast.error('No se pudo crear el tipo', mensajeDeError(err)),
  })
  const desdePlantilla = useMutation({
    mutationFn: (clave: string) => historiaClinicaApi.tiposHistoria.desdePlantilla(clave),
    onSuccess: onCreado,
    onError: (err) => toast.error('No se pudo crear el tipo', mensajeDeError(err)),
  })
  const ocupado = crear.isPending || desdePlantilla.isPending

  const opcion = (clave: string, titulo: string, descripcion: string, etiqueta: string, alElegir: () => void, Icono: typeof FileStack) => (
    <button
      key={clave}
      type="button"
      disabled={ocupado}
      onClick={alElegir}
      className="flex h-full items-start gap-3 rounded-lg border bg-white p-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 disabled:opacity-60"
    >
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        {desdePlantilla.isPending && desdePlantilla.variables === clave
          ? <Loader2 className="h-4 w-4 animate-spin" />
          : <Icono className="h-4 w-4" />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{descripcion}</span>
        <span className="mt-1.5 inline-block rounded bg-muted px-1.5 py-px text-[11px] text-muted-foreground">{etiqueta}</span>
      </span>
    </button>
  )
  const etiquetaUso = (u: UsoTipoHistoria) => (u === 'atencion' ? 'Al atender' : 'En la cotización')

  return (
    <Dialog open={abierto} onOpenChange={(a) => { if (!a && !ocupado) onCerrar() }}>
      <DialogContent className="max-h-[90vh] w-[95vw] max-w-2xl overflow-y-auto">
        {uso === null ? (
          <>
            <DialogHeader>
              <DialogTitle>Nuevo tipo de historia</DialogTitle>
              <DialogDescription>Empieza desde una plantilla y ajústala, o arma uno desde cero.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Desde una plantilla</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {plantillas.map((p) => opcion(p.clave, p.nombre, p.descripcion,
                    p.uso === 'atencion' ? `${etiquetaUso(p.uso)} · vista ${NOMBRE_VISTA[p.vista].toLowerCase()}` : etiquetaUso(p.uso),
                    () => desdePlantilla.mutate(p.clave), LayoutGrid))}
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">En blanco</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {USOS.map((u) => opcion(`blanco-${u.uso}`, `Tipo ${u.titulo.toLowerCase()}`, u.descripcion, 'Sin secciones',
                    () => setUso(u.uso), PenLine))}
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileStack className="h-5 w-5 text-primary" /> Nuevo tipo {USOS.find((u) => u.uso === uso)?.titulo.toLowerCase()}
              </DialogTitle>
              <DialogDescription>Ponle un nombre; las secciones las armas después.</DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => { e.preventDefault(); if (nombre.trim()) crear.mutate() }}
              className="space-y-4"
            >
              <Input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80}
                placeholder={uso === 'cotizacion' ? 'Valoración comercial' : 'Nutrición'} aria-label="Nombre" />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setUso(null)}>Atrás</Button>
                <Button type="submit" disabled={!nombre.trim() || crear.isPending}>
                  {crear.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Crear
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** El tipo como lo vería el profesional: sus pestañas y los campos de las secciones propias. */
function VistaPrevia({
  abierta, onCerrar, nombre, secciones,
}: {
  abierta: boolean
  onCerrar: () => void
  nombre: string
  secciones: SeccionHistoria[]
}) {
  const visibles = secciones.filter((s) => !s.archivada)
  const [activa, setActiva] = useState<string | null>(null)
  const [valores, setValores] = useState<Record<string, ValorRespuesta>>({})
  const actual = visibles.find((s) => s.id === activa) ?? visibles[0]
  useEffect(() => { if (abierta) setValores({}) }, [abierta])

  return (
    <Dialog open={abierta} onOpenChange={(v) => { if (!v) onCerrar() }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Vista previa · {nombre || 'Sin nombre'}</DialogTitle>
          <DialogDescription>Así se ve al atender. Lo que escribas aquí no se guarda.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1 rounded-full bg-muted/50 p-1">
          {visibles.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiva(s.id)}
              className={cn(
                'rounded-full px-3 py-1.5 text-sm transition-colors',
                s.id === actual?.id ? 'bg-primary font-semibold text-white' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {s.titulo || 'Sin título'}
            </button>
          ))}
        </div>
        <div className="max-h-[55vh] overflow-y-auto py-1">
          {actual?.clase === 'propia' ? (
            <SeccionPropia
              seccion={actual}
              valores={valores}
              onCambio={(id, v) => setValores((prev) => {
                const sig = { ...prev }
                if (v === null) delete sig[id]
                else sig[id] = v
                return sig
              })}
              estado="sin-cambios"
            />
          ) : actual ? (
            <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              Aquí va la pestaña «{actual.titulo}» de siempre.
              {actual.config?.angulos?.length ? ` Fotos por ángulo: ${actual.config.angulos.join(', ')}.` : ''}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
