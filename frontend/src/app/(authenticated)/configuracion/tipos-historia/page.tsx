'use client'

import { PageHeader } from '@/components/shared/PageHeader'
import { TiposHistoriaAjustes } from '@/components/configuracion/tipos-historia/TiposHistoriaAjustes'

export default function ConfiguracionTiposHistoriaPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tipos de historia"
        description="Qué se llena en cada atención según la disciplina (médica, cosmetología, nutrición…) y en la valoración de la cotización."
      />
      <TiposHistoriaAjustes />
    </div>
  )
}
