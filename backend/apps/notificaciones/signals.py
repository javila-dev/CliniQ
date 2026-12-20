"""Disparadores del aviso "tu paciente está listo" (aviso_paciente_listo).

Cada paso de recepción que se completa programa una revisión al confirmar la
transacción. La revisión decide si el paciente quedó listo y si ya se avisó; un
error ahí nunca impide guardar.

El pago no pasa por aquí: el estado del cobro se actualiza con `update()` (no
dispara señales) y lo avisa cobros.services._actualizar_estado_cobro.
"""
from django.db.models.signals import post_save
from django.dispatch import receiver

from apps.agenda.models import Cita
from apps.historia_clinica.models import ConsentimientoInformado
from apps.notificaciones.aviso_paciente_listo import programar_revision
from apps.pacientes.models import CheckIn
from apps.protocolos.models import ConsentimientoPaciente


@receiver(post_save, sender=Cita, dispatch_uid="aviso_listo_cita")
def cita_guardada(sender, instance, **kwargs):
    # Recibir al paciente, confirmar la firma de asistencia o cambiar el
    # profesional de una cita que ya está en espera.
    if instance.estado == Cita.Estado.EN_ESPERA:
        programar_revision(cita_id=instance.pk)


@receiver(post_save, sender=CheckIn, dispatch_uid="aviso_listo_checkin")
def checkin_guardado(sender, instance, created, **kwargs):
    if not created:
        return
    if instance.cita_id:
        programar_revision(cita_id=instance.cita_id)
    else:
        programar_revision(paciente_id=instance.paciente_id)


@receiver(post_save, sender=ConsentimientoInformado, dispatch_uid="aviso_listo_consentimiento")
def consentimiento_guardado(sender, instance, **kwargs):
    # Un consentimiento firmado puede servir para cualquier cita del paciente.
    if instance.firmado:
        programar_revision(paciente_id=instance.paciente_id)


@receiver(post_save, sender=ConsentimientoPaciente, dispatch_uid="aviso_listo_consentimiento_legado")
def consentimiento_legado_guardado(sender, instance, **kwargs):
    programar_revision(paciente_id=instance.paciente_id)
