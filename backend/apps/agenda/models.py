import os
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from apps.core.models import BaseModel


def default_expira_en():
    return timezone.now() + timedelta(hours=48)


def cita_checkin_upload_path(instance, filename):
    _, ext = os.path.splitext(filename)
    hoy = timezone.now()
    return f"checkin_citas/{hoy.year}/{hoy.month:02d}/{instance.id}{ext.lower() or '.jpg'}"


def cita_checkin_otp_expira_en():
    return timezone.now() + timedelta(minutes=5)


def cita_firma_asistencia_upload_path(instance, filename):
    hoy = timezone.now()
    return f"firma_asistencia/{hoy.year}/{hoy.month:02d}/{instance.id}.pdf"


class Cita(BaseModel):
    class Estado(models.TextChoices):
        PENDIENTE = "pendiente", "Pendiente"
        CONFIRMADA = "confirmada", "Confirmada"
        EN_ESPERA = "en_espera", "En espera"
        EN_CURSO = "en_curso", "En curso"
        COMPLETADA = "completada", "Completada"
        CANCELADA = "cancelada", "Cancelada"
        NO_ASISTIO = "no_asistio", "No asistio"

    class EstadoConfirmacion(models.TextChoices):
        SIN_ENVIAR = "sin_enviar", "Sin enviar"
        ENVIADO = "enviado", "Enviado"
        CONFIRMADO = "confirmado", "Confirmado"
        SIN_RESPUESTA = "sin_respuesta", "Sin respuesta"

    class CanalConfirmacion(models.TextChoices):
        WHATSAPP = "whatsapp", "WhatsApp"
        SMS = "sms", "SMS"
        LLAMADA = "llamada", "Llamada"

    class CanalOrigen(models.TextChoices):
        PRESENCIAL = "presencial", "Presencial"
        TELEFONO = "telefono", "Telefono"
        WEB = "web", "Web"
        REDES = "redes", "Redes"

    paciente = models.ForeignKey(
        "pacientes.Paciente",
        on_delete=models.PROTECT,
        related_name="citas",
    )
    sede = models.ForeignKey(
        "clinicas.Sede",
        on_delete=models.PROTECT,
        related_name="citas",
    )
    servicio = models.ForeignKey(
        "clinicas.Servicio",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="citas",
    )
    servicio_nombre = models.CharField(max_length=200, blank=True)
    duracion_min = models.PositiveIntegerField(null=True, blank=True)
    motivo = models.CharField(max_length=500, blank=True)
    profesional = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="citas_asignadas",
        limit_choices_to={"es_profesional": True},
    )
    fecha_inicio = models.DateTimeField()
    fecha_fin = models.DateTimeField()
    fecha_inicio_real = models.DateTimeField(null=True, blank=True)
    fecha_fin_real = models.DateTimeField(null=True, blank=True)
    estado = models.CharField(max_length=20, choices=Estado.choices, default=Estado.PENDIENTE)
    estado_confirmacion = models.CharField(
        max_length=20,
        choices=EstadoConfirmacion.choices,
        default=EstadoConfirmacion.SIN_ENVIAR,
    )
    canal_confirmacion = models.CharField(max_length=20, choices=CanalConfirmacion.choices)
    canal_origen = models.CharField(
        max_length=20,
        choices=CanalOrigen.choices,
        default=CanalOrigen.PRESENCIAL,
    )
    notas_internas = models.TextField(blank=True)
    motivo_cancelacion = models.TextField(blank=True)
    confirmado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="citas_confirmadas_manual",
    )
    confirmado_en = models.DateTimeField(null=True, blank=True)
    recordatorio_enviado = models.BooleanField(default=False)
    recordatorio_manual_pendiente = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="citas_creadas",
    )
    item_cotizacion = models.ForeignKey(
        "cotizaciones.ItemCotizacion",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="citas",
    )

    class CheckinMetodo(models.TextChoices):
        OTP_WHATSAPP = "otp_whatsapp", "OTP WhatsApp"
        FOTO_PRESENCIAL = "foto_presencial", "Foto presencial"

    checkin_metodo = models.CharField(max_length=20, choices=CheckinMetodo.choices, null=True, blank=True)
    checkin_en = models.DateTimeField(null=True, blank=True)
    checkin_ip = models.GenericIPAddressField(null=True, blank=True)
    checkin_foto = models.ImageField(upload_to=cita_checkin_upload_path, null=True, blank=True)
    checkin_foto_url = models.CharField(max_length=2048, blank=True)

    class FirmaAsistenciaEstado(models.TextChoices):
        SIN_FIRMA = "sin_firma", "Sin firma"
        ENVIADA = "enviada", "Enviada"
        FIRMADA = "firmada", "Firmada"
        RECHAZADA = "rechazada", "Rechazada"

    firma_asistencia_estado = models.CharField(
        max_length=20,
        choices=FirmaAsistenciaEstado.choices,
        default=FirmaAsistenciaEstado.SIN_FIRMA,
    )
    firma_asistencia_documento_id = models.CharField(max_length=200, blank=True)
    firma_asistencia_signing_token = models.CharField(max_length=500, blank=True)
    firma_asistencia_archivo = models.FileField(
        upload_to=cita_firma_asistencia_upload_path, null=True, blank=True
    )

    # ── Puesta en marcha: sesión ya realizada antes de usar CliniQ, cargada por
    # el asistente de migración. No dispara recordatorios ni mueve inventario. ──
    es_migracion = models.BooleanField(default=False, db_index=True)
    lote_migracion = models.UUIDField(null=True, blank=True, db_index=True)

    class Meta:
        db_table = "citas"
        ordering = ["fecha_inicio"]
        indexes = [
            models.Index(fields=["profesional", "fecha_inicio"]),
            models.Index(fields=["sede", "fecha_inicio"]),
            models.Index(fields=["paciente", "fecha_inicio"]),
        ]

    def __str__(self) -> str:
        return f"{self.paciente.nombre_completo} - {self.fecha_inicio}"


class CitaRecurso(models.Model):
    """Sala o equipo asignado a una cita. `elegido_a_mano`: el procedimiento no
    lo pedía; se agregó al agendar."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cita = models.ForeignKey(Cita, on_delete=models.CASCADE, related_name="recursos_asignados")
    recurso = models.ForeignKey("clinicas.Recurso", on_delete=models.PROTECT, related_name="citas_asignadas")
    elegido_a_mano = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "citas_recursos"
        constraints = [
            models.UniqueConstraint(fields=["cita", "recurso"], name="uniq_cita_recurso"),
        ]
        indexes = [models.Index(fields=["recurso", "cita"])]

    def __str__(self) -> str:
        return f"{self.cita_id} -> {self.recurso_id}"


class CitaCheckinOTP(models.Model):
    cita = models.OneToOneField(Cita, on_delete=models.CASCADE, related_name="otp")
    codigo = models.CharField(max_length=6)
    expira_en = models.DateTimeField(default=cita_checkin_otp_expira_en)
    usado = models.BooleanField(default=False)
    intentos = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "cita_checkin_otps"

    def esta_vigente(self):
        return not self.usado and self.expira_en > timezone.now() and self.intentos < 3


class BloqueoAgenda(BaseModel):
    class Estado(models.TextChoices):
        PENDIENTE = "pendiente", "Pendiente"
        APROBADO = "aprobado", "Aprobado"
        RECHAZADO = "rechazado", "Rechazado"

    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="bloqueos_agenda",
    )
    profesional = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="bloqueos_agenda",
        limit_choices_to={"es_profesional": True},
    )
    sede = models.ForeignKey(
        "clinicas.Sede",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="bloqueos_agenda",
    )
    # Bloqueo de una sala o un equipo ("No disponible…"): afecta solo a ese
    # recurso, no a toda la sede. Lleva también la sede del recurso.
    recurso = models.ForeignKey(
        "clinicas.Recurso",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="bloqueos",
    )
    fecha_inicio = models.DateTimeField()
    fecha_fin = models.DateTimeField()
    motivo = models.CharField(max_length=500, blank=True)
    estado = models.CharField(
        max_length=20,
        choices=Estado.choices,
        default=Estado.PENDIENTE,
    )
    creado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="bloqueos_creados",
    )
    aprobado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="bloqueos_aprobados",
    )
    aprobado_en = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "bloqueos_agenda"
        ordering = ["fecha_inicio"]

    def __str__(self) -> str:
        target = self.profesional or self.sede
        return f"Bloqueo {target} - {self.fecha_inicio}"


class ConfirmacionToken(BaseModel):
    cita = models.ForeignKey(
        Cita,
        on_delete=models.CASCADE,
        related_name="tokens",
    )
    token = models.CharField(max_length=128, unique=True)
    usado = models.BooleanField(default=False)
    expira_en = models.DateTimeField(default=default_expira_en)

    class Meta:
        db_table = "confirmacion_tokens"
        ordering = ["-created_at"]

    def esta_vigente(self) -> bool:
        return not self.usado and self.expira_en > timezone.now()


class RegistroConfirmacion(BaseModel):
    class Medio(models.TextChoices):
        WHATSAPP = "whatsapp", "WhatsApp"
        LLAMADA = "llamada", "Llamada telefonica"
        SMS = "sms", "SMS"
        PRESENCIAL = "presencial", "Presencial"
        LINK = "link", "Link de confirmacion"
        EMAIL = "email", "Email"

    cita = models.ForeignKey(
        Cita,
        on_delete=models.CASCADE,
        related_name="registros_confirmacion",
    )
    estado_resultante = models.CharField(max_length=20)
    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="registros_confirmacion_citas",
    )
    usuario_nombre = models.CharField(max_length=200, blank=True)
    medio = models.CharField(max_length=20, choices=Medio.choices, blank=True)
    nota = models.TextField(blank=True)

    class Meta:
        db_table = "registros_confirmacion"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.cita_id} - {self.estado_resultante} - {self.created_at}"


class CorreccionSoporte(BaseModel):
    """Una corrección que soporte hizo desde el console: trasladar una atención
    al paciente correcto, eliminarla o corregir las sesiones previas de un
    paquete migrado. Guarda qué se movió, qué se revirtió y, al eliminar, una
    copia de lo borrado, para poder explicarlo después; el detalle queda además
    en LogAccion."""

    class Tipo(models.TextChoices):
        TRASLADAR_ATENCION = "trasladar_atencion", "Trasladar atención"
        ELIMINAR_ATENCION = "eliminar_atencion", "Eliminar atención"
        CORREGIR_SESIONES_PREVIAS = "corregir_sesiones_previas", "Corregir sesiones previas"
        CAMBIAR_TRATAMIENTO = "cambiar_tratamiento", "Cambiar tratamiento de una venta"
        CERRAR_CARTERA = "cerrar_cartera", "Cerrar cartera de una venta terminada"

    class AccionCobro(models.TextChoices):
        SIN_COBRO = "sin_cobro", "La cita no tenía cobro"
        MOVER = "mover", "El cobro pasó al paciente correcto"
        MANTENER = "mantener", "El cobro siguió en la cita"
        DESLIGAR = "desligar", "El cobro quedó en el paciente, sin la cita"
        ANULAR = "anular", "El cobro se anuló"

    clinica = models.ForeignKey("clinicas.Clinica", on_delete=models.CASCADE, related_name="correcciones_soporte")
    tipo = models.CharField(max_length=30, choices=Tipo.choices)
    # Sin cita al corregir las sesiones previas: la corrección es del paquete (item_origen).
    cita = models.ForeignKey(
        Cita, on_delete=models.PROTECT, null=True, blank=True, related_name="correcciones_soporte",
    )
    paciente = models.ForeignKey(
        "pacientes.Paciente", on_delete=models.PROTECT, related_name="correcciones_soporte",
    )
    # Solo al trasladar: el paciente que realmente se atendió.
    paciente_destino = models.ForeignKey(
        "pacientes.Paciente", on_delete=models.PROTECT, null=True, blank=True, related_name="atenciones_recibidas_por_traslado",
    )
    item_origen = models.ForeignKey(
        "cotizaciones.ItemCotizacion", on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
    )
    item_destino = models.ForeignKey(
        "cotizaciones.ItemCotizacion", on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
    )
    accion_cobro = models.CharField(max_length=20, choices=AccionCobro.choices, default=AccionCobro.SIN_COBRO)
    motivo = models.TextField()
    resumen = models.JSONField(default=dict)
    realizado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="correcciones_soporte",
    )

    class Meta:
        db_table = "correcciones_soporte"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.tipo} {self.cita_id}"


class AprobacionCierreMora(BaseModel):
    """Permiso de un admin para registrar la atención de una cita ya pasada
    cuyo paciente tiene mora.

    La mora no deja recibir ni iniciar la atención. Cuando la cita ya ocurrió y
    nadie la cerró, quien la atendió pide registrarla y un admin lo aprueba solo
    para esa cita: la deuda sigue frenando todo lo demás del paciente.
    """

    class Estado(models.TextChoices):
        PENDIENTE = "pendiente", "Pendiente"
        APROBADA = "aprobada", "Aprobada"
        RECHAZADA = "rechazada", "Rechazada"

    clinica = models.ForeignKey("clinicas.Clinica", on_delete=models.CASCADE, related_name="aprobaciones_cierre_mora")
    cita = models.ForeignKey(Cita, on_delete=models.CASCADE, related_name="aprobaciones_cierre_mora")
    estado = models.CharField(max_length=20, choices=Estado.choices, default=Estado.PENDIENTE)
    solicitada_por = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+",
    )
    decidida_por = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+",
    )
    decidida_en = models.DateTimeField(null=True, blank=True)
    motivo_rechazo = models.CharField(max_length=500, blank=True)
    # Lo que debía el paciente al pedirla, para explicarla después.
    deuda = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "aprobaciones_cierre_mora"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["cita"], condition=models.Q(estado="pendiente"), name="una_aprobacion_mora_pendiente_por_cita",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.cita_id} {self.estado}"
