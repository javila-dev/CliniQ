import logging

from django.utils import timezone
from rest_framework import serializers

from apps.agenda.models import BloqueoAgenda, Cita, RegistroConfirmacion
from apps.clinicas.models import Sede
from apps.colaboradores.grupos import q_realiza
from apps.colaboradores.models import Colaborador
from apps.core.storage import get_signed_url
from apps.historia_clinica.services import (
    consentimiento_informado_vigente,
    consentimiento_satisfecho,
)
from apps.protocolos.models import SesionProcedimiento
from apps.users.models import User
from apps.core.clinica_scope import AcotadoAClinicaMixin, validar_sede_del_usuario

logger = logging.getLogger(__name__)


def _archivo_url(consentimiento) -> str | None:
    # Ya no descarga de Documenso aquí: se hacía por cada cita de la agenda y,
    # con Documenso lento, la Agenda, Atenciones y el asistente quedaban
    # cargando. Si falta el PDF se marca `pdf_pendiente` y se recupera con
    # "Reintentar" (consentimientos/{id}/reintentar_pdf/).
    if not consentimiento or not consentimiento.archivo:
        return None
    return get_signed_url(consentimiento.archivo.name)


def pdf_pendiente(consentimiento) -> bool:
    """Firmado, pero el PDF sellado aún no se guardó (falló la descarga)."""
    return bool(
        consentimiento
        and consentimiento.firmado
        and not consentimiento.archivo
        and consentimiento.documenso_document_id
        and not consentimiento.pendiente_firma_profesional
    )


def _datos_firma_profesional(consentimiento) -> dict:
    """Estado de la firma diferida del profesional para un ítem de consentimiento_info."""
    if not consentimiento:
        return {"requiere_firma_profesional": False, "firmado_profesional": False, "fecha_firma_paciente": None}
    return {
        "requiere_firma_profesional": consentimiento.requiere_firma_profesional,
        "firmado_profesional": consentimiento.fecha_firma_profesional is not None,
        "fecha_firma_paciente": consentimiento.fecha_firma,
    }


class RegistroConfirmacionSerializer(serializers.ModelSerializer):
    class Meta:
        model = RegistroConfirmacion
        fields = (
            "id",
            "estado_resultante",
            "usuario_nombre",
            "medio",
            "nota",
            "created_at",
        )
        read_only_fields = fields


def _memo(cache, clave, calcular):
    """Lo que no depende de la cita (catálogo) se calcula una vez por respuesta.

    El listado de la agenda consultaba los consentimientos requeridos de cada
    procedimiento una vez por cita (AT-18). Sin `cache` (una sola cita) calcula.
    """
    if cache is None:
        return calcular()
    if clave not in cache:
        cache[clave] = calcular()
    return cache[clave]


def _relaciones_consentimiento(procedimiento, cache):
    return _memo(cache, ("relaciones", procedimiento.id), lambda: list(
        procedimiento.consentimientos_requeridos_set.filter(activo=True).select_related("template").order_by("orden")
    ))


def _consentimientos_desde_sesion(sesion, paciente_id, *, cita_id=None, cache=None):
    """Calcula consentimiento_info a partir de los procedimientos de una sesión pre-vinculada."""
    if sesion.tipo_sesion_id:
        procedimientos = _memo(cache, ("tipo_sesion", sesion.tipo_sesion_id), lambda: [
            tp.procedimiento
            for tp in sesion.tipo_sesion.procedimientos.filter(activo=True)
            .select_related("procedimiento")
            .order_by("orden")
        ])
    elif sesion.procedimiento_id:
        procedimientos = [sesion.procedimiento]
    else:
        return {"todos_firmados": True, "consentimientos": []}

    resultado = []
    todos_firmados = True
    seen_tokens = set()

    for procedimiento in procedimientos:
        for relacion in _relaciones_consentimiento(procedimiento, cache):
            token = relacion.template.template_token or str(relacion.template.id)
            if token in seen_tokens:
                continue
            seen_tokens.add(token)
            cada_vez = relacion.requiere_firma_cada_vez
            consentimiento = consentimiento_informado_vigente(paciente_id, token, cita_id=cita_id, requiere_cada_vez=cada_vez)
            vigente = consentimiento_satisfecho(
                paciente_id, token, informado=consentimiento, cita_id=cita_id, requiere_cada_vez=cada_vez
            )
            if not vigente:
                todos_firmados = False
            resultado.append(
                {
                    "template_token": token,
                    "template_nombre": relacion.template.nombre or relacion.template.get_tipo_display(),
                    "vigente": vigente,
                    "consentimiento_id": str(consentimiento.id) if consentimiento else None,
                    "archivo_url": _archivo_url(consentimiento),
                    "pdf_pendiente": pdf_pendiente(consentimiento),
                    "requiere_firma_cada_vez": cada_vez,
                    **_datos_firma_profesional(consentimiento),
                }
            )

    if not resultado:
        return {"todos_firmados": True, "consentimientos": []}
    return {"todos_firmados": todos_firmados, "consentimientos": resultado}


def build_consentimiento_info(cita, cache=None):
    # Si la cita corresponde a una sesión de tratamiento (vinculada por FK, o
    # resuelta vía item_cotizacion), exigir los consentimientos de TODOS sus
    # procedimientos.
    from apps.protocolos.services import _sesion_vinculada_o_pendiente

    sesion = _sesion_vinculada_o_pendiente(cita)
    if sesion is not None and (sesion.tipo_sesion_id or sesion.procedimiento_id):
        return _consentimientos_desde_sesion(sesion, cita.paciente_id, cita_id=cita.id, cache=cache)

    if not cita.servicio_id:
        return {"todos_firmados": True, "consentimientos": []}
    relaciones = _relaciones_consentimiento(cita.servicio, cache)
    if not relaciones:
        return {"todos_firmados": True, "consentimientos": []}

    resultado = []
    todos_firmados = True
    for relacion in relaciones:
        template = relacion.template
        token = template.template_token or str(template.id)
        cada_vez = relacion.requiere_firma_cada_vez
        consentimiento = consentimiento_informado_vigente(cita.paciente_id, token, cita_id=cita.id, requiere_cada_vez=cada_vez)
        vigente = consentimiento_satisfecho(
            cita.paciente_id, token, informado=consentimiento, cita_id=cita.id, requiere_cada_vez=cada_vez
        )
        if not vigente:
            todos_firmados = False
        resultado.append(
            {
                "template_token": token,
                "template_nombre": template.nombre or template.get_tipo_display(),
                "vigente": vigente,
                "consentimiento_id": str(consentimiento.id) if consentimiento else None,
                "archivo_url": _archivo_url(consentimiento),
                "pdf_pendiente": pdf_pendiente(consentimiento),
                "requiere_firma_cada_vez": cada_vez,
                **_datos_firma_profesional(consentimiento),
            }
        )
    return {"todos_firmados": todos_firmados, "consentimientos": resultado}


def procedimientos_de_la_cita(*, servicio=None, item_cotizacion=None, sesion=None) -> set:
    """Ids de los procedimientos que se realizan en la cita.

    Sirve para filtrar por profesional. Vacío significa que no hay un procedimiento
    concreto (consulta libre, o un ítem sin sesión definida) y no se restringe.
    """
    ids = set()
    if servicio is not None:
        ids.add(servicio.id)
    if sesion is not None:
        if sesion.tipo_sesion_id:
            ids.update(
                sesion.tipo_sesion.procedimientos.filter(activo=True).values_list("procedimiento_id", flat=True)
            )
        if sesion.procedimiento_id:
            ids.add(sesion.procedimiento_id)
    if not ids and item_cotizacion is not None:
        procedimiento_id = item_cotizacion.procedimiento_id or item_cotizacion.servicio_id
        if procedimiento_id:
            ids.add(procedimiento_id)
    return ids


class CitaSerializer(AcotadoAClinicaMixin, serializers.ModelSerializer):
    paciente_nombre = serializers.CharField(source="paciente.nombre_completo", read_only=True)
    profesional_nombre = serializers.CharField(source="profesional.nombre_completo", read_only=True)
    # False cuando se desactivó al profesional dejándole sus citas: recepción
    # debe cambiarlo antes de recibir al paciente.
    profesional_activo = serializers.BooleanField(source="profesional.activo", read_only=True)
    servicio_nombre = serializers.SerializerMethodField()
    sede_nombre = serializers.CharField(source="sede.nombre", read_only=True)
    ultimo_registro_confirmacion = serializers.SerializerMethodField()
    consentimiento_info = serializers.SerializerMethodField()
    item_cotizacion_id = serializers.UUIDField(read_only=True)
    cotizacion_resumen = serializers.SerializerMethodField()
    sesion_ejecutada = serializers.UUIDField(write_only=True, required=False, allow_null=True)
    sesion_ejecutada_id = serializers.SerializerMethodField()
    sesion_tratamiento = serializers.SerializerMethodField()
    checkin_foto_url = serializers.SerializerMethodField()
    servicio_precio = serializers.SerializerMethodField()
    servicio_precio_base = serializers.SerializerMethodField()
    firma_asistencia_archivo_url = serializers.SerializerMethodField()
    cobro_id = serializers.SerializerMethodField()
    cobro_estado = serializers.SerializerMethodField()
    deuda_info = serializers.SerializerMethodField()
    verificacion_identidad_registrada = serializers.SerializerMethodField()
    # Salas y equipos (docs/plan-salas-y-equipos.md). Al escribir: la sala o los
    # equipos que elige quien agenda (opcional; si no, se asignan solos).
    sala = serializers.UUIDField(write_only=True, required=False, allow_null=True)
    equipos = serializers.ListField(child=serializers.UUIDField(), write_only=True, required=False)
    recursos = serializers.SerializerMethodField()
    falta = serializers.SerializerMethodField()

    class Meta:
        model = Cita
        fields = (
            "id",
            "paciente",
            "paciente_nombre",
            "sede",
            "sede_nombre",
            "servicio",
            "servicio_nombre",
            "duracion_min",
            "motivo",
            "profesional",
            "profesional_nombre",
            "profesional_activo",
            "fecha_inicio",
            "fecha_fin",
            "fecha_inicio_real",
            "fecha_fin_real",
            "estado",
            "estado_confirmacion",
            "canal_confirmacion",
            "canal_origen",
            "notas_internas",
            "motivo_cancelacion",
            "confirmado_por",
            "confirmado_en",
            "recordatorio_enviado",
            "ultimo_registro_confirmacion",
            "consentimiento_info",
            "item_cotizacion",
            "item_cotizacion_id",
            "cotizacion_resumen",
            "sesion_ejecutada",
            "sesion_ejecutada_id",
            "sesion_tratamiento",
            "checkin_metodo",
            "checkin_en",
            "checkin_foto_url",
            "firma_asistencia_estado",
            "firma_asistencia_documento_id",
            "firma_asistencia_signing_token",
            "firma_asistencia_archivo_url",
            "servicio_precio",
            "servicio_precio_base",
            "cobro_id",
            "cobro_estado",
            "deuda_info",
            "verificacion_identidad_registrada",
            "sala",
            "equipos",
            "recursos",
            "falta",
            "created_by",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "fecha_fin",
            "fecha_inicio_real",
            "fecha_fin_real",
            # El estado solo cambia por cambiar_estado, que valida consentimientos,
            # mora y tiempos; un PATCH directo se los saltaba.
            "estado",
            "motivo_cancelacion",
            "estado_confirmacion",
            "canal_confirmacion",
            "confirmado_por",
            "confirmado_en",
            "recordatorio_enviado",
            "item_cotizacion_id",
            "sesion_ejecutada_id",
            "sesion_tratamiento",
            "checkin_metodo",
            "checkin_en",
            "checkin_foto_url",
            "firma_asistencia_estado",
            "firma_asistencia_documento_id",
            "firma_asistencia_signing_token",
            "firma_asistencia_archivo_url",
            "servicio_precio",
            "servicio_precio_base",
            "cobro_id",
            "cobro_estado",
            "deuda_info",
            "verificacion_identidad_registrada",
            "recursos",
            "falta",
            "created_by",
            "created_at",
            "updated_at",
        )
        extra_kwargs = {
            "servicio": {"required": False, "allow_null": True},
            "duracion_min": {"required": False, "allow_null": True, "min_value": 5},
            "motivo": {"required": False, "allow_blank": True},
            "item_cotizacion": {"write_only": True, "required": False, "allow_null": True},
        }

    def get_servicio_nombre(self, obj):
        return obj.servicio_nombre or (obj.servicio.nombre if obj.servicio_id else "")

    def get_recursos(self, obj):
        # Sobre lo precargado (recursos_asignados__recurso en el viewset).
        asignados = sorted(obj.recursos_asignados.all(), key=lambda a: (a.recurso.tipo != "sala", a.recurso.orden))
        return [
            {
                "id": str(a.recurso_id),
                "nombre": a.recurso.nombre,
                "tipo": a.recurso.tipo,
                "elegido_a_mano": a.elegido_a_mano,
            }
            for a in asignados
        ]

    def get_falta(self, obj):
        # Salas o equipos que la cita necesita y no tiene ("Falta sala"). Sin
        # salas ni equipos en la sede no hace más consultas.
        from apps.agenda.recursos import faltantes

        return faltantes(obj, cache=self.context.setdefault("_recursos_por_sede", {}))

    def get_ultimo_registro_confirmacion(self, obj):
        registro = obj.registros_confirmacion.first()
        if not registro:
            return None
        return RegistroConfirmacionSerializer(registro).data

    def get_consentimiento_info(self, obj):
        return build_consentimiento_info(obj, cache=self.context.setdefault("_catalogo_consentimientos", {}))

    def get_checkin_foto_url(self, obj):
        path = obj.checkin_foto_url or (obj.checkin_foto.name if obj.checkin_foto else "")
        return get_signed_url(path, expires_in=3600) or ""

    def get_firma_asistencia_archivo_url(self, obj):
        path = obj.firma_asistencia_archivo.name if obj.firma_asistencia_archivo else ""
        return get_signed_url(path, expires_in=3600) if path else None

    def get_verificacion_identidad_registrada(self, obj):
        # Paso "Verificación de identidad" de Preparar paciente: hay un intento
        # (o un salto registrado) para esta cita. El listado lo trae anotado.
        anotado = getattr(obj, "_verificacion_registrada", None)
        if anotado is not None:
            return anotado
        return obj.checkins.exists()

    def get_cobro_id(self, obj):
        try:
            return str(obj.cobro.id)
        except Exception:
            return None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # El token de firma de asistencia permite firmar a nombre del paciente:
        # solo va en el detalle (lo usa el asistente de llegada), no en el
        # listado de la agenda (M3-30).
        view = self.context.get("view")
        if getattr(view, "action", None) == "list":
            data.pop("firma_asistencia_signing_token", None)
        return data

    def get_cobro_estado(self, obj):
        # El asistente de llegada marca "Pago" según el estado, no según que
        # exista el cobro: uno creado cuyo pago falló sigue pendiente (M6-13).
        try:
            return obj.cobro.estado
        except Exception:
            return None

    def get_deuda_info(self, obj):
        # Solo en detalle / cambio de estado: evita un query de cartera por fila
        # en el listado de agenda (que puede traer decenas de citas).
        view = self.context.get("view")
        if getattr(view, "action", None) not in ("retrieve", "cambiar_estado"):
            return None
        if not obj.paciente_id or not obj.sede_id:
            return None
        from apps.agenda.services import deuda_bloqueante_info

        return deuda_bloqueante_info(obj.paciente, obj.sede.clinica)

    def _precio_en_sede(self, obj):
        """Precio del servicio en la sede de la cita (el propio o el general).

        Se guarda por (servicio, sede) en el contexto: la agenda lista muchas citas.
        """
        from apps.clinicas.precios import precio_lista

        cache = self.context.setdefault("_precio_servicio_sede", {})
        clave = (obj.servicio_id, obj.sede_id)
        if clave not in cache:
            cache[clave] = precio_lista(obj.servicio, obj.sede_id)
        return cache[clave]

    def get_servicio_precio(self, obj):
        if obj.servicio_id and obj.servicio:
            return self._precio_en_sede(obj)
        return None

    def get_servicio_precio_base(self, obj):
        if obj.item_cotizacion_id:
            return None
        if obj.servicio_id and obj.servicio and obj.servicio.precio_base is not None:
            return self._precio_en_sede(obj)
        return None

    def get_sesion_ejecutada_id(self, obj):
        # Sobre lo precargado: un .filter() hacía una consulta por cita (AT-18).
        sesion = next(
            (s for s in obj.sesiones_protocolo.all() if s.estado == SesionProcedimiento.Estado.PENDIENTE), None,
        )
        return str(sesion.id) if sesion else None

    def get_sesion_tratamiento(self, obj):
        from apps.protocolos.services import contexto_sesion_para_cita

        return contexto_sesion_para_cita(obj)

    def get_cotizacion_resumen(self, obj):
        item = obj.item_cotizacion
        if not item:
            return None
        return {
            "cotizacion_id": str(item.cotizacion_id),
            # Quien solo ve su actividad comercial no abre la cotización de otro profesional.
            "profesional_id": str(item.cotizacion.profesional_id) if item.cotizacion.profesional_id else None,
            "descripcion": item.descripcion,
            "num_citas": item.num_sesiones_efectivas(),
            "citas_agendadas": item.citas_no_canceladas(),
            "citas_restantes": item.citas_restantes(),
            # El paciente dejó la venta: esta cita se atiende, pero no se agenda la siguiente.
            "venta_terminada": item.cotizacion.terminada_en is not None,
        }

    def validate_profesional(self, value):
        if not value.es_profesional:
            raise serializers.ValidationError("El usuario asignado debe tener es_profesional=True.")
        return value

    def validate_fecha_inicio(self, value):
        ahora = timezone.now()
        if not self.instance:
            if value < ahora:
                raise serializers.ValidationError("No se puede agendar una cita en una fecha u hora pasada.")
            return value
        # Reagendar: solo se bloquea si se mueve a una fecha pasada y la cita aún
        # no ha comenzado. Reenviar la misma fecha (editar otros campos) o corregir
        # citas ya iniciadas/cerradas no se bloquea.
        if (
            value != self.instance.fecha_inicio
            and value < ahora
            and self.instance.estado in (Cita.Estado.PENDIENTE, Cita.Estado.CONFIRMADA)
        ):
            raise serializers.ValidationError("No se puede reagendar una cita a una fecha u hora pasada.")
        return value

    def validate(self, attrs):
        validar_sede_del_usuario(self.context.get("request"), attrs.get("sede"))
        paciente = attrs.get("paciente", getattr(self.instance, "paciente", None))
        sede = attrs.get("sede", getattr(self.instance, "sede", None))
        servicio = attrs.get("servicio", getattr(self.instance, "servicio", None))
        profesional = attrs.get("profesional", getattr(self.instance, "profesional", None))
        item_cotizacion = attrs.get("item_cotizacion", getattr(self.instance, "item_cotizacion", None))
        duracion_min = attrs.get("duracion_min")
        sesion_ejecutada_uuid = attrs.get("sesion_ejecutada")

        # Validar y resolver sesion_ejecutada
        if sesion_ejecutada_uuid:
            try:
                sesion = (
                    SesionProcedimiento.objects.select_related("tratamiento__paciente")
                    .get(id=sesion_ejecutada_uuid)
                )
            except SesionProcedimiento.DoesNotExist:
                raise serializers.ValidationError({"sesion_ejecutada": "La sesión no existe."})
            if paciente and sesion.tratamiento.paciente_id != paciente.id:
                raise serializers.ValidationError(
                    {"error": "La sesión no pertenece al paciente indicado.", "code": "SESION_PACIENTE_MISMATCH"}
                )
            if sesion.estado != SesionProcedimiento.Estado.PENDIENTE:
                raise serializers.ValidationError(
                    {"error": "La sesión no está en estado pendiente.", "code": "SESION_NO_PENDIENTE"}
                )
            # Al editar, la sesión que ya es de esta cita se puede volver a enviar.
            if sesion.cita_id is not None and (not self.instance or sesion.cita_id != self.instance.id):
                raise serializers.ValidationError(
                    {"error": "La sesión ya tiene una cita asignada.", "code": "SESION_YA_VINCULADA"}
                )
            # La sesión es del tratamiento de ese ítem de la venta, no de otro.
            item_de_la_sesion = sesion.tratamiento.cotizacion_item_id
            if item_cotizacion and item_de_la_sesion and item_de_la_sesion != item_cotizacion.id:
                raise serializers.ValidationError(
                    {"error": "La sesión no es del tratamiento elegido.", "code": "SESION_DE_OTRO_ITEM"}
                )
            # Reemplazar UUID por la instancia para que services.crear_cita la use directamente
            attrs["sesion_ejecutada"] = sesion

        if not self.instance and not servicio and not item_cotizacion and not duracion_min and not sesion_ejecutada_uuid:
            raise serializers.ValidationError(
                {"error": "Se requiere un procedimiento, un ítem de cotización, una sesión o una duración.", "code": "MISSING_DURATION"}
            )

        if paciente and sede and paciente.clinica_id != sede.clinica_id:
            raise serializers.ValidationError({"paciente": "El paciente no pertenece a la clinica de la sede."})
        if servicio and sede and servicio.clinica_id != sede.clinica_id:
            raise serializers.ValidationError({"servicio": "El procedimiento no pertenece a la clinica de la sede."})
        if profesional and sede and profesional.clinica_id != sede.clinica_id:
            raise serializers.ValidationError({"profesional": "El profesional no pertenece a la clinica de la sede."})
        # Una cita de paquete no cambia de paciente: la sesión es de quien compró
        # (por API se podía, AG-14).
        if (
            self.instance and item_cotizacion and "paciente" in attrs
            and item_cotizacion.cotizacion.paciente_id != paciente.id
        ):
            raise serializers.ValidationError(
                {"paciente": "Esta cita es una sesión de la venta de otro paciente: no se le puede cambiar el paciente."}
            )
        # Al reprogramar una cita de paquete el ítem no cambia: no se vuelve a
        # exigir que la cotización siga aceptada ni que queden sesiones.
        if item_cotizacion and (not self.instance or "item_cotizacion" in attrs):
            if item_cotizacion.cotizacion.estado != "aceptada":
                raise serializers.ValidationError(
                    {
                        "error": "Solo se pueden consumir items de cotizaciones aceptadas.",
                        "code": "COTIZACION_NO_ACEPTADA",
                    }
                )
            # Venta terminada: las citas que ya tenía se atienden o se reprograman,
            # pero no se agendan sesiones nuevas (docs/plan-terminacion-ventas.md).
            if item_cotizacion.cotizacion.terminada_en is not None:
                raise serializers.ValidationError(
                    {
                        "error": "La venta está terminada: no se agendan más sesiones.",
                        "code": "VENTA_TERMINADA",
                    }
                )
            if sede and item_cotizacion.cotizacion.clinica_id != sede.clinica_id:
                raise serializers.ValidationError({"item_cotizacion": "El item no pertenece a la clinica de la cita."})
            if paciente and item_cotizacion.cotizacion.paciente_id != paciente.id:
                raise serializers.ValidationError({"item_cotizacion": "El item no corresponde al paciente de la cita."})
            if servicio and item_cotizacion.procedimiento_efectivo_id and item_cotizacion.procedimiento_efectivo_id != servicio.id:
                raise serializers.ValidationError({"item_cotizacion": "El item no corresponde al procedimiento de la cita."})
            citas_usadas = item_cotizacion.citas_no_canceladas()
            if self.instance and self.instance.item_cotizacion_id == item_cotizacion.id and self.instance.estado != Cita.Estado.CANCELADA:
                citas_usadas = max(0, citas_usadas - 1)
            # Las sesiones previas (puesta en marcha) también cuentan como usadas:
            # sin ellas el paquete se podía agendar de más (AG-02).
            if citas_usadas + item_cotizacion.sesiones_previas_consumidas >= item_cotizacion.num_sesiones_efectivas():
                raise serializers.ValidationError(
                    {"error": "Este item no tiene sesiones disponibles.", "code": "SIN_SESIONES_DISPONIBLES"}
                )
        self._validar_profesional_del_procedimiento(
            sede=sede,
            profesional=profesional,
            servicio=servicio,
            item_cotizacion=item_cotizacion,
            sesion=attrs.get("sesion_ejecutada"),
        )
        return attrs

    def _validar_profesional_del_procedimiento(self, *, sede, profesional, servicio, item_cotizacion, sesion):
        """Si la clínica filtra por procedimiento, el profesional debe realizarlo.

        No es retroactivo: al editar solo se revisa si cambia el profesional o el
        procedimiento, para no romper citas creadas antes de activar el filtro.
        Con varios procedimientos (sesión combinada) basta con que realice uno.
        """
        if not (sede and profesional) or not sede.clinica.filtrar_profesionales_por_procedimiento:
            return
        if (
            self.instance
            and sesion is None
            and profesional.id == self.instance.profesional_id
            and (servicio.id if servicio else None) == self.instance.servicio_id
            and (item_cotizacion.id if item_cotizacion else None) == self.instance.item_cotizacion_id
        ):
            return
        if sesion is None and self.instance:
            # Al cambiar el profesional de una cita de tratamiento, los procedimientos
            # salen de la sesión que ya tiene vinculada.
            sesion = SesionProcedimiento.objects.select_related("tipo_sesion").filter(cita_id=self.instance.id).first()
        requeridos = procedimientos_de_la_cita(servicio=servicio, item_cotizacion=item_cotizacion, sesion=sesion)
        if not requeridos:
            return
        if not Colaborador.objects.filter(q_realiza(requeridos), user=profesional).exists():
            raise serializers.ValidationError(
                {
                    "profesional": "Este profesional no realiza el procedimiento elegido.",
                    "code": "PROFESIONAL_NO_REALIZA_PROCEDIMIENTO",
                }
            )


class BloqueoAgendaSerializer(AcotadoAClinicaMixin, serializers.ModelSerializer):
    profesional_nombre = serializers.CharField(
        source="profesional.nombre_completo", read_only=True, allow_null=True
    )
    sede_nombre = serializers.CharField(source="sede.nombre", read_only=True, allow_null=True)
    recurso_nombre = serializers.CharField(source="recurso.nombre", read_only=True, allow_null=True)
    creado_por_nombre = serializers.CharField(
        source="creado_por.nombre_completo", read_only=True, allow_null=True
    )
    aprobado_por_nombre = serializers.CharField(
        source="aprobado_por.nombre_completo", read_only=True, allow_null=True
    )

    class Meta:
        model = BloqueoAgenda
        fields = (
            "id",
            "profesional",
            "profesional_nombre",
            "sede",
            "sede_nombre",
            "recurso",
            "recurso_nombre",
            "fecha_inicio",
            "fecha_fin",
            "motivo",
            "estado",
            "creado_por",
            "creado_por_nombre",
            "aprobado_por",
            "aprobado_por_nombre",
            "aprobado_en",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "estado",
            "creado_por",
            "creado_por_nombre",
            "aprobado_por",
            "aprobado_por_nombre",
            "aprobado_en",
            "created_at",
            "updated_at",
        )
        extra_kwargs = {
            "profesional": {"required": False, "allow_null": True},
            "sede": {"required": False, "allow_null": True},
            "recurso": {"required": False, "allow_null": True},
        }

    def validate(self, attrs):
        recurso = attrs.get("recurso", getattr(self.instance, "recurso", None))
        if recurso is not None:
            # Bloqueo de una sala o un equipo: solo ese recurso, en su sede.
            request = self.context.get("request")
            if request and request.user.rol != "superadmin" and recurso.clinica_id != request.user.clinica_id:
                raise serializers.ValidationError({"recurso": "La cabina, el consultorio o el equipo no pertenece a tu clínica."})
            if attrs.get("profesional", getattr(self.instance, "profesional", None)):
                raise serializers.ValidationError(
                    {"recurso": "Un bloqueo es de un profesional o de una cabina, consultorio o equipo, no de los dos."}
                )
            attrs["sede"] = recurso.sede
        validar_sede_del_usuario(self.context.get("request"), attrs.get("sede"))
        profesional = attrs.get("profesional", getattr(self.instance, "profesional", None))
        sede = attrs.get("sede", getattr(self.instance, "sede", None))
        fecha_inicio = attrs.get("fecha_inicio", getattr(self.instance, "fecha_inicio", None))
        fecha_fin = attrs.get("fecha_fin", getattr(self.instance, "fecha_fin", None))

        if not profesional and not sede:
            raise serializers.ValidationError(
                "Se debe especificar al menos un profesional o una sede para el bloqueo."
            )
        if profesional and not profesional.es_profesional:
            raise serializers.ValidationError(
                {"profesional": "Solo se pueden bloquear agendas de usuarios profesionales."}
            )
        if profesional and sede and profesional.clinica_id != sede.clinica_id:
            raise serializers.ValidationError(
                {"profesional": "El profesional no pertenece a la clinica de la sede."}
            )
        if fecha_inicio and fecha_fin and fecha_fin <= fecha_inicio:
            raise serializers.ValidationError(
                {"fecha_fin": "La fecha fin debe ser mayor a la fecha inicio."}
            )
        return attrs


class CambiarEstadoSerializer(serializers.Serializer):
    estado = serializers.ChoiceField(choices=Cita.Estado.choices)
    motivo_cancelacion = serializers.CharField(required=False, allow_blank=True)
    medio = serializers.ChoiceField(choices=RegistroConfirmacion.Medio.choices, required=False, allow_blank=True)
    nota = serializers.CharField(required=False, allow_blank=True)


class ConfirmarManualSerializer(serializers.Serializer):
    medio = serializers.ChoiceField(choices=RegistroConfirmacion.Medio.choices, required=False, allow_blank=True)
    nota = serializers.CharField(required=False, allow_blank=True)


class NoConfirmoSerializer(serializers.Serializer):
    medio = serializers.ChoiceField(choices=RegistroConfirmacion.Medio.choices, required=False, allow_blank=True)
    nota = serializers.CharField(allow_blank=False, trim_whitespace=True)


class RecordatorioPendienteSerializer(serializers.ModelSerializer):
    paciente_id = serializers.UUIDField(source="paciente.id", read_only=True)
    paciente_nombre = serializers.CharField(source="paciente.nombre_completo", read_only=True)
    paciente_telefono = serializers.CharField(source="paciente.telefono", read_only=True)
    paciente_email = serializers.EmailField(source="paciente.email", read_only=True)
    servicio_nombre = serializers.SerializerMethodField()
    profesional_nombre = serializers.CharField(source="profesional.nombre_completo", read_only=True)
    sede_id = serializers.UUIDField(source="sede.id", read_only=True)
    sede_nombre = serializers.CharField(source="sede.nombre", read_only=True)
    sede_telefono = serializers.CharField(source="sede.telefono", read_only=True)
    clinica_id = serializers.UUIDField(source="sede.clinica.id", read_only=True)
    clinica_nombre = serializers.CharField(source="sede.clinica.nombre", read_only=True)
    tipo_recordatorio = serializers.SerializerMethodField()

    def get_servicio_nombre(self, obj):
        return obj.servicio_nombre or (obj.servicio.nombre if obj.servicio_id else "")

    def get_tipo_recordatorio(self, obj):
        return "manual" if obj.recordatorio_manual_pendiente else "automatico"

    class Meta:
        model = Cita
        fields = (
            "id",
            "clinica_id",
            "clinica_nombre",
            "sede_id",
            "sede_nombre",
            "sede_telefono",
            "paciente_id",
            "paciente_nombre",
            "paciente_telefono",
            "paciente_email",
            "servicio_nombre",
            "profesional_nombre",
            "fecha_inicio",
            "fecha_fin",
            "canal_confirmacion",
            "tipo_recordatorio",
            "estado",
            "estado_confirmacion",
            "recordatorio_enviado",
        )
