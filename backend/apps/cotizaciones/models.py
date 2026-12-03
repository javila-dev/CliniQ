import uuid
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import DateField, DateTimeField, DurationField, ExpressionWrapper, F, OuterRef, Subquery, Value
from django.db.models.functions import Cast, Coalesce, TruncDate
from django.utils import timezone

from apps.core.models import BaseModel


class MotivoDescarte(models.TextChoices):
    PRECIO = "precio", "Precio"
    OTRA_CLINICA = "otra_clinica", "Eligió otra clínica"
    NO_RESPONDE = "no_responde", "No responde"
    NO_CANDIDATO = "no_candidato", "No es candidato"
    OTRO = "otro", "Otro"


class MotivoTerminacion(models.TextChoices):
    ECONOMICO = "economico", "Razones económicas"
    INSATISFACCION = "insatisfaccion", "No quedó satisfecho"
    SALUD = "salud", "Motivos de salud"
    TRASLADO = "traslado", "Cambio de ciudad"
    NO_RESPONDE = "no_responde", "No responde"
    OTRO = "otro", "Otro"


class EstadoComercial(models.TextChoices):
    """Estado que ve la clínica. Solo ``estado`` se guarda; "vencida" se deriva.

    Haber sido enviada no es un estado: es la marca ``enviada`` de un borrador.
    """

    BORRADOR = "borrador", "Borrador"
    VENCIDA = "vencida", "Vencida"
    ACEPTADA = "aceptada", "Aceptada"
    DESCARTADA = "descartada", "Descartada"


class Cotizacion(BaseModel):
    class Estado(models.TextChoices):
        BORRADOR = "borrador", "Borrador"
        ACEPTADA = "aceptada", "Aceptada"
        VENCIDA = "vencida", "Vencida"
        DESCARTADA = "descartada", "Descartada"

    clinica = models.ForeignKey(
        "clinicas.Clinica",
        on_delete=models.CASCADE,
        related_name="cotizaciones",
    )
    paciente = models.ForeignKey(
        "pacientes.Paciente",
        on_delete=models.CASCADE,
        related_name="cotizaciones",
    )
    profesional = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="cotizaciones_creadas",
    )
    sede = models.ForeignKey(
        "clinicas.Sede",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cotizaciones",
    )
    estado = models.CharField(max_length=20, choices=Estado.choices, default=Estado.BORRADOR)
    validez_dias = models.PositiveIntegerField(default=30)
    notas = models.TextField(blank=True, default="")

    # ── Puesta en marcha: datos previos cargados por el asistente de migración ──
    es_migracion = models.BooleanField(default=False, db_index=True)
    lote_migracion = models.UUIDField(null=True, blank=True, db_index=True)

    # ── Embudo comercial (docs/plan-funnel-comercial.md) ──
    # aceptada_en es la fecha de venta: todos los KPI de ventas filtran por ella.
    aceptada_en = models.DateTimeField(null=True, blank=True, db_index=True)
    aceptada_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cotizaciones_aceptadas",
    )
    descartada_en = models.DateTimeField(null=True, blank=True)
    motivo_descarte = models.CharField(max_length=20, choices=MotivoDescarte.choices, blank=True, default="")
    nota_descarte = models.TextField(blank=True, default="")
    # Renovar una cotización reinicia su vigencia sin tocar created_at.
    vigente_desde = models.DateField(null=True, blank=True)
    # Oportunidad del embudo (seguimiento) de la que nace; las cotizaciones
    # creadas sin pasar por el embudo la dejan vacía y funcionan igual.
    oportunidad = models.ForeignKey(
        "seguimiento.Oportunidad",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cotizaciones",
    )
    # Tiene precios fuera de la regla del catálogo sin autorizar (pendiente o
    # rechazada): no se envía, no sale el PDF para el paciente ni se acepta.
    # Lo recalcula cada guardado de ítems y cada decisión del autorizador.
    precio_por_autorizar = models.BooleanField(default=False)

    # ── Terminación (docs/plan-terminacion-ventas.md) ──
    # El paciente deja el paquete a medias. La venta sigue "aceptada" (cuenta
    # como vendida en su fecha); terminada_en marca que ya no se agenda más y
    # valor_perdonado es lo que la clínica decidió no cobrar.
    terminada_en = models.DateTimeField(null=True, blank=True, db_index=True)
    terminada_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ventas_terminadas",
    )
    # db_default en las columnas NOT NULL: la base compartida de desarrollo la
    # usan otras ramas que no conocen estas columnas y crean cotizaciones sin ellas.
    motivo_terminacion = models.CharField(
        max_length=20, choices=MotivoTerminacion.choices, blank=True, default="", db_default="",
    )
    nota_terminacion = models.TextField(blank=True, default="", db_default="")
    saldo_al_terminar = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    valor_perdonado = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal("0.00"), db_default=Decimal("0.00"),
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._estado_anterior = self.estado

    class Meta:
        db_table = "cotizaciones"
        ordering = ["-created_at"]

    @property
    def fecha_vencimiento(self):
        inicio = self.vigente_desde or timezone.localdate(self.created_at)
        return inicio + timedelta(days=self.validez_dias)

    @property
    def esta_vencida(self) -> bool:
        """Borrador cuya vigencia ya pasó. Se calcula; el estado guardado no cambia."""
        return self.estado == self.Estado.BORRADOR and self.fecha_vencimiento < timezone.localdate()

    @property
    def estado_comercial(self) -> str:
        """Estado para la interfaz: borrador, vencida, aceptada o descartada.

        "vencida" se deriva de la vigencia; no se guarda para no cambiar el
        significado de ``estado``.
        """
        if self.estado == self.Estado.BORRADOR and self.esta_vencida:
            return EstadoComercial.VENCIDA
        return self.estado

    @property
    def esta_terminada(self) -> bool:
        """Venta que el paciente dejó a medias: no se agendan más sesiones."""
        return self.terminada_en is not None

    @property
    def enviada_en(self):
        """Fecha del primer envío al paciente (WhatsApp, correo o PDF), o None."""
        if hasattr(self, "_primer_envio"):
            return self._primer_envio
        primero = self.envios.order_by("created_at").values_list("created_at", flat=True).first()
        return primero

    @property
    def enviada(self) -> bool:
        return self.enviada_en is not None

    @property
    def total(self):
        return sum((item.subtotal for item in self.items.filter(activo=True)), Decimal("0.00"))

    def __str__(self) -> str:
        return f"Cotizacion {self.id} - {self.paciente.nombre_completo}"


class CotizacionEnvio(models.Model):
    class Canal(models.TextChoices):
        WHATSAPP = "whatsapp", "WhatsApp"
        EMAIL = "email", "Correo electronico"
        PDF = "pdf", "PDF descargado"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cotizacion = models.ForeignKey(
        Cotizacion,
        on_delete=models.CASCADE,
        related_name="envios",
    )
    canal = models.CharField(max_length=20, choices=Canal.choices)
    destinatario = models.CharField(max_length=200, blank=True)
    enviado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cotizaciones_enviadas",
    )
    notas = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "cotizaciones_envios"
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.canal} - {self.cotizacion_id}"


class ItemCotizacion(BaseModel):
    class Tipo(models.TextChoices):
        TRATAMIENTO = "tratamiento", "Tratamiento del catalogo"
        PROCEDIMIENTO = "procedimiento", "Procedimiento individual"
        LIBRE = "libre", "Item libre"
        INSUMO = "insumo", "Producto / insumo"

    cotizacion = models.ForeignKey(
        Cotizacion,
        on_delete=models.CASCADE,
        related_name="items",
    )
    tipo = models.CharField(max_length=20, choices=Tipo.choices, default=Tipo.LIBRE)
    servicio = models.ForeignKey(
        "clinicas.Servicio",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="items_cotizacion",
    )
    tratamiento = models.ForeignKey(
        "clinicas.TratamientoCatalogo",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="items_cotizacion",
    )
    procedimiento = models.ForeignKey(
        "clinicas.Servicio",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="items_cotizacion_procedimiento",
    )
    descripcion = models.CharField(max_length=300)
    num_citas = models.PositiveIntegerField(default=1)
    duracion_estimada = models.CharField(max_length=100, blank=True)
    periodicidad = models.CharField(max_length=100, blank=True)
    # Ritmo para este paciente (procedimientos); precargado del catálogo. En
    # tratamientos manda el ritmo de cada bloque. Se copia a las sesiones al aceptar.
    cada_dias = models.PositiveIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1), MaxValueValidator(730)],
    )
    valor_unitario = models.DecimalField(max_digits=12, decimal_places=2)
    descuento_porcentaje = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    precio_bloqueado = models.BooleanField(
        default=False,
        help_text="True si el valor_unitario fue fijado desde el catalogo y requiere permiso para cambiarse.",
    )
    campana = models.ForeignKey(
        "clinicas.Campana",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="items_cotizacion",
        help_text="Campaña cuyo precio se aplicó en este ítem (para métricas de ventas).",
    )
    sesiones_previas_consumidas = models.PositiveIntegerField(
        default=0,
        help_text=(
            "Sesiones que el paciente ya había hecho antes de usar CliniQ (carga "
            "de puesta en marcha sin detalle por sesión). Se descuentan de las "
            "sesiones agendables restantes."
        ),
    )

    # ── Obsequios ──────────────────────────────────────────────────────────
    # Un obsequio es un ítem con ``valor_unitario = 0`` (no altera el total, la
    # cartera ni el plan de pagos) que se muestra en la cotización con su
    # ``valor_referencia``. Hay tres formas:
    #   * informativo (``agendable=False``): solo se muestra, ya está incluido
    #     en el protocolo o no consume nada;
    #   * sesión agendable: procedimiento del catálogo (cupo propio) o clon de
    #     una sesión del tratamiento cotizado (``item_origen``: suma al cupo del
    #     ítem tratamiento y no tiene cupo propio);
    #   * tratamiento completo del catálogo (``tipo = tratamiento``): siempre
    #     agendable, trae todas sus sesiones como el tratamiento cobrado;
    #   * producto (``tipo = insumo``): descuenta inventario al entregarse.
    es_obsequio = models.BooleanField(default=False)
    agendable = models.BooleanField(
        default=False,
        help_text="Solo obsequios de sesión: True si consume una sesión agendable real.",
    )
    valor_referencia = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=0,
        help_text="Precio de lista del obsequio. Solo informativo: no entra al total.",
    )
    item_origen = models.ForeignKey(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="obsequios",
        help_text="Ítem tratamiento de la misma cotización del que se clona la sesión obsequiada.",
    )
    tipo_sesion_origen = models.ForeignKey(
        "clinicas.TipoSesion",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="items_obsequio",
    )
    insumo = models.ForeignKey(
        "inventario.Insumo",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="items_obsequio_cotizacion",
    )
    cantidad_insumo = models.DecimalField(max_digits=10, decimal_places=3, null=True, blank=True)
    # Entrega del producto obsequiado: es lo que descuenta inventario.
    entregado_at = models.DateTimeField(null=True, blank=True)
    entregado_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="obsequios_entregados",
    )
    movimiento_entrega = models.ForeignKey(
        "inventario.MovimientoInventario",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )

    class Meta:
        db_table = "items_cotizacion"
        ordering = ["created_at"]

    @property
    def subtotal(self):
        if self.es_obsequio:
            return Decimal("0.00")
        base = Decimal(self.num_citas) * self.valor_unitario
        descuento = (base * self.descuento_porcentaje) / Decimal("100.00")
        return base - descuento

    @property
    def tiene_cupo_propio(self) -> bool:
        """True si el ítem aporta sesiones agendables por sí mismo.

        Los ítems normales sí. Un obsequio solo cuando es una sesión agendable
        con cupo propio (procedimiento del catálogo): los informativos, los
        productos y los clones de una sesión del tratamiento no lo tienen (estos
        últimos suman al cupo del ítem tratamiento de origen).
        """
        if not self.es_obsequio:
            return True
        return self.agendable and self.tipo != self.Tipo.INSUMO and self.item_origen_id is None

    def cantidad_legible(self) -> str:
        """Cantidad para documentos: ``"5 ml"`` en un producto, ``"2"`` en sesiones."""
        if self.tipo == self.Tipo.INSUMO and self.cantidad_insumo is not None:
            cantidad = format(self.cantidad_insumo.normalize(), "f")
            unidad = self.insumo.unidad_medida if self.insumo_id else ""
            return f"{cantidad} {'und.' if unidad == 'unidad' else unidad}".strip()
        return str(self.num_citas)

    def etiqueta_obsequio(self) -> str:
        """Clase de obsequio para documentos: producto, tratamiento, sesión adicional o cortesía."""
        if self.tipo == self.Tipo.INSUMO:
            return "Producto"
        if self.tipo == self.Tipo.TRATAMIENTO:
            return "Tratamiento"
        return "Sesión adicional" if self.agendable else "Cortesía"

    def sesiones_obsequio_extra(self) -> int:
        """Sesiones regaladas (clonadas de este tratamiento) que suman a su cupo."""
        if self.tipo != self.Tipo.TRATAMIENTO:
            return 0
        # Listado de ventas: viene precargado para no consultar por ítem (M5-19).
        obsequios = getattr(self, "_obsequios_agendables", None)
        if obsequios is None:
            obsequios = self.obsequios.filter(activo=True, es_obsequio=True, agendable=True)
        return sum(obsequio.num_citas for obsequio in obsequios)

    def citas_no_canceladas(self):
        """Citas que ocupan una sesión del ítem. Ni las canceladas ni las de "no
        asistió" consumen sesión: la no asistida queda solo como registro de que
        el paciente agendó y no vino (decisión del 15/10/2026, AG-03)."""
        return self.citas.exclude(estado__in=["cancelada", "no_asistio"]).count()

    def sesiones_vendidas(self):
        """Sesiones del tratamiento tal como quedaron al aceptar la cotización.

        Al aceptar se guarda una copia de las sesiones en el seguimiento del paciente
        (``TratamientoPaciente``). Esa copia, y no el catálogo, define lo que se vendió:
        editar el tratamiento después solo afecta a las ventas futuras. Devuelve ``None``
        si no hay copia (cotización sin aceptar, o una venta anterior a que se guardara).
        Las sesiones obsequiadas no cuentan aquí: se suman aparte.
        """
        # Listado de ventas: seguimientos precargados (por created_at) con el
        # conteo anotado en ``_n_sesiones_vendidas`` (M5-19).
        precargados = getattr(self, "_seguimientos_vendidos", None)
        if precargados is not None:
            return precargados[0]._n_sesiones_vendidas if precargados else None
        seguimiento = self.tratamientos_paciente.order_by("created_at").first()
        if seguimiento is None:
            return None
        return seguimiento.sesiones.filter(item_obsequio__isnull=True).count()

    def bloques_vendidos(self):
        """Bloques de sesiones tal como se vendieron, o ``None`` si no hay copia guardada.

        Cada bloque es ``{"nombre", "cantidad", "duracion_min"}``. La cantidad sale de las
        sesiones guardadas al aceptar, no del catálogo vigente.
        """
        from apps.clinicas.duraciones import duracion_de_bloque

        seguimiento = self.tratamientos_paciente.order_by("created_at").first()
        if seguimiento is None:
            return None
        por_tipo = {}
        sesiones = seguimiento.sesiones.filter(item_obsequio__isnull=True, tipo_sesion__isnull=False)
        for sesion in sesiones.select_related("tipo_sesion"):
            entrada = por_tipo.setdefault(sesion.tipo_sesion_id, {"tipo": sesion.tipo_sesion, "cantidad": 0})
            entrada["cantidad"] += 1
        return [
            {"nombre": e["tipo"].nombre, "cantidad": e["cantidad"], "duracion_min": duracion_de_bloque(e["tipo"])}
            for e in sorted(por_tipo.values(), key=lambda e: e["tipo"].orden)
        ]

    @property
    def procedimiento_efectivo(self):
        """Procedimiento del catálogo de este ítem. Los ítems nuevos lo guardan en
        `procedimiento`; los viejos, en `servicio`. Leer solo `servicio` dejaba sin
        duración (y sin poder agendar) todo procedimiento vendido (QF-01)."""
        return self.procedimiento or self.servicio

    @property
    def procedimiento_efectivo_id(self):
        return self.procedimiento_id or self.servicio_id

    def num_sesiones_efectivas(self):
        """Sesiones agendables reales del ítem.

        Para ítems de tratamiento el total sale de las sesiones guardadas al aceptar
        (ver ``sesiones_vendidas``): lo vendido es inmutable. Mientras la cotización no
        se acepta, o si es una venta anterior sin esa copia, se usa la configuración
        vigente del catálogo (suma de ``TipoSesion`` de compromiso). No se usa la columna
        ``num_citas``, que para tratamientos queda en 1 porque solo representa una línea
        cotizada/cobrada. A eso se suman las sesiones obsequiadas clonadas de este
        tratamiento. El endpoint ``/cotizaciones/{id}/sesiones/`` usa esta misma fórmula;
        mantenerlas alineadas evita que el selector de "Nueva cita" ofrezca sesiones que
        luego el backend rechaza.
        """
        if not self.tiene_cupo_propio:
            return 0
        if self.tipo == self.Tipo.TRATAMIENTO and self.tratamiento_id:
            total = self.sesiones_vendidas()
            if total is None:
                tipos = getattr(self.tratamiento, "_tipos_sesion_compromiso", None)
                if tipos is None:
                    tipos = self.tratamiento.tipos_sesion.filter(es_compromiso=True, activo=True)
                total = sum(ts.cantidad for ts in tipos)
            return (total or self.num_citas) + self.sesiones_obsequio_extra()
        return self.num_citas

    def citas_restantes(self):
        # En una venta terminada sigue diciendo cuántas faltaban: lo que impide
        # agendarlas es la validación de la agenda (VENTA_TERMINADA).
        return max(
            0,
            self.num_sesiones_efectivas()
            - self.citas_no_canceladas()
            - self.sesiones_previas_consumidas,
        )


class FormaPagoCotizacion(BaseModel):
    cotizacion = models.ForeignKey(
        Cotizacion,
        on_delete=models.CASCADE,
        related_name="formas_pago",
    )
    tipo = models.ForeignKey(
        "clinicas.FormaDePago",
        on_delete=models.PROTECT,
        related_name="formas_pago_cotizacion",
    )
    descripcion = models.CharField(max_length=200, blank=True)
    valor = models.DecimalField(max_digits=12, decimal_places=2)
    fecha = models.DateField(null=True, blank=True)

    class Meta:
        db_table = "formas_pago_cotizacion"
        ordering = ["created_at"]


class SolicitudAutorizacionPrecio(BaseModel):
    """Pedido de autorización para cotizar por debajo de lo permitido.

    Quien no tiene ``cotizaciones.cambiar_precio`` la pide; quien lo tiene la
    autoriza o la rechaza. Cubre los precios del snapshot ``items`` (uno por
    ítem fuera de regla): bajar después un precio autorizado vuelve a pedirla,
    subirlo no. Ver docs/plan-autorizacion-precios.md.
    """

    class Estado(models.TextChoices):
        PENDIENTE = "pendiente", "Pendiente"
        AUTORIZADA = "autorizada", "Autorizada"
        RECHAZADA = "rechazada", "Rechazada"
        CANCELADA = "cancelada", "Cancelada"

    cotizacion = models.ForeignKey(
        Cotizacion,
        on_delete=models.CASCADE,
        related_name="autorizaciones_precio",
    )
    estado = models.CharField(max_length=20, choices=Estado.choices, default=Estado.PENDIENTE, db_index=True)
    # Precio puesto por quien ya tiene el permiso: autorizada al guardar, sin pasar por la bandeja.
    directa = models.BooleanField(default=False)
    solicitada_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="autorizaciones_precio_solicitadas",
    )
    motivo = models.TextField(blank=True, default="")
    resuelta_por = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="autorizaciones_precio_resueltas",
    )
    resuelta_en = models.DateTimeField(null=True, blank=True)
    comentario = models.TextField(blank=True, default="")
    # Ítems fuera de regla tal como se pidieron: clave de catálogo, precio de
    # lista, mínimo permitido, precio pedido y diferencia.
    items = models.JSONField(default=list)
    total_pedido = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total_permitido = models.DecimalField(max_digits=14, decimal_places=2, default=0)

    class Meta:
        db_table = "cotizaciones_autorizaciones_precio"
        ordering = ["-created_at"]


# ── Estado comercial en consultas ──
# Mismas reglas que Cotizacion.estado_comercial, pero en SQL para poder filtrar
# y contar listas sin recorrerlas en Python.

ESTADOS_COMERCIALES_FILTRO = set(EstadoComercial.values)


def con_estado_comercial(queryset):
    """Anota ``_fecha_vencimiento`` y ``_primer_envio`` (este último también lo
    usa la propiedad ``enviada_en`` para no consultar fila por fila)."""
    duracion = ExpressionWrapper(F("validez_dias") * Value(timedelta(days=1)), output_field=DurationField())
    vencimiento = Cast(
        ExpressionWrapper(
            Coalesce(F("vigente_desde"), TruncDate("created_at")) + duracion,
            output_field=DateTimeField(),
        ),
        DateField(),
    )
    return queryset.annotate(
        _fecha_vencimiento=vencimiento,
        _primer_envio=Subquery(
            CotizacionEnvio.objects.filter(cotizacion=OuterRef("pk")).order_by("created_at").values("created_at")[:1]
        ),
    )


def filtrar_estado_comercial(queryset, valor: str):
    """Filtra por estado comercial. ``borrador`` = abierta y vigente (enviada o no).

    El queryset debe venir de ``con_estado_comercial``.
    """
    hoy = timezone.localdate()
    borrador = Cotizacion.Estado.BORRADOR
    if valor == EstadoComercial.VENCIDA:
        return queryset.filter(estado=borrador, _fecha_vencimiento__lt=hoy)
    if valor == EstadoComercial.BORRADOR:
        return queryset.filter(estado=borrador, _fecha_vencimiento__gte=hoy)
    return queryset.filter(estado=valor)
