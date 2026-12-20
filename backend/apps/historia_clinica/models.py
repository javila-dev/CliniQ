import os
from datetime import date

from django.db import models, transaction
from django.db.models import Max
from django.conf import settings
from django.utils import timezone
from dateutil.relativedelta import relativedelta

from apps.core.models import BaseModel
from apps.core.storage import delete_private_file


def foto_upload_path(instance, filename):
    _, ext = os.path.splitext(filename)
    hoy = timezone.now()
    return f"fotos/{hoy.year}/{hoy.month:02d}/{instance.id}{ext.lower()}"


class HistoriaClinica(BaseModel):
    paciente = models.OneToOneField(
        "pacientes.Paciente",
        on_delete=models.PROTECT,
        related_name="historia_clinica",
    )
    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.PROTECT,
        related_name="historias_clinicas",
    )
    numero = models.CharField(max_length=20, unique=True, blank=True)
    motivo_consulta = models.TextField(blank=True, default="")
    plan_manejo = models.TextField(blank=True, default="")

    class Meta:
        db_table = "historias_clinicas"
        ordering = ["-created_at"]

    def _generar_numero(self):
        year = date.today().year
        prefix = f"HC-{year}-"
        ultimo = (
            HistoriaClinica.objects.select_for_update()
            .filter(numero__startswith=prefix)
            .aggregate(max_num=Max("numero"))
            .get("max_num")
        )
        if ultimo:
            secuencial = int(ultimo.split("-")[-1]) + 1
        else:
            secuencial = 1
        return f"{prefix}{secuencial:05d}"

    def save(self, *args, **kwargs):
        if not self._state.adding:
            original = HistoriaClinica.objects.filter(pk=self.pk).values("numero", "paciente_id", "clinica_id").first()
            if original and (
                original["numero"] != self.numero
                or original["paciente_id"] != self.paciente_id
                or original["clinica_id"] != self.clinica_id
            ):
                raise ValueError("La historia clínica no puede modificarse.")

        if not self.numero:
            with transaction.atomic():
                self.numero = self._generar_numero()
                return super().save(*args, **kwargs)
        return super().save(*args, **kwargs)

    def __str__(self) -> str:
        return self.numero

    @classmethod
    def del_paciente(cls, paciente) -> "HistoriaClinica":
        """La historia del paciente, creándola si no tiene.

        Normalmente la crea la señal al registrar el paciente, pero los pacientes
        anteriores a esa señal no la tenían: no se podía documentar su atención y
        "Datos clínicos" de su cotización respondía 500 (AT-12).
        """
        historia, _ = cls.objects.get_or_create(paciente=paciente, defaults={"clinica_id": paciente.clinica_id})
        return historia


class TipoHistoria(BaseModel):
    """Qué se llena en una nota: las secciones del tipo, en orden. Las arma la
    clínica en un editor (docs/plan-tipos-de-historia.md); la estructura de
    `secciones` y su validación viven en tipos_historia.py."""

    class Uso(models.TextChoices):
        ATENCION = "atencion", "Atención"
        COTIZACION = "cotizacion", "Cotización"

    class Vista(models.TextChoices):
        """Cómo se ve la atención con este tipo: la vista va con la plantilla."""
        SENCILLA = "sencilla", "Sencilla"
        INTERMEDIA = "intermedia", "Intermedia"
        COMPLETA = "completa", "Completa"

    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.CASCADE,
        related_name="tipos_historia",
    )
    nombre = models.CharField(max_length=80)
    uso = models.CharField(max_length=12, choices=Uso.choices, default=Uso.ATENCION)
    secciones = models.JSONField(default=list, blank=True)
    # Solo cuenta en los de atención; la valoración de la cotización es un modal.
    vista = models.CharField(max_length=10, choices=Vista.choices, default=Vista.COMPLETA)
    # Para quién se propone al abrir una atención: primero el servicio de la
    # cita, después el rol de quien atiende (tipos_historia.tipo_propuesto).
    roles = models.ManyToManyField("users.Rol", blank=True, related_name="tipos_historia")
    servicios = models.ManyToManyField("clinicas.Servicio", blank=True, related_name="tipos_historia")
    orden = models.PositiveSmallIntegerField(default=1)

    class Meta:
        db_table = "tipos_historia"
        ordering = ["uso", "orden", "nombre"]

    def __str__(self) -> str:
        return self.nombre


class NotaClinica(BaseModel):
    class EstadoNota(models.TextChoices):
        BORRADOR = "borrador", "Borrador"
        COMPLETADA = "completada", "Completada"

    historia = models.ForeignKey(
        HistoriaClinica,
        on_delete=models.PROTECT,
        related_name="notas",
    )
    cita = models.ForeignKey(
        "agenda.Cita",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="notas_clinicas",
    )
    # Mini-atención generada desde una cotización (sin cita agendada): trazabilidad
    # opcional hacia la cotización que la originó.
    cotizacion = models.ForeignKey(
        "cotizaciones.Cotizacion",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="notas_clinicas",
    )
    estado = models.CharField(
        max_length=20,
        choices=EstadoNota.choices,
        default=EstadoNota.BORRADOR,
    )
    motivo_consulta = models.TextField(blank=True, null=True)
    plan_manejo = models.TextField(blank=True, null=True)
    # Campos legacy: se mantienen nullable para retrocompatibilidad con registros históricos
    firmada_por = models.ForeignKey(
        "users.User",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="notas_firmadas",
    )
    firmada_en = models.DateTimeField(null=True, blank=True)
    # True cuando ya se guardó qué diagramas usa la pestaña Zonas (NotaDiagramaZona).
    # Las notas anteriores quedan en False y arman su lista la primera vez, con
    # los diagramas del procedimiento, que es lo que mostraban antes.
    zonas_inicializadas = models.BooleanField(default=False)
    # Tipo de historia (null en las notas anteriores y en las evoluciones). Al
    # cerrar la nota se copian su nombre y sus secciones: si después editan el
    # tipo, la nota se sigue leyendo como se llenó.
    tipo_historia = models.ForeignKey(
        TipoHistoria,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="notas",
    )
    # db_default: el código sin estos campos (otra rama, o el anterior al desplegar)
    # sigue pudiendo crear notas.
    tipo_historia_nombre = models.CharField(max_length=80, blank=True, default="", db_default="")
    definicion = models.JSONField(null=True, blank=True)
    # Lo que se llena en las secciones propias del tipo: {campo_id: valor}.
    respuestas = models.JSONField(default=dict, blank=True, db_default={})
    # Sección del sistema "Disponibilidad" (valoración comercial): días, franjas y nota.
    disponibilidad = models.JSONField(null=True, blank=True)

    class Meta:
        db_table = "notas_clinicas"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.historia.numero} - {self.estado}"


class FotoClinica(BaseModel):
    class TipoFoto(models.TextChoices):
        ANTES = "antes", "Antes"
        DURANTE = "durante", "Durante"
        DESPUES = "despues", "Despues"
        # Fuera de una atención (evolución con fotos): una foto de control o que
        # mandó la paciente no es de antes, durante ni después de nada.
        CONTROL = "control", "Control"

    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.PROTECT,
        related_name="fotos",
    )
    tipo = models.CharField(max_length=20, choices=TipoFoto.choices)
    archivo = models.ImageField(upload_to=foto_upload_path)
    descripcion = models.CharField(max_length=200, blank=True)
    zona = models.CharField(max_length=100, blank=True)

    class Meta:
        db_table = "fotos_clinicas"
        ordering = ["tipo", "created_at"]

    def __str__(self) -> str:
        return f"{self.nota_id} - {self.tipo}"


class ConsentimientoInformado(BaseModel):
    class TipoConsentimiento(models.TextChoices):
        GENERAL = "general", "Consentimiento General"
        TOXINA_BOTULINICA = "toxina_botulinica", "Toxina Botulinica"
        RELLENOS = "rellenos", "Rellenos Dermicos"
        LASER = "laser", "Laser y Luz Pulsada"
        PEELINGS = "peelings", "Peelings y Exfoliaciones"
        MESOTERAPIA = "mesoterapia", "Mesoterapia"
        OTROS = "otros", "Otros procedimientos"

    paciente = models.ForeignKey(
        "pacientes.Paciente",
        on_delete=models.CASCADE,
        related_name="consentimientos_informados",
    )
    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.PROTECT,
        related_name="consentimientos_informados",
    )
    cita = models.ForeignKey(
        "agenda.Cita",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="consentimientos_informados",
        help_text=(
            "Cita en la que se firmó este consentimiento. Solo se usa cuando el "
            "procedimiento exige firmar el consentimiento en cada ejecución (no por vigencia)."
        ),
    )
    tipo = models.CharField(max_length=30, choices=TipoConsentimiento.choices)
    documenso_template_token = models.CharField(max_length=500, null=True, blank=True)
    documenso_template_nombre = models.CharField(max_length=255, null=True, blank=True)
    plantilla = models.ForeignKey(
        "configuracion.DocumensoConsentimientoTemplate",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="consentimientos_informados",
    )
    fecha_firma = models.DateField(null=True, blank=True)
    firmado = models.BooleanField(default=False)
    archivo = models.FileField(upload_to="consentimientos/", null=True, blank=True)
    url_firmada = models.CharField(max_length=2048, blank=True, editable=False)
    documenso_document_id = models.CharField(max_length=255, null=True, blank=True)
    documenso_signing_token = models.CharField(max_length=500, null=True, blank=True)
    vigencia_meses = models.PositiveIntegerField(default=12)
    fecha_vencimiento = models.DateField(null=True, blank=True, editable=False)
    notas = models.TextField(blank=True)
    # Firma diferida del profesional: el sobre de Documenso lleva al paciente (firma al
    # aceptar la cotización) y a un profesional provisional que se reemplaza por el que
    # atiende la primera cita. `firmado` sigue significando "el paciente firmó".
    requiere_firma_profesional = models.BooleanField(
        default=False,
        help_text="Copia de la plantilla al crear el sobre: el documento lo firma también el profesional.",
    )
    requiere_tp_profesional = models.BooleanField(
        default=False,
        help_text="El documento lleva el campo de tarjeta profesional: solo lo firma quien tenga TP.",
    )
    documenso_recipient_paciente_id = models.CharField(max_length=50, blank=True, default="")
    documenso_recipient_profesional_id = models.CharField(max_length=50, blank=True, default="")
    firmado_profesional_por = models.ForeignKey(
        "users.User",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="consentimientos_firmados_profesional",
    )
    fecha_firma_profesional = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "consentimientos_informados"
        ordering = ["documenso_template_nombre", "tipo"]

    @property
    def pendiente_firma_profesional(self) -> bool:
        return self.firmado and self.requiere_firma_profesional and self.fecha_firma_profesional is None

    @property
    def completo(self) -> bool:
        return self.firmado and not self.pendiente_firma_profesional

    def _fecha_base_vigencia(self):
        """La vigencia corre desde que el documento queda completo: la firma del profesional
        si la requiere, o la del paciente si no. Mientras falta el profesional no vence."""
        if self.requiere_firma_profesional:
            if self.fecha_firma_profesional is None:
                return None
            return timezone.localdate(self.fecha_firma_profesional)
        return self.fecha_firma

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")

        fecha_base = self._fecha_base_vigencia()
        if self.firmado and fecha_base:
            self.fecha_vencimiento = fecha_base + relativedelta(months=self.vigencia_meses)
            if update_fields is not None:
                update_fields = set(update_fields) | {"fecha_vencimiento"}
        elif not self.firmado or self.pendiente_firma_profesional:
            self.fecha_vencimiento = None
            if update_fields is not None:
                update_fields = set(update_fields) | {"fecha_vencimiento"}

        if update_fields is not None:
            kwargs["update_fields"] = list(update_fields)

        super().save(*args, **kwargs)

        current_path = self.archivo.name if self.archivo else ""
        if current_path != self.url_firmada:
            self.url_firmada = current_path
            type(self).objects.filter(pk=self.pk).update(url_firmada=current_path)

    def delete(self, *args, **kwargs):
        if self.url_firmada:
            delete_private_file(self.url_firmada)
        return super().delete(*args, **kwargs)

    def __str__(self) -> str:
        return f"{self.paciente.nombre_completo} - {self.documenso_template_nombre or self.tipo}"


def resultado_examen_upload_path(instance, filename):
    _, ext = os.path.splitext(filename)
    hoy = timezone.now()
    return f"examenes/{hoy.year}/{hoy.month:02d}/{instance.id}{ext.lower()}"


class ResultadoExamen(BaseModel):
    historia = models.ForeignKey(
        HistoriaClinica,
        on_delete=models.CASCADE,
        related_name="resultados",
    )
    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="examenes",
    )
    titulo = models.CharField(max_length=200)
    descripcion = models.TextField(blank=True, default="")
    fecha = models.DateField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="resultados_examenes_creados",
    )

    class Meta:
        db_table = "resultados_examenes"
        ordering = ["-fecha", "-created_at"]

    def __str__(self) -> str:
        return f"{self.historia.numero} - {self.titulo}"


class ArchivoResultadoExamen(BaseModel):
    """Un archivo (PDF o imagen) de un resultado de examen.

    Un resultado puede traer varios: el paciente manda cada página por separado
    o completa el envío días después. Eliminar solo lo desactiva (`activo`): el
    archivo y quién lo subió quedan en la historia.
    """

    resultado = models.ForeignKey(
        ResultadoExamen,
        on_delete=models.CASCADE,
        related_name="archivos",
    )
    archivo = models.FileField(upload_to=resultado_examen_upload_path)
    nombre = models.CharField(max_length=255, blank=True, default="")
    subido_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="archivos_examenes_subidos",
    )

    class Meta:
        db_table = "resultados_examenes_archivos"
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.nombre or self.archivo.name


class PlantillaOrden(BaseModel):
    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.CASCADE,
        related_name="plantillas_ordenes",
    )
    nombre = models.CharField(max_length=200)
    contenido = models.TextField()
    permite_edicion_profesional = models.BooleanField(default=True)
    activa = models.BooleanField(default=True)
    # Falso: plantilla personal, solo la ve quien la creó (los profesionales
    # guardan sus órdenes como plantilla y deciden si la comparten).
    compartida = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="plantillas_ordenes_creadas",
    )

    class Meta:
        db_table = "plantillas_ordenes"
        ordering = ["nombre", "-created_at"]

    def __str__(self) -> str:
        return self.nombre


class OrdenMedica(BaseModel):
    historia = models.ForeignKey(
        HistoriaClinica,
        on_delete=models.CASCADE,
        related_name="ordenes",
    )
    cita = models.ForeignKey(
        "agenda.Cita",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ordenes_medicas",
    )
    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ordenes",
    )
    plantilla_origen = models.ForeignKey(
        PlantillaOrden,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ordenes_generadas",
    )
    # Título del PDF, fijado al emitir: antes se leía en vivo de la plantilla y
    # renombrarla cambiaba el título de las órdenes ya emitidas.
    titulo = models.CharField(max_length=200, blank=True, default="")
    contenido = models.TextField()
    contenido_original = models.TextField(blank=True, default="")
    fue_editada = models.BooleanField(default=False)
    profesional = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="ordenes_medicas_emitidas",
    )

    class Meta:
        db_table = "ordenes_medicas"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Orden {self.id} - {self.historia.numero}"


class OrdenMedicaAuditoria(BaseModel):
    orden = models.ForeignKey(
        OrdenMedica,
        on_delete=models.CASCADE,
        related_name="auditorias",
    )
    accion = models.CharField(max_length=100)
    descripcion = models.TextField(blank=True, default="")
    usuario = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="auditorias_ordenes_medicas",
    )

    class Meta:
        db_table = "ordenes_medicas_auditoria"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.accion} - {self.orden_id}"


class ConsumoInsumo(BaseModel):
    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.PROTECT,
        related_name="consumos_insumo",
    )
    insumo = models.ForeignKey(
        "inventario.Insumo",
        on_delete=models.PROTECT,
        related_name="consumos_atencion",
    )
    cantidad = models.DecimalField(max_digits=10, decimal_places=3)
    movimiento = models.OneToOneField(
        "inventario.MovimientoInventario",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="consumo_atencion",
    )
    notas = models.TextField(blank=True)
    registrado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="consumos_insumo_registrados",
    )

    class Meta:
        db_table = "consumos_insumo"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.nota_id} - {self.insumo.nombre} x{self.cantidad}"


class AnotacionZona(BaseModel):
    class TipoAplicacion(models.TextChoices):
        EQUIPO     = "equipo",     "Equipo"
        INYECTABLE = "inyectable", "Inyectable"
        TOPICO     = "topico",     "Tópico"
        LASER      = "laser",      "Láser"
        OTRO       = "otro",       "Otro"

    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.CASCADE,
        related_name="anotaciones_zona",
    )
    diagrama = models.ForeignKey(
        "clinicas.DiagramaCorporal",
        on_delete=models.PROTECT,
        related_name="anotaciones",
    )
    x = models.FloatField(help_text="Posición horizontal relativa a la imagen (0.0–1.0)")
    y = models.FloatField(help_text="Posición vertical relativa a la imagen (0.0–1.0)")
    radio = models.FloatField(default=0.07, help_text="Radio del área tratada como fracción del ancho de la imagen (0.03–0.5)")
    texto = models.TextField(blank=True)
    tipo_aplicacion = models.CharField(
        max_length=20,
        choices=TipoAplicacion.choices,
        blank=True,
        default="",
    )
    parametros = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = "anotaciones_zona"
        ordering = ["created_at"]

    def __str__(self) -> str:
        return f"{self.nota_id} ({self.diagrama.nombre}) x={self.x:.3f} y={self.y:.3f}"


class NotaDiagramaZona(BaseModel):
    """Diagramas que usa una atención en la pestaña Zonas. Antes salían siempre
    de los grupos del procedimiento; ahora el procedimiento solo los propone y el
    profesional agrega (o quita, si no tienen marcas) los que necesite."""

    nota = models.ForeignKey(
        NotaClinica,
        on_delete=models.CASCADE,
        related_name="diagramas_zona",
    )
    diagrama = models.ForeignKey(
        "clinicas.DiagramaCorporal",
        on_delete=models.PROTECT,
        related_name="notas_zona",
    )
    orden = models.PositiveIntegerField(default=1)

    class Meta:
        db_table = "notas_diagramas_zona"
        ordering = ["orden", "created_at"]
        unique_together = (("nota", "diagrama"),)

    def __str__(self) -> str:
        return f"{self.nota_id} → {self.diagrama_id}"
