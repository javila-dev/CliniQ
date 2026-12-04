'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Upload, ImageOff, Loader2 } from 'lucide-react'
import { resolveMediaUrl } from '@/lib/utils/media'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SubirFotosModal } from './SubirFotosModal'
import { EvolucionFormulario } from './EvolucionFormulario'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { historiaClinicaApi } from '@/lib/api/historiaClinica'
import { formatDate, formatTime } from '@/lib/utils'
import type { GaleriaFoto, HistoriaClinica, NotaClinica } from '@/types/historia'

interface TabFotosProps {
  historia: HistoriaClinica
  notas: NotaClinica[]
  /** Nota a la que van las fotos nuevas (la de la atención o la de la cotización). */
  notaId?: string
  modoAtencion?: boolean
  /** Modo historia: "Agregar fotos" abre una evolución con fotos (fuera de una atención). */
  puedeAgregarEvolucion?: boolean
}

const TIPO_COLOR: Record<string, string> = {
  antes: 'bg-blue-100 text-blue-700',
  durante: 'bg-amber-100 text-amber-700',
  despues: 'bg-green-100 text-green-700',
  control: 'bg-purple-100 text-purple-700',
  referencia: 'bg-gray-100 text-gray-700',
}

export function TabFotos({ historia, notas, notaId, modoAtencion = false, puedeAgregarEvolucion = false }: TabFotosProps) {
  const [notaParaFoto, setNotaParaFoto] = useState<string | null>(null)
  const [fotoAmpliada, setFotoAmpliada] = useState<string | null>(null)
  const [nuevaEvolucion, setNuevaEvolucion] = useState(false)

  const { data: galeria, isLoading } = useQuery({
    queryKey: ['galeria', historia.id],
    queryFn: () => historiaClinicaApi.historias.galeria(historia.id),
  })

  // Agrupar fotos por sesión (cita); cada evolución con fotos va aparte, y las
  // de una mini-atención sin cita (p. ej. generada desde una cotización) van
  // todas juntas bajo una key sintética.
  const SIN_CITA = 'sin-cita'
  const sesionesPorCita = galeria?.fotos.reduce<Record<string, GaleriaFoto[]>>((acc, foto) => {
    const key = foto.cita ?? (foto.es_evolucion ? `evolucion-${foto.nota}` : SIN_CITA)
    if (!acc[key]) acc[key] = []
    acc[key].push(foto)
    return acc
  }, {}) ?? {}

  function fechaGrupo(fotos: GaleriaFoto[]) {
    return fotos[0].cita_fecha ?? fotos[0].nota_fecha ?? fotos[0].created_at
  }

  const sesiones = Object.entries(sesionesPorCita).sort(
    ([, a], [, b]) => new Date(fechaGrupo(b)).getTime() - new Date(fechaGrupo(a)).getTime()
  )

  // Las fotos nuevas van a la nota indicada: la de la atención o la de la
  // cotización. Desde la historia van en una evolución con fotos (03/12/2026);
  // antes iban a la última nota en borrador, que podía ser una atención abierta
  // de otro día.
  const notaDestino = notaId ?? (modoAtencion || puedeAgregarEvolucion
    ? undefined
    : notas.find((n) => n.estado === 'borrador')?.id)
  const agregar = () => (notaDestino ? setNotaParaFoto(notaDestino) : setNuevaEvolucion(true))
  const puedeAgregar = Boolean(notaDestino) || (!modoAtencion && puedeAgregarEvolucion)
  // Si esa nota ya tiene su propio grupo de fotos más abajo, ese grupo ya trae
  // su propio botón "Agregar" — mostrar también el de acá sería el mismo botón
  // dos veces.
  const notaDestinoYaTieneGrupo = sesiones.some(([, fotos]) => fotos[0].nota === notaDestino)

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {galeria ? `${galeria.total} foto${galeria.total !== 1 ? 's' : ''} en total` : ''}
        </p>
        {puedeAgregar && !(notaDestino && notaDestinoYaTieneGrupo) && (
          <Button size="sm" variant="outline" onClick={agregar}>
            <Upload className="h-3.5 w-3.5 mr-1.5" />
            Agregar fotos
          </Button>
        )}
      </div>

      {/* Contador por tipo */}
      {galeria && galeria.total > 0 && (
        <div className="flex gap-2 flex-wrap">
          {galeria.por_tipo.antes > 0 && (
            <Badge variant="secondary" className="text-xs">Antes: {galeria.por_tipo.antes}</Badge>
          )}
          {galeria.por_tipo.durante > 0 && (
            <Badge variant="secondary" className="text-xs">Durante: {galeria.por_tipo.durante}</Badge>
          )}
          {galeria.por_tipo.despues > 0 && (
            <Badge variant="secondary" className="text-xs">Después: {galeria.por_tipo.despues}</Badge>
          )}
          {(galeria.por_tipo.control ?? 0) > 0 && (
            <Badge variant="secondary" className="text-xs">Control: {galeria.por_tipo.control}</Badge>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : sesiones.length === 0 ? (
        <div className="rounded-lg border border-dashed py-12 text-center">
          <ImageOff className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">Sin fotos registradas</p>
          {puedeAgregar && (
            <Button size="sm" variant="ghost" className="mt-3" onClick={agregar}>
              <Upload className="h-3.5 w-3.5 mr-1.5" />
              Agregar la primera foto
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {sesiones.map(([citaId, fotos]) => {
            const primeraFoto = fotos[0]
            const sinCita = citaId === SIN_CITA
            const evolucion = !primeraFoto.cita && primeraFoto.es_evolucion
            return (
              <div key={citaId} className={modoAtencion ? 'rounded-lg border p-4 space-y-3' : 'space-y-2'}>
                <div className="flex items-center justify-between">
                  {evolucion ? (
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                        <span className="rounded bg-primary/10 px-1.5 py-px text-xs font-medium text-primary">Evolución</span>
                        {formatDate(primeraFoto.nota_fecha ?? primeraFoto.created_at)}
                        <span className="text-xs font-normal text-muted-foreground">
                          {formatTime(primeraFoto.nota_fecha ?? primeraFoto.created_at)}
                          {primeraFoto.nota_autor && ` · ${primeraFoto.nota_autor}`}
                          {' '}· {fotos.length} foto{fotos.length !== 1 ? 's' : ''}
                        </span>
                      </p>
                      {primeraFoto.nota_texto && (
                        <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">
                          {primeraFoto.nota_texto}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm font-medium">
                        {sinCita ? formatDate(primeraFoto.created_at) : formatDate(primeraFoto.cita_fecha)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {sinCita
                          ? 'Sin cita asociada'
                          : <span className="uppercase">{primeraFoto.servicio_nombre}</span>}
                        {' '}· {fotos.length} foto{fotos.length !== 1 ? 's' : ''}
                      </p>
                    </div>
                  )}
                  {primeraFoto.nota === notaDestino && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs"
                      onClick={() => setNotaParaFoto(notaDestino)}
                    >
                      <Upload className="h-3 w-3 mr-1" />
                      Agregar
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                  {fotos.map((foto) => (
                    <div
                      key={foto.id}
                      className="relative aspect-square rounded-md overflow-hidden bg-muted cursor-pointer group"
                      onClick={() => setFotoAmpliada(resolveMediaUrl(foto.url_firmada))}
                    >
                      <img
                        src={resolveMediaUrl(foto.url_firmada) ?? ''}
                        alt={foto.descripcion ?? foto.tipo}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-1.5">
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded capitalize ${TIPO_COLOR[foto.tipo] ?? 'bg-gray-100 text-gray-700'}`}>
                          {foto.tipo}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Lightbox simple */}
      {fotoAmpliada && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setFotoAmpliada(null)}
        >
          <img
            src={fotoAmpliada}
            alt="Foto ampliada"
            className="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Evolución con fotos (desde la historia, fuera de una atención) */}
      <Dialog open={nuevaEvolucion} onOpenChange={setNuevaEvolucion}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Agregar fotos</DialogTitle>
            <DialogDescription>
              Se guardan como una evolución de hoy, con tu firma. Si son de una atención pasada, dilo en el texto.
            </DialogDescription>
          </DialogHeader>
          {nuevaEvolucion && (
            <EvolucionFormulario
              historiaId={historia.id}
              puedeSubirFotos
              fotosObligatorias
              onGuardada={() => setNuevaEvolucion(false)}
              onCancelar={() => setNuevaEvolucion(false)}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Modal subir fotos */}
      {notaParaFoto && (
        <SubirFotosModal
          open={Boolean(notaParaFoto)}
          onOpenChange={(open) => { if (!open) setNotaParaFoto(null) }}
          notaId={notaParaFoto}
          historiaId={historia.id}
        />
      )}
    </div>
  )
}
