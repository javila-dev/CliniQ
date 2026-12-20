import type { CampoFaltante, NotaClinica } from '@/types/historia'

/** Campos obligatorios sin llenar en la nota, con las secciones vigentes de su tipo. */
export function camposFaltantes(nota: NotaClinica | undefined): CampoFaltante[] {
  const respuestas = nota?.respuestas ?? {}
  return (nota?.secciones ?? [])
    .filter((s) => s.clase === 'propia' && !s.archivada)
    .flatMap((s) => (s.campos ?? [])
      .filter((c) => c.obligatorio && !c.archivado && respuestas[c.id] === undefined)
      .map((c) => ({ seccion_id: s.id, seccion: s.titulo, campo_id: c.id, campo: c.etiqueta })))
}
