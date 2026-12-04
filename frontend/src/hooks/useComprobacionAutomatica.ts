import { useEffect, useRef } from 'react'

/** Cada cuánto se consulta Documenso mientras se espera la firma. */
const INTERVALO_MS = 6000

/**
 * Mientras `activo`, llama a `comprobar` cada pocos segundos, sin solaparse.
 *
 * Se usa en las pantallas de espera del link de WhatsApp y del QR: la firma la
 * marca el webhook de Documenso, pero si ese aviso no llega (o no se asocia al
 * documento) la pantalla se quedaba esperando hasta que alguien pulsara
 * "comprobar ahora". Esto hace esa misma consulta sola. Los errores se ignoran:
 * el siguiente intento vuelve a probar y el botón manual sigue disponible.
 */
export function useComprobacionAutomatica(activo: boolean, comprobar: () => Promise<unknown>) {
  const comprobarRef = useRef(comprobar)
  comprobarRef.current = comprobar

  useEffect(() => {
    if (!activo) return
    let enCurso = false
    const id = setInterval(async () => {
      if (enCurso) return
      enCurso = true
      try {
        await comprobarRef.current()
      } catch {
        // Silencioso: se reintenta en el siguiente ciclo.
      } finally {
        enCurso = false
      }
    }, INTERVALO_MS)
    return () => clearInterval(id)
  }, [activo])
}
