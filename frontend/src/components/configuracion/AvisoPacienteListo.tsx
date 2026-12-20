'use client'

import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Loader2, MessageCircle } from 'lucide-react'
import { clinicasApi } from '@/lib/api/clinicas'
import { avisoPacienteListoApi } from '@/lib/api/notificaciones'
import { toast } from '@/hooks/use-toast'
import { mensajeDeError } from '@/lib/errores'
import { hasPermission, PERM } from '@/lib/permissions'
import { useAuthStore } from '@/store/authStore'
import { Switch } from '@/components/ui/switch'
import { avisarGuardado, FilaAjuste } from './ajustes'

interface Props {
  clinicaId: string
  activo: boolean
  puedeEditar: boolean
}

/** WhatsApp al profesional cuando recepción termina de preparar a su paciente
 *  (17/12/2026). Sale por el número de CliniQ, no gasta cupo y usa el teléfono
 *  del usuario: debajo se listan los profesionales que no lo recibirían. */
export function AvisoPacienteListo({ clinicaId, activo, puedeEditar }: Props) {
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const puedeVerUsuarios = hasPermission(user, PERM.USUARIOS_VER)

  const guardar = useMutation({
    mutationFn: (valor: boolean) => clinicasApi.update(clinicaId, { avisar_profesional_paciente_listo: valor }),
    onSuccess: (_, valor) => {
      qc.invalidateQueries({ queryKey: ['clinica', clinicaId] })
      avisarGuardado(() => guardar.mutate(!valor))
    },
    onError: (err) => toast.error('No se guardó el cambio', mensajeDeError(err, 'Intenta de nuevo.')),
  })

  // Siempre fresca al abrir: si acaban de corregir un teléfono en Usuarios, la
  // lista no debe seguir mostrándolo.
  const { data: sinTelefono = [], isError } = useQuery({
    queryKey: ['aviso-paciente-listo', 'sin-telefono', clinicaId],
    queryFn: avisoPacienteListoApi.profesionalesSinTelefono,
    enabled: activo && puedeEditar,
    staleTime: 0,
    refetchOnMount: 'always',
  })

  return (
    <FilaAjuste
      icono={MessageCircle}
      apagada={!activo}
      titulo="Avisar al profesional cuando su paciente esté listo"
      descripcion={activo
        ? 'Cuando recepción termina de preparar al paciente, le escribimos por WhatsApp al profesional, al teléfono registrado en su usuario. No gasta envíos de tu plan.'
        : 'Apagado: el profesional ve a su paciente en Atenciones, sin aviso por WhatsApp.'}
      contenido={activo && puedeEditar && isError ? (
        <p className="mt-2 text-xs text-muted-foreground">
          No pudimos revisar qué profesionales tienen teléfono. Vuelve a abrir esta pantalla más tarde.
        </p>
      ) : activo && sinTelefono.length > 0 ? (
        <div className="mt-2 flex gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p>
            {sinTelefono.length === 1 ? 'No recibirá el aviso' : 'No recibirán el aviso'} por no tener un teléfono válido:{' '}
            <span className="font-medium">{sinTelefono.map((p) => p.nombre).join(', ')}</span>.{' '}
            {puedeVerUsuarios ? (
              <Link href="/configuracion/usuarios" className="underline underline-offset-2">
                Completar en Usuarios
              </Link>
            ) : (
              'Pide que lo completen en Usuarios.'
            )}
          </p>
        </div>
      ) : undefined}
    >
      {guardar.isPending && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      <Switch
        checked={activo}
        disabled={!puedeEditar || guardar.isPending}
        onCheckedChange={(valor) => guardar.mutate(valor)}
        aria-label="Avisar al profesional cuando su paciente esté listo"
      />
    </FilaAjuste>
  )
}
