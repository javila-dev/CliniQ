'use client'

import { useEffect } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

/**
 * Abre el formulario de edición de un elemento del catálogo cuando la URL trae
 * `?editar=<id>` (los enlaces de "dónde se cambia" de la agenda) y luego quita
 * el parámetro, para que cerrar el formulario no lo vuelva a abrir.
 */
export function useAbrirDesdeUrl<T>(
  cargar: (id: string) => Promise<T>,
  abrir: (elemento: T) => void,
  habilitado = true,
) {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const id = params.get('editar')

  useEffect(() => {
    if (!id || !habilitado) return
    let vigente = true
    cargar(id)
      .then((elemento) => { if (vigente) abrir(elemento) })
      .catch(() => { /* ya no existe o no es de esta clínica: se queda en la lista */ })
      .finally(() => {
        if (!vigente) return
        const resto = new URLSearchParams(params.toString())
        resto.delete('editar')
        // .toString() y no .size: Safari < 17 no tiene `size` y se perdía ?tab=.
        const query = resto.toString()
        router.replace(query ? `${pathname}?${query}` : pathname)
      })
    return () => { vigente = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, habilitado])
}
