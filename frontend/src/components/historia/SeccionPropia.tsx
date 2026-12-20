'use client'

import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { EstadoGuardado } from './EstadoGuardado'
import type { EstadoBorrador } from './useBorradorNota'
import type { CampoHistoria, SeccionHistoria, ValorRespuesta } from '@/types/historia'

interface Props {
  seccion: SeccionHistoria
  valores: Record<string, ValorRespuesta>
  onCambio: (campoId: string, valor: ValorRespuesta | null) => void
  estado: EstadoBorrador
  /** Campos obligatorios que faltaban al intentar cerrar: se marcan en rojo. */
  faltan?: Set<string>
}

/** Sección propia de un tipo de historia: los campos que definió la clínica. */
export function SeccionPropia({ seccion, valores, onCambio, estado, faltan }: Props) {
  const campos = (seccion.campos ?? []).filter((c) => !c.archivado)
  return (
    <div className="rounded-lg border p-4 space-y-5 max-w-2xl">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{seccion.titulo}</p>
        <EstadoGuardado estado={estado} />
      </div>
      {campos.map((campo) => (
        <CampoRespuesta
          key={campo.id}
          campo={campo}
          valor={valores[campo.id]}
          onCambio={(v) => onCambio(campo.id, v)}
          falta={faltan?.has(campo.id) && valores[campo.id] === undefined}
        />
      ))}
    </div>
  )
}

function CampoRespuesta({
  campo, valor, onCambio, falta,
}: {
  campo: CampoHistoria
  valor: ValorRespuesta | undefined
  onCambio: (valor: ValorRespuesta | null) => void
  falta?: boolean
}) {
  const inputId = `campo-${campo.id}`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={inputId} className={cn('text-sm', falta && 'text-destructive')}>
        {campo.etiqueta}
        {campo.obligatorio && <span className="ml-0.5 text-destructive" aria-label="obligatorio">*</span>}
      </Label>
      {campo.ayuda && <p className="text-xs text-muted-foreground">{campo.ayuda}</p>}
      <Control campo={campo} valor={valor} onCambio={onCambio} inputId={inputId} falta={falta} />
      {falta && <p className="text-xs text-destructive">Este campo es obligatorio para cerrar la atención.</p>}
    </div>
  )
}

function Control({
  campo, valor, onCambio, inputId, falta,
}: {
  campo: CampoHistoria
  valor: ValorRespuesta | undefined
  onCambio: (valor: ValorRespuesta | null) => void
  inputId: string
  falta?: boolean
}) {
  const borde = falta ? 'border-destructive focus-visible:ring-destructive' : ''
  switch (campo.tipo) {
    case 'texto_corto':
      return (
        <Input id={inputId} className={borde} maxLength={500}
          value={typeof valor === 'string' ? valor : ''} onChange={(e) => onCambio(e.target.value)} />
      )
    case 'texto_largo':
      return (
        <Textarea id={inputId} rows={4} className={borde} maxLength={10000}
          value={typeof valor === 'string' ? valor : ''} onChange={(e) => onCambio(e.target.value)} />
      )
    case 'numero':
      return (
        <div className="flex items-center gap-2 max-w-[14rem]">
          <Input id={inputId} type="number" inputMode="decimal" className={borde}
            value={typeof valor === 'number' || typeof valor === 'string' ? String(valor) : ''}
            onChange={(e) => {
              const texto = e.target.value
              const numero = Number(texto)
              onCambio(texto === '' ? null : Number.isFinite(numero) ? numero : null)
            }} />
          {campo.unidad && <span className="text-sm text-muted-foreground whitespace-nowrap">{campo.unidad}</span>}
        </div>
      )
    case 'fecha':
      return (
        <Input id={inputId} type="date" className={cn('max-w-[12rem]', borde)}
          value={typeof valor === 'string' ? valor : ''} onChange={(e) => onCambio(e.target.value || null)} />
      )
    case 'si_no':
      return (
        <div className="flex gap-2" role="radiogroup" aria-labelledby={inputId}>
          {([['Sí', true], ['No', false]] as const).map(([texto, v]) => (
            <Opcion key={texto} activa={valor === v} falta={falta}
              onClick={() => onCambio(valor === v ? null : v)}>{texto}</Opcion>
          ))}
        </div>
      )
    case 'opcion_unica':
      return (
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {(campo.opciones ?? []).map((op) => (
            <Opcion key={op} activa={valor === op} falta={falta}
              onClick={() => onCambio(valor === op ? null : op)}>{op}</Opcion>
          ))}
        </div>
      )
    case 'opciones_varias': {
      const elegidas = Array.isArray(valor) ? valor : []
      return (
        <div className="flex flex-wrap gap-2" role="group">
          {(campo.opciones ?? []).map((op) => {
            const activa = elegidas.includes(op)
            return (
              <Opcion key={op} activa={activa} falta={falta} multiple
                onClick={() => {
                  const nuevas = activa ? elegidas.filter((x) => x !== op) : [...elegidas, op]
                  onCambio((campo.opciones ?? []).filter((x) => nuevas.includes(x)))
                }}>{op}</Opcion>
            )
          })}
        </div>
      )
    }
  }
}

export function Opcion({
  activa, falta, multiple, onClick, children,
}: {
  activa: boolean
  falta?: boolean
  multiple?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      role={multiple ? 'checkbox' : 'radio'}
      aria-checked={activa}
      onClick={onClick}
      className={cn(
        'rounded-full border px-3 py-1.5 text-sm transition-colors',
        activa
          ? 'border-primary bg-primary text-white'
          : cn('bg-white hover:bg-muted', falta ? 'border-destructive' : 'border-input'),
      )}
    >
      {children}
    </button>
  )
}
