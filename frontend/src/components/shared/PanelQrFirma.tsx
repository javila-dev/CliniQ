'use client'

import { useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Código QR con el enlace de firma de Documenso, para firmar en una tablet o un
 * celular. El enlace no pide iniciar sesión en CliniQ, así que el dispositivo
 * que se le pasa al paciente no abre ninguna sesión ni le da acceso a la app.
 */
export function PanelQrFirma({ url }: { url: string }) {
  const [copiado, setCopiado] = useState(false)

  async function copiar() {
    await navigator.clipboard.writeText(url)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">Firma en otro dispositivo</p>
        <p className="text-xs text-muted-foreground max-w-sm">
          Escanea el código con la cámara de la tablet o del celular y entrégaselo al paciente:
          verá el documento completo antes de firmar.
        </p>
      </div>
      <div className="rounded-xl border bg-white p-3">
        <QRCodeSVG value={url} size={184} level="M" />
      </div>
      <p className="text-[11px] text-muted-foreground max-w-xs">
        No hace falta iniciar sesión en ese dispositivo. Cuando lo recibas de vuelta, cierra la
        pestaña antes de pasárselo a otro paciente.
      </p>
      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={copiar}>
        {copiado
          ? <><Check className="h-3.5 w-3.5 mr-1.5 text-green-600" />Enlace copiado</>
          : <><Copy className="h-3.5 w-3.5 mr-1.5" />Copiar enlace</>}
      </Button>
    </div>
  )
}
