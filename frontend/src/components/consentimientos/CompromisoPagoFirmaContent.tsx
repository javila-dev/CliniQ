'use client'

import { useState, useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Copy, Download, FileSignature, Loader2, MessageCircle, PenLine, QrCode, RefreshCw } from 'lucide-react'
import { EmbedSignDocument } from '@documenso/embed-react'
import { consentimientosApi } from '@/lib/api/consentimientos'
import { toast } from '@/hooks/use-toast'
import { Button } from '@/components/ui/button'
import { formatDateTime } from '@/lib/utils'
import { urlFirmaDocumenso } from '@/lib/documenso'
import { useComprobacionAutomatica } from '@/hooks/useComprobacionAutomatica'
import { PanelQrFirma } from '@/components/shared/PanelQrFirma'

// Segundos de espera antes de ofrecer el botón para comprobar el estado en Documenso.
const SEGUNDOS_PARA_COMPROBAR = 25

interface CompromisoPagoFirmaContentProps {
  consentimientoId: string
  initialSigningToken?: string | null
  onFirmado?: () => void
  onCancel?: () => void
  /** Nombre del documento en la UI. Por defecto el de aceptación de cotización y compromiso de pago. */
  documentoLabel?: string
}

type Modo = 'elegir' | 'firmar' | 'enviado'

export function CompromisoPagoFirmaContent({ consentimientoId, initialSigningToken, onFirmado, onCancel, documentoLabel = 'Documento de aceptación y compromiso de pago' }: CompromisoPagoFirmaContentProps) {
  const queryClient = useQueryClient()
  const [modo, setModo] = useState<Modo>(initialSigningToken ? 'firmar' : 'elegir')
  const [signingToken, setSigningToken] = useState<string | null>(initialSigningToken ?? null)
  const [generando, setGenerando] = useState(false)
  const [firmado, setFirmado] = useState(false)
  // Firmó en el embed y se está confirmando con Documenso, o Documenso aún no lo
  // refleja: nada se da por firmado sin esa confirmación.
  const [confirmacion, setConfirmacion] = useState<'confirmando' | 'pendiente' | null>(null)
  const autoAbiertoRef = useRef(false)
  // Evita doble llamada a iniciarFirmaDocumenso en React StrictMode (dev).
  const generacionDisparadaRef = useRef(false)

  // Envío de link por WhatsApp, o QR para firmar en otro dispositivo (qr: true)
  const [enviando, setEnviando] = useState(false)
  const [generandoQr, setGenerandoQr] = useState(false)
  const [linkInfo, setLinkInfo] = useState<{ enviado: boolean; signing_url: string; telefono: string; qr?: boolean } | null>(null)
  const [copiado, setCopiado] = useState(false)
  const [comprobando, setComprobando] = useState(false)
  const [puedeComprobar, setPuedeComprobar] = useState(false)

  // Al abrir, trae el documento para saber si ya se envió el link antes.
  // Mientras esperamos que el paciente firme en su celular, consultamos el
  // estado cada 4s hasta que llegue el aviso automático (webhook).
  const { data: estadoConsentimiento } = useQuery({
    queryKey: ['consentimiento', consentimientoId],
    queryFn: () => consentimientosApi.get(consentimientoId),
    enabled: !firmado,
    refetchInterval: (modo === 'enviado' || confirmacion === 'pendiente') && !firmado ? 4000 : false,
    refetchIntervalInBackground: true,
  })

  useEffect(() => {
    if (estadoConsentimiento?.estado === 'firmado' && !firmado) {
      setConfirmacion(null)
      setFirmado(true)
      queryClient.invalidateQueries({ queryKey: ['consentimientos'] })
      onFirmado?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estadoConsentimiento?.estado])

  useEffect(() => {
    if (modo !== 'enviado' || firmado) return
    setPuedeComprobar(false)
    const t = setTimeout(() => setPuedeComprobar(true), SEGUNDOS_PARA_COMPROBAR * 1000)
    return () => clearTimeout(t)
  }, [modo, firmado])

  // Mientras espera el link o el QR, consulta Documenso sola: en producción el
  // webhook no siempre marca la firma y la pantalla se quedaba esperando hasta
  // pulsar "comprobar". El efecto de arriba reacciona cuando llega 'firmado'.
  useComprobacionAutomatica(modo === 'enviado' && !firmado, async () => {
    if (comprobando) return
    const c = await consentimientosApi.verificarFirmaDocumenso(consentimientoId)
    queryClient.setQueryData(['consentimiento', consentimientoId], c)
  })

  async function handleComprobarEnDocumenso() {
    setComprobando(true)
    try {
      const c = await consentimientosApi.verificarFirmaDocumenso(consentimientoId)
      // Refresca el aviso de "firmó una versión anterior" si la verificación lo encontró.
      queryClient.setQueryData(['consentimiento', consentimientoId], c)
      if (c.estado === 'firmado') {
        setConfirmacion(null)
        setFirmado(true)
        queryClient.invalidateQueries({ queryKey: ['consentimientos'] })
        onFirmado?.()
        toast.success('Firma confirmada', `El paciente ya firmó el ${documentoLabel.toLowerCase()}.`)
      } else if (c.firma_desactualizada_en) {
        toast({
          title: 'Firmó una versión anterior',
          description: 'La cotización cambió después de enviarle ese link, así que esa firma no cuenta. Envíale el link nuevo.',
        })
      } else {
        toast({
          title: 'Documenso aún no registra la firma',
          description: 'Si el paciente asegura que ya firmó, pídele que abra el último link que le enviamos y verifica de nuevo en un momento.',
        })
      }
    } catch {
      toast.error('No se pudo comprobar', 'Vuelve a intentarlo en un momento.')
    } finally {
      setComprobando(false)
    }
  }

  useEffect(() => {
    if (modo === 'firmar' && !signingToken && !firmado && !generacionDisparadaRef.current) {
      generacionDisparadaRef.current = true
      autoAbiertoRef.current = true
      handleGenerar()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo])

  async function handleGenerar() {
    setGenerando(true)
    try {
      const { signing_token } = await consentimientosApi.iniciarFirmaDocumenso(consentimientoId)
      setSigningToken(signing_token)
    } catch (err: any) {
      autoAbiertoRef.current = false
      const msg = err?.response?.data?.error ?? 'No se pudo generar el documento'
      toast.error('Error al generar firma', msg)
    } finally {
      setGenerando(false)
    }
  }

  async function handleEnviarLink() {
    setEnviando(true)
    try {
      const info = await consentimientosApi.enviarLinkDocumenso(consentimientoId)
      setLinkInfo(info)
      setModo('enviado')
      if (info.enviado) {
        toast.success('Link enviado', `Se envió por WhatsApp a ${info.telefono}.`)
      }
      queryClient.invalidateQueries({ queryKey: ['consentimientos'] })
      queryClient.invalidateQueries({ queryKey: ['consentimiento', consentimientoId] })
    } catch (err: any) {
      const msg = err?.response?.data?.error ?? 'No se pudo generar el enlace de firma'
      toast.error('Error al enviar el link', msg)
    } finally {
      setEnviando(false)
    }
  }

  // Prepara el documento sin enviar nada y lo muestra como QR: la tablet o el
  // celular abre el enlace de Documenso sin iniciar sesión en CliniQ.
  async function handleGenerarQr() {
    setGenerandoQr(true)
    try {
      const { signing_token } = await consentimientosApi.iniciarFirmaDocumenso(consentimientoId)
      setLinkInfo({ enviado: false, signing_url: urlFirmaDocumenso(signing_token), telefono: '', qr: true })
      setModo('enviado')
    } catch (err: any) {
      const msg = err?.response?.data?.error ?? 'No se pudo generar el código QR'
      toast.error('Error al generar el QR', msg)
    } finally {
      setGenerandoQr(false)
    }
  }

  async function copiarLink() {
    if (!linkInfo?.signing_url) return
    await navigator.clipboard.writeText(linkInfo.signing_url)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  async function handleFirmado() {
    autoAbiertoRef.current = false
    setSigningToken(null)
    setConfirmacion('confirmando')
    try {
      // El backend lo confirma con Documenso antes de marcarlo firmado.
      await consentimientosApi.confirmarFirmaDocumenso(consentimientoId)
    } catch {
      // Documenso aún no lo refleja: se sigue consultando y el webhook lo marca.
      setConfirmacion('pendiente')
      return
    }
    setConfirmacion(null)
    setFirmado(true)
    queryClient.invalidateQueries({ queryKey: ['consentimientos'] })
    toast.success(`${documentoLabel} firmado`, 'El paciente firmó el documento.')
    onFirmado?.()
  }

  function handleError(err: string) {
    setSigningToken(null)
    if (autoAbiertoRef.current) {
      // El embed auto-abierto falló: probablemente ya está firmado y falta que
      // Documenso lo confirme. Se espera la confirmación, no se da por firmado.
      autoAbiertoRef.current = false
      setConfirmacion('pendiente')
    } else {
      toast.error('Error al firmar', err)
    }
  }

  return (
    <div className="flex flex-col h-[70vh] min-h-[420px]">
      {!firmado && modo !== 'elegir' && (
        <div className="shrink-0 pb-2">
          <button
            type="button"
            onClick={() => (modo === 'enviado' && !linkInfo?.qr ? onCancel?.() : setModo('elegir'))}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Volver
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0">
        {!firmado && confirmacion ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center h-full">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <p className="text-sm font-medium">
              {confirmacion === 'confirmando' ? 'Confirmando la firma con Documenso…' : 'Esperando confirmación de Documenso'}
            </p>
            {confirmacion === 'pendiente' && (
              <>
                <p className="text-xs text-muted-foreground max-w-xs">
                  Documenso todavía no reporta la firma. Se actualiza solo en unos segundos.
                </p>
                <Button variant="outline" size="sm" disabled={comprobando} onClick={handleComprobarEnDocumenso}>
                  {comprobando ? 'Verificando…' : 'Verificar ahora'}
                </Button>
              </>
            )}
          </div>
        ) : firmado ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center h-full">
            <CheckCircle2 className="h-10 w-10 text-green-600" />
            <p className="text-sm font-medium">{documentoLabel} firmado</p>
            <p className="text-xs text-muted-foreground max-w-xs">El paciente firmó el documento correctamente.</p>
          </div>
        ) : modo === 'elegir' ? (
          <div className="flex flex-col items-center gap-4 pt-[8%] text-center">
            <FileSignature className="h-10 w-10 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{documentoLabel}</p>
              <p className="text-xs text-muted-foreground max-w-xs">
                ¿Cómo va a firmar el paciente el {documentoLabel.toLowerCase()}?
              </p>
            </div>
            {estadoConsentimiento?.firma_desactualizada_en && (
              <div className="flex items-start gap-2 w-full max-w-xs rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-left text-xs text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>
                  El paciente firmó una versión anterior · {formatDateTime(estadoConsentimiento.firma_desactualizada_en)}.
                  {' '}La cotización cambió después, así que esa firma no cuenta: envíale el link nuevo.
                  {estadoConsentimiento.firma_desactualizada_pdf_url && (
                    <>
                      {' '}
                      <a
                        href={estadoConsentimiento.firma_desactualizada_pdf_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2 hover:text-amber-900"
                      >
                        <Download className="h-3 w-3" />
                        Ver lo que firmó
                      </a>
                    </>
                  )}
                </span>
              </div>
            )}
            {estadoConsentimiento?.link_enviado_en && (
              <div className="w-full max-w-xs rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-left text-xs text-sky-800 space-y-2">
                <div className="flex items-start gap-2">
                  <MessageCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>
                    Ya se envió el link por WhatsApp
                    {estadoConsentimiento.link_enviado_a ? ` al ${estadoConsentimiento.link_enviado_a}` : ''}
                    {' · '}{formatDateTime(estadoConsentimiento.link_enviado_en)}. Aún no tenemos registrada la firma.
                  </span>
                </div>
                {/* Respaldo manual: si el aviso automático de Documenso no llegó, se consulta directo. */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleComprobarEnDocumenso}
                  disabled={comprobando}
                  className="w-full h-7 text-xs bg-white border-sky-300 text-sky-800 hover:bg-sky-100 hover:text-sky-900"
                >
                  {comprobando ? (
                    <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />Verificando en Documenso…</>
                  ) : (
                    <><RefreshCw className="h-3.5 w-3.5 mr-1.5" />El paciente ya firmó — verificar firma</>
                  )}
                </Button>
              </div>
            )}
            <div className="flex flex-col gap-2 w-full max-w-xs pt-2">
              <Button onClick={() => setModo('firmar')} disabled={enviando || generandoQr} className="w-full">
                <PenLine className="h-4 w-4 mr-2" />
                Firmar aquí ahora
              </Button>
              <Button variant="outline" onClick={handleGenerarQr} disabled={enviando || generandoQr} className="w-full">
                {generandoQr ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generando código…</>
                ) : (
                  <><QrCode className="h-4 w-4 mr-2" />Firmar en otro dispositivo (QR)</>
                )}
              </Button>
              <Button variant="outline" onClick={handleEnviarLink} disabled={enviando || generandoQr} className="w-full">
                {enviando ? (
                  <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generando enlace…</>
                ) : (
                  <><MessageCircle className="h-4 w-4 mr-2" />{estadoConsentimiento?.link_enviado_en
                    ? 'Reenviar link por WhatsApp'
                    : estadoConsentimiento?.firma_desactualizada_en
                      ? 'Enviar link nuevo por WhatsApp'
                      : 'Enviar link por WhatsApp'}</>
                )}
              </Button>
            </div>
          </div>
        ) : modo === 'enviado' ? (
          <div className="h-full overflow-y-auto">
          <div className={`flex flex-col items-center gap-4 text-center ${linkInfo?.qr ? 'py-2' : 'pt-[8%]'}`}>
            {linkInfo?.qr ? (
              <PanelQrFirma url={linkInfo.signing_url} />
            ) : (
            <>
            <CheckCircle2 className="h-10 w-10 text-green-600" />
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {linkInfo?.enviado
                  ? `Le enviamos el documento por WhatsApp al ${linkInfo.telefono}`
                  : 'Enlace de firma listo para compartir'}
              </p>
              <p className="text-xs text-muted-foreground max-w-xs">
                {linkInfo?.enviado
                  ? 'Cuando el paciente lo firme desde su celular, esta pantalla lo detecta sola.'
                  : 'El paciente no tiene teléfono registrado. Copia el enlace y compártelo con él.'}
              </p>
            </div>
            {linkInfo?.signing_url && (
              <div className="flex items-center gap-2 w-full max-w-sm">
                <div className="flex-1 min-w-0 rounded-md border bg-muted/40 px-2.5 py-1.5">
                  <p className="text-[11px] text-muted-foreground truncate font-mono">{linkInfo.signing_url}</p>
                </div>
                <Button variant="outline" size="sm" onClick={copiarLink}>
                  {copiado ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
            )}
            </>
            )}
            <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Esperando la firma del paciente…
            </div>
            <Button
              variant={puedeComprobar ? 'default' : 'outline'}
              size="sm"
              onClick={handleComprobarEnDocumenso}
              disabled={!puedeComprobar || comprobando}
            >
              {comprobando ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4 mr-2" />
              )}
              {puedeComprobar ? 'El paciente ya firmó — comprobar ahora' : 'Comprobar en unos segundos…'}
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancel}>Cerrar</Button>
          </div>
          </div>
        ) : !signingToken ? (
          <div className="flex flex-col items-center gap-4 pt-[10%] text-center">
            <FileSignature className="h-10 w-10 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium">{documentoLabel}</p>
              <p className="text-xs text-muted-foreground max-w-xs">
                El paciente debe firmar el {documentoLabel.toLowerCase()}.
              </p>
            </div>
            <Button onClick={handleGenerar} disabled={generando}>
              {generando ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generando documento…</>
              ) : (
                <><FileSignature className="h-4 w-4 mr-2" />Generar y firmar</>
              )}
            </Button>
          </div>
        ) : (
          <div className="h-full w-full">
            <EmbedSignDocument
              token={signingToken}
              host={process.env.NEXT_PUBLIC_DOCUMENSO_URL}
              onDocumentCompleted={handleFirmado}
              onDocumentError={handleError}
              className="w-full h-full border-0"
            />
          </div>
        )}
      </div>
    </div>
  )
}
