import { cn } from '@/lib/utils'
import type { VistaPlantilla } from '@/types/historia'

// Esquema de cada vista de la atención, para elegirla en el editor del tipo.
// Son bloques: muestran dónde va cada cosa, no el contenido.

const Linea = ({ className }: { className?: string }) => <div className={cn('h-1 rounded-full bg-current opacity-25', className)} />

function Caja({ className, children }: { className?: string; children?: React.ReactNode }) {
  return <div className={cn('rounded-[3px] border border-current/20 bg-white p-1', className)}>{children}</div>
}

/** Paso cerrado del acordeón o sección con su número. */
function Paso({ abierto, children }: { abierto?: boolean; children?: React.ReactNode }) {
  return (
    <div className={cn('flex flex-col gap-0.5 border-b border-current/15 px-1 py-[3px] last:border-0', abierto && 'flex-1')}>
      <div className="flex items-center gap-1">
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', abierto ? 'bg-primary' : 'bg-current opacity-30')} />
        <Linea className="w-1/2" />
      </div>
      {children}
    </div>
  )
}

export function MiniVista({ vista, activa, className }: { vista: VistaPlantilla; activa?: boolean; className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'flex h-24 gap-1 overflow-hidden rounded-md border p-1.5 text-foreground transition-colors',
        activa ? 'border-primary/30 bg-primary/10' : 'bg-muted/60',
        className,
      )}
    >
      {vista === 'sencilla' && (
        <>
          {/* Hoja del paquete: una fila por sesión, la de hoy resaltada. */}
          <Caja className="flex flex-[1.3] flex-col gap-[3px]">
            <Linea className="w-2/3 opacity-40" />
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={cn('flex gap-1 rounded-[2px] px-0.5 py-[2px]', i === 2 && 'bg-primary/15')}>
                <Linea className="flex-[2]" />
                <Linea className="flex-1" />
                <Linea className="flex-1" />
              </div>
            ))}
          </Caja>
          {/* Hoy: pasos en acordeón, uno abierto. */}
          <Caja className="flex flex-1 flex-col p-0">
            <Paso abierto>
              <div className="mt-0.5 h-full rounded-[2px] border border-current/15" />
            </Paso>
            <Paso />
            <Paso />
            <div className="m-1 mt-auto h-1.5 rounded-[2px] bg-primary" />
          </Caja>
        </>
      )}

      {vista === 'intermedia' && (
        <div className="flex flex-1 flex-col gap-1">
          {/* Franja del paciente: alergias y sesión. */}
          <div className="flex items-center gap-1 rounded-[3px] bg-white px-1 py-[3px]">
            <span className="h-1.5 w-6 rounded-full bg-amber-400/70" />
            <Linea className="w-8" />
          </div>
          <div className="flex min-h-0 flex-1 gap-1">
            {/* Índice */}
            <Caja className="flex w-1/4 flex-col gap-[3px]">
              <div className="h-1 rounded-full bg-primary/60" />
              <Linea />
              <Linea />
              <Linea />
              <div className="mt-auto h-1.5 rounded-[2px] bg-primary" />
            </Caja>
            {/* Todas las secciones abiertas, una debajo de otra. */}
            <div className="flex flex-1 flex-col gap-1 overflow-hidden">
              {[0, 1, 2].map((i) => (
                <Caja key={i} className="flex flex-col gap-[3px]">
                  <Linea className="w-1/3 opacity-40" />
                  <div className="h-2.5 rounded-[2px] border border-current/15" />
                </Caja>
              ))}
            </div>
          </div>
        </div>
      )}

      {vista === 'completa' && (
        <>
          {/* Panel del paciente con su historial. */}
          <Caja className="flex w-1/4 flex-col items-center gap-[3px]">
            <span className="h-3 w-3 rounded-full bg-primary/30" />
            <Linea className="w-3/4" />
            <div className="h-2.5 w-full rounded-[2px] bg-amber-400/30" />
            <Linea className="w-full" />
            <Linea className="w-full" />
          </Caja>
          <div className="flex flex-1 flex-col gap-1">
            {/* Pestañas */}
            <div className="flex items-center justify-center gap-1 rounded-full bg-white px-1 py-[3px]">
              <span className="h-1.5 w-5 rounded-full bg-primary" />
              {[0, 1, 2, 3, 4].map((i) => <span key={i} className="h-1.5 w-1.5 rounded-full bg-current opacity-25" />)}
            </div>
            <Caja className="flex flex-1 flex-col gap-[3px]">
              <Linea className="w-1/3 opacity-40" />
              <div className="flex-1 rounded-[2px] border border-current/15" />
            </Caja>
          </div>
        </>
      )}
    </div>
  )
}
