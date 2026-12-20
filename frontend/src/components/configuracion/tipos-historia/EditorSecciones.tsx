'use client'

import { useEffect, useRef, useState } from 'react'
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, GripVertical, LayoutGrid, PenLine, Plus, Trash2, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import type { CampoHistoria, CatalogoTiposHistoria, SeccionHistoria, TipoCampoHistoria } from '@/types/historia'

/** Id nuevo, del mismo formato que los del servidor (12 hex). */
export function nuevoId() {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

const CON_OPCIONES: TipoCampoHistoria[] = ['opcion_unica', 'opciones_varias']

interface Props {
  secciones: SeccionHistoria[]
  onCambiar: (secciones: SeccionHistoria[]) => void
  catalogo: CatalogoTiposHistoria
}

/**
 * Secciones de un tipo: se ordenan arrastrando, se renombran en el sitio y las
 * propias despliegan sus campos. Lo archivado no se muestra, pero se conserva
 * en la lista para que el servidor lo siga guardando.
 */
export function EditorSecciones({ secciones, onCambiar, catalogo }: Props) {
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set())
  const visibles = secciones.filter((s) => !s.archivada)

  // Una sección recién agregada se abre y se lleva a la vista: queda al final de la lista.
  const conocidas = useRef<Set<string> | null>(null)
  useEffect(() => {
    const ids = secciones.map((s) => s.id)
    const antes = conocidas.current
    conocidas.current = new Set(ids)
    if (!antes) return
    const nueva = secciones.find((s) => !antes.has(s.id))
    if (!nueva) return
    if (nueva.clase === 'propia' || nueva.clave === 'fotos') setAbiertas((prev) => new Set(prev).add(nueva.id))
    requestAnimationFrame(() => {
      document.querySelector(`[data-seccion-id="${nueva.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }, [secciones])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function alSoltar(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const desde = secciones.findIndex((s) => s.id === active.id)
    const hasta = secciones.findIndex((s) => s.id === over.id)
    onCambiar(arrayMove(secciones, desde, hasta))
  }

  const cambiarSeccion = (id: string, cambio: Partial<SeccionHistoria>) =>
    onCambiar(secciones.map((s) => (s.id === id ? { ...s, ...cambio } : s)))
  const quitarSeccion = (id: string) => onCambiar(secciones.filter((s) => s.id !== id))
  const alternar = (id: string) => setAbiertas((prev) => {
    const sig = new Set(prev)
    if (sig.has(id)) sig.delete(id)
    else sig.add(id)
    return sig
  })

  if (visibles.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-muted-foreground">Agrega al menos una sección.</p>
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={alSoltar}>
      <SortableContext items={visibles.map((s) => s.id)} strategy={verticalListSortingStrategy}>
        {visibles.map((s) => (
          <TarjetaSeccion
            key={s.id}
            seccion={s}
            catalogo={catalogo}
            abierta={abiertas.has(s.id)}
            onAlternar={() => alternar(s.id)}
            onCambiar={(cambio) => cambiarSeccion(s.id, cambio)}
            onQuitar={() => quitarSeccion(s.id)}
            unica={visibles.length === 1}
          />
        ))}
      </SortableContext>
    </DndContext>
  )
}

function TarjetaSeccion({
  seccion, catalogo, abierta, onAlternar, onCambiar, onQuitar, unica,
}: {
  seccion: SeccionHistoria
  catalogo: CatalogoTiposHistoria
  abierta: boolean
  onAlternar: () => void
  onCambiar: (cambio: Partial<SeccionHistoria>) => void
  onQuitar: () => void
  unica: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: seccion.id })
  const propia = seccion.clase === 'propia'
  const delSistema = catalogo.secciones_sistema.find((c) => c.clave === seccion.clave)
  const campos = (seccion.campos ?? []).filter((c) => !c.archivado)
  const desplegable = propia || seccion.clave === 'fotos'
  const Icono = propia ? PenLine : LayoutGrid

  return (
    <div
      ref={setNodeRef}
      data-seccion-id={seccion.id}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('bg-white', isDragging && 'relative z-10 shadow-md')}
    >
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab rounded p-1 text-muted-foreground hover:text-foreground active:cursor-grabbing"
          aria-label={`Mover ${seccion.titulo}`}
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <span className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
          propia ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
        )}>
          <Icono className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <Input
            value={seccion.titulo}
            onChange={(e) => onCambiar({ titulo: e.target.value })}
            placeholder={delSistema?.titulo ?? 'Título de la sección'}
            maxLength={80}
            className="h-8 border-transparent px-1.5 text-sm font-medium shadow-none hover:border-input focus-visible:border-input"
            aria-label="Título de la sección"
          />
          <p className="px-1.5 text-xs text-muted-foreground">
            {propia
              ? `Propia · ${campos.length} ${campos.length === 1 ? 'campo' : 'campos'}`
              : `Del sistema · ${delSistema?.titulo ?? seccion.clave}`}
          </p>
        </div>
        {desplegable && (
          <Button type="button" size="sm" variant="ghost" onClick={onAlternar} className="text-muted-foreground">
            {abierta ? <ChevronDown className="h-4 w-4 sm:mr-1" /> : <ChevronRight className="h-4 w-4 sm:mr-1" />}
            <span className="hidden sm:inline">{propia ? 'Campos' : 'Ángulos'}</span>
          </Button>
        )}
        <Button
          type="button" size="icon" variant="ghost" onClick={onQuitar} disabled={unica}
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          aria-label={`Quitar ${seccion.titulo}`}
          title={unica ? 'El tipo necesita al menos una sección' : 'Quitar sección'}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {abierta && propia && (
        <EditorCampos
          campos={seccion.campos ?? []}
          catalogo={catalogo}
          onCambiar={(nuevos) => onCambiar({ campos: nuevos })}
        />
      )}
      {abierta && seccion.clave === 'fotos' && (
        <div className="space-y-2 border-t bg-muted/20 px-4 py-3 sm:pl-[4.75rem]">
          <p className="text-xs text-muted-foreground">
            Ángulos en que se toman las fotos (Frente, Perfil derecho…). Déjalo vacío para subirlas sin ángulo.
          </p>
          <ListaTextos
            valores={seccion.config?.angulos ?? []}
            onCambiar={(angulos) => onCambiar({ config: angulos.length ? { angulos } : undefined })}
            placeholder="Agregar ángulo"
            maximo={8}
          />
        </div>
      )}
    </div>
  )
}

function EditorCampos({
  campos, catalogo, onCambiar,
}: {
  campos: CampoHistoria[]
  catalogo: CatalogoTiposHistoria
  onCambiar: (campos: CampoHistoria[]) => void
}) {
  const visibles = campos.filter((c) => !c.archivado)
  const cambiar = (id: string, cambio: Partial<CampoHistoria>) =>
    onCambiar(campos.map((c) => (c.id === id ? { ...c, ...cambio } : c)))
  const mover = (id: string, paso: -1 | 1) => {
    const i = visibles.findIndex((c) => c.id === id)
    const otro = visibles[i + paso]
    if (!otro) return
    onCambiar(arrayMove(campos, campos.indexOf(visibles[i]), campos.indexOf(otro)))
  }

  return (
    <div className="space-y-2 border-t bg-muted/20 px-3 py-3 sm:pl-[4.75rem]">
      {visibles.map((campo, i) => (
        <div key={campo.id} className="space-y-2 rounded-lg border bg-white p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={campo.etiqueta}
              onChange={(e) => cambiar(campo.id, { etiqueta: e.target.value })}
              placeholder="Nombre del campo"
              maxLength={120}
              className="h-8 min-w-[10rem] flex-1 text-sm"
              aria-label="Nombre del campo"
            />
            <Select
              value={campo.tipo}
              onValueChange={(tipo) => cambiar(campo.id, {
                tipo: tipo as TipoCampoHistoria,
                opciones: CON_OPCIONES.includes(tipo as TipoCampoHistoria) ? campo.opciones ?? [] : undefined,
                unidad: tipo === 'numero' ? campo.unidad : undefined,
              })}
            >
              <SelectTrigger className="h-8 w-[9.5rem] text-sm" aria-label="Tipo de campo"><SelectValue /></SelectTrigger>
              <SelectContent>
                {catalogo.tipos_campo.map((t) => <SelectItem key={t.tipo} value={t.tipo}>{t.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch
                checked={campo.obligatorio}
                onCheckedChange={(v) => cambiar(campo.id, { obligatorio: v })}
                aria-label={`${campo.etiqueta || 'Campo'} obligatorio`}
              />
              Obligatorio
            </label>
            <div className="ml-auto flex">
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0}
                onClick={() => mover(campo.id, -1)} aria-label="Subir campo"><ArrowUp className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === visibles.length - 1}
                onClick={() => mover(campo.id, 1)} aria-label="Bajar campo"><ArrowDown className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7 hover:text-destructive"
                disabled={visibles.length === 1}
                onClick={() => onCambiar(campos.filter((c) => c.id !== campo.id))}
                aria-label="Quitar campo" title={visibles.length === 1 ? 'La sección necesita al menos un campo' : 'Quitar campo'}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Input
              value={campo.ayuda ?? ''}
              onChange={(e) => cambiar(campo.id, { ayuda: e.target.value || undefined })}
              placeholder="Ayuda para quien llena (opcional)"
              maxLength={200}
              className="h-8 min-w-[12rem] flex-1 text-xs"
              aria-label="Ayuda del campo"
            />
            {campo.tipo === 'numero' && (
              <Input
                value={campo.unidad ?? ''}
                onChange={(e) => cambiar(campo.id, { unidad: e.target.value || undefined })}
                placeholder="Unidad (kg, cm…)"
                maxLength={20}
                className="h-8 w-[9.5rem] text-xs"
                aria-label="Unidad"
              />
            )}
          </div>
          {CON_OPCIONES.includes(campo.tipo) && (
            <ListaTextos
              valores={campo.opciones ?? []}
              onCambiar={(opciones) => cambiar(campo.id, { opciones })}
              placeholder="Agregar opción"
              maximo={30}
            />
          )}
        </div>
      ))}
      <Button
        type="button" size="sm" variant="outline"
        onClick={() => onCambiar([...campos, { id: nuevoId(), etiqueta: '', tipo: 'texto_largo', obligatorio: false }])}
      >
        <Plus className="mr-1.5 h-3.5 w-3.5" /> Agregar campo
      </Button>
    </div>
  )
}

/** Lista de textos cortos como chips: se agregan con Enter y se quitan con la x. */
function ListaTextos({
  valores, onCambiar, placeholder, maximo,
}: {
  valores: string[]
  onCambiar: (valores: string[]) => void
  placeholder: string
  maximo: number
}) {
  const [texto, setTexto] = useState('')
  const agregar = () => {
    const limpio = texto.trim()
    if (!limpio || valores.some((v) => v.toLowerCase() === limpio.toLowerCase()) || valores.length >= maximo) return
    onCambiar([...valores, limpio])
    setTexto('')
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {valores.map((v) => (
        <span key={v} className="inline-flex items-center gap-1 rounded-full border bg-white py-0.5 pl-2.5 pr-1 text-xs">
          {v}
          <button type="button" onClick={() => onCambiar(valores.filter((x) => x !== v))}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Quitar ${v}`}>
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {valores.length < maximo && (
        <Input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregar() } }}
          onBlur={agregar}
          placeholder={placeholder}
          maxLength={80}
          className="h-7 w-40 text-xs"
        />
      )}
    </div>
  )
}
