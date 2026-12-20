'use client'

import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Camera, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { resolveMediaUrl } from '@/lib/utils/media'
import { useToast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import { cn } from '@/lib/utils'
import type { FotoClinica } from '@/types/historia'

// Mismo límite que el backend.
const MAX_BYTES = 15 * 1024 * 1024

interface Props {
  notaId: string
  historiaId: string
  /** Los ángulos que pide la sección Fotos del tipo de historia. */
  angulos: string[]
  /** Las fotos de la nota: la de cada ángulo es la última con ese ángulo en `zona`. */
  fotos: FotoClinica[]
  /** Se llama después de subir o quitar, para que el dueño refresque su nota. */
  onCambio?: () => void
  editable?: boolean
}

/**
 * Una casilla por ángulo (Frente, Perfil derecho…). La foto se guarda como una
 * foto clínica más de la nota, con el ángulo en `zona`: no hay modelo aparte
 * (docs/plan-tipos-de-historia.md).
 */
export function FotosPorAngulo({ notaId, historiaId, angulos, fotos, onCambio, editable = true }: Props) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [destino, setDestino] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [ampliada, setAmpliada] = useState<string | null>(null)

  // La más reciente de cada ángulo.
  const porAngulo = new Map<string, FotoClinica>()
  for (const foto of [...fotos].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (foto.zona) porAngulo.set(foto.zona, foto)
  }

  const refrescar = () => {
    queryClient.invalidateQueries({ queryKey: ['galeria', historiaId] })
    queryClient.invalidateQueries({ queryKey: ['historia', historiaId, 'notas'] })
    onCambio?.()
  }

  const elegir = (angulo: string) => {
    setDestino(angulo)
    inputRef.current?.click()
  }

  const subir = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0]
    e.target.value = ''
    const angulo = destino
    if (!archivo || !angulo) return
    if (archivo.size > MAX_BYTES) {
      toast({ title: 'La foto supera 15 MB', description: 'Elige una más liviana.', variant: 'destructive' })
      return
    }
    const anterior = porAngulo.get(angulo)
    setOcupado(angulo)
    try {
      const fd = new FormData()
      fd.append('nota', notaId)
      fd.append('tipo', 'antes')
      fd.append('zona', angulo)
      fd.append('descripcion', '')
      fd.append('archivo', archivo)
      await historiaClinicaApi.fotos.create(fd)
      // Al cambiarla, la anterior sobra. Si no se deja quitar (nota cerrada), queda en la galería.
      if (anterior) await historiaClinicaApi.fotos.delete(anterior.id).catch(() => undefined)
      refrescar()
    } catch (err) {
      toast({ title: 'No se pudo subir la foto', description: mensajeDeError(err, 'Intenta de nuevo.'), variant: 'destructive' })
    } finally {
      setOcupado(null)
    }
  }

  const quitar = async (angulo: string, foto: FotoClinica) => {
    setOcupado(angulo)
    try {
      await historiaClinicaApi.fotos.delete(foto.id)
      refrescar()
    } catch (err) {
      toast({ title: 'No se pudo quitar la foto', description: mensajeDeError(err, 'Intenta de nuevo.'), variant: 'destructive' })
    } finally {
      setOcupado(null)
    }
  }

  return (
    <div className="space-y-2">
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={subir} />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {angulos.map((angulo) => {
          const foto = porAngulo.get(angulo)
          const url = foto ? resolveMediaUrl(foto.url_firmada) : null
          const cargando = ocupado === angulo
          return (
            <div key={angulo} className="space-y-1.5">
              <div
                className={cn(
                  'group relative aspect-square overflow-hidden rounded-lg',
                  foto ? 'bg-muted' : 'border border-dashed bg-muted/30',
                )}
              >
                {foto && url ? (
                  <>
                    <button type="button" className="h-full w-full" onClick={() => setAmpliada(url)} aria-label={`Ver ${angulo}`}>
                      <img src={url} alt={angulo} className="h-full w-full object-cover" />
                    </button>
                    {editable && !cargando && (
                      <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1 bg-gradient-to-t from-black/60 to-transparent p-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => elegir(angulo)}
                          className="rounded-md bg-white/90 p-1.5 text-foreground hover:bg-white"
                          aria-label={`Cambiar ${angulo}`}
                          title="Cambiar"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => quitar(angulo, foto)}
                          className="rounded-md bg-white/90 p-1.5 text-destructive hover:bg-white"
                          aria-label={`Quitar ${angulo}`}
                          title="Quitar"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                ) : editable ? (
                  <button
                    type="button"
                    onClick={() => elegir(angulo)}
                    disabled={cargando}
                    className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                  >
                    <Camera className="h-5 w-5" />
                    <span className="text-xs font-medium">Subir</span>
                  </button>
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">Sin foto</div>
                )}
                {cargando && (
                  <div className="absolute inset-0 flex items-center justify-center bg-background/70">
                    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                  </div>
                )}
              </div>
              <p className="text-center text-xs font-medium text-muted-foreground">{angulo}</p>
            </div>
          )
        })}
      </div>

      {ampliada && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4" onClick={() => setAmpliada(null)}>
          <img src={ampliada} alt="Foto ampliada" className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  )
}
