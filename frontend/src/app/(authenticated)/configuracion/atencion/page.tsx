'use client'

import { PageHeader } from '@/components/shared/PageHeader'
import { PestanasClinicaAjustes } from '@/components/configuracion/PestanasClinicaAjustes'

export default function ConfiguracionAtencionPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        helpSlug="que-pestanas-mostrar-en-historia-y-atencion"
        title="Pantalla del profesional"
        description="Qué pestañas se muestran en la historia del paciente. La vista y los campos al atender van en cada tipo de historia."
      />
      <PestanasClinicaAjustes />
    </div>
  )
}
