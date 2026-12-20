import type { VistaPlantilla } from '@/types/historia'

// La vista de la atención va con la plantilla (tipo de historia): cada una dice
// qué se llena y cómo se ve. En la atención se cambia de plantilla, no de vista.

export const VISTAS: VistaPlantilla[] = ['sencilla', 'intermedia', 'completa']

export const NOMBRE_VISTA: Record<VistaPlantilla, string> = {
  sencilla: 'Sencilla',
  intermedia: 'Intermedia',
  completa: 'Completa',
}

export const DESCRIPCION_VISTA: Record<VistaPlantilla, string> = {
  sencilla: 'La hoja del paquete y la sesión de hoy paso a paso, en una sola pantalla.',
  intermedia: 'Un formulario en una página con todas las secciones y un índice para saltar entre ellas.',
  completa: 'Pestañas por sección, con el panel del paciente y su historial al lado.',
}
