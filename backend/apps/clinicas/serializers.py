from decimal import Decimal

from django.apps import apps
from rest_framework import serializers

from django.db import models, transaction

from apps.colaboradores import grupos as reglas_grupos
from apps.colaboradores.models import Colaborador, GrupoAtencion
from apps.core.storage import get_public_url
from apps.clinicas.models import (
    Campana,
    CampanaItem,
    Clinica,
    DiagramaCorporal,
    FormaDePago,
    GrupoZonas,
    GrupoZonasDiagrama,
    HorarioRecurso,
    PasoProtocolo,
    Plan,
    Recurso,
    Sede,
    Servicio,
    ServicioConsentimiento,
    ServicioDiagrama,
    ServicioGrupoZonas,
    TipoSesion,
    TipoSesionProcedimiento,
    TratamientoCatalogo,
    TratamientoProcedimiento,
)
from apps.consentimientos.models import PlantillaAsistencia


class PlanSerializer(serializers.ModelSerializer):
    class Meta:
        model = Plan
        fields = (
            "id", "nombre", "descripcion", "max_usuarios", "max_sedes", "precio", "activo",
            "precio_usuario_adicional", "precio_sede_adicional",
            "facial_verificacion_habilitada", "modulo_estetico_habilitado",
            "whatsapp_habilitado", "whatsapp_envios_incluidos",
            "whatsapp_numero_propio_habilitado", "whatsapp_numeros_incluidos", "precio_por_numero_whatsapp",
            "mostrar_publico", "descuento_anual_pct", "recomendado",
            "created_at", "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")
        # DRF convierte la restricción "un solo recomendado" en un validador de
        # unicidad que rechazaría el cambio; Plan.save() desmarca el anterior y la
        # restricción de la base sigue como garantía.
        extra_kwargs = {"recomendado": {"validators": []}}

    def validate(self, attrs):
        def valor(campo):
            if campo in attrs:
                return attrs[campo]
            if self.instance is not None:
                return getattr(self.instance, campo)
            return Plan._meta.get_field(campo).default

        if valor("whatsapp_numero_propio_habilitado") and not valor("whatsapp_habilitado"):
            raise serializers.ValidationError({
                "whatsapp_numero_propio_habilitado": (
                    "El número propio de WhatsApp requiere el addon de WhatsApp."
                ),
            })
        if valor("recomendado") and not (valor("mostrar_publico") and valor("activo")):
            raise serializers.ValidationError({
                "recomendado": "Solo un plan activo y visible en la landing puede ser el recomendado.",
            })
        return attrs

    def validate_max_usuarios(self, value):
        if value < 0:
            raise serializers.ValidationError("El numero maximo de usuarios no puede ser negativo.")
        return value

    def validate_max_sedes(self, value):
        if value < 0:
            raise serializers.ValidationError("El numero maximo de sedes no puede ser negativo.")
        return value


class PlanPublicoSerializer(serializers.ModelSerializer):
    """Subconjunto seguro de Plan para la tabla de precios publica de la landing."""

    class Meta:
        model = Plan
        fields = (
            "id", "nombre", "descripcion", "precio", "max_usuarios", "max_sedes",
            "precio_usuario_adicional", "precio_sede_adicional",
            "facial_verificacion_habilitada", "modulo_estetico_habilitado",
            "whatsapp_habilitado", "whatsapp_envios_incluidos",
            "descuento_anual_pct", "recomendado",
        )


class PlanUsageSerializer(serializers.Serializer):
    plan = PlanSerializer(allow_null=True)
    usuarios_activos = serializers.IntegerField()
    puede_agregar = serializers.BooleanField()
    slots_disponibles = serializers.IntegerField(allow_null=True)
    sin_limite = serializers.BooleanField()


class ClinicaSerializer(serializers.ModelSerializer):
    logo_url = serializers.SerializerMethodField()
    plan_nombre = serializers.CharField(source="plan.nombre", read_only=True, allow_null=True)

    class Meta:
        model = Clinica
        fields = (
            "id",
            "plan",
            "plan_nombre",
            "nombre",
            "nit",
            "telefono",
            "logo",
            "logo_url",
            "slot_interval_min",
            "bloquear_agenda_por_deuda",
            "dias_gracia_deuda",
            "avisar_profesional_paciente_listo",
            "filtrar_profesionales_por_procedimiento",
            "onboarding_completado",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id", "logo", "logo_url", "plan_nombre",
            "created_at", "updated_at",
        )

    def get_logo_url(self, obj):
        return get_public_url(obj.logo.name if obj.logo else "")

    def validate_nit(self, value):
        value = (value or "").strip() or None  # sin NIT: varias clínicas pueden no tenerlo
        if value is None:
            return None
        queryset = Clinica.objects.filter(nit=value)
        if self.instance is not None:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            raise serializers.ValidationError("Ya existe una clinica con ese NIT.")
        return value

    def validate_telefono(self, value):
        return value.strip()

    def validate_slot_interval_min(self, value):
        if value < 5 or value > 60:
            raise serializers.ValidationError("El intervalo de slots debe estar entre 5 y 60 minutos.")
        return value

    def validate_dias_gracia_deuda(self, value):
        if value < 0:
            raise serializers.ValidationError("Los días de gracia no pueden ser negativos.")
        return value


class ClinicaSlotIntervalSerializer(serializers.ModelSerializer):
    class Meta:
        model = Clinica
        fields = ("id", "nombre", "slot_interval_min")
        read_only_fields = ("id", "nombre")

    def validate_slot_interval_min(self, value):
        if value < 5 or value > 60:
            raise serializers.ValidationError("El intervalo de slots debe estar entre 5 y 60 minutos.")
        return value


class ClinicaRecordatorioConfigSerializer(serializers.ModelSerializer):
    class Meta:
        model = Clinica
        fields = ("id", "nombre", "recordatorios_automaticos", "intervalo_recordatorio_horas")
        read_only_fields = ("id", "nombre")

    def validate_intervalo_recordatorio_horas(self, value):
        if value < 1 or value > 720:
            raise serializers.ValidationError("El intervalo debe estar entre 1 y 720 horas (30 días).")
        return value


class MiClinicaSerializer(serializers.ModelSerializer):
    logo_url = serializers.SerializerMethodField()
    ciudad = serializers.SerializerMethodField()
    direccion = serializers.SerializerMethodField()
    wizard = serializers.SerializerMethodField()
    registro_publico = serializers.SerializerMethodField()
    registro_publico_token = serializers.CharField(source="token_registro_publico", read_only=True)
    whatsapp_uso = serializers.SerializerMethodField()
    # El estado de la prueba y los días que quedan salen de /suscripcion/.
    plan_nombre = serializers.CharField(source="plan.nombre", read_only=True, allow_null=True)

    class Meta:
        model = Clinica
        fields = (
            "id",
            "nombre",
            "plan_nombre",
            "nit",
            "telefono",
            "ciudad",
            "direccion",
            "logo_url",
            "wizard",
            "registro_publico",
            "registro_publico_token",
            "facial_verificacion_habilitada",
            "modulo_estetico_habilitado",
            "whatsapp_habilitado",
            "whatsapp_uso",
            "whatsapp_numero_propio_habilitado",
            "modo_puesta_en_marcha",
            "filtrar_profesionales_por_procedimiento",
        )
        read_only_fields = fields

    def get_logo_url(self, obj):
        return get_public_url(obj.logo.name if obj.logo else "")

    def _get_sede_principal(self, obj):
        return obj.sedes.filter(activo=True).order_by("created_at").first()

    def get_ciudad(self, obj):
        sede = self._get_sede_principal(obj)
        return sede.ciudad if sede else ""

    def get_direccion(self, obj):
        sede = self._get_sede_principal(obj)
        return sede.direccion if sede else ""

    def get_wizard(self, obj):
        from apps.configuracion.models import ConfiguracionWizard
        config, _ = ConfiguracionWizard.objects.get_or_create(clinica=obj)
        return {
            "paso_checkin": config.paso_checkin and obj.whatsapp_habilitado,
            "paso_pago": config.paso_pago,
            "paso_firma_asistencia": config.paso_firma_asistencia,
            "paso_verificacion_facial": config.paso_verificacion_facial and obj.facial_verificacion_habilitada,
        }

    def get_registro_publico(self, obj):
        from apps.configuracion.registro_publico import registro_publico_config_as_dict
        return registro_publico_config_as_dict(obj)

    def get_whatsapp_uso(self, obj):
        from apps.notificaciones.services import uso_whatsapp_mes_actual
        return uso_whatsapp_mes_actual(obj)


class FormaDePagoSerializer(serializers.ModelSerializer):
    tipo_base_display = serializers.CharField(source="get_tipo_base_display", read_only=True)

    class Meta:
        model = FormaDePago
        fields = (
            "id",
            "clinica",
            "nombre",
            "tipo_base",
            "tipo_base_display",
            "es_sistema",
            "activo",
            "orden",
            "created_at",
        )
        read_only_fields = ("id", "clinica", "es_sistema", "created_at")

    def validate_tipo_base(self, value):
        # Inmutable: solo se elige al crear. Cambiarlo después rompería el
        # supuesto de la lógica de negocio (p. ej. el arqueo de caja) de que
        # `tipo_base` no cambia bajo una fila ya referenciada por pagos.
        if self.instance is not None and value != self.instance.tipo_base:
            raise serializers.ValidationError("El tipo base no se puede cambiar después de creada.")
        return value

    def validate_nombre(self, value):
        # `clinica` es read-only (la pone la vista), así que DRF no genera el
        # validador de la restricción única clinica+nombre: sin esto un
        # duplicado revienta como IntegrityError (500).
        from apps.users.permissions import get_clinica_activa

        request = self.context.get("request")
        clinica = self.instance.clinica if self.instance else (get_clinica_activa(request) if request else None)
        if clinica is not None:
            duplicadas = FormaDePago.objects.filter(clinica=clinica, nombre__iexact=value.strip())
            if self.instance is not None:
                duplicadas = duplicadas.exclude(pk=self.instance.pk)
            if duplicadas.exists():
                raise serializers.ValidationError("Ya existe una forma de pago con ese nombre.")
        return value.strip()


class SedeSerializer(serializers.ModelSerializer):
    nombre_clinica = serializers.SerializerMethodField()
    clinica = serializers.PrimaryKeyRelatedField(
        queryset=Clinica.objects.all(),
        required=False,
    )

    class Meta:
        model = Sede
        fields = (
            "id",
            "clinica",
            "nombre",
            "nombre_clinica",
            "ciudad",
            "direccion",
            "telefono",
            "horario",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")
        # Suppress the auto-generated UniqueTogetherValidator for (clinica, nombre).
        # When clinica comes from the X-Clinica-Id header (not the body), that validator
        # fires enforce_required_fields and raises {"clinica": "Este campo es requerido."}
        # before perform_create can inject the clinica. The manual check in validate() covers
        # the case where clinica IS supplied in the body; the DB constraint is the safety net.
        validators = []

    def get_nombre_clinica(self, obj):
        return obj.clinica.nombre

    def validate_clinica(self, value):
        request = self.context.get("request")
        if request and request.user.is_authenticated and request.user.rol != "superadmin":
            if value.id != request.user.clinica_id:
                raise serializers.ValidationError("No puedes asignar sedes a otra clinica.")
        return value

    def validate(self, attrs):
        if self.instance and self.instance.pk:
            return attrs

        clinica = attrs.get("clinica")
        nombre = attrs.get("nombre")
        if clinica and nombre and Sede.objects.filter(clinica=clinica, nombre=nombre).exists():
            raise serializers.ValidationError({"nombre": "Ya existe una sede con ese nombre en la clinica."})
        return attrs


class HorarioRecursoSerializer(serializers.ModelSerializer):
    class Meta:
        model = HorarioRecurso
        fields = ("dia_semana", "no_disponible", "hora_inicio", "hora_fin")

    def validate(self, attrs):
        if attrs.get("no_disponible"):
            attrs["hora_inicio"] = None
            attrs["hora_fin"] = None
            return attrs
        inicio, fin = attrs.get("hora_inicio"), attrs.get("hora_fin")
        if bool(inicio) != bool(fin):
            raise serializers.ValidationError("Indica la hora de inicio y la de fin.")
        if inicio and fin and inicio >= fin:
            raise serializers.ValidationError("La hora de fin debe ser posterior a la de inicio.")
        return attrs


class RecursoSerializer(serializers.ModelSerializer):
    """Sala o equipo de una sede. `procedimientos` (solo equipos) es el atajo
    "¿Qué procedimientos lo usan?": escribe lo mismo que el campo Equipo de
    cada procedimiento."""

    sede_nombre = serializers.CharField(source="sede.nombre", read_only=True)
    horarios = HorarioRecursoSerializer(many=True, required=False)
    procedimientos = serializers.PrimaryKeyRelatedField(
        many=True, required=False, source="procedimientos_del_equipo", queryset=Servicio.objects.all(),
    )
    total_procedimientos = serializers.SerializerMethodField()

    class Meta:
        model = Recurso
        fields = (
            "id",
            "sede",
            "sede_nombre",
            "nombre",
            "tipo",
            "orden",
            "activo",
            "horarios",
            "procedimientos",
            "total_procedimientos",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")
        validators = []

    def get_total_procedimientos(self, obj):
        if obj.tipo == Recurso.Tipo.EQUIPO:
            return obj.procedimientos_del_equipo.count()
        # Una sala la usan los que piden "cualquier sala" y los que la eligen.
        return (
            Servicio.objects.filter(clinica_id=obj.clinica_id, activo=True)
            .filter(
                models.Q(necesita_sala=Servicio.NecesitaSala.CUALQUIERA)
                | models.Q(necesita_sala=Servicio.NecesitaSala.ALGUNAS, salas=obj)
            )
            .distinct()
            .count()
        )

    def _validar_nombre_unico(self, nombre, tipo, sede):
        """El nombre identifica la cabina o el equipo en toda la clínica:
        - Una cabina o consultorio no repite nombre en la clínica (aunque sea de
          otra sede): "Cabina 1" de Principal y de H4 se confundirían en la agenda.
        - Una cabina y un equipo no comparten nombre.
        - Un equipo con el mismo nombre en otra sede es el mismo equipo (un
          aparato por sede, docs/plan-salas-y-equipos.md); en la misma sede, no.
        """
        mismos = Recurso.objects.filter(clinica_id=sede.clinica_id, nombre__iexact=nombre.strip())
        if self.instance is not None:
            mismos = mismos.exclude(pk=self.instance.pk)
        otro = mismos.select_related("sede").first()
        if otro is None:
            return None
        if tipo == Recurso.Tipo.EQUIPO and otro.tipo == Recurso.Tipo.EQUIPO:
            en_la_sede = mismos.filter(sede=sede).first()
            if en_la_sede is not None:
                raise serializers.ValidationError({"nombre": f"{en_la_sede.nombre} ya está en {sede.nombre}."})
            # El mismo equipo en otra sede: se escribe igual que allá.
            return otro.nombre
        if otro.tipo == Recurso.Tipo.EQUIPO:
            mensaje = f"Ya hay un equipo llamado {otro.nombre}. Usa otro nombre."
        elif otro.sede_id == sede.id:
            mensaje = f"Ya hay una cabina o consultorio llamado {otro.nombre} en esta sede."
        else:
            mensaje = (
                f"Ya hay una cabina o consultorio llamado {otro.nombre} en {otro.sede.nombre}. "
                f"Usa otro nombre, por ejemplo «{otro.nombre} {sede.nombre}»."
            )
        raise serializers.ValidationError({"nombre": mensaje})

    def validate_nombre(self, value):
        value = " ".join(value.split())
        if not value:
            raise serializers.ValidationError("Escribe un nombre.")
        return value

    def validate(self, attrs):
        clinica = self.context.get("clinica")
        sede = attrs.get("sede", getattr(self.instance, "sede", None))
        tipo = attrs.get("tipo", getattr(self.instance, "tipo", None))
        if sede is None:
            raise serializers.ValidationError({"sede": "Elige la sede."})
        if clinica is not None and sede.clinica_id != clinica.id:
            raise serializers.ValidationError({"sede": "La sede no pertenece a tu clínica."})
        if self.instance is not None and "tipo" in attrs and attrs["tipo"] != self.instance.tipo:
            raise serializers.ValidationError({"tipo": "No se puede cambiar una cabina o consultorio a equipo ni al revés."})
        if self.instance is not None and "sede" in attrs and attrs["sede"] != self.instance.sede:
            # Sus citas son de la otra sede: se crea uno nuevo en esta.
            raise serializers.ValidationError({"sede": "No se puede cambiar de sede. Crea uno nuevo en la otra sede."})
        nombre = attrs.get("nombre", getattr(self.instance, "nombre", None))
        if nombre:
            igual_que = self._validar_nombre_unico(nombre, tipo, sede)
            if igual_que and "nombre" in attrs:
                attrs["nombre"] = igual_que
        procedimientos = attrs.get("procedimientos_del_equipo")
        if procedimientos:
            if tipo != Recurso.Tipo.EQUIPO:
                raise serializers.ValidationError(
                    {"procedimientos": "Las cabinas y consultorios se eligen desde cada procedimiento."}
                )
            if any(p.clinica_id != sede.clinica_id for p in procedimientos):
                raise serializers.ValidationError({"procedimientos": "Algún procedimiento no pertenece a esta clínica."})
        dias = [h["dia_semana"] for h in attrs.get("horarios") or []]
        if len(dias) != len(set(dias)):
            raise serializers.ValidationError({"horarios": "Hay un día repetido."})
        return attrs

    def _guardar_relaciones(self, recurso, horarios, procedimientos):
        if horarios is not None:
            recurso.horarios.all().delete()
            HorarioRecurso.objects.bulk_create([HorarioRecurso(recurso=recurso, **h) for h in horarios])
        if procedimientos is not None:
            recurso.procedimientos_del_equipo.set(procedimientos)

    @transaction.atomic
    def create(self, validated_data):
        horarios = validated_data.pop("horarios", None)
        procedimientos = validated_data.pop("procedimientos_del_equipo", None)
        recurso = Recurso.objects.create(**validated_data)
        self._guardar_relaciones(recurso, horarios, procedimientos)
        return recurso

    @transaction.atomic
    def update(self, instance, validated_data):
        horarios = validated_data.pop("horarios", None)
        procedimientos = validated_data.pop("procedimientos_del_equipo", None)
        for campo, valor in validated_data.items():
            setattr(instance, campo, valor)
        instance.save()
        self._guardar_relaciones(instance, horarios, procedimientos)
        return instance


class PrecioSedeEntradaSerializer(serializers.Serializer):
    """Un precio propio de sede: ``{"sede": id, "precio": "320000"}``."""

    # También sedes inactivas: el formulario reenvía el precio que ya tenía una
    # sede desactivada, y rechazarlo impedía guardar el procedimiento. La
    # clínica se valida en _guardar_precios_sede.
    sede = serializers.PrimaryKeyRelatedField(queryset=Sede.objects.all())
    sede_nombre = serializers.CharField(source="sede.nombre", read_only=True)
    precio = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("1"))


class PreciosSedeMixin:
    """Lee y guarda los precios por sede (``PrecioSede``) de un procedimiento o
    tratamiento. Una sede que no aparece usa el precio general. Ver clinicas/precios.py."""

    def validate_precios_sede(self, entradas):
        vistas = set()
        for entrada in entradas:
            if entrada["sede"].id in vistas:
                raise serializers.ValidationError("Hay una sede repetida.")
            vistas.add(entrada["sede"].id)
        return entradas

    def _guardar_precios_sede(self, objeto, entradas):
        if entradas is None:
            return
        from apps.clinicas.models import PrecioSede

        campo = "tratamiento" if isinstance(objeto, TratamientoCatalogo) else "procedimiento"
        por_sede = {}
        for entrada in entradas:
            sede = entrada["sede"]
            if sede.clinica_id != objeto.clinica_id:
                raise serializers.ValidationError({"precios_sede": "Alguna sede no pertenece a la clínica."})
            por_sede[sede.id] = entrada["precio"]
        PrecioSede.objects.filter(**{campo: objeto}).exclude(sede_id__in=por_sede).delete()
        for sede_id, precio in por_sede.items():
            PrecioSede.objects.update_or_create(**{campo: objeto, "sede_id": sede_id}, defaults={"precio": precio, "activo": True})
        # La respuesta debe mostrar lo recién guardado, no lo precargado antes.
        getattr(objeto, "_prefetched_objects_cache", {}).pop("precios_sede", None)


class ServicioSerializer(PreciosSedeMixin, serializers.ModelSerializer):
    precios_sede = PrecioSedeEntradaSerializer(many=True, required=False)
    precio_referencia = serializers.DecimalField(
        source="precio",
        max_digits=12,
        decimal_places=2,
        required=False,
        allow_null=True,
    )
    nombre_clinica = serializers.CharField(source="clinica.nombre", read_only=True)
    tiene_protocolo = serializers.BooleanField(read_only=True)
    pasos_protocolo = serializers.SerializerMethodField()
    consentimientos_requeridos = serializers.SerializerMethodField()
    diagramas = serializers.SerializerMethodField()
    # Salas y equipos que ocupa al agendarse (docs/plan-salas-y-equipos.md).
    salas = serializers.PrimaryKeyRelatedField(
        many=True, required=False, queryset=Recurso.objects.filter(tipo=Recurso.Tipo.SALA),
    )
    equipos = serializers.PrimaryKeyRelatedField(
        many=True, required=False, queryset=Recurso.objects.filter(tipo=Recurso.Tipo.EQUIPO),
    )
    salas_detalle = serializers.SerializerMethodField()
    equipos_detalle = serializers.SerializerMethodField()

    class Meta:
        model = Servicio
        fields = (
            "id",
            "clinica",
            "nombre",
            "nombre_clinica",
            "descripcion",
            "duracion_min",
            "precio",
            "precio_referencia",
            "precio_base",
            "descuento_maximo_pct",
            "precios_sede",
            "vigencia_meses",
            "cada_dias",
            "tiene_protocolo",
            "pasos_protocolo",
            "consentimientos_requeridos",
            "diagramas",
            "necesita_sala",
            "salas",
            "salas_detalle",
            "equipos",
            "equipos_detalle",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")
        extra_kwargs = {
            "clinica": {"required": False},
            "precio": {"required": False, "allow_null": True},
            "precio_base": {"required": False, "allow_null": True},
            "descuento_maximo_pct": {"required": False},
        }

    def validate_clinica(self, value):
        request = self.context.get("request")
        if request and request.user.is_authenticated and request.user.rol != "superadmin":
            if value.id != request.user.clinica_id:
                raise serializers.ValidationError("No puedes asignar procedimientos a otra clinica.")
        return value

    def validate_nombre(self, value):
        # Espacios repetidos o en los extremos no cuentan: "Botox  Facial " == "Botox Facial".
        # La unicidad por clínica se verifica en la vista, que es quien conoce la clínica de escritura.
        return " ".join(value.split())

    def validate_precio(self, value):
        if value in (None, ""):
            return None
        if value <= 0:
            raise serializers.ValidationError("El precio debe ser mayor a 0.")
        return value

    def validate_precio_base(self, value):
        if value in (None, ""):
            return None
        if value <= 0:
            raise serializers.ValidationError("El precio base debe ser mayor a 0.")
        return value

    def validate_descuento_maximo_pct(self, value):
        if value is None:
            return 0
        if value < 0 or value > 100:
            raise serializers.ValidationError("El descuento máximo debe estar entre 0 y 100.")
        return value

    def _validar_recursos_de_la_clinica(self, recursos):
        request = self.context.get("request")
        if not request or request.user.rol == "superadmin":
            return
        from apps.users.permissions import get_clinica_activa

        clinica = get_clinica_activa(request)
        clinica_id = clinica.id if clinica is not None else request.user.clinica_id
        if any(r.clinica_id != clinica_id for r in recursos):
            raise serializers.ValidationError("Alguna cabina, consultorio o equipo no pertenece a esta clínica.")

    def validate_salas(self, value):
        self._validar_recursos_de_la_clinica(value)
        return value

    def validate_equipos(self, value):
        self._validar_recursos_de_la_clinica(value)
        return value

    def _validar_sala(self, attrs):
        necesita = attrs.get("necesita_sala", getattr(self.instance, "necesita_sala", Servicio.NecesitaSala.NO))
        if "necesita_sala" in attrs and necesita != Servicio.NecesitaSala.ALGUNAS:
            # "No necesita" o "Cualquier sala": la lista de salas no aplica.
            attrs["salas"] = []
        elif necesita == Servicio.NecesitaSala.ALGUNAS:
            salas = attrs.get("salas")
            if salas is None and self.instance is not None:
                salas = list(self.instance.salas.all())
            if not salas:
                raise serializers.ValidationError({"salas": "Elige al menos una cabina o consultorio."})

    def validate(self, attrs):
        self._validar_sala(attrs)
        # Un solo precio: `precio_base` es EL precio del catálogo y `precio`
        # (alias legacy `precio_referencia`) queda espejado para los lectores
        # antiguos (cita.servicio_precio, reportes, campañas…). La flexibilidad
        # la controla `descuento_maximo_pct`: 0 = firme, 100 = libre.
        if "precio_base" in attrs:
            unico = attrs["precio_base"]
        elif "precio" in attrs:
            unico = attrs["precio"]
        else:
            return attrs
        attrs["precio_base"] = unico
        attrs["precio"] = unico
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        precios_sede = validated_data.pop("precios_sede", None)
        objeto = super().create(validated_data)
        self._guardar_precios_sede(objeto, precios_sede)
        return objeto

    @transaction.atomic
    def update(self, instance, validated_data):
        precios_sede = validated_data.pop("precios_sede", None)
        objeto = super().update(instance, validated_data)
        self._guardar_precios_sede(objeto, precios_sede)
        return objeto

    def validate_duracion_min(self, value):
        if value < 15 or value > 480:
            raise serializers.ValidationError("La duracion debe estar entre 15 y 480 minutos.")
        return value

    def validate_vigencia_meses(self, value):
        if value < 1:
            raise serializers.ValidationError("La vigencia debe ser de al menos 1 mes.")
        return value

    @staticmethod
    def _recursos_detalle(recursos):
        return [
            {"id": str(r.id), "nombre": r.nombre, "sede": str(r.sede_id), "sede_nombre": r.sede.nombre, "activo": r.activo}
            for r in recursos
        ]

    @staticmethod
    def _ordenados(recursos):
        return sorted(recursos, key=lambda r: (r.sede.nombre, r.orden, r.nombre))

    def get_salas_detalle(self, obj):
        # Sobre lo precargado en el viewset (salas__sede, equipos__sede).
        return self._recursos_detalle(self._ordenados(obj.salas.all()))

    def get_equipos_detalle(self, obj):
        return self._recursos_detalle(self._ordenados(obj.equipos.all()))

    def get_pasos_protocolo(self, obj):
        pasos = getattr(obj, "_pasos_protocolo_prefetched", None)
        if pasos is None:
            pasos = obj.pasos_protocolo.filter(activo=True).order_by("orden")
        return PasoProtocoloSerializer(pasos, many=True).data

    def get_consentimientos_requeridos(self, obj):
        relaciones = getattr(obj, "_consentimientos_requeridos_prefetched", None)
        if relaciones is None:
            relaciones = obj.consentimientos_requeridos_set.select_related("template").filter(activo=True).order_by("orden")
        return [
            {
                "id": str(relacion.template_id),
                "template_id": str(relacion.template_id),
                "template_token": relacion.template.template_token,
                "template_nombre": relacion.template.nombre or relacion.template.get_tipo_display(),
                "activo": relacion.template.activo,
                "orden": relacion.orden,
                "tipo": relacion.template.tipo,
                "requiere_firma_cada_vez": relacion.requiere_firma_cada_vez,
            }
            for relacion in relaciones
        ]

    def get_diagramas(self, obj):
        # Resuelve a través de grupos_zonas → diagramas para contar cuántos hay
        grupos = (
            obj.grupos_zonas
            .filter(activo=True)
            .prefetch_related("grupo__diagramas__diagrama")
            .order_by("orden")
        )
        result = []
        for rel in grupos:
            for gd in rel.grupo.diagramas.order_by("orden"):
                result.append({
                    "id": str(gd.diagrama_id),
                    "nombre": gd.diagrama.nombre,
                    "imagen_url": get_public_url(gd.diagrama.imagen.name) if gd.diagrama.imagen else None,
                    "orden": gd.orden,
                })
        return result


class ProcedimientoSerializer(ServicioSerializer):
    # Profesionales que realizan este procedimiento. Es el mismo M2M
    # Colaborador.especialidades, editable también desde este lado para no tener
    # que abrir el perfil de cada profesional al crear un procedimiento.
    profesionales = serializers.PrimaryKeyRelatedField(
        many=True,
        source="colaboradores",
        required=False,
        queryset=Colaborador.objects.select_related("user", "sede_principal"),
    )
    profesionales_detalle = serializers.SerializerMethodField()
    # Grupos de atención asignados: sus miembros también realizan el procedimiento.
    grupos = serializers.PrimaryKeyRelatedField(
        many=True,
        source="grupos_atencion",
        required=False,
        queryset=GrupoAtencion.objects.all(),
    )
    grupos_detalle = serializers.SerializerMethodField()
    # Profesionales disponibles que lo realizan, directos o por grupo.
    cobertura = serializers.SerializerMethodField()

    class Meta(ServicioSerializer.Meta):
        fields = (
            "id",
            "clinica",
            "nombre",
            "nombre_clinica",
            "descripcion",
            "duracion_min",
            "precio",
            "precio_referencia",
            "precio_base",
            "descuento_maximo_pct",
            "precios_sede",
            "vigencia_meses",
            "cada_dias",
            "tiene_protocolo",
            "pasos_protocolo",
            "consentimientos_requeridos",
            "diagramas",
            "necesita_sala",
            "salas",
            "salas_detalle",
            "equipos",
            "equipos_detalle",
            "profesionales",
            "profesionales_detalle",
            "grupos",
            "grupos_detalle",
            "cobertura",
            "activo",
            "created_at",
            "updated_at",
        )

    def get_profesionales_detalle(self, obj):
        return [
            {"id": str(c.id), "nombre": c.user.nombre_completo}
            for c in obj.colaboradores.all()
        ]

    def get_grupos_detalle(self, obj):
        return [{"id": str(g.id), "nombre": g.nombre} for g in obj.grupos_atencion.all()]

    def get_cobertura(self, obj):
        # Se calcula una vez por clínica y se reutiliza en todo el listado.
        cache = self.context.setdefault("_cobertura_por_clinica", {})
        if obj.clinica_id not in cache:
            cache[obj.clinica_id] = reglas_grupos.cobertura_por_procedimiento(obj.clinica_id)
        return cache[obj.clinica_id].get(obj.id, 0)

    def validate_grupos(self, value):
        request = self.context.get("request")
        actuales = set(self.instance.grupos_atencion.values_list("id", flat=True)) if self.instance else set()
        for grupo in value:
            if request and request.user.rol != "superadmin" and grupo.clinica_id != request.user.clinica_id:
                raise serializers.ValidationError("Algún grupo no pertenece a esta clínica.")
            # Un grupo vacío no se puede elegir; si ya estaba asignado se conserva.
            if grupo.id not in actuales and not reglas_grupos.miembros_disponibles(grupo).exists():
                raise serializers.ValidationError(
                    f"El grupo «{grupo.nombre}» no tiene miembros que atiendan pacientes."
                )
        return value

    def validate_profesionales(self, value):
        request = self.context.get("request")
        if not request or not request.user.is_authenticated or request.user.rol == "superadmin":
            return value
        for colaborador in value:
            if not colaborador.user.es_profesional:
                raise serializers.ValidationError("Solo se pueden asignar profesionales.")
            clinica_id = (
                colaborador.sede_principal.clinica_id
                if colaborador.sede_principal_id
                else colaborador.user.clinica_id
            )
            if clinica_id and clinica_id != request.user.clinica_id:
                raise serializers.ValidationError("Algún profesional no pertenece a esta clínica.")
        return value


class PasoProtocoloSerializer(serializers.ModelSerializer):
    procedimiento = serializers.UUIDField(source="servicio_id", read_only=True)

    class Meta:
        model = PasoProtocolo
        fields = (
            "id",
            "servicio",
            "procedimiento",
            "orden",
            "nombre",
            "semana",
            "es_control",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate_orden(self, value):
        if value < 1:
            raise serializers.ValidationError("El orden debe ser mayor o igual a 1.")
        return value

    def create(self, validated_data):
        servicio = validated_data["servicio"]
        orden = validated_data["orden"]
        with transaction.atomic():
            afectados = list(
                PasoProtocolo.objects.filter(servicio=servicio, orden__gte=orden).order_by("-orden")
            )
            for paso in afectados:
                PasoProtocolo.objects.filter(pk=paso.pk).update(orden=paso.orden + 1)
            return super().create(validated_data)

    def update(self, instance, validated_data):
        nuevo_orden = validated_data.get("orden", instance.orden)
        with transaction.atomic():
            if nuevo_orden != instance.orden:
                queryset = PasoProtocolo.objects.filter(servicio=instance.servicio).exclude(pk=instance.pk)
                if nuevo_orden > instance.orden:
                    afectados = list(queryset.filter(orden__gt=instance.orden, orden__lte=nuevo_orden).order_by("orden"))
                    for paso in afectados:
                        PasoProtocolo.objects.filter(pk=paso.pk).update(orden=paso.orden - 1)
                else:
                    afectados = list(queryset.filter(orden__gte=nuevo_orden, orden__lt=instance.orden).order_by("-orden"))
                    for paso in afectados:
                        PasoProtocolo.objects.filter(pk=paso.pk).update(orden=paso.orden + 1)
            return super().update(instance, validated_data)


class ServicioConsentimientoSerializer(serializers.ModelSerializer):
    template_id = serializers.UUIDField(read_only=True)
    template_token = serializers.CharField(source="template.template_token", read_only=True)
    template_nombre = serializers.SerializerMethodField()

    def get_template_nombre(self, obj):
        return obj.template.nombre or obj.template.get_tipo_display()
    tipo = serializers.CharField(source="template.tipo", read_only=True)
    activo_template = serializers.BooleanField(source="template.activo", read_only=True)

    class Meta:
        model = ServicioConsentimiento
        fields = (
            "id",
            "servicio",
            "template",
            "template_id",
            "template_token",
            "template_nombre",
            "tipo",
            "activo_template",
            "orden",
            "requiere_firma_cada_vez",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")


class TratamientoProcedimientoSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    procedimiento_nombre = serializers.CharField(source="procedimiento.nombre", read_only=True)
    procedimiento_duracion_min = serializers.IntegerField(source="procedimiento.duracion_min", read_only=True)

    class Meta:
        model = TratamientoProcedimiento
        fields = (
            "id",
            "procedimiento",
            "procedimiento_nombre",
            "procedimiento_duracion_min",
            "cantidad",
            "orden",
        )

    def validate_cantidad(self, value):
        if value < 1:
            raise serializers.ValidationError("La cantidad debe ser mayor o igual a 1.")
        return value

    def validate_orden(self, value):
        if value < 1:
            raise serializers.ValidationError("El orden debe ser mayor o igual a 1.")
        return value


class TipoSesionProcedimientoSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    nombre = serializers.CharField(source="procedimiento.nombre", read_only=True)
    duracion_min = serializers.IntegerField(source="procedimiento.duracion_min", read_only=True)

    class Meta:
        model = TipoSesionProcedimiento
        fields = (
            "id",
            "procedimiento",
            "nombre",
            "duracion_min",
            "orden",
        )

    def validate_orden(self, value):
        if value < 1:
            raise serializers.ValidationError("El orden debe ser mayor o igual a 1.")
        return value


class TipoSesionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(required=False)
    procedimientos = TipoSesionProcedimientoSerializer(many=True)

    class Meta:
        model = TipoSesion
        fields = (
            "id",
            "nombre",
            "cantidad",
            "orden",
            "es_compromiso",
            "duracion_min",
            "cada_dias",
            "procedimientos",
        )

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if isinstance(instance, TipoSesion):
            # Con procedimientos, la suma de hoy: el valor guardado queda viejo si
            # después cambia la duración de uno de ellos.
            from apps.clinicas.duraciones import duracion_de_bloque

            data["duracion_min"] = duracion_de_bloque(instance)
        return data

    def validate_cantidad(self, value):
        if value < 1:
            raise serializers.ValidationError("La cantidad debe ser mayor o igual a 1.")
        return value

    def validate_orden(self, value):
        if value < 1:
            raise serializers.ValidationError("El orden debe ser mayor o igual a 1.")
        return value

    @transaction.atomic
    def create(self, validated_data):
        procedimientos = validated_data.pop("procedimientos", [])
        tipo = TipoSesion.objects.create(**validated_data)
        self._sync_procedimientos(tipo, procedimientos)
        return tipo

    @transaction.atomic
    def update(self, instance, validated_data):
        procedimientos = validated_data.pop("procedimientos", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if procedimientos is not None:
            self._sync_procedimientos(instance, procedimientos)
        return instance

    def _sync_procedimientos(self, tipo_sesion, procedimientos):
        existentes = {str(item.id): item for item in tipo_sesion.procedimientos.filter(activo=True)}
        enviados = set()
        for procedimiento_data in procedimientos:
            item_id = str(procedimiento_data.get("id", "")) if procedimiento_data.get("id") else ""
            if item_id and item_id in existentes:
                item = existentes[item_id]
                for attr, value in procedimiento_data.items():
                    if attr != "id":
                        setattr(item, attr, value)
                item.save()
                enviados.add(item_id)
            else:
                procedimiento_data.pop("id", None)
                item = TipoSesionProcedimiento.objects.create(tipo_sesion=tipo_sesion, **procedimiento_data)
                enviados.add(str(item.id))
        for item_id, item in existentes.items():
            if item_id not in enviados:
                item.activo = False
                item.save(update_fields=["activo", "updated_at"])


class TratamientoCatalogoSerializer(PreciosSedeMixin, serializers.ModelSerializer):
    precios_sede = PrecioSedeEntradaSerializer(many=True, required=False)
    nombre_clinica = serializers.CharField(source="clinica.nombre", read_only=True)
    total_sesiones = serializers.IntegerField(read_only=True)
    tipos_sesion = TipoSesionSerializer(many=True)
    pacientes_con_tratamiento = serializers.SerializerMethodField()

    class Meta:
        model = TratamientoCatalogo
        fields = (
            "id",
            "clinica",
            "nombre_clinica",
            "nombre",
            "descripcion",
            "precio_estimado",
            "descuento_maximo_pct",
            "precios_sede",
            "activo",
            "total_sesiones",
            "pacientes_con_tratamiento",
            "tipos_sesion",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id", "created_at", "updated_at", "nombre_clinica", "total_sesiones", "pacientes_con_tratamiento",
        )
        extra_kwargs = {
            "clinica": {"required": False},
            "descuento_maximo_pct": {"required": False},
        }

    def validate_descuento_maximo_pct(self, value):
        if value is None:
            return 0
        if value < 0 or value > 100:
            raise serializers.ValidationError("El descuento máximo debe estar entre 0 y 100.")
        return value

    def get_pacientes_con_tratamiento(self, obj):
        """Cuántos pacientes ya tienen este tratamiento. Cambiar sus sesiones altera cuántas
        les quedan por agendar, porque el total sale del catálogo vigente."""
        anotado = getattr(obj, "_pacientes_con_tratamiento", None)
        return anotado if anotado is not None else obj.ejecuciones.count()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        warnings = [
            ts["nombre"]
            for ts in data.get("tipos_sesion", [])
            if ts.get("es_compromiso") and ts.get("duracion_min", 0) == 0
        ]
        if warnings:
            data["warnings"] = {"tipo_sin_duracion": warnings}
        return data

    def validate_clinica(self, value):
        request = self.context.get("request")
        if request and request.user.is_authenticated and request.user.rol != "superadmin":
            if value.id != request.user.clinica_id:
                raise serializers.ValidationError("No puedes asignar tratamientos a otra clinica.")
        return value

    def validate(self, attrs):
        attrs = super().validate(attrs)
        clinica = attrs.get("clinica", getattr(self.instance, "clinica", None))
        tipos_sesion = self.initial_data.get("tipos_sesion", None)
        if tipos_sesion is not None and not isinstance(tipos_sesion, list):
            raise serializers.ValidationError({"tipos_sesion": "Debe ser una lista."})
        if clinica and tipos_sesion:
            procedimiento_ids = []
            for tipo in tipos_sesion:
                procedimiento_ids.extend(
                    procedimiento.get("procedimiento")
                    for procedimiento in tipo.get("procedimientos", [])
                    if procedimiento.get("procedimiento")
                )
            existentes = {
                str(pk)
                for pk in Servicio.objects.filter(id__in=procedimiento_ids, clinica=clinica).values_list("id", flat=True)
            }
            for procedimiento_id in procedimiento_ids:
                if str(procedimiento_id) not in existentes:
                    raise serializers.ValidationError(
                        {"tipos_sesion": "Todos los procedimientos deben pertenecer a la clinica del tratamiento."}
                    )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        tipos_sesion_data = validated_data.pop("tipos_sesion", [])
        precios_sede = validated_data.pop("precios_sede", None)
        tratamiento = TratamientoCatalogo.objects.create(**validated_data)
        self._sync_tipos_sesion(tratamiento, tipos_sesion_data)
        self._guardar_precios_sede(tratamiento, precios_sede)
        return tratamiento

    @transaction.atomic
    def update(self, instance, validated_data):
        tipos_sesion_data = validated_data.pop("tipos_sesion", None)
        precios_sede = validated_data.pop("precios_sede", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if tipos_sesion_data is not None:
            self._sync_tipos_sesion(instance, tipos_sesion_data)
        self._guardar_precios_sede(instance, precios_sede)
        return instance

    def _sync_tipos_sesion(self, tratamiento, tipos_sesion_data):
        existentes = {str(tipo.id): tipo for tipo in tratamiento.tipos_sesion.filter(activo=True)}
        enviados = set()
        for tipo_data in tipos_sesion_data:
            procedimientos_data = tipo_data.pop("procedimientos", [])
            tipo_id = str(tipo_data.get("id", "")) if tipo_data.get("id") else ""
            if tipo_id and tipo_id in existentes:
                tipo = existentes[tipo_id]
                for attr, value in tipo_data.items():
                    if attr != "id":
                        setattr(tipo, attr, value)
                tipo.save()
                enviados.add(tipo_id)
            else:
                tipo_data.pop("id", None)
                tipo = TipoSesion.objects.create(tratamiento=tratamiento, **tipo_data)
            self._sync_tipo_procedimientos(tipo, procedimientos_data)
        for tipo_id, tipo in existentes.items():
            if tipo_id not in enviados:
                tipo.activo = False
                tipo.save(update_fields=["activo", "updated_at"])

    def _sync_tipo_procedimientos(self, tipo_sesion, procedimientos_data):
        existentes = {str(item.id): item for item in tipo_sesion.procedimientos.filter(activo=True)}
        enviados = set()
        for procedimiento_data in procedimientos_data:
            item_id = str(procedimiento_data.get("id", "")) if procedimiento_data.get("id") else ""
            if item_id and item_id in existentes:
                item = existentes[item_id]
                for attr, value in procedimiento_data.items():
                    if attr != "id":
                        setattr(item, attr, value)
                item.save()
                enviados.add(item_id)
            else:
                procedimiento_data.pop("id", None)
                item = TipoSesionProcedimiento.objects.create(tipo_sesion=tipo_sesion, **procedimiento_data)
                enviados.add(str(item.id))
        for item_id, item in existentes.items():
            if item_id not in enviados:
                item.activo = False
                item.save(update_fields=["activo", "updated_at"])


def sede_tiene_citas(sede):
    try:
        cita_model = apps.get_model("agenda", "Cita")
    except LookupError:
        return False
    return cita_model.objects.filter(sede=sede).exists()


class AdminTenantSerializer(serializers.ModelSerializer):
    plan = PlanSerializer(read_only=True)
    total_usuarios = serializers.IntegerField(read_only=True, default=0)
    usuarios_activos = serializers.IntegerField(read_only=True, default=0)
    total_sedes = serializers.IntegerField(read_only=True, default=0)
    admin_usuario_pendiente = serializers.SerializerMethodField()
    sin_admin = serializers.SerializerMethodField()
    whatsapp_uso = serializers.SerializerMethodField()
    suscripcion = serializers.SerializerMethodField()

    def get_whatsapp_uso(self, obj):
        from apps.notificaciones.services import uso_whatsapp_mes_actual
        return uso_whatsapp_mes_actual(obj)

    def get_suscripcion(self, obj):
        from apps.suscripciones.models import Suscripcion
        from apps.suscripciones.serializers import SuscripcionAdminSerializer
        from apps.suscripciones.services import actualizar_estado

        try:
            suscripcion = obj.suscripcion
        except Suscripcion.DoesNotExist:
            return None
        return SuscripcionAdminSerializer(actualizar_estado(suscripcion)).data

    def get_sin_admin(self, obj):
        # Tenant huerfano: ningun usuario con rol admin. Requiere annotate
        # total_admins (AdminTenantViewSet.get_queryset); si falta, se calcula.
        total = getattr(obj, "total_admins", None)
        if total is None:
            total = obj.usuarios.filter(
                models.Q(rol="admin") | models.Q(rol_dinamico__slug="admin")
            ).count()
        return total == 0

    def get_admin_usuario_pendiente(self, obj):
        # "Pendiente" = admin que aun no uso el link de activacion. El usuario se
        # crea con is_active=True desde el inicio, asi que el estado real es
        # last_login IS NULL (nunca inicio sesion).
        usuario = (
            obj.usuarios.filter(rol="admin", last_login__isnull=True)
            .order_by("date_joined")
            .first()
        )
        if usuario is None:
            return None
        return {"id": str(usuario.id), "email": usuario.email}

    class Meta:
        model = Clinica
        fields = (
            "id",
            "nombre",
            "nit",
            "email",
            "telefono",
            "activo",
            "plan",
            "facial_verificacion_habilitada",
            "modulo_estetico_habilitado",
            "whatsapp_habilitado",
            "whatsapp_envios_incluidos",
            "whatsapp_uso",
            "whatsapp_numero_propio_habilitado",
            "whatsapp_numero_propio_override",
            "whatsapp_numeros_incluidos",
            "whatsapp_numeros_incluidos_override",
            "facial_verificacion_override",
            "modulo_estetico_override",
            "whatsapp_override",
            "whatsapp_envios_incluidos_override",
            "modo_puesta_en_marcha",
            "total_usuarios",
            "usuarios_activos",
            "total_sedes",
            "admin_usuario_pendiente",
            "sin_admin",
            "suscripcion",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "total_usuarios", "usuarios_activos", "total_sedes", "created_at", "updated_at")


class AdminTenantCreateSerializer(serializers.ModelSerializer):
    plan = serializers.PrimaryKeyRelatedField(
        queryset=Plan.objects.filter(activo=True),
        required=False,
        allow_null=True,
    )
    # Un tenant SIEMPRE se crea con su admin: es obligatorio y se valida antes de
    # persistir nada (ver AdminTenantViewSet.create).
    admin_email = serializers.EmailField(write_only=True, required=True, allow_blank=False)
    # Cómo arranca la cuenta: en prueba (vence) o activa con cobro manual
    # (antes una clínica creada aquí nunca vencía).
    inicio = serializers.ChoiceField(choices=(("prueba", "Prueba"), ("manual", "Cobro manual")), default="prueba", write_only=True)
    dias_prueba = serializers.IntegerField(min_value=1, max_value=90, required=False, write_only=True)
    pagado_hasta = serializers.DateField(required=False, allow_null=True, write_only=True)

    class Meta:
        model = Clinica
        fields = ("nombre", "nit", "email", "telefono", "plan", "admin_email", "inicio", "dias_prueba", "pagado_hasta")
        extra_kwargs = {"telefono": {"required": False}, "email": {"required": False}}

    def validate_nit(self, value):
        if Clinica.objects.filter(nit=value).exists():
            raise serializers.ValidationError("Ya existe una clinica con ese NIT.")
        return value

    def validate_admin_email(self, value):
        from django.contrib.auth import get_user_model

        if get_user_model().objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("Ya existe un usuario con ese email.")
        return value

    def create(self, validated_data):
        from apps.suscripciones.services import crear_manual, crear_prueba

        validated_data.pop("admin_email", None)
        inicio = validated_data.pop("inicio", "prueba")
        dias = validated_data.pop("dias_prueba", None)
        pagado_hasta = validated_data.pop("pagado_hasta", None)
        clinica = Clinica.objects.create(**validated_data)
        if inicio == "manual":
            crear_manual(clinica, pagado_hasta=pagado_hasta)
        else:
            crear_prueba(clinica, dias)
        return clinica


class AdminTenantUpdateSerializer(serializers.ModelSerializer):
    plan = serializers.PrimaryKeyRelatedField(
        queryset=Plan.objects.all(),
        required=False,
        allow_null=True,
    )

    class Meta:
        model = Clinica
        fields = (
            "nombre", "nit", "email", "telefono", "activo", "plan",
            "facial_verificacion_override", "modulo_estetico_override",
            "whatsapp_override", "whatsapp_envios_incluidos_override",
            "whatsapp_numero_propio_override", "whatsapp_numeros_incluidos_override",
            "modo_puesta_en_marcha",
        )
        extra_kwargs = {
            "nit": {"required": False},
            "facial_verificacion_override": {"required": False, "allow_null": True},
            "modulo_estetico_override": {"required": False, "allow_null": True},
            "whatsapp_override": {"required": False, "allow_null": True},
            "whatsapp_envios_incluidos_override": {"required": False, "allow_null": True},
            "whatsapp_numero_propio_override": {"required": False, "allow_null": True},
            "whatsapp_numeros_incluidos_override": {"required": False, "allow_null": True},
            "modo_puesta_en_marcha": {"required": False},
        }

    def validate_nit(self, value):
        value = (value or "").strip() or None
        if value is None:
            return None
        queryset = Clinica.objects.filter(nit=value)
        if self.instance:
            queryset = queryset.exclude(pk=self.instance.pk)
        if queryset.exists():
            raise serializers.ValidationError("Ya existe una clinica con ese NIT.")
        return value


class CrearAdminTenantSerializer(serializers.Serializer):
    """Payload de AdminTenantViewSet.crear_admin: solo el email del futuro admin."""

    email = serializers.EmailField()


class AdminTenantUsuarioSerializer(serializers.Serializer):
    """Listado de usuarios de un tenant para el panel de superadmin."""

    id = serializers.UUIDField(read_only=True)
    email = serializers.EmailField(read_only=True)
    nombre_completo = serializers.CharField(read_only=True)
    rol = serializers.SerializerMethodField()
    rol_nombre = serializers.SerializerMethodField()
    activo = serializers.BooleanField(read_only=True)
    last_login = serializers.DateTimeField(read_only=True)
    date_joined = serializers.DateTimeField(read_only=True)
    estado = serializers.SerializerMethodField()

    def get_rol(self, obj):
        if getattr(obj, "rol_dinamico", None):
            return obj.rol_dinamico.slug
        return obj.rol

    def get_rol_nombre(self, obj):
        if getattr(obj, "rol_dinamico", None):
            return obj.rol_dinamico.nombre
        return obj.get_rol_display() if hasattr(obj, "get_rol_display") else obj.rol

    def get_estado(self, obj):
        # "pendiente" = nunca inicio sesion (invitacion sin usar); ver
        # AdminTenantSerializer.get_admin_usuario_pendiente.
        if not obj.activo:
            return "inactivo"
        if obj.last_login is None:
            return "pendiente"
        return "activo"


# ─── Campañas ─────────────────────────────────────────────────────────────────


class CampanaItemSerializer(serializers.ModelSerializer):
    procedimiento_nombre = serializers.CharField(source="procedimiento.nombre", read_only=True, allow_null=True)
    tratamiento_nombre = serializers.CharField(source="tratamiento.nombre", read_only=True, allow_null=True)

    class Meta:
        model = CampanaItem
        fields = (
            "id",
            "procedimiento",
            "procedimiento_nombre",
            "tratamiento",
            "tratamiento_nombre",
            "precio_campana",
            "descuento_pct",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def validate(self, attrs):
        procedimiento = attrs.get("procedimiento", getattr(self.instance, "procedimiento", None))
        tratamiento = attrs.get("tratamiento", getattr(self.instance, "tratamiento", None))
        if not procedimiento and not tratamiento:
            raise serializers.ValidationError("Se debe especificar al menos procedimiento o tratamiento.")
        if procedimiento and tratamiento:
            raise serializers.ValidationError("Solo se puede especificar procedimiento o tratamiento, no ambos.")
        # Precio fijo o % de descuento sobre el precio de cada sede: uno de los dos.
        precio = attrs.get("precio_campana", getattr(self.instance, "precio_campana", None))
        pct = attrs.get("descuento_pct", getattr(self.instance, "descuento_pct", None))
        if "precio_campana" in attrs and attrs["precio_campana"] is not None:
            pct = attrs["descuento_pct"] = None
        elif "descuento_pct" in attrs and attrs["descuento_pct"] is not None:
            precio = attrs["precio_campana"] = None
        if (precio is None) == (pct is None):
            raise serializers.ValidationError("Indica un precio de promoción o un porcentaje de descuento.")
        if pct is not None and not (0 < pct < 100):
            raise serializers.ValidationError({"descuento_pct": "El descuento debe estar entre 1% y 99%."})
        return attrs

    def validate_precio_campana(self, value):
        if value is not None and value < 0:
            raise serializers.ValidationError("El precio de campaña no puede ser negativo.")
        return value


class CampanaSerializer(serializers.ModelSerializer):
    items = CampanaItemSerializer(many=True, read_only=True)
    sedes = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Sede.objects.all(),
        required=False,
    )
    sedes_ids = serializers.PrimaryKeyRelatedField(
        source="sedes",
        queryset=Sede.objects.all(),
        many=True,
        required=False,
        write_only=True,
    )
    sedes_nombres = serializers.SerializerMethodField()
    stats = serializers.SerializerMethodField()

    class Meta:
        model = Campana
        fields = (
            "id",
            "nombre",
            "descripcion",
            "fecha_inicio",
            "fecha_fin",
            "sedes",
            "sedes_ids",
            "sedes_nombres",
            "items",
            "stats",
            "activo",
            "created_at",
            "updated_at",
        )
        read_only_fields = ("id", "created_at", "updated_at")

    def get_sedes_nombres(self, obj):
        return list(obj.sedes.values_list("nombre", flat=True))

    def get_stats(self, obj):
        from apps.clinicas.campana_stats import format_campana_stats

        stats_map = self.context.get("stats_map") or {}
        return format_campana_stats(obj.id, stats_map)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["sedes"] = [str(sede_id) for sede_id in data.get("sedes") or []]
        return data

    def validate(self, attrs):
        fecha_inicio = attrs.get("fecha_inicio", getattr(self.instance, "fecha_inicio", None))
        fecha_fin = attrs.get("fecha_fin", getattr(self.instance, "fecha_fin", None))
        if fecha_inicio and fecha_fin and fecha_fin < fecha_inicio:
            raise serializers.ValidationError({"fecha_fin": "La fecha de fin no puede ser anterior a la de inicio."})
        return attrs

    def create(self, validated_data):
        sedes = validated_data.pop("sedes", [])
        campana = Campana.objects.create(**validated_data)
        if sedes:
            campana.sedes.set(sedes)
        return campana

    def update(self, instance, validated_data):
        sedes = validated_data.pop("sedes", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if sedes is not None:
            instance.sedes.set(sedes)
        return instance



class PlantillaAsistenciaSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlantillaAsistencia
        fields = ("id", "clinica", "nombre", "documenso_template_token", "activo")
        read_only_fields = ("id",)
        extra_kwargs = {
            "clinica": {"required": False},
        }



# Rol de quien registra la clínica (pregunta del registro de la prueba).
CARGOS_REGISTRO = (
    ("duenio", "Dueño(a) o socio(a)"),
    ("director_medico", "Director(a) médico(a)"),
    ("administrador", "Administrador(a) o gerente"),
    ("profesional", "Profesional que atiende"),
    ("recepcion", "Recepción o asistente"),
    ("otro", "Otro"),
)


class RegistroClinicaSerializer(serializers.Serializer):
    # Sin NIT: el registro de la prueba pide lo mínimo; el NIT llega con los
    # datos de facturación al pagar.
    nombre_clinica = serializers.CharField(max_length=255)
    nombre_admin = serializers.CharField(max_length=150)
    apellido_admin = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    telefono = serializers.CharField(max_length=30)
    acepta_whatsapp = serializers.BooleanField(default=False)
    cargo = serializers.ChoiceField(
        choices=CARGOS_REGISTRO, error_messages={"invalid_choice": "Elige tu rol en la clínica.", "required": "Elige tu rol en la clínica."},
    )

    def validate_email(self, value):
        from apps.users.models import User
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("Ya existe una cuenta con este email.")
        return value.lower()


# ─── Diagramas corporales ──────────────────────────────────────────────────────


class DiagramaCorporalSerializer(serializers.ModelSerializer):
    imagen_url = serializers.SerializerMethodField()

    class Meta:
        model = DiagramaCorporal
        fields = ("id", "nombre", "imagen", "imagen_url", "orden", "activo")
        read_only_fields = ("id", "imagen_url")
        extra_kwargs = {"imagen": {"write_only": True, "required": False}}

    def get_imagen_url(self, obj):
        if not obj.imagen:
            return None
        return get_public_url(obj.imagen.name)


class ServicioDiagramaSerializer(serializers.ModelSerializer):
    diagrama_nombre = serializers.CharField(source="diagrama.nombre", read_only=True)
    imagen_url = serializers.SerializerMethodField()

    class Meta:
        model = ServicioDiagrama
        fields = ("id", "diagrama", "diagrama_nombre", "imagen_url", "orden", "activo")
        read_only_fields = ("id", "diagrama_nombre", "imagen_url")

    def get_imagen_url(self, obj):
        if not obj.diagrama.imagen:
            return None
        return get_public_url(obj.diagrama.imagen.name)


# ─── Grupos de zonas ───────────────────────────────────────────────────────────


class GrupoZonasDiagramaSerializer(serializers.ModelSerializer):
    diagrama_nombre = serializers.CharField(source="diagrama.nombre", read_only=True)
    imagen_url = serializers.SerializerMethodField()

    class Meta:
        model = GrupoZonasDiagrama
        fields = ("id", "diagrama", "diagrama_nombre", "imagen_url", "orden")
        read_only_fields = ("id", "diagrama_nombre", "imagen_url")

    def get_imagen_url(self, obj):
        if not obj.diagrama.imagen:
            return None
        return get_public_url(obj.diagrama.imagen.name)


class GrupoZonasSerializer(serializers.ModelSerializer):
    diagramas = GrupoZonasDiagramaSerializer(many=True, read_only=True)

    class Meta:
        model = GrupoZonas
        fields = ("id", "nombre", "activo", "diagramas", "created_at", "updated_at")
        read_only_fields = ("id", "diagramas", "created_at", "updated_at")


class ServicioGrupoZonasSerializer(serializers.ModelSerializer):
    grupo_nombre = serializers.CharField(source="grupo.nombre", read_only=True)
    grupo_diagramas = GrupoZonasDiagramaSerializer(source="grupo.diagramas", many=True, read_only=True)

    class Meta:
        model = ServicioGrupoZonas
        fields = ("id", "grupo", "grupo_nombre", "grupo_diagramas", "orden", "activo")
        read_only_fields = ("id", "grupo_nombre", "grupo_diagramas")
