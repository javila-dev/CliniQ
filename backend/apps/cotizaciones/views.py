import hashlib
import logging
from collections import defaultdict
from datetime import date, datetime, timedelta

from decimal import Decimal

from django.core.exceptions import ValidationError as DjangoValidationError
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.db import transaction
from django.db.models import DecimalField, Prefetch, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
import requests
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.viewsets import ModelViewSet, ReadOnlyModelViewSet

from apps.agenda.models import Cita, RegistroConfirmacion
from apps.core.logging import registrar_accion
from apps.core.models import LogAccion
from apps.cotizaciones.models import (
    ESTADOS_COMERCIALES_FILTRO,
    Cotizacion,
    CotizacionEnvio,
    FormaPagoCotizacion,
    ItemCotizacion,
    SolicitudAutorizacionPrecio,
    con_estado_comercial,
    filtrar_estado_comercial,
)
from apps.cotizaciones.pdf import render_consolidado_asistencia_pdf, render_cotizacion_pdf
from apps.cotizaciones.serializers import (
    CambiarEstadoCotizacionSerializer,
    CotizacionEnvioSerializer,
    CotizacionListSerializer,
    CotizacionParaAgendarSerializer,
    CotizacionSerializer,
    DecidirAutorizacionPrecioSerializer,
    EntregarObsequioSerializer,
    EnviarCotizacionEmailSerializer,
    ItemCotizacionSerializer,
    RegistrarEnvioCotizacionSerializer,
    SolicitudAutorizacionPrecioSerializer,
)
from apps.cotizaciones import autorizaciones
from apps.notificaciones.models import EnvioWhatsApp
from apps.notificaciones.services import (
    WhatsAppNoDisponibleError,
    email_provider_config,
    pidio_numero_cliniq,
    enviar_email,
    enviar_whatsapp,
    resolver_ruta_whatsapp,
)
from apps.users.authorization import sede_ids_para_filtro, user_has_permission, ve_solo_su_actividad_comercial
from apps.users.permissions import RequireAnyPermission, RequirePermission, get_clinica_activa

logger = logging.getLogger(__name__)


# Una cotización aceptada NO vuelve a borrador: ya generó cartera + cuotas y, si
# la clínica lo exige, el compromiso de pago firmado. Un error de aceptación se
# corrige creando una cotización nueva.
TRANSICIONES_COTIZACION = {
    Cotizacion.Estado.BORRADOR: {Cotizacion.Estado.ACEPTADA, Cotizacion.Estado.DESCARTADA},
    Cotizacion.Estado.ACEPTADA: set(),
    Cotizacion.Estado.VENCIDA: set(),
    Cotizacion.Estado.DESCARTADA: set(),
}


def normalize_error_response(detail):
    if isinstance(detail, dict):
        normalized = {}
        for key, value in detail.items():
            if isinstance(value, list) and len(value) == 1:
                normalized[key] = value[0]
            else:
                normalized[key] = value
        return normalized
    return detail


class ServicioNoDisponible(APIException):
    status_code = 503
    default_detail = "El servicio no está disponible en este momento."
    default_code = "servicio_no_disponible"


class CotizacionViewSet(ModelViewSet):
    serializer_class = CotizacionSerializer
    queryset = Cotizacion.objects.select_related(
        "clinica", "paciente", "profesional", "sede", "aceptada_por"
    ).prefetch_related(
        "items", "formas_pago", "envios__enviado_por"
    ).annotate(
        _total_pagado=Coalesce(
            Sum(
                "cobros__pagos__valor",
                filter=~Q(cobros__estado="anulado"),
            ),
            Decimal("0"),
            output_field=DecimalField(max_digits=14, decimal_places=2),
        )
    ).order_by("-created_at")
    filterset_fields = ("estado", "paciente", "profesional", "sede", "activo")
    search_fields = ("paciente__nombres", "paciente__apellidos", "notas")
    ordering_fields = ("created_at", "updated_at")

    def _es_para_agendar(self):
        """Paquetes vendidos de un paciente (?paciente=&estado=aceptada): los usa
        Nueva cita para agendar sus sesiones. No es actividad comercial."""
        params = self.request.query_params
        return bool(params.get("paciente")) and params.get("estado") == Cotizacion.Estado.ACEPTADA

    def get_permissions(self):
        # Agendar la sesión de un paquete vendido es trabajo de agenda: quien crea
        # citas lo necesita aunque no vea cotizaciones (antes Nueva cita decía
        # "El paciente no tiene cotizaciones aceptadas").
        if (self.action == "list" and self._es_para_agendar()) or self.action == "sesiones":
            return [RequireAnyPermission("cotizaciones.ver", "agenda.citas.crear")()]
        if self.action in {"list", "retrieve", "pdf", "envios", "consolidado_asistencia",
                           "historial_sesiones", "sesiones", "consentimientos_pendientes", "consentimientos",
                           "profesionales", "autorizacion_precio",
                           # Quién puede firmar lo decide la vista (es_profesional).
                           "firma_profesional", "firma_profesional_documento"}:
            return [RequirePermission("cotizaciones.ver")()]
        # Entregar un obsequio es una salida de inventario: mismos permisos que
        # registrar y eliminar un consumo de insumo en una atención.
        if self.action == "entregar_obsequio":
            return [RequirePermission("inventario.consumo.registrar")()]
        if self.action == "revertir_entrega_obsequio":
            return [RequirePermission("inventario.consumo.eliminar")()]
        # Datos clínicos de la venta: quien cotiza o quien atiende (el check
        # "atiende pacientes" da historia.notas.crear). Las notas y fotos de la
        # cotización ya aceptan a los dos; sin esto el botón abría un 403.
        if self.action in {"nota_clinica", "antecedentes"}:
            return [RequireAnyPermission("cotizaciones.gestionar", "historia.notas.crear")()]
        # Terminar una venta que el paciente deja a medias tiene permiso propio.
        if self.action in {"terminacion", "terminar", "reanudar"}:
            return [RequirePermission("cotizaciones.terminar")()]
        return [RequirePermission("cotizaciones.gestionar")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(clinica=user.clinica)
        # Un profesional solo ve en el listado las cotizaciones que creó,
        # no las de toda la clínica. El detalle sigue accesible por id para
        # los flujos que abren una cotización puntual (paciente, cartera…).
        # En las pantallas del paciente (?paciente=) se listan todas las suyas; abrir
        # las de otro profesional lo frena get_object.
        if (
            self.action == "list"
            and not self.request.query_params.get("paciente")
            and ve_solo_su_actividad_comercial(user, self.request)
        ):
            queryset = queryset.filter(profesional=user)
        # Alcance por sede (igual que ventas y seguimiento): el listado comercial
        # muestra solo las cotizaciones de las sedes del usuario. Las pantallas
        # del paciente (?paciente=) ven todas las suyas: un paquete vendido en
        # otra sede también se agenda y se cobra aquí.
        if self.action == "list" and not self.request.query_params.get("paciente"):
            queryset = self._acotar_por_sede(queryset, self.request.query_params.get("sede"))
            # Los datos previos (asistente de puesta en marcha) no son ventas ni
            # propuestas del embudo: Ventas y los KPI ya los excluyen, y "Vendidas"
            # los contaba (M5-30). En las pantallas del paciente sí aparecen: sus
            # sesiones se agendan y su saldo se cobra.
            queryset = queryset.filter(es_migracion=False)
        if self.action == "list":
            # Lo que lee CotizacionListSerializer, precargado: el número de
            # consultas no crece con las filas (M5-19).
            queryset = queryset.select_related("cartera").prefetch_related(
                Prefetch(
                    "items", queryset=ItemCotizacion.objects.filter(activo=True), to_attr="_items_activos",
                ),
                Prefetch(
                    "formas_pago",
                    queryset=FormaPagoCotizacion.objects.filter(activo=True).select_related("tipo"),
                    to_attr="_formas_pago_activas",
                ),
            )
        activo = self.request.query_params.get("activo")
        if activo is None:
            queryset = queryset.filter(activo=True)

        queryset = self._filtrar_por_fecha(queryset)
        queryset = con_estado_comercial(queryset)
        estado_comercial = self.request.query_params.get("estado_comercial")
        if estado_comercial:
            if estado_comercial not in ESTADOS_COMERCIALES_FILTRO:
                raise ValidationError({"error": "Estado comercial invalido.", "code": "ESTADO_INVALIDO"})
            queryset = filtrar_estado_comercial(queryset, estado_comercial)
        # Haber sido enviada es una marca, no un estado: ?enviada=true|false.
        enviada = self.request.query_params.get("enviada")
        if enviada in {"true", "1"}:
            queryset = queryset.filter(_primer_envio__isnull=False)
        elif enviada in {"false", "0"}:
            queryset = queryset.filter(_primer_envio__isnull=True)
        return queryset

    # Acciones que cambian la cotización: solo en las sedes del usuario.
    ACCIONES_EN_SU_SEDE = {
        "update", "partial_update", "destroy", "cambiar_estado", "renovar",
        "enviar_whatsapp", "enviar_email_action", "registrar_envio",
        "terminacion", "terminar", "reanudar",
    }

    # Lo comercial de una cotización. Sus consentimientos (clínicos, sin montos)
    # siguen abiertos: cualquier profesional firma los de una venta ajena.
    ACCIONES_DE_LECTURA = {
        "retrieve", "pdf", "envios", "consolidado_asistencia", "historial_sesiones", "autorizacion_precio",
    }

    def _acotar_por_sede(self, queryset, sede_pedida=None):
        sede_ids = sede_ids_para_filtro(self.request.user, sede_pedida)
        if sede_ids is None:
            return queryset
        filtro = Q(sede_id__in=sede_ids)
        if not sede_pedida:
            filtro |= Q(sede__isnull=True)
        return queryset.filter(filtro)

    def get_serializer_class(self):
        if (
            self.action == "list"
            and self._es_para_agendar()
            and not user_has_permission(self.request.user, "cotizaciones.ver", request=self.request)
        ):
            return CotizacionParaAgendarSerializer
        if self.action == "list":
            return CotizacionListSerializer
        return super().get_serializer_class()

    def get_object(self):
        cotizacion = super().get_object()
        if self.action in self.ACCIONES_EN_SU_SEDE and cotizacion.sede_id:
            if not sede_ids_para_filtro(self.request.user, cotizacion.sede_id):
                raise PermissionDenied("Esta cotización es de otra sede.")
        # Quien solo ve su actividad comercial no cambia (M5-29) ni abre la de otro:
        # la ve en el listado del paciente, pero no entra (decisión del 15/10/2026).
        # Las sesiones del paquete siguen abiertas para agendar.
        if (
            self.action in self.ACCIONES_EN_SU_SEDE | self.ACCIONES_DE_LECTURA
            and cotizacion.profesional_id != self.request.user.id
            and ve_solo_su_actividad_comercial(self.request.user, self.request)
        ):
            if self.action in self.ACCIONES_DE_LECTURA:
                raise PermissionDenied(
                    "Esta cotización es de otro profesional: la ves en el listado del paciente, pero no puedes abrirla."
                )
            raise PermissionDenied("Esta cotización es de otro profesional: solo puedes cambiar las tuyas.")
        return cotizacion

    def _filtrar_por_fecha(self, queryset):
        def parse(valor):
            try:
                return date.fromisoformat(valor)
            except (TypeError, ValueError):
                raise ValidationError(
                    {"error": "Rango de fechas invalido.", "code": "FECHA_INVALIDA"}
                )

        fecha_desde = self.request.query_params.get("fecha_desde")
        fecha_hasta = self.request.query_params.get("fecha_hasta")
        if fecha_desde:
            queryset = queryset.filter(created_at__date__gte=parse(fecha_desde))
        if fecha_hasta:
            queryset = queryset.filter(created_at__date__lte=parse(fecha_hasta))
        return queryset

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        cotizacion = self.get_object()
        # Solo se muestra el compromiso que ya exista. Abrir el detalle no lo
        # genera: una venta aceptada antes de activar el compromiso de pago no
        # queda "Pendiente de firma" (decisión del usuario, M5-13). Las nuevas
        # lo generan al aceptarse (cambiar_estado).
        compromiso = self._compromiso_pago_existente(cotizacion)
        response.data["compromiso_pago"] = self._serializar_compromiso_pago(compromiso)
        response.data["requisitos_aceptacion"] = self._requisitos_aceptacion(cotizacion)
        return response

    def _requisitos_aceptacion(self, cotizacion):
        """Qué documento pedirá aceptar el borrador (para avisarlo antes)."""
        from apps.consentimientos.services import requisitos_aceptacion

        return requisitos_aceptacion(cotizacion, self._actor())

    def _compromiso_pago_existente(self, cotizacion):
        """Compromiso de pago vigente de la cotizacion (consentimiento sin plantilla)."""
        from apps.consentimientos.models import Consentimiento

        from apps.consentimientos.services import es_acta_acuerdo_pago

        candidatos = (
            Consentimiento.objects.filter(cotizacion=cotizacion, plantilla__isnull=True)
            .exclude(estado=Consentimiento.Estado.REVOCADO)
            .order_by("-created_at")
        )
        # El acta de un acuerdo de pago también es un consentimiento sin plantilla:
        # la tarjeta del compromiso mostraba el acta (CT-07).
        return next((c for c in candidatos if not es_acta_acuerdo_pago(c)), None)

    def perform_destroy(self, instance):
        # Solo borrador o descartada: no generan cartera, cuotas ni citas (eso nace al aceptar).
        # Borrado lógico; los documentos pendientes de firma se revocan para que no sigan en
        # las listas de pendientes ni se puedan firmar después.
        from apps.consentimientos.models import Consentimiento

        if instance.estado not in {Cotizacion.Estado.BORRADOR, Cotizacion.Estado.DESCARTADA}:
            raise ValidationError(
                {
                    "error": "Solo se pueden eliminar cotizaciones en borrador o descartadas.",
                    "code": "COTIZACION_NO_ELIMINABLE",
                }
            )
        instance.consentimientos.filter(estado=Consentimiento.Estado.PENDIENTE).update(
            estado=Consentimiento.Estado.REVOCADO, updated_at=timezone.now(),
        )
        instance.activo = False
        instance.save(update_fields=["activo", "updated_at"])
        autorizaciones.cancelar_pendientes(instance, "La cotización se eliminó.")
        registrar_accion(
            self.request, "cotizacion.eliminar", instance,
            {"estado": instance.estado, "paciente": str(instance.paciente)},
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            return Response(normalize_error_response(exc.detail), status=status.HTTP_400_BAD_REQUEST)
        self.perform_create(serializer)
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

    @staticmethod
    def _bloquear(cotizacion):
        """Bloquea la fila y toma el estado actual (CT-14).

        Aceptar, descartar y editar a la vez decidían sobre un estado leído antes:
        se podía editar una venta recién aceptada o descartar una aceptada. Una
        cotización eliminada no cambia de estado (por API se podía aceptar con
        ``?activo=false``). Se llama dentro de una transacción.
        """
        fila = Cotizacion.objects.select_for_update().filter(pk=cotizacion.pk).values("estado", "activo").first()
        if fila is None or not fila["activo"]:
            raise ValidationError({"error": "Esta cotización fue eliminada.", "code": "COTIZACION_ELIMINADA"})
        cotizacion.estado = fila["estado"]

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        import logging
        logger = logging.getLogger(__name__)
        logger.debug("[PATCH cotizacion] payload: %s", request.data)

        instance = self.get_object()
        self._bloquear(instance)
        if instance.estado != Cotizacion.Estado.BORRADOR:
            raise ValidationError({"error": "Solo se pueden editar cotizaciones en borrador.", "code": "COTIZACION_NO_EDITABLE"})
        serializer = self.get_serializer(instance, data=request.data, partial=True)
        try:
            serializer.is_valid(raise_exception=True)
        except ValidationError as exc:
            logger.debug("[PATCH cotizacion] validation errors: %s", exc.detail)
            return Response(normalize_error_response(exc.detail), status=status.HTTP_400_BAD_REQUEST)
        self.perform_update(serializer)
        # El compromiso pendiente ya generado copia los servicios y la forma de
        # pago: si la cotizacion cambio, hay que re-emitirlo para no firmar montos viejos.
        compromiso = self._refrescar_compromiso_pendiente(instance)
        # El front reemplaza el detalle con esta respuesta: lleva lo mismo que el detalle.
        data = dict(serializer.data)
        data["compromiso_pago"] = self._serializar_compromiso_pago(
            compromiso if compromiso is not None else self._compromiso_pago_existente(instance)
        )
        data["requisitos_aceptacion"] = self._requisitos_aceptacion(instance)
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="cambiar_estado")
    @transaction.atomic
    def cambiar_estado(self, request, pk=None):
        cotizacion = self.get_object()
        self._bloquear(cotizacion)
        serializer = CambiarEstadoCotizacionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        nuevo_estado = serializer.validated_data["estado"]
        permitidos = set(TRANSICIONES_COTIZACION.get(cotizacion.estado, set()))
        if nuevo_estado not in permitidos:
            detalle = (
                "Una cotización aceptada no se puede devolver a borrador."
                if cotizacion.estado == Cotizacion.Estado.ACEPTADA
                and nuevo_estado == Cotizacion.Estado.BORRADOR
                else "Transicion de estado invalida."
            )
            raise ValidationError({"error": detalle, "code": "INVALID_TRANSITION"})

        if nuevo_estado == Cotizacion.Estado.ACEPTADA:
            from apps.consentimientos.models import Consentimiento
            from apps.cotizaciones.services import aceptar_cotizacion, validar_plan_de_pagos

            if cotizacion.esta_vencida and not serializer.validated_data["confirmar_vencida"]:
                raise ValidationError(
                    {
                        "error": (
                            f"Esta cotización venció el {cotizacion.fecha_vencimiento:%d/%m/%Y}. "
                            "Confirma si la aceptas igual o renuévala."
                        ),
                        "code": "COTIZACION_VENCIDA",
                        "fecha_vencimiento": cotizacion.fecha_vencimiento.isoformat(),
                    }
                )
            autorizaciones.validar_sin_precio_por_autorizar(cotizacion, "aceptar")
            validar_plan_de_pagos(cotizacion)
            compromiso_pago = self._generar_compromiso_pago_si_aplica(cotizacion)
            requiere_firma = (
                compromiso_pago is not None
                and compromiso_pago.estado != Consentimiento.Estado.FIRMADO
            )
            if requiere_firma:
                # La cotizacion NO pasa a aceptada hasta que el cliente firme el
                # compromiso de pago. Al recibirse la firma (webhook de Documenso
                # o confirmacion manual) la transicion ocurre automaticamente.
                payload = self.get_serializer(cotizacion).data
                payload["compromiso_pago"] = self._serializar_compromiso_pago(compromiso_pago)
                payload["requiere_firma_compromiso"] = True
                payload["requisitos_aceptacion"] = self._requisitos_aceptacion(cotizacion)
                return Response(payload, status=status.HTTP_200_OK)

            consentimientos_pendientes = aceptar_cotizacion(cotizacion, actor=request.user)
            payload = self.get_serializer(cotizacion).data
            payload["consentimientos_pendientes"] = consentimientos_pendientes
            payload["compromiso_pago"] = self._serializar_compromiso_pago(compromiso_pago)
            payload["requiere_firma_compromiso"] = False
            return Response(payload, status=status.HTTP_200_OK)

        if nuevo_estado == Cotizacion.Estado.DESCARTADA:
            from apps.cotizaciones.services import descartar_cotizacion

            descartar_cotizacion(
                cotizacion,
                motivo=serializer.validated_data.get("motivo_descarte", ""),
                nota=serializer.validated_data.get("nota_descarte", ""),
            )
            if serializer.validated_data["cerrar_oportunidad"]:
                from apps.seguimiento.services import cerrar_por_descarte

                cerrar_por_descarte(cotizacion, usuario=request.user)
        else:
            cotizacion.estado = nuevo_estado
            cotizacion.save(update_fields=["estado", "updated_at"])
        return Response(self.get_serializer(cotizacion).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="renovar")
    def renovar(self, request, pk=None):
        """Reinicia la vigencia de una cotización abierta (p. ej. una vencida que el paciente retoma)."""
        from apps.cotizaciones.services import renovar_cotizacion

        cotizacion = self.get_object()
        renovar_cotizacion(cotizacion)
        # El compromiso pendiente cita la fecha de vigencia: se rehace con la nueva.
        self._refrescar_compromiso_pendiente(cotizacion)
        registrar_accion(request, "cotizacion.renovar", cotizacion, {"vigente_desde": cotizacion.vigente_desde.isoformat()})
        return Response(self.get_serializer(cotizacion).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="terminacion")
    def terminacion(self, request, pk=None):
        """Vista previa de terminar la venta: sesiones, citas sin cerrar, saldo."""
        from apps.cotizaciones.terminacion import vista_previa

        cotizacion = self.get_object()
        if cotizacion.estado != Cotizacion.Estado.ACEPTADA:
            raise ValidationError({"error": "Solo se termina una venta (cotización aceptada).", "code": "VENTA_NO_ACEPTADA"})
        return Response(vista_previa(cotizacion), status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="terminar")
    def terminar(self, request, pk=None):
        """El paciente deja la venta a medias: no se agendan más sesiones y se
        perdona el saldo o se deja un cobro (docs/plan-terminacion-ventas.md)."""
        from apps.cotizaciones.terminacion import TerminarVentaSerializer, terminar

        cotizacion = self.get_object()
        entrada = TerminarVentaSerializer(data=request.data)
        entrada.is_valid(raise_exception=True)
        resumen = terminar(cotizacion, entrada.validated_data, usuario=request.user, request=request)
        cotizacion = self.get_queryset().get(pk=cotizacion.pk)
        return Response({**self.get_serializer(cotizacion).data, "terminacion": resumen}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="reanudar")
    def reanudar(self, request, pk=None):
        """Deshace la terminación si no se perdonó nada."""
        from apps.cotizaciones.terminacion import reanudar

        cotizacion = self.get_object()
        reanudar(cotizacion, usuario=request.user, request=request)
        cotizacion = self.get_queryset().get(pk=cotizacion.pk)
        return Response(self.get_serializer(cotizacion).data, status=status.HTTP_200_OK)

    def _refrescar_compromiso_pendiente(self, cotizacion, compromiso=None):
        """Re-renderiza el compromiso pendiente de una cotizacion en borrador.

        Si el contenido cambio (servicios, valores o forma de pago) actualiza el
        snapshot y descarta el envelope de Documenso ya creado, que tenia el PDF
        anterior. No toca documentos firmados ni el acta de un acuerdo de pago.
        """
        from apps.consentimientos.models import Consentimiento
        from apps.consentimientos.services import (
            descartar_sobre_reemplazado,
            es_acta_acuerdo_pago,
            renderizar_aceptacion_estandar,
        )

        if cotizacion.estado != Cotizacion.Estado.BORRADOR:
            return compromiso
        compromiso = compromiso or self._compromiso_pago_existente(cotizacion)
        if (
            compromiso is None
            or compromiso.estado != Consentimiento.Estado.PENDIENTE
            or es_acta_acuerdo_pago(compromiso)
        ):
            return compromiso

        snapshot, alcance = renderizar_aceptacion_estandar(
            cotizacion,
            fecha_generacion=timezone.localtime(compromiso.created_at).date(),
            actor=self._actor(),
            # Si la clínica apagó los requisitos, el pendiente no cambia de secciones.
            alcance_actual=compromiso.alcance_aceptacion,
        )
        hash_contenido = hashlib.sha256(snapshot.encode("utf-8")).hexdigest()
        if hash_contenido == compromiso.hash_contenido:
            return compromiso

        sobre_anterior = compromiso.documenso_documento_id
        compromiso.alcance_aceptacion = alcance
        compromiso.contenido_snapshot = snapshot
        compromiso.hash_contenido = hash_contenido
        compromiso.documenso_documento_id = ""
        compromiso.documenso_signing_token = ""
        compromiso.link_enviado_en = None
        compromiso.link_enviado_a = ""
        compromiso.token_expira = timezone.now() + timedelta(hours=48)
        if sobre_anterior:
            # Se recuerda para detectar si el paciente firma el link viejo.
            compromiso.documenso_sobre_reemplazado_id = sobre_anterior
        compromiso.save()
        if sobre_anterior:
            transaction.on_commit(lambda: descartar_sobre_reemplazado(sobre_anterior, consentimiento_id=compromiso.id))
        return compromiso

    def _actor(self):
        """Usuario de la petición, o None si se llama fuera de una (tareas, pruebas)."""
        request = getattr(self, "request", None)
        return getattr(request, "user", None) if request is not None else None

    def _serializar_compromiso_pago(self, compromiso_pago):
        if not compromiso_pago:
            return None
        from apps.consentimientos.serializers import ConsentimientoSerializer

        return ConsentimientoSerializer(compromiso_pago).data

    def _generar_compromiso_pago_si_aplica(self, cotizacion):
        """
        Si la clinica exige el documento de aceptacion (compromiso de pago,
        ``ConfiguracionCartera.requiere_consentimiento_promocional``, y/o
        condiciones de compra promocional, ``exige_condiciones_compra_promocional``),
        genera el documento estandar en estado pendiente de firma. El texto es
        fijo y no configurable — la clinica solo activa o desactiva cada parte.
        """
        from apps.consentimientos.models import Consentimiento
        from apps.consentimientos.services import (
            alcance_aceptacion_configurado,
            generar_consentimiento,
            incluye_compra_promocional,
            vendedor_sin_firma,
        )

        # Datos previos (asistente de puesta en marcha): no se genera un
        # compromiso de pago pendiente de firma — es histórico / firmado en papel.
        if getattr(cotizacion, "es_migracion", False):
            return None
        # Solo obsequios (total 0): no hay nada que comprometerse a pagar.
        if Decimal(cotizacion.total) <= 0:
            return None

        alcance = alcance_aceptacion_configurado(cotizacion)
        if alcance is None:
            # La clínica dejó de exigir el documento: uno que quedó pendiente ya no
            # tiene uso (la venta se acepta sin él) y no debe quedar "Pendiente".
            pendiente = self._compromiso_pago_existente(cotizacion)
            if pendiente is not None and pendiente.estado == Consentimiento.Estado.PENDIENTE:
                pendiente.estado = Consentimiento.Estado.REVOCADO
                pendiente.revocado_en = timezone.now()
                pendiente.motivo_revocacion = "La clínica dejó de exigir este documento para aceptar cotizaciones."
                pendiente.save(update_fields=["estado", "revocado_en", "motivo_revocacion", "updated_at"])
            return None

        actor = self._actor()
        existente = self._compromiso_pago_existente(cotizacion)
        if existente and existente.estado == Consentimiento.Estado.FIRMADO and cotizacion.estado == Cotizacion.Estado.BORRADOR:
            # Lo firmado tiene que ser lo que se vende: si la cotización cambió
            # después de la firma (precio, ítems o plan), esa firma no vale y se pide
            # otra. Antes se aceptaba la venta con un documento por otro valor (CT-01).
            from apps.consentimientos.services import renderizar_compromiso_pago_estandar

            snapshot = renderizar_compromiso_pago_estandar(
                cotizacion, fecha_generacion=timezone.localtime(existente.created_at).date(), actor=actor,
            )
            if hashlib.sha256(snapshot.encode("utf-8")).hexdigest() != existente.hash_contenido:
                existente.estado = Consentimiento.Estado.REVOCADO
                existente.revocado_en = timezone.now()
                existente.motivo_revocacion = "La cotización cambió después de la firma: se generó un compromiso nuevo."
                existente.save(update_fields=["estado", "revocado_en", "motivo_revocacion", "updated_at"])
                existente = None

        if incluye_compra_promocional(alcance) and (
            existente is None or existente.estado == Consentimiento.Estado.PENDIENTE
        ):
            # Las condiciones de compra promocional las firma quien cotizó, con la
            # firma guardada en su perfil. Sin ella no se genera el documento (y se
            # deshace lo anterior: cambiar_estado es atómico).
            sin_firma = vendedor_sin_firma(cotizacion, actor)
            if sin_firma is not None:
                es_el_mismo = actor is not None and sin_firma.pk == actor.pk
                raise ValidationError({
                    "error": (
                        "Para generar las condiciones de compra promocional necesitas tu firma guardada."
                        if es_el_mismo
                        else f"{sin_firma.nombre_completo} hizo esta cotización y no tiene su firma guardada. "
                        "Pídele que la cargue en su perfil para poder generar las condiciones de compra promocional."
                    ),
                    # REQUERIDA: quien acepta es el vendedor y puede dibujarla ya.
                    # DE_OTRO: el vendedor es otra persona y debe cargarla ella.
                    "code": "FIRMA_VENDEDOR_REQUERIDA" if es_el_mismo else "FIRMA_VENDEDOR_DE_OTRO",
                    "vendedor_nombre": sin_firma.nombre_completo,
                })

        if existente:
            return self._refrescar_compromiso_pendiente(cotizacion, existente)

        try:
            return generar_consentimiento(cotizacion=cotizacion, plantilla=None, actor=actor)
        except Exception as exc:
            logger.exception(
                "[cambiar_estado] fallo al generar compromiso de pago | cotizacion_id=%s", cotizacion.id,
            )
            # La clínica exige el compromiso: sin él no se acepta la venta. Antes se
            # aceptaba igual y solo quedaba un log (CT-08).
            raise ServicioNoDisponible(
                {"error": "No se pudo generar el compromiso de pago. Intenta de nuevo en un momento.",
                 "code": "COMPROMISO_PAGO_NO_GENERADO"}
            ) from exc

    @action(detail=True, methods=["get"], url_path="consentimientos_pendientes")
    def consentimientos_pendientes(self, request, pk=None):
        from apps.protocolos.services import consentimientos_pendientes_cotizacion

        cotizacion = self.get_object()
        return Response(consentimientos_pendientes_cotizacion(cotizacion), status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="consentimientos")
    def consentimientos(self, request, pk=None):
        """Consentimientos que exige la cotizacion, firmados y pendientes, con el PDF de los firmados."""
        from apps.protocolos.services import consentimientos_requeridos_cotizacion

        cotizacion = self.get_object()
        return Response(
            consentimientos_requeridos_cotizacion(cotizacion, incluir_archivos=True), status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get", "post"], url_path="firma_profesional")
    def firma_profesional(self, request, pk=None):
        """Consentimientos de la venta que el paciente ya firmó y esperan la firma del profesional.

        A diferencia de la cita, aquí firma cualquier profesional de la clínica (con su firma
        y TP del perfil), y solo con la venta aprobada. GET: documentos y si el usuario puede
        firmar. POST: los firma todos.
        """
        from apps.core.logging import get_client_ip
        from apps.core.storage import get_public_url
        from apps.historia_clinica.firma_profesional import (
            MOTIVO_SIN_FIRMA,
            FirmaNoDisponibleError,
            consentimientos_pendientes_firma_profesional_cotizacion,
            firmar_pendientes,
            motivo_no_puede_firmar_cotizacion,
            serializar_pendiente,
        )

        cotizacion = self.get_object()
        user = request.user
        pendientes = consentimientos_pendientes_firma_profesional_cotizacion(cotizacion)
        motivo = motivo_no_puede_firmar_cotizacion(user, cotizacion, pendientes)

        if request.method == "GET":
            return Response(
                {
                    "documentos": [serializar_pendiente(c) for c in pendientes],
                    "puede_firmar": motivo is None,
                    "motivo": motivo,
                    "profesional": {
                        "nombre": user.nombre_completo,
                        "registro_profesional": user.registro_profesional,
                        "firma_url": get_public_url(user.firma_digital.name) if user.firma_digital else None,
                    },
                },
                status=status.HTTP_200_OK,
            )

        if motivo is not None:
            return Response(motivo, status=status.HTTP_400_BAD_REQUEST)

        user_agent = request.META.get("HTTP_USER_AGENT", "")
        try:
            resultados = firmar_pendientes(
                pendientes, user, ip=get_client_ip(request), user_agent=user_agent,
                contexto=f"cotizacion_id={cotizacion.id}",
            )
        except FirmaNoDisponibleError as exc:
            return Response({"code": MOTIVO_SIN_FIRMA, "error": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        for resultado in resultados:
            registrar_accion(
                request,
                "consentimiento.firma_profesional" if resultado["ok"] else "consentimiento.firma_profesional_fallida",
                cotizacion,
                {
                    "consentimiento_id": resultado["id"],
                    "documento": resultado["nombre"],
                    "user_agent": user_agent,
                    **({"error": resultado["error"]} if not resultado["ok"] else {}),
                },
            )

        fallidos = [r for r in resultados if not r["ok"]]
        cuerpo = {"resultados": resultados}
        if fallidos:
            cuerpo.update(
                error="No se pudo firmar: " + ", ".join(r["nombre"] for r in fallidos) + ". Intenta de nuevo.",
                code="FIRMA_PROFESIONAL_FALLIDA",
            )
            return Response(cuerpo, status=status.HTTP_502_BAD_GATEWAY)
        return Response(cuerpo, status=status.HTTP_200_OK)

    @action(
        detail=True, methods=["get"],
        url_path=r"firma_profesional/documento/(?P<consentimiento_id>[0-9a-f-]+)",
    )
    def firma_profesional_documento(self, request, pk=None, consentimiento_id=None):
        """PDF de un consentimiento de la venta pendiente del profesional, para leerlo antes de firmar."""
        from apps.historia_clinica.firma_profesional import (
            consentimientos_pendientes_firma_profesional_cotizacion,
            pdf_para_firma_profesional,
        )

        cotizacion = self.get_object()
        consentimiento = next(
            (
                c for c in consentimientos_pendientes_firma_profesional_cotizacion(cotizacion)
                if str(c.id) == consentimiento_id
            ),
            None,
        )
        if consentimiento is None:
            return Response({"error": "Documento no encontrado."}, status=status.HTTP_404_NOT_FOUND)

        pdf_bytes = pdf_para_firma_profesional(consentimiento)
        if not pdf_bytes:
            return Response({"error": "No se pudo obtener el documento."}, status=status.HTTP_502_BAD_GATEWAY)

        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="consentimiento-{consentimiento.id}.pdf"'
        return response

    @action(detail=True, methods=["post"], url_path="nota_clinica")
    def nota_clinica(self, request, pk=None):
        """
        Mini-atención (motivo de consulta, seguimiento y fotos) generada desde
        la cotización, sin depender de una cita agendada. Acepta
        `cotizaciones.gestionar` o `historia.notas.crear`: quien puede cotizar
        deja estos datos aunque su rol no tenga permisos clínicos, y quien
        atiende pacientes aunque no cotice — devuelve la nota existente si ya se creó.
        """
        from apps.historia_clinica.models import HistoriaClinica, NotaClinica
        from apps.historia_clinica.serializers import NotaClinicaSerializer

        from apps.historia_clinica.views import asignar_tipo_si_falta

        cotizacion = self.get_object()
        nota = NotaClinica.objects.filter(cotizacion=cotizacion).first()
        if nota is None:
            historia = HistoriaClinica.del_paciente(cotizacion.paciente)
            nota = NotaClinica.objects.create(historia=historia, cotizacion=cotizacion)
        # El tipo de valoración de la clínica (docs/plan-tipos-de-historia.md).
        asignar_tipo_si_falta(nota)
        serializer = NotaClinicaSerializer(nota, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "patch"], url_path="antecedentes")
    def antecedentes(self, request, pk=None):
        """Antecedentes del paciente desde la valoración de la cotización: quien
        cotiza los llena aunque su rol no tenga los permisos de antecedentes, igual
        que la nota de la valoración. Mismo formato que /pacientes/{id}/antecedentes/."""
        from apps.pacientes.models import AntecedentePaciente
        from apps.pacientes.serializers import AntecedentePacienteSerializer

        paciente = self.get_object().paciente
        instance = AntecedentePaciente.objects.filter(paciente=paciente).first()
        if request.method == "GET":
            if instance is None:
                return Response({"error": "Sin antecedentes registrados", "code": "NOT_FOUND"}, status=status.HTTP_404_NOT_FOUND)
            return Response(AntecedentePacienteSerializer(instance).data, status=status.HTTP_200_OK)
        serializer = AntecedentePacienteSerializer(instance, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        antecedentes = serializer.save(paciente=paciente) if instance is None else serializer.save()
        registrar_accion(request, "paciente.antecedentes.editar", paciente, {"cotizacion_id": str(pk)})
        return Response(AntecedentePacienteSerializer(antecedentes).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="pdf")
    def pdf(self, request, pk=None):
        cotizacion = self.get_object()
        autorizaciones.validar_sin_precio_por_autorizar(cotizacion, "descargar el PDF")
        pdf_bytes = render_cotizacion_pdf(cotizacion)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="cotizacion-{cotizacion.id}.pdf"'
        return response

    @action(detail=True, methods=["get"], url_path="consolidado_asistencia")
    def consolidado_asistencia(self, request, pk=None):
        cotizacion = self.get_object()
        pdf_bytes = render_consolidado_asistencia_pdf(cotizacion)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="consolidado-asistencia-{cotizacion.id}.pdf"'
        return response

    @staticmethod
    def _disponibilidad_de(cotizacion):
        """Días, franjas y nota de la valoración de la venta, o None si no se llenó."""
        from apps.historia_clinica.models import NotaClinica

        valor = (
            NotaClinica.objects.filter(cotizacion=cotizacion)
            .values_list("disponibilidad", flat=True)
            .first()
        )
        if not valor or not (valor.get("dias") or valor.get("franjas") or (valor.get("nota") or "").strip()):
            return None
        return valor

    @staticmethod
    def _validar_enviable(cotizacion):
        """Solo se envía una propuesta abierta y vigente (M5-17).

        Enviar mueve el seguimiento a "Cotizado": una descartada lo reactivaba. Una
        aceptada ya es venta (no hay propuesta que enviar) y una vencida se renueva
        antes, para que el paciente no reciba una fecha de vigencia que ya pasó.
        """
        if cotizacion.estado != Cotizacion.Estado.BORRADOR:
            raise ValidationError({
                "error": "Solo se pueden enviar cotizaciones en borrador.",
                "code": "COTIZACION_NO_ENVIABLE",
            })
        if cotizacion.esta_vencida:
            raise ValidationError({
                "error": (
                    f"Esta cotización venció el {cotizacion.fecha_vencimiento:%d/%m/%Y}. "
                    "Renueva su vigencia antes de enviarla."
                ),
                "code": "COTIZACION_VENCIDA",
            })
        autorizaciones.validar_sin_precio_por_autorizar(cotizacion, "enviar")

    @action(detail=True, methods=["get"], url_path="autorizacion_precio")
    def autorizacion_precio(self, request, pk=None):
        """Estado de la autorización de precios: lo consulta el formulario cada ~10 s."""
        cotizacion = self.get_object()
        solicitud = autorizaciones.ultima_solicitud(cotizacion)
        return Response({
            "precio_por_autorizar": cotizacion.precio_por_autorizar,
            "solicitud": (
                SolicitudAutorizacionPrecioSerializer(solicitud, context=self.get_serializer_context()).data
                if solicitud else None
            ),
        })

    @action(detail=True, methods=["post"], url_path="enviar_whatsapp")
    def enviar_whatsapp(self, request, pk=None):
        cotizacion = self.get_object()
        self._validar_enviable(cotizacion)
        if not (cotizacion.paciente.telefono or "").strip():
            return Response(
                {
                    "error": "El paciente no tiene teléfono registrado. Agrégalo en su ficha para enviarle la cotización.",
                    "code": "PACIENTE_SIN_TELEFONO",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            ruta = resolver_ruta_whatsapp(
                cotizacion.clinica, cotizacion.sede,
                tipo=EnvioWhatsApp.Tipo.ENVIO_COTIZACION, paciente=cotizacion.paciente,
                usar_numero_cliniq=pidio_numero_cliniq(request),
            )
        except WhatsAppNoDisponibleError as exc:
            return Response(
                {"error": str(exc), "code": exc.code},
                status=status.HTTP_403_FORBIDDEN,
            )
        pdf_bytes = render_cotizacion_pdf(cotizacion)
        try:
            enviar_whatsapp(
                ruta=ruta,
                tipo=EnvioWhatsApp.Tipo.ENVIO_COTIZACION,
                paciente=cotizacion.paciente,
                pdf_bytes=pdf_bytes,
                nombre_archivo_pdf=f"cotizacion-{cotizacion.id}.pdf",
                metadata={
                    "cotizacion_id": str(cotizacion.id),
                    "profesional_nombre": cotizacion.profesional.nombre_completo if cotizacion.profesional else "",
                    "estado": cotizacion.estado,
                    "fecha_vencimiento": cotizacion.fecha_vencimiento.isoformat(),
                    "total": str(cotizacion.total),
                },
            )
        except WhatsAppNoDisponibleError as exc:
            # NUMERO_PROPIO_NO_DISPONIBLE: el numero de la clinica fallo; el usuario confirma si usa el de CliniQ.
            return Response({"error": str(exc), "code": exc.code}, status=status.HTTP_403_FORBIDDEN)
        except ValueError:
            return Response(
                {"error": "El envío por WhatsApp no está configurado. Avísale al soporte de CliniQ.", "code": "WEBHOOK_NOT_CONFIGURED"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except requests.RequestException:
            return Response(
                {"error": "No se pudo conectar con el servicio de WhatsApp. Intenta de nuevo en unos minutos.", "code": "WEBHOOK_ERROR"},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        envio = CotizacionEnvio.objects.create(
            cotizacion=cotizacion,
            canal=CotizacionEnvio.Canal.WHATSAPP,
            destinatario=cotizacion.paciente.telefono or "",
            enviado_por=request.user,
            notas="",
        )
        return Response({"enviado": True, "envio_id": str(envio.id)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="enviar_email")
    def enviar_email_action(self, request, pk=None):
        cotizacion = self.get_object()
        self._validar_enviable(cotizacion)
        serializer = EnviarCotizacionEmailSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        config = email_provider_config()
        if not config.get("configured"):
            return Response(
                {"error": "El envio de email no esta configurado.", "code": "EMAIL_NO_CONFIGURADO"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        destinatario = serializer.validated_data.get("destinatario") or cotizacion.paciente.email
        if not destinatario:
            return Response(
                {"error": "La cotizacion no tiene un email destinatario disponible.", "code": "EMAIL_DESTINATARIO_REQUERIDO"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pdf_bytes = render_cotizacion_pdf(cotizacion)
        asunto = f"Cotizacion {str(cotizacion.id)[:8].upper()} - {cotizacion.clinica.nombre}"
        cuerpo = serializer.validated_data.get("notas") or (
            f"Adjuntamos la cotizacion de {cotizacion.clinica.nombre} para {cotizacion.paciente.nombre_completo}."
        )
        try:
            enviar_email(
                to=[destinatario],
                subject=asunto,
                body=cuerpo,
                attachments=[(f"cotizacion-{cotizacion.id}.pdf", pdf_bytes, "application/pdf")],
            )
        except Exception as exc:
            return Response(
                {"error": "No fue posible enviar el email.", "code": "EMAIL_SEND_FAILED"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        envio = CotizacionEnvio.objects.create(
            cotizacion=cotizacion,
            canal=CotizacionEnvio.Canal.EMAIL,
            destinatario=destinatario,
            enviado_por=request.user,
            notas=serializer.validated_data.get("notas", ""),
        )
        return Response({"enviado": True, "envio_id": str(envio.id)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="registrar_envio")
    def registrar_envio(self, request, pk=None):
        cotizacion = self.get_object()
        self._validar_enviable(cotizacion)
        serializer = RegistrarEnvioCotizacionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        envio = CotizacionEnvio.objects.create(
            cotizacion=cotizacion,
            canal=serializer.validated_data["canal"],
            destinatario="",
            enviado_por=request.user,
            notas=serializer.validated_data.get("notas", ""),
        )
        return Response(CotizacionEnvioSerializer(envio, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="envios")
    def envios(self, request, pk=None):
        cotizacion = self.get_object()
        serializer = CotizacionEnvioSerializer(
            cotizacion.envios.select_related("enviado_por").all(), many=True, context={"request": request},
        )
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="sesiones")
    def sesiones(self, request, pk=None):
        from apps.clinicas.duraciones import duracion_de_bloque
        from apps.clinicas.models import TipoSesion

        cotizacion = self.get_object()
        items = cotizacion.items.prefetch_related(
            Prefetch(
                "citas",
                queryset=Cita.objects.exclude(estado=Cita.Estado.CANCELADA)
                .select_related("profesional", "sede")
                .order_by("fecha_inicio"),
            ),
            Prefetch(
                "tratamiento__tipos_sesion",
                queryset=TipoSesion.objects.filter(es_compromiso=True, activo=True)
                .prefetch_related("procedimientos__procedimiento").order_by("orden"),
                to_attr="tipos_sesion_compromiso",
            ),
        ).filter(activo=True)
        payload = {
            "cotizacion_id": str(cotizacion.id),
            "paciente_nombre": cotizacion.paciente.nombre_completo,
            # Venta terminada: lo que quedaba ya no se agenda (Nueva cita no la ofrece).
            "terminada": cotizacion.terminada_en is not None,
            # Lo que el paciente dijo en la valoración: se muestra al agendar.
            "disponibilidad": self._disponibilidad_de(cotizacion),
            "items": [],
        }
        # Ritmo de cada paquete (cuándo debería ser la siguiente sesión).
        from apps.seguimiento import ritmo
        from apps.seguimiento.models import ConfigSeguimiento

        config = ConfigSeguimiento.de(cotizacion.clinica) if cotizacion.estado == Cotizacion.Estado.ACEPTADA else None
        for item in items:
            # Obsequios informativos, productos y sesiones clonadas no tienen
            # cupo propio: las clonadas suman al ítem tratamiento de origen.
            if not item.tiene_cupo_propio:
                continue
            citas = [
                {
                    "cita_id": str(cita.id),
                    "fecha_inicio": cita.fecha_inicio,
                    "estado": cita.estado,
                    "profesional_nombre": cita.profesional.nombre_completo,
                    "sede_nombre": cita.sede.nombre,
                }
                for cita in item.citas.all()
            ]

            sesiones_obsequio = 0
            if item.tipo == "tratamiento" and item.tratamiento_id:
                tipos_sesion = item.tratamiento.tipos_sesion_compromiso
                sesiones_obsequio = item.sesiones_obsequio_extra()
                # Mismo total que usa la agenda. Una vez aceptada la cotización sale de lo que se
                # vendió, no del catálogo vigente: editar el tratamiento no cambia lo ya vendido.
                num_citas = item.num_sesiones_efectivas()
                duracion_min = max((duracion_de_bloque(ts) for ts in tipos_sesion), default=0)
                sesiones_detalle = item.bloques_vendidos()
                if sesiones_detalle is None:
                    sesiones_detalle = [
                        {"nombre": ts.nombre, "cantidad": ts.cantidad, "duracion_min": duracion_de_bloque(ts)}
                        for ts in tipos_sesion
                    ]
            else:
                num_citas = item.num_citas
                duracion_min = 0
                sesiones_detalle = None

            item_data = {
                "item_id": str(item.id),
                "tipo": item.tipo,
                "descripcion": item.descripcion,
                "num_citas": num_citas,
                "duracion_min": duracion_min,
                "periodicidad": item.periodicidad,
                "citas_agendadas": item.citas_no_canceladas(),
                "citas_completadas": (
                    item.citas.filter(estado=Cita.Estado.COMPLETADA).count()
                    + item.sesiones_previas_consumidas
                ),
                "citas_restantes": item.citas_restantes(),
                "sesiones_previas": item.sesiones_previas_consumidas,
                "es_obsequio": item.es_obsequio,
                "sesiones_obsequio": sesiones_obsequio,
                "citas": citas,
            }
            if sesiones_detalle is not None:
                item_data["sesiones_detalle"] = sesiones_detalle
            item_data["ritmo"] = ritmo.serializar(ritmo.calcular(item, config)) if config else None

            payload["items"].append(item_data)
        return Response(payload, status=status.HTTP_200_OK)

    def _item_obsequio(self, cotizacion, item_id):
        try:
            return get_object_or_404(cotizacion.items.filter(activo=True), pk=item_id)
        except (ValueError, DjangoValidationError):
            raise Http404

    @action(detail=True, methods=["post"], url_path=r"items/(?P<item_id>[^/.]+)/entregar_obsequio")
    def entregar_obsequio(self, request, pk=None, item_id=None):
        """Entrega un obsequio de producto: descuenta el stock de la sede indicada."""
        from apps.cotizaciones.services import entregar_obsequio

        cotizacion = self.get_object()
        item = self._item_obsequio(cotizacion, item_id)
        serializer = EntregarObsequioSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        sede = serializer.validated_data["sede"]

        item = entregar_obsequio(item, sede=sede, user=request.user)
        registrar_accion(
            request, "cotizacion.entregar_obsequio", cotizacion,
            {"item_id": str(item.id), "insumo": item.insumo.nombre, "cantidad": str(item.cantidad_insumo), "sede": sede.nombre},
        )
        return Response(ItemCotizacionSerializer(item, context=self.get_serializer_context()).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path=r"items/(?P<item_id>[^/.]+)/revertir_entrega")
    def revertir_entrega_obsequio(self, request, pk=None, item_id=None):
        """Revierte la entrega de un obsequio de producto y devuelve el stock."""
        from apps.cotizaciones.services import revertir_entrega_obsequio

        cotizacion = self.get_object()
        item = self._item_obsequio(cotizacion, item_id)
        item = revertir_entrega_obsequio(item, user=request.user)
        registrar_accion(
            request, "cotizacion.revertir_entrega_obsequio", cotizacion,
            {"item_id": str(item.id), "insumo": item.insumo.nombre, "cantidad": str(item.cantidad_insumo)},
        )
        return Response(ItemCotizacionSerializer(item, context=self.get_serializer_context()).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="historial_sesiones")
    def historial_sesiones(self, request, pk=None):
        """Línea de tiempo de cada sesión (cita) de la cotización: agendada,
        reagendada, confirmada, check-in, atendida, cancelada, no asistió."""
        cotizacion = self.get_object()
        items = list(
            cotizacion.items.filter(activo=True).prefetch_related(
                Prefetch(
                    "citas",
                    queryset=Cita.objects.select_related("profesional", "sede", "created_by", "paciente")
                    .prefetch_related(
                        Prefetch(
                            "registros_confirmacion",
                            queryset=RegistroConfirmacion.objects.select_related("usuario").order_by("created_at"),
                        )
                    )
                    .order_by("fecha_inicio"),
                ),
            )
        )

        cita_ids = [str(cita.id) for item in items for cita in item.citas.all()]
        reagendas = defaultdict(list)
        if cita_ids:
            logs = (
                LogAccion.objects.filter(
                    objeto_tipo="Cita", objeto_id__in=cita_ids, accion="cita.reagendar"
                )
                .select_related("usuario")
                .order_by("created_at")
            )
            for log in logs:
                reagendas[log.objeto_id].append(log)

        sesiones = []
        for item in items:
            for idx, cita in enumerate(item.citas.all(), start=1):
                sesiones.append(
                    {
                        "item_id": str(item.id),
                        "item_descripcion": item.descripcion,
                        "cita_id": str(cita.id),
                        "sesion_numero": idx,
                        "fecha_inicio": cita.fecha_inicio,
                        "estado_actual": cita.estado,
                        "profesional_nombre": cita.profesional.nombre_completo,
                        "sede_nombre": cita.sede.nombre,
                        "eventos": _eventos_cita(cita, reagendas.get(str(cita.id), [])),
                    }
                )
        sesiones.sort(key=lambda s: s["fecha_inicio"])
        return Response(
            {"cotizacion_id": str(cotizacion.id), "sesiones": sesiones},
            status=status.HTTP_200_OK,
        )

    @action(detail=False, methods=["get"], url_path="profesionales")
    def profesionales(self, request):
        """Opciones del filtro por profesional del listado: quienes figuran como
        profesional en las cotizaciones de la clinica (por defecto, quien la creo,
        que no siempre tiene rol profesional)."""
        from apps.users.models import User

        cotizaciones = Cotizacion.objects.filter(activo=True)
        if request.user.rol != "superadmin":
            cotizaciones = cotizaciones.filter(clinica=request.user.clinica)
        cotizaciones = self._acotar_por_sede(cotizaciones)
        usuarios = User.objects.filter(id__in=cotizaciones.values("profesional_id")).order_by("first_name", "last_name")
        return Response([{"id": str(u.id), "nombre": u.nombre_completo} for u in usuarios])

    @action(detail=False, methods=["get"], url_path="precios_campana")
    def precios_campana(self, request):
        """Mapa de precios de campaña vigentes para poblar el formulario de
        cotización antes de guardar.

        El serializer solo calcula ``precio_campana_disponible`` sobre ítems ya
        persistidos (en ``to_representation``), así que al crear/editar en el
        cliente no hay forma de conocer el precio especial hasta guardar. Este
        endpoint devuelve, indexado por id de catálogo, el precio de campaña que
        aplica para la sede indicada (``?sede=<id>``; sin sede solo campañas
        globales). Requiere ``cotizaciones.gestionar`` (vía get_permissions).
        """
        from apps.users.permissions import get_clinica_activa
        from apps.cotizaciones.serializers import campana_items_vigentes

        clinica = get_clinica_activa(request)
        if clinica is None and getattr(request.user, "rol", None) != "superadmin":
            clinica = getattr(request.user, "clinica", None)

        sede = None
        sede_id = request.query_params.get("sede")
        if sede_id and clinica is not None:
            from apps.clinicas.models import Sede

            try:
                sede = Sede.objects.get(pk=sede_id, clinica=clinica)
            except (Sede.DoesNotExist, ValueError, TypeError):
                sede = None

        from apps.clinicas.precios import precio_promocion

        # Precio fijo o % sobre el precio de la sede; si varias promociones aplican
        # gana la más barata, y no se ofrece la que no mejora el precio de la sede.
        tratamientos, procedimientos = {}, {}
        for item in campana_items_vigentes(clinica=clinica, sede=sede).select_related("procedimiento", "tratamiento"):
            precio = precio_promocion(item, sede)
            if precio is None:
                continue
            destino = tratamientos if item.tratamiento_id else procedimientos
            clave = str(item.tratamiento_id or item.procedimiento_id)
            actual = destino.get(clave)
            if actual is None or precio < Decimal(actual["precio_campana"]):
                destino[clave] = {
                    "precio_campana": str(precio),
                    "campana_id": str(item.campana_id),
                    "campana_nombre": item.campana.nombre,
                }

        return Response(
            {"tratamientos": tratamientos, "procedimientos": procedimientos},
            status=status.HTTP_200_OK,
        )


_CHECKIN_LABEL = {"otp_whatsapp": "Check-in por WhatsApp", "foto_presencial": "Check-in con foto"}
_MEDIO_LABEL = dict(RegistroConfirmacion.Medio.choices)


def _nombre_usuario(user, fallback="Sistema"):
    if not user:
        return fallback
    return getattr(user, "nombre_completo", "") or user.get_full_name() or user.email or fallback


def _eventos_cita(cita, reagenda_logs):
    eventos = [
        {
            "tipo": "agendada",
            "fecha": cita.created_at,
            "usuario": _nombre_usuario(cita.created_by),
            "detalle": f"Programada para el {timezone.localtime(cita.fecha_inicio):%d/%m/%Y %H:%M}",
        }
    ]
    for log in reagenda_logs:
        detalle = log.detalle or {}
        try:
            nueva = timezone.localtime(datetime.fromisoformat(detalle["fecha_nueva"]))
            texto = f"Movida al {nueva:%d/%m/%Y %H:%M}"
        except (KeyError, ValueError, TypeError):
            texto = ""
        eventos.append(
            {
                "tipo": "reagendada",
                "fecha": log.created_at,
                "usuario": _nombre_usuario(log.usuario),
                "detalle": texto,
            }
        )
    for reg in cita.registros_confirmacion.all():
        eventos.append(
            {
                "tipo": reg.estado_resultante,
                "fecha": reg.created_at,
                "usuario": reg.usuario_nombre or _nombre_usuario(reg.usuario),
                "detalle": reg.nota or (_MEDIO_LABEL.get(reg.medio, "") if reg.medio else ""),
            }
        )
    if cita.checkin_en:
        eventos.append(
            {
                "tipo": "checkin",
                "fecha": cita.checkin_en,
                "usuario": cita.paciente.nombre_completo,
                "detalle": _CHECKIN_LABEL.get(cita.checkin_metodo, ""),
            }
        )
    if cita.estado == Cita.Estado.COMPLETADA and cita.fecha_fin_real:
        eventos.append(
            {
                "tipo": "atendida",
                "fecha": cita.fecha_fin_real,
                "usuario": cita.profesional.nombre_completo,
                "detalle": "",
            }
        )
    eventos.sort(key=lambda e: e["fecha"])
    return eventos


class AutorizacionPrecioViewSet(ReadOnlyModelViewSet):
    """Bandeja de autorizaciones de precio: quien tiene cotizaciones.cambiar_precio,
    en las sedes que ve, autoriza o rechaza (docs/plan-autorizacion-precios.md)."""

    serializer_class = SolicitudAutorizacionPrecioSerializer
    permission_classes = [RequirePermission(autorizaciones.PERMISO_AUTORIZAR)]
    ESTADOS_FILTRO = {"pendiente", "autorizada", "rechazada", "resueltas"}

    def get_queryset(self):
        Estado = SolicitudAutorizacionPrecio.Estado
        queryset = SolicitudAutorizacionPrecio.objects.select_related(
            "cotizacion__paciente", "cotizacion__sede", "solicitada_por", "resuelta_por",
        ).filter(cotizacion__activo=True, directa=False)
        clinica = get_clinica_activa(self.request)
        queryset = queryset.filter(cotizacion__clinica=clinica) if clinica else queryset.none()
        sede_ids = sede_ids_para_filtro(self.request.user, self.request.query_params.get("sede"))
        if sede_ids is not None:
            queryset = queryset.filter(cotizacion__sede_id__in=sede_ids)
        if self.action == "list":
            estado = self.request.query_params.get("estado") or Estado.PENDIENTE
            if estado not in self.ESTADOS_FILTRO:
                raise ValidationError({"error": "Estado invalido.", "code": "ESTADO_INVALIDO"})
            if estado == "resueltas":
                queryset = queryset.filter(estado__in=[Estado.AUTORIZADA, Estado.RECHAZADA]).order_by("-resuelta_en")
            else:
                queryset = queryset.filter(estado=estado)
                if estado == Estado.PENDIENTE:
                    queryset = queryset.order_by("created_at")
        return queryset

    @action(detail=False, methods=["get"], url_path="contador")
    def contador(self, request):
        pendientes = self.get_queryset().filter(estado=SolicitudAutorizacionPrecio.Estado.PENDIENTE)
        ultima = pendientes.order_by("-created_at").values_list("created_at", flat=True).first()
        return Response({"pendientes": pendientes.count(), "ultima_en": ultima})

    @action(detail=True, methods=["post"], url_path="autorizar")
    def autorizar(self, request, pk=None):
        serializer = DecidirAutorizacionPrecioSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        solicitud = autorizaciones.autorizar(
            self.get_object(), request=request, comentario=serializer.validated_data["comentario"].strip(),
        )
        return Response(self.get_serializer(solicitud).data)

    @action(detail=True, methods=["post"], url_path="rechazar")
    def rechazar(self, request, pk=None):
        serializer = DecidirAutorizacionPrecioSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        comentario = serializer.validated_data["comentario"].strip()
        if not comentario:
            raise ValidationError({
                "comentario": "Cuéntale al asesor por qué no se autoriza.", "code": "COMENTARIO_REQUERIDO",
            })
        solicitud = autorizaciones.rechazar(self.get_object(), request=request, comentario=comentario)
        return Response(self.get_serializer(solicitud).data)
