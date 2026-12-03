'use client'

import Link from 'next/link'
import { AlertTriangle, Clock } from 'lucide-react'
import { useAuthStore } from '@/store/authStore'
import { hasPermission, PERM } from '@/lib/permissions'
import type { OrigenDuracion } from '@/types/clinicas'

export const formatoMinutos = (minutos: number) => {
  const h = Math.floor(minutos / 60)
  const m = minutos % 60
  return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ')
}

/**
 * Cuánto dura una sesión de paquete y de dónde sale, para saber dónde se cambia.
 * Los enlaces abren el catálogo en otra pestaña (no se pierde la cita a medio
 * agendar) y solo aparecen a quien puede editarlo.
 */
export function OrigenDuracionSesion({ origen }: { origen: OrigenDuracion }) {
  const { user } = useAuthStore()
  const puedeEditar = hasPermission(user, PERM.SERVICIOS_GESTIONAR)

  const enlace = (href: string, texto: string) =>
    puedeEditar ? (
      <Link href={href} target="_blank" rel="noopener" className="font-medium text-primary hover:underline">
        {texto}
      </Link>
    ) : (
      <span className="font-medium text-foreground">{texto}</span>
    )
  const aProcedimiento = (p: { id: string; nombre: string }) =>
    enlace(`/catalogo?tab=procedimientos&editar=${p.id}`, p.nombre)
  const aTratamiento = origen.tratamiento_id
    ? enlace(`/catalogo?tab=tratamientos&editar=${origen.tratamiento_id}`, origen.tratamiento_nombre ?? 'el tratamiento')
    : null

  let deDonde: React.ReactNode
  let dondeSeCambia: string
  if (origen.fuente === 'procedimientos' && origen.procedimientos.length > 1) {
    deDonde = (
      <>
        la suma de sus procedimientos:{' '}
        {origen.procedimientos.map((p, i) => (
          <span key={p.id}>
            {i > 0 && ' + '}
            {aProcedimiento(p)} {formatoMinutos(p.minutos)}
          </span>
        ))}
        .
      </>
    )
    dondeSeCambia = 'Se cambia en la duración de cada procedimiento, en el catálogo.'
  } else if (origen.fuente === 'procedimientos' || origen.fuente === 'procedimiento') {
    const p = origen.procedimientos[0]
    deDonde = <>la duración del procedimiento {p ? aProcedimiento(p) : origen.sesion_nombre}.</>
    dondeSeCambia = 'Se cambia en ese procedimiento, en el catálogo.'
  } else {
    deDonde = (
      <>
        lo escrito en la sesión «{origen.sesion_nombre}»{aTratamiento && <> del tratamiento {aTratamiento}</>}, que no
        tiene procedimientos.
      </>
    )
    dondeSeCambia = 'Se cambia en esa sesión del tratamiento, en el catálogo.'
  }

  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
      <p className="flex items-start gap-1.5">
        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Dura <span className="font-medium text-foreground">{formatoMinutos(origen.minutos)}</span>: {deDonde}{' '}
          {dondeSeCambia}
        </span>
      </p>
      {origen.version_anterior && (
        <p className="flex items-start gap-1.5 text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Este paquete se vendió con una versión anterior del tratamiento{aTratamiento && <> {aTratamiento}</>}
            {origen.minutos_vigentes != null ? (
              <>
                : hoy esa sesión dura {formatoMinutos(origen.minutos_vigentes)}. Para que la tome, abre el tratamiento y
                usa «Poner al día los paquetes vendidos».
              </>
            ) : (
              <>: el tratamiento ya no tiene una sesión equivalente, así que cambiar el catálogo no la afecta.</>
            )}
          </span>
        </p>
      )}
    </div>
  )
}
