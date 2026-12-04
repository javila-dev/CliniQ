'use client'

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Camera, Loader2, Plus, Save, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { toast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import type { TipoFoto } from '@/types/historia'

// Mismos límites que el backend: se avisa antes de enviar.
const MAX_BYTES = 15 * 1024 * 1024
const MAX_FOTOS = 10

interface Seleccionada {
  file: File
  url: string
}

interface EvolucionFormularioProps {
  historiaId: string
  /** Quien puede subir fotos ve el selector de fotos. */
  puedeSubirFotos: boolean
  /** Desde la pestaña Fotos: la evolución es para las fotos, así que hace falta al menos una. */
  fotosObligatorias?: boolean
  onGuardada: () => void
  onCancelar: () => void
}

/**
 * Evolución fuera de una atención, con o sin fotos: texto obligatorio (qué pasó
 * o qué son las fotos), firmada por quien la escribe y cerrada al guardar.
 * Nota y fotos se guardan juntas o nada.
 */
export function EvolucionFormulario({
  historiaId,
  puedeSubirFotos,
  fotosObligatorias = false,
  onGuardada,
  onCancelar,
}: EvolucionFormularioProps) {
  const queryClient = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [texto, setTexto] = useState('')
  const [fotos, setFotos] = useState<Seleccionada[]>([])
  const [tipo, setTipo] = useState<TipoFoto>('control')
  const [error, setError] = useState<string | null>(null)

  // Las vistas previas se liberan al quitar la foto o al cerrar el formulario.
  const fotosRef = useRef(fotos)
  fotosRef.current = fotos
  useEffect(() => () => fotosRef.current.forEach((f) => URL.revokeObjectURL(f.url)), [])

  const guardar = useMutation({
    mutationFn: () =>
      historiaClinicaApi.historias.agregarEvolucion(
        historiaId,
        texto.trim(),
        fotos.length ? { archivos: fotos.map((f) => f.file), tipo } : undefined,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['historia', historiaId, 'notas'] })
      queryClient.invalidateQueries({ queryKey: ['galeria', historiaId] })
      toast.success(fotos.length ? 'Evolución con fotos guardada' : 'Evolución guardada')
      fotos.forEach((f) => URL.revokeObjectURL(f.url))
      setFotos([])
      setTexto('')
      onGuardada()
    },
    onError: (err) => setError(mensajeDeError(err, 'No se pudo guardar la evolución.')),
  })

  const handleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nuevas = Array.from(e.target.files ?? [])
    e.target.value = '' // permite volver a elegir el mismo archivo
    if (!nuevas.length) return
    setError(null)
    setFotos((prev) => [...prev, ...nuevas.map((file) => ({ file, url: URL.createObjectURL(file) }))])
  }

  const quitar = (url: string) => {
    URL.revokeObjectURL(url)
    setFotos((prev) => prev.filter((f) => f.url !== url))
  }

  const enviar = () => {
    if (fotos.length > MAX_FOTOS) {
      setError(`Máximo ${MAX_FOTOS} fotos por evolución. Quita ${fotos.length - MAX_FOTOS}.`)
      return
    }
    const grandes = fotos.filter((f) => f.file.size > MAX_BYTES)
    if (grandes.length) {
      setError(
        grandes.length === 1
          ? `«${grandes[0].file.name}» supera 15 MB. Quítala para continuar.`
          : `${grandes.length} fotos superan 15 MB. Quítalas para continuar.`,
      )
      return
    }
    setError(null)
    guardar.mutate()
  }

  const guardando = guardar.isPending
  const faltanFotos = fotosObligatorias && fotos.length === 0
  const total = fotos.length

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="evolucion-nueva" className="text-sm font-medium">
          {fotosObligatorias ? '¿Qué son estas fotos?' : 'Evolución'}
        </Label>
        <Textarea
          id="evolucion-nueva"
          rows={fotosObligatorias ? 3 : 4}
          autoFocus
          maxLength={5000}
          value={texto}
          disabled={guardando}
          onChange={(e) => setTexto(e.target.value)}
          placeholder={
            fotosObligatorias
              ? 'Por ejemplo: fotos de control que envió la paciente, 15 días después de la sesión 2.'
              : 'Por ejemplo: llamada de control, la paciente refiere buena evolución, sin molestias.'
          }
        />
      </div>

      {puedeSubirFotos && (
        <div className="space-y-1.5">
          <Label>{fotosObligatorias ? 'Fotos *' : 'Fotos (opcional)'}</Label>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            className="hidden"
            onChange={handleFiles}
          />
          {total > 0 ? (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
              {fotos.map((f) => (
                <div key={f.url} className="relative aspect-square overflow-hidden rounded-md border bg-muted/20">
                  <img src={f.url} alt={f.file.name} className="h-full w-full object-cover" />
                  {!guardando && (
                    <button
                      type="button"
                      onClick={() => quitar(f.url)}
                      aria-label={`Quitar ${f.file.name}`}
                      className="absolute right-1 top-1 rounded-full bg-black/50 p-1 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              ))}
              {!guardando && total < MAX_FOTOS && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex aspect-square flex-col items-center justify-center rounded-md border-2 border-dashed border-input text-muted-foreground transition-colors hover:border-primary hover:bg-muted/20"
                >
                  <Plus className="h-5 w-5" />
                  <span className="mt-1 text-xs">Agregar</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={guardando}
              className="flex w-full items-center justify-center gap-2 rounded-md border-2 border-dashed border-input px-3 py-4 text-sm text-muted-foreground transition-colors hover:border-primary hover:bg-muted/20"
            >
              <Camera className="h-4 w-4" />
              Elegir fotos (hasta {MAX_FOTOS}, JPG, PNG, WebP o HEIC)
            </button>
          )}

          {total > 0 && (
            <div className="flex items-center gap-2 pt-1">
              <Label className="text-xs font-normal text-muted-foreground">Tipo</Label>
              <Select value={tipo} onValueChange={(v) => setTipo(v as TipoFoto)} disabled={guardando}>
                <SelectTrigger className="h-8 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="control">Control</SelectItem>
                  <SelectItem value="antes">Antes</SelectItem>
                  <SelectItem value="durante">Durante</SelectItem>
                  <SelectItem value="despues">Después</SelectItem>
                </SelectContent>
              </Select>
              {total > 1 && <span className="text-xs text-muted-foreground">Se aplica a las {total} fotos.</span>}
            </div>
          )}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        Queda firmada con tu nombre, la fecha y la hora, y no se puede editar ni quitarle fotos después. Si hay un error,
        agrega otra evolución que lo aclare.
      </p>

      {error && (
        <div className="rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2">
          <p className="whitespace-pre-line text-sm text-destructive">{error}</p>
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancelar} disabled={guardando}>
          Cancelar
        </Button>
        <Button size="sm" onClick={enviar} disabled={!texto.trim() || faltanFotos || guardando}>
          {guardando ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
          {total > 0 ? `Guardar con ${total} foto${total !== 1 ? 's' : ''}` : 'Guardar evolución'}
        </Button>
      </div>
    </div>
  )
}
