import base64
import logging
import uuid

import requests
from dateutil.relativedelta import relativedelta
from django.conf import settings
from django.db import transaction
from django.db.models import Count, IntegerField, Value
from django.db.models import Prefetch
from django.db.models import Q
from django.http import HttpResponse
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework import mixins, serializers, status
from rest_framework.decorators import action
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.viewsets import GenericViewSet, ModelViewSet, ReadOnlyModelViewSet
from weasyprint import HTML

from apps.historia_clinica.models import (
    ArchivoResultadoExamen,
    AnotacionZona,
    ConsentimientoInformado,
    ConsumoInsumo,
    FotoClinica,
    HistoriaClinica,
    NotaClinica,
    TipoHistoria,
    OrdenMedica,
    PlantillaOrden,
    ResultadoExamen,
)
from apps.historia_clinica.serializers import (
    AgregarArchivosExamenSerializer,
    AnotacionZonaSerializer,
    ArchivoFotoClinicaSerializer,
    ConsentimientoInformadoSerializer,
    ConsumoInsumoSerializer,
    FotoClinicaSerializer,
    HistoriaClinicaDetalleSerializer,
    HistoriaClinicaResumenSerializer,
    NotaClinicaSerializer,
    NotaClinicaUpdateSerializer,
    OrdenMedicaSerializer,
    GuardarComoPlantillaSerializer,
    PlantillaOrdenSerializer,
    RegistrarConsumoInsumoSerializer,
    ResultadoExamenSerializer,
    TipoHistoriaSerializer,
    generar_url_firmada_storage,
)
from apps.obesidad.models import MedicionAntropometrica
from apps.historia_clinica.services import (
    DocumensoIntegrationError,
    descargar_pdf_documenso_sellado,
    paciente_rechazo_consentimiento_en_documenso,
    verificar_firma_consentimiento_en_documenso,
    eliminar_consumo_insumo,
    guardar_pdf_firmado,
    iniciar_firma_consentimiento,
    marcar_consentimiento_firmado,
    registrar_consumo_insumo,
    requiere_firma_cada_vez,
    url_firma_documenso,
)
from apps.core.logging import registrar_accion
from apps.core.storage import read_public_file
from apps.notificaciones.models import EnvioWhatsApp
from apps.notificaciones.services import (
    NumeroPropioNoDisponibleError,
    WhatsAppNoDisponibleError,
    enviar_whatsapp,
    pidio_numero_cliniq,
    resolver_ruta_whatsapp,
)
from apps.pacientes.serializers import enmascarar_cola
from apps.historia_clinica.autoria import (
    PERM_CARGAR_EXAMENES,
    exigir_documentable,
    exigir_modificable_examen,
    puede_documentar,
)
from apps.historia_clinica import plantillas_historia, tipos_historia
from apps.historia_clinica import zonas as zonas_nota
from apps.users.authorization import atiende_solo_lo_propio, user_has_permission, user_is_tenant_admin
from apps.users.permissions import IsAdmin, RequireAnyPermission, RequirePermission, get_clinica_activa


logger = logging.getLogger(__name__)


def user_can_manage_order_templates(user) -> bool:
    # Gestiona todas las plantillas de la clínica: mismo permiso que el menú de
    # Configuración que las muestra.
    return user_is_tenant_admin(user) or user_has_permission(user, "clinicas.editar")


def user_can_create_order_templates(user) -> bool:
    # Quien emite órdenes puede guardarlas como plantilla (personal o compartida).
    return user_can_manage_order_templates(user) or user_has_permission(user, "historia.notas.crear")


def _imagen_b64(path: str) -> str | None:
    if not path:
        return None
    data = read_public_file(path)
    if not data:
        return None
    return base64.b64encode(data).decode()


def _edad_detallada(fecha_nac, referencia=None) -> str:
    referencia = referencia or timezone.localdate()
    delta = relativedelta(referencia, fecha_nac)
    return f"{delta.years} años {delta.months} meses {delta.days} días"


def build_orden_pdf_context(orden: OrdenMedica) -> dict:
    clinica = orden.historia.clinica
    paciente = orden.historia.paciente
    profesional = orden.profesional
    sede = orden.cita.sede if orden.cita_id else None
    fecha_local = timezone.localtime(orden.created_at)

    dx_nombre = (orden.titulo or "ORDEN MÉDICA").upper()

    sede_info = ""
    if sede:
        sede_info = f"{sede.direccion} | {sede.ciudad}"
    elif clinica.sedes.filter(activo=True).exists():
        primera = clinica.sedes.filter(activo=True).order_by("created_at").first()
        sede_info = f"{primera.direccion} | {primera.ciudad}" if primera else ""

    logo_b64 = _imagen_b64(clinica.logo.name if clinica.logo else "")
    firma_b64 = None
    if profesional and profesional.firma_digital:
        firma_b64 = _imagen_b64(profesional.firma_digital.name)

    tipo_doc_display = dict(paciente.TipoDocumento.choices).get(paciente.tipo_documento, paciente.tipo_documento)
    sexo_display = dict(paciente.Sexo.choices).get(paciente.sexo, paciente.sexo)

    profesional_cc_line = ""
    profesional_tp = ""
    profesional_especialidades = ""
    if profesional:
        profesional_tp = getattr(profesional, "registro_profesional", "") or ""
        try:
            colaborador = profesional.colaborador
            cc = colaborador.numero_documento or ""
            if cc:
                profesional_cc_line = f"CC No. {cc}"
            especialidades = colaborador.especialidades.values_list("nombre", flat=True)
            profesional_especialidades = ", ".join(especialidades)
        except Exception:
            pass

    nombre_consulta = ""
    if orden.cita_id and orden.cita.servicio_nombre:
        nombre_consulta = orden.cita.servicio_nombre

    return {
        "dx_nombre": dx_nombre,
        "clinica_nombre": clinica.nombre,
        "sede_info": sede_info,
        "logo_b64": logo_b64,
        "firma_b64": firma_b64,
        "paciente_nombre_completo": paciente.nombre_completo,
        "paciente_nombres": paciente.nombres,
        "paciente_apellidos": paciente.apellidos,
        "paciente_tipo_doc": tipo_doc_display,
        "paciente_numero_doc": paciente.numero_documento,
        "paciente_fecha_nac": paciente.fecha_nacimiento.strftime("%d/%m/%Y"),
        "paciente_edad": _edad_detallada(paciente.fecha_nacimiento, fecha_local.date()),
        "paciente_sexo": sexo_display,
        "paciente_ciudad": paciente.ciudad,
        "paciente_direccion": paciente.direccion,
        "paciente_telefono": paciente.telefono,
        "fecha_atencion": fecha_local.strftime("%d/%m/%Y %H:%M:%S"),
        "nombre_consulta": nombre_consulta,
        "fecha_prescripcion": fecha_local.strftime("%d/%m/%Y %H:%M"),
        "contenido": orden.contenido,
        "profesional_nombre": profesional.nombre_completo if profesional else "",
        "profesional_cc_line": profesional_cc_line,
        "profesional_tp": profesional_tp,
        "profesional_especialidades": profesional_especialidades,
    }


def render_order_pdf(orden: OrdenMedica) -> bytes:
    context = build_orden_pdf_context(orden)
    html = render_to_string("historia_clinica/pdf_orden_medica.html", context)
    return HTML(string=html, base_url="/").write_pdf()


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


LARGO_MAXIMO_EVOLUCION = 5000
MAXIMO_FOTOS_EVOLUCION = 10


class HistoriaClinicaViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, GenericViewSet):
    serializer_class = HistoriaClinicaResumenSerializer
    # Solo PATCH: un PUT reemplazaba la historia entera con el serializer de
    # resumen y respondía 500 (AT-21). POST solo lo usa la acción de evoluciones
    # (el viewset no crea historias).
    http_method_names = ["get", "post", "patch", "head", "options"]
    queryset = HistoriaClinica.objects.select_related("paciente", "clinica").prefetch_related("notas").all()

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(clinica=user.clinica)
        paciente_id = self.request.query_params.get("paciente")
        if paciente_id:
            self._asegurar_historia(paciente_id)
            queryset = queryset.filter(paciente_id=paciente_id)
        return queryset

    def _asegurar_historia(self, paciente_id):
        """Un paciente de la clínica sin historia la recibe al consultarla (AT-12)."""
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.pacientes.models import Paciente

        if self.action != "list":
            return
        pacientes = Paciente.objects.filter(historia_clinica__isnull=True)
        if self.request.user.rol != "superadmin":
            pacientes = pacientes.filter(clinica=self.request.user.clinica)
        try:
            paciente = pacientes.filter(pk=paciente_id).first()
        except DjangoValidationError:
            return
        if paciente is not None:
            HistoriaClinica.del_paciente(paciente)

    def get_permissions(self):
        if self.action == "evolucion":
            return [RequirePermission("historia.notas.crear")()]
        return [RequirePermission("historia.ver")()]

    def get_serializer_class(self):
        if self.action in {"retrieve", "partial_update"}:
            return HistoriaClinicaDetalleSerializer
        return HistoriaClinicaResumenSerializer

    def retrieve(self, request, *args, **kwargs):
        historia = self.get_object()
        serializer = self.get_serializer(historia)
        registrar_accion(request, "historia.ver", historia, {"paciente_id": str(historia.paciente_id)})
        return Response(serializer.data)

    def partial_update(self, request, *args, **kwargs):
        # H26.4: motivo_consulta y plan_manejo ahora viven en NotaClinica, no en HistoriaClinica.
        rejected = [f for f in ("motivo_consulta", "plan_manejo") if f in request.data]
        if rejected:
            return Response(
                {
                    "error": "Estos campos ya no son editables en la historia. Usa PATCH /notas/{id}/ para actualizar la nota activa.",
                    "code": "CAMPOS_DEPRECADOS",
                    "campos": rejected,
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().partial_update(request, *args, **kwargs)

    @action(detail=True, methods=["get"], url_path="notas")
    def notas(self, request, pk=None):
        historia = self.get_object()
        notas = (
            historia.notas
            .select_related("firmada_por", "cita", "cita__profesional", "tipo_historia")
            .prefetch_related("fotos", "examenes", "examenes__archivos", "ordenes")
            .all()
        )
        serializer = NotaClinicaSerializer(notas, many=True, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="evoluciones")
    def evolucion(self, request, pk=None):
        """Evolución del paciente fuera de una atención (p. ej. un seguimiento por
        teléfono): una nota sin cita ni cotización, firmada por quien la escribe y
        cerrada desde que se guarda. No se edita: un error se corrige con otra
        evolución. La escribe cualquiera con permiso de crear notas, de cualquier
        paciente de su clínica (decisión del 28/10/2026).

        Puede llevar fotos (multipart, campo "fotos" repetido): las de control o
        las que manda la paciente, y las que se olvidaron en una atención ya
        cerrada (la nota cerrada no se toca). El texto sigue siendo obligatorio:
        dice qué son las fotos. Nota y fotos se guardan juntas o nada."""
        historia = self.get_object()
        texto = str(request.data.get("texto") or "").strip()
        if not texto:
            raise serializers.ValidationError({"texto": "Escribe la evolución."})
        if len(texto) > LARGO_MAXIMO_EVOLUCION:
            raise serializers.ValidationError({"texto": f"La evolución no puede pasar de {LARGO_MAXIMO_EVOLUCION} caracteres."})

        archivos = request.FILES.getlist("fotos") if hasattr(request, "FILES") else []
        fotos = []
        tipo = FotoClinica.TipoFoto.CONTROL
        zona = ""
        if archivos:
            if not user_has_permission(request.user, "historia.fotos.subir", request=request):
                raise PermissionDenied("No tienes permiso para subir fotos.")
            if len(archivos) > MAXIMO_FOTOS_EVOLUCION:
                raise serializers.ValidationError({"fotos": f"Máximo {MAXIMO_FOTOS_EVOLUCION} fotos por evolución."})
            tipo = str(request.data.get("tipo") or FotoClinica.TipoFoto.CONTROL)
            if tipo not in FotoClinica.TipoFoto.values:
                raise serializers.ValidationError({"tipo": "Tipo de foto no válido."})
            zona = str(request.data.get("zona") or "").strip()[:100]
            errores = []
            for numero, archivo in enumerate(archivos, start=1):
                validador = ArchivoFotoClinicaSerializer(data={"archivo": archivo})
                if validador.is_valid():
                    fotos.append(validador.validated_data["archivo"])
                else:
                    motivo = " ".join(str(e) for e in validador.errors.get("archivo", []))
                    errores.append(f"Foto {numero} ({archivo.name}): {motivo}")
            if errores:
                raise serializers.ValidationError({"fotos": errores})

        creadas = []
        try:
            with transaction.atomic():
                nota = NotaClinica.objects.create(
                    historia=historia,
                    estado=NotaClinica.EstadoNota.COMPLETADA,
                    motivo_consulta=texto,
                    firmada_por=request.user,
                    firmada_en=timezone.now(),
                    zonas_inicializadas=True,
                )
                for archivo in fotos:
                    foto = FotoClinica(nota=nota, tipo=tipo, archivo=archivo, zona=zona)
                    creadas.append(foto)
                    foto.save()
        except Exception:
            # La base vuelve atrás sola; los archivos ya subidos al storage no.
            for foto in creadas:
                if foto.archivo and getattr(foto.archivo, "_committed", False):
                    try:
                        foto.archivo.storage.delete(foto.archivo.name)
                    except Exception:
                        logger.warning("No se pudo borrar la foto huérfana %s", foto.archivo.name)
            raise

        registrar_accion(request, "nota.evolucion", nota, {"historia_id": str(historia.id), "fotos": len(creadas)})
        nota = NotaClinica.objects.prefetch_related("fotos").select_related("firmada_por").get(pk=nota.pk)
        return Response(NotaClinicaSerializer(nota, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="galeria")
    def galeria(self, request, pk=None):
        historia = self.get_object()
        fotos = (
            FotoClinica.objects.filter(nota__historia=historia)
            .select_related("nota", "nota__cita", "nota__cita__servicio", "nota__firmada_por")
            .order_by("-created_at")
        )

        zona = request.query_params.get("zona")
        tipo = request.query_params.get("tipo")
        cita = request.query_params.get("cita")
        if zona:
            fotos = fotos.filter(zona__icontains=zona)
        if tipo:
            fotos = fotos.filter(tipo=tipo)
        if cita:
            fotos = fotos.filter(nota__cita_id=cita)

        # Sin quitar el orden por fecha, Django agrupa por (tipo, created_at) y cada
        # foto cuenta aparte: con varias "antes" el contador decía 1.
        por_tipo_qs = fotos.order_by().values("tipo").annotate(total=Count("id"))
        por_tipo = {item["tipo"]: item["total"] for item in por_tipo_qs}
        payload = []
        for foto in fotos:
            servicio_nombre = None
            if foto.nota.cita_id and foto.nota.cita.servicio_id:
                servicio_nombre = foto.nota.cita.servicio.nombre
            # Cada evolución con fotos se agrupa aparte en la galería, con su
            # fecha, su autor y lo que dice (qué son las fotos).
            es_evolucion = not foto.nota.cita_id and not foto.nota.cotizacion_id
            payload.append(
                {
                    "id": str(foto.id),
                    "nota": str(foto.nota_id),
                    "cita": str(foto.nota.cita_id) if foto.nota.cita_id else None,
                    "cita_fecha": foto.nota.cita.fecha_inicio if foto.nota.cita_id else None,
                    "servicio_nombre": servicio_nombre,
                    "es_evolucion": es_evolucion,
                    "nota_fecha": foto.nota.firmada_en if es_evolucion else None,
                    "nota_autor": (
                        foto.nota.firmada_por.nombre_completo if es_evolucion and foto.nota.firmada_por_id else None
                    ),
                    "nota_texto": foto.nota.motivo_consulta if es_evolucion else None,
                    "tipo": foto.tipo,
                    "zona": foto.zona,
                    "descripcion": foto.descripcion,
                    "url_firmada": generar_url_firmada_storage(foto.archivo),
                    "created_at": foto.created_at,
                }
            )

        return Response(
            {
                "total": len(payload),
                "por_tipo": {
                    "antes": por_tipo.get(FotoClinica.TipoFoto.ANTES, 0),
                    "durante": por_tipo.get(FotoClinica.TipoFoto.DURANTE, 0),
                    "despues": por_tipo.get(FotoClinica.TipoFoto.DESPUES, 0),
                    "control": por_tipo.get(FotoClinica.TipoFoto.CONTROL, 0),
                },
                "fotos": payload,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get"], url_path="pdf")
    def pdf(self, request, pk=None):
        from apps.historia_clinica.pdf import render_historia_pdf
        historia = self.get_object()
        include_fotos = request.query_params.get("include_fotos", "true").lower() != "false"
        try:
            pdf_bytes = render_historia_pdf(historia, include_fotos=include_fotos, usuario=request.user)
        except Exception:
            logger.exception("Error generando PDF de historia | historia_id=%s", historia.id)
            return Response({"error": "No se pudo generar el PDF."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        nombre = f"historia-{historia.numero}.pdf"
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="{nombre}"'
        return response

    @action(detail=True, methods=["get"], url_path="evolucion-signos")
    def evolucion_signos(self, request, pk=None):
        historia = self.get_object()
        signos = MedicionAntropometrica.objects.filter(paciente_id=historia.paciente_id).order_by("fecha")
        campos_base = [
            "peso_kg",
            "talla_cm",
            "imc",
            "presion_sistolica",
            "presion_diastolica",
            "frecuencia_cardiaca",
            "frecuencia_respiratoria",
            "temperatura_c",
            "saturacion_oxigeno",
        ]
        campos = [
            campo
            for campo in campos_base
            if signos.exclude(**{f"{campo}__isnull": True}).exists()
        ]
        series = []
        for registro in signos:
            row = {"fecha": registro.fecha}
            for campo in campos:
                value = getattr(registro, campo)
                if value is not None:
                    row[campo] = float(value) if hasattr(value, "__float__") else value
            series.append(row)
        return Response({"campos": campos, "series": series}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="zonas")
    def zonas(self, request, pk=None):
        """
        Historial de zonas tratadas (solo lectura) de todas las visitas de esta
        historia clinica. A diferencia de NotaClinicaViewSet.zonas (una sola
        nota, editable), esto agrega todas las notas completadas que tengan
        anotaciones reales, para la pestaña de Zonas en la historia del paciente.
        """
        from apps.core.storage import get_public_url

        historia = self.get_object()
        notas = (
            NotaClinica.objects
            .filter(historia=historia, estado=NotaClinica.EstadoNota.COMPLETADA)
            .select_related("cita", "cita__servicio")
            .prefetch_related(
                Prefetch(
                    "anotaciones_zona",
                    queryset=AnotacionZona.objects.filter(activo=True).select_related("diagrama").order_by("created_at"),
                )
            )
            .order_by("-created_at")
        )

        resultado = []
        for nota in notas:
            anotaciones = list(nota.anotaciones_zona.all())
            if not anotaciones:
                continue

            diagramas = {}
            for a in anotaciones:
                if a.diagrama_id not in diagramas:
                    diagramas[a.diagrama_id] = {
                        "id": str(a.diagrama_id),
                        "nombre": a.diagrama.nombre,
                        "imagen_url": get_public_url(a.diagrama.imagen.name) if a.diagrama.imagen else None,
                    }

            servicio_label = None
            if nota.cita_id and nota.cita.servicio_id:
                servicio_label = nota.cita.servicio.nombre
            elif nota.cita_id:
                from apps.protocolos.services import contexto_sesion_para_cita

                contexto = contexto_sesion_para_cita(nota.cita)
                if contexto:
                    servicio_label = contexto["tipo_sesion_nombre"] or ", ".join(
                        p["nombre"] for p in contexto["procedimientos"]
                    )

            resultado.append({
                "nota_id": str(nota.id),
                "fecha": nota.created_at,
                "servicio": servicio_label,
                "diagramas": list(diagramas.values()),
                "anotaciones": AnotacionZonaSerializer(anotaciones, many=True).data,
            })

        return Response(resultado, status=status.HTTP_200_OK)


def asignar_tipo_si_falta(nota) -> None:
    """Una nota abierta de una cita o de una cotización sin tipo (nueva, o de antes
    de los tipos de historia) toma el propuesto."""
    if nota.tipo_historia_id or nota.estado != NotaClinica.EstadoNota.BORRADOR:
        return
    tipo = tipos_historia.tipo_para_nota(nota)
    if tipo is not None:
        nota.tipo_historia = tipo
        nota.save(update_fields=["tipo_historia", "updated_at"])


class NotaClinicaAccessPermission(BasePermission):
    """
    Crear/editar una nota clinica normalmente requiere `historia.notas.crear`.
    La mini-atencion generada desde una cotizacion (campo `cotizacion` set) es
    la excepcion: ahi basta con `cotizaciones.gestionar`, para que quien puede
    cotizar pueda dejar motivo de consulta, seguimiento y fotos sin depender
    de permisos clinicos generales que su rol puede no tener.
    """

    message = "No tienes permiso para gestionar esta nota clinica."

    def has_permission(self, request, view):
        user = request.user
        if view.action == "create":
            if request.data.get("cotizacion"):
                return user_has_permission(user, "historia.notas.crear", request=request) or \
                    user_has_permission(user, "cotizaciones.gestionar", request=request)
            return user_has_permission(user, "historia.notas.crear", request=request)
        # partial_update / completar: el objeto (y su `cotizacion`) todavia no
        # se conoce aca — se exige al menos uno de los dos permisos para poder
        # llegar a `has_object_permission`, que hace la validacion precisa.
        return user_has_permission(user, "historia.notas.crear", request=request) or \
            user_has_permission(user, "cotizaciones.gestionar", request=request)

    def has_object_permission(self, request, view, obj):
        if view.action in {"partial_update", "completar"} and obj.cotizacion_id:
            return user_has_permission(request.user, "historia.notas.crear", request=request) or \
                user_has_permission(request.user, "cotizaciones.gestionar", request=request)
        # Quien atiende escribe solo en sus propias atenciones (AT-02).
        return user_has_permission(request.user, "historia.notas.crear", request=request) and \
            puede_documentar(request.user, obj)


class NotaClinicaViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    GenericViewSet,
):
    serializer_class = NotaClinicaSerializer
    queryset = NotaClinica.objects.select_related(
        "historia",
        "historia__clinica",
        "firmada_por",
        "cita",
        "cita__profesional",
        "tipo_historia",
    ).prefetch_related("fotos", "examenes", "examenes__archivos", "ordenes").all()
    http_method_names = ["get", "post", "patch"]

    def get_permissions(self):
        if self.action in {"create", "partial_update", "completar", "zonas_agregar", "zonas_quitar"}:
            permission_classes = (NotaClinicaAccessPermission,)
        else:
            permission_classes = (RequirePermission("historia.ver"),)
        return [permission() for permission in permission_classes]

    def get_serializer_class(self):
        if self.action == "partial_update":
            return NotaClinicaUpdateSerializer
        return NotaClinicaSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(historia__clinica=user.clinica)
        historia_id = self.request.query_params.get("historia")
        if historia_id:
            queryset = queryset.filter(historia_id=historia_id)
        cotizacion_id = self.request.query_params.get("cotizacion")
        if cotizacion_id:
            queryset = queryset.filter(cotizacion_id=cotizacion_id)
        return queryset

    def create(self, request, *args, **kwargs):
        """Un solo borrador por cita: si ya hay uno, se devuelve ese. Antes el doble
        efecto de la pantalla o dos pestañas creaban varios (AT-04: había citas con
        15 borradores) y lo escrito quedaba repartido entre ellos."""
        cita_id = request.data.get("cita")
        if not cita_id:
            return super().create(request, *args, **kwargs)
        from apps.agenda.models import Cita

        with transaction.atomic():
            cita = Cita.objects.select_for_update().filter(pk=cita_id).first()
            # Una atención ya cerrada con su nota no abre otra (Por cerrar ›
            # Falta la nota solo documenta las que no la tienen).
            if cita is not None and cita.estado == Cita.Estado.COMPLETADA and NotaClinica.objects.filter(
                cita=cita, activo=True, estado=NotaClinica.EstadoNota.COMPLETADA,
            ).exists():
                return Response(
                    {"error": "Esta atención ya está cerrada con su nota.", "code": "NOTA_YA_CERRADA"},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            existente = (
                self.get_queryset()
                .filter(cita_id=cita_id, estado=NotaClinica.EstadoNota.BORRADOR, activo=True)
                .order_by("-created_at")
                .first()
            )
            if existente is not None and self.check_object_permissions(request, existente) is None:
                asignar_tipo_si_falta(existente)
                return Response(self.get_serializer(existente).data, status=status.HTTP_200_OK)
            return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        nota = serializer.save(estado=NotaClinica.EstadoNota.BORRADOR)
        asignar_tipo_si_falta(nota)

    @action(detail=True, methods=["post"], url_path="completar")
    def completar(self, request, pk=None):
        nota = self.get_object()
        if nota.estado == NotaClinica.EstadoNota.COMPLETADA:
            # Idempotente: si el cierre de la atención falló después de completar
            # la nota, reintentar no puede quedar trabado en un 400 (AT-03).
            return Response(NotaClinicaSerializer(nota, context={"request": request}).data, status=status.HTTP_200_OK)
        # Antes de cerrarla se guardan sus diagramas: si luego cambian los grupos
        # del procedimiento, la nota sigue mostrando los que tenía.
        tipos_historia.exigir_completa(nota)
        zonas_nota.inicializar(nota)
        tipos_historia.cerrar_nota(nota)
        registrar_accion(request, "nota.completar", nota, {"historia_id": str(nota.historia_id)})
        serializer = NotaClinicaSerializer(nota, context={"request": request})
        return Response(serializer.data, status=status.HTTP_200_OK)

    @staticmethod
    def _diagrama_data(diagrama, orden):
        from apps.core.storage import get_public_url

        return {
            "id": str(diagrama.id),
            "nombre": diagrama.nombre,
            "imagen_url": get_public_url(diagrama.imagen.name) if diagrama.imagen else None,
            "orden": orden,
        }

    def _zonas_response(self, nota):
        anotaciones = (
            AnotacionZona.objects
            .filter(nota=nota, activo=True)
            .select_related("diagrama")
            .order_by("created_at")
        )
        diagramas = [self._diagrama_data(d, i) for i, d in enumerate(zonas_nota.diagramas_de_nota(nota), start=1)]
        return Response({"diagramas": diagramas, "anotaciones": AnotacionZonaSerializer(anotaciones, many=True).data})

    @action(detail=True, methods=["get"], url_path="zonas")
    def zonas(self, request, pk=None):
        """Diagramas de la pestaña Zonas de esta nota y sus marcas (ver zonas.py)."""
        return self._zonas_response(self.get_object())

    @action(detail=True, methods=["get"], url_path="zonas/opciones")
    def zonas_opciones(self, request, pk=None):
        """Lo que el profesional puede agregar: grupos de zonas, diagramas sueltos
        y los diagramas marcados en la atención anterior del paciente."""
        from apps.clinicas.models import DiagramaCorporal, GrupoZonas

        nota = self.get_object()
        diagramas = list(DiagramaCorporal.objects.filter(activo=True).order_by("orden", "nombre"))
        activos = {d.id for d in diagramas}
        grupos = []
        for grupo in GrupoZonas.objects.filter(activo=True).prefetch_related("diagramas").order_by("nombre"):
            ids = [str(gd.diagrama_id) for gd in grupo.diagramas.order_by("orden") if gd.diagrama_id in activos]
            if ids:
                grupos.append({"id": str(grupo.id), "nombre": grupo.nombre, "diagramas": ids})

        anterior = None
        encontrada = zonas_nota.zonas_anteriores(nota)
        if encontrada:
            nota_anterior, ids = encontrada
            cita = nota_anterior.cita
            anterior = {
                "nota_id": str(nota_anterior.id),
                "fecha": nota_anterior.created_at,
                "servicio": cita.servicio.nombre if cita and cita.servicio_id else (cita.servicio_nombre if cita else None),
                "diagramas": [i for i in ids if uuid.UUID(i) in activos],
            }
        return Response({
            "grupos": grupos,
            "diagramas": [self._diagrama_data(d, d.orden) for d in diagramas],
            "anterior": anterior,
        })

    @action(detail=True, methods=["post"], url_path="zonas/agregar")
    def zonas_agregar(self, request, pk=None):
        from apps.clinicas.models import DiagramaCorporal

        nota = self.get_object()
        exigir_documentable(request.user, nota)
        ids = request.data.get("diagramas")
        if not isinstance(ids, list) or not ids:
            raise serializers.ValidationError({"diagramas": "Elige al menos una zona."})
        try:
            pedidos = [str(uuid.UUID(str(i))) for i in ids]
        except ValueError:
            raise serializers.ValidationError({"diagramas": "Zona no válida."})
        existentes = {str(i) for i in DiagramaCorporal.objects.filter(id__in=pedidos, activo=True).values_list("id", flat=True)}
        if len(existentes) != len(set(pedidos)):
            raise serializers.ValidationError({"diagramas": "Alguna de las zonas ya no existe."})
        zonas_nota.agregar(nota, pedidos)
        return self._zonas_response(nota)

    @action(detail=True, methods=["post"], url_path="zonas/quitar")
    def zonas_quitar(self, request, pk=None):
        nota = self.get_object()
        exigir_documentable(request.user, nota)
        try:
            diagrama_id = str(uuid.UUID(str(request.data.get("diagrama"))))
        except ValueError:
            raise serializers.ValidationError({"diagrama": "Indica la zona a quitar."})
        if zonas_nota.tiene_marcas(nota, diagrama_id):
            raise serializers.ValidationError({
                "error": "Esta zona tiene marcas: bórralas primero si quieres quitarla.",
                "code": "ZONA_CON_MARCAS",
            })
        zonas_nota.quitar(nota, diagrama_id)
        return self._zonas_response(nota)


class FotoClinicaAccessPermission(BasePermission):
    """Misma excepción que `NotaClinicaAccessPermission`: subir/eliminar fotos de
    la mini-atención de una cotización solo requiere `cotizaciones.gestionar`."""

    message = "No tienes permiso para gestionar fotos clinicas."

    def has_permission(self, request, view):
        user = request.user
        if view.action == "create":
            nota_id = request.data.get("nota")
            es_de_cotizacion = bool(
                nota_id and NotaClinica.objects.filter(id=nota_id, cotizacion__isnull=False).exists()
            )
            if es_de_cotizacion:
                return user_has_permission(user, "historia.fotos.subir", request=request) or \
                    user_has_permission(user, "cotizaciones.gestionar", request=request)
            return user_has_permission(user, "historia.fotos.subir", request=request)
        # destroy: el objeto todavia no se conoce aca — se exige al menos uno de
        # los permisos para poder llegar a `has_object_permission`.
        return user_has_permission(user, "historia.fotos.eliminar", request=request) or \
            user_has_permission(user, "cotizaciones.gestionar", request=request) or \
            user_has_permission(user, "historia.fotos.subir", request=request)

    def has_object_permission(self, request, view, obj):
        if view.action == "destroy" and obj.nota.cotizacion_id:
            return user_has_permission(request.user, "historia.fotos.eliminar", request=request) or \
                user_has_permission(request.user, "cotizaciones.gestionar", request=request)
        # Solo se quitan fotos de la atención en curso, para corregir una foto
        # equivocada antes de cerrarla; las de atenciones pasadas no se tocan, con
        # ningún permiso. Basta con poder subir fotos (28/10/2026).
        if obj.nota.estado != NotaClinica.EstadoNota.BORRADOR or not puede_documentar(request.user, obj.nota):
            return False
        return user_has_permission(request.user, "historia.fotos.subir", request=request) or \
            user_has_permission(request.user, "historia.fotos.eliminar", request=request)


class FotoClinicaViewSet(mixins.CreateModelMixin, mixins.DestroyModelMixin, GenericViewSet):
    serializer_class = FotoClinicaSerializer
    queryset = FotoClinica.objects.select_related("nota", "nota__historia", "nota__historia__clinica").all()

    def get_permissions(self):
        return [FotoClinicaAccessPermission()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(nota__historia__clinica=user.clinica)
        return queryset

    def perform_create(self, serializer):
        nota = serializer.validated_data["nota"]
        user = self.request.user
        # Una nota sin cita (p. ej. la mini-atención generada desde una cotización)
        # no tiene "dueño" por cita: solo se bloquea el cruce hacia la cita de otro
        # profesional, no la ausencia de cita.
        if atiende_solo_lo_propio(user) and nota.cita_id and nota.cita.profesional_id != user.id:
            raise serializers.ValidationError({"nota": "Solo puedes subir fotos a notas de tus propias citas."})
        if nota.estado == NotaClinica.EstadoNota.COMPLETADA and not nota.cotizacion_id:
            raise serializers.ValidationError(
                {"nota": "La nota ya está completada: no se pueden agregar fotos.", "code": "NOTA_COMPLETADA"}
            )
        serializer.save()


class ConsentimientoInformadoViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    GenericViewSet,
):
    serializer_class = ConsentimientoInformadoSerializer
    queryset = ConsentimientoInformado.objects.select_related("paciente", "clinica").all()
    http_method_names = ["get", "post", "patch", "delete"]

    def get_permissions(self):
        # Reintentar el PDF solo trae de Documenso lo que ya se firmó: basta con
        # poder ver la historia.
        if self.action in {"list", "retrieve", "resumen", "reintentar_pdf"}:
            permission_classes = (RequirePermission("historia.ver"),)
        else:
            permission_classes = (RequirePermission("historia.consentimientos.gestionar"),)
        return [permission() for permission in permission_classes]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(clinica=user.clinica)

        paciente_id = self.request.query_params.get("paciente")
        if self.action == "list":
            if not paciente_id:
                return queryset.none()
            queryset = queryset.filter(paciente_id=paciente_id)
        elif paciente_id:
            queryset = queryset.filter(paciente_id=paciente_id)
        return queryset.order_by("documenso_template_nombre", "tipo")

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        # Los pendientes de la firma del profesional aún no están sellados: no hay PDF que recuperar.
        sin_pdf = [
            c for c in queryset
            if c.firmado and not c.archivo and c.documenso_document_id and not c.pendiente_firma_profesional
        ]
        for consentimiento in sin_pdf:
            try:
                pdf_bytes = descargar_pdf_documenso_sellado(consentimiento.documenso_document_id)
                if pdf_bytes:
                    guardar_pdf_firmado(
                        consentimiento,
                        pdf_bytes,
                        filename=f"consentimiento-documenso-{consentimiento.id}.pdf",
                    )
            except Exception:
                logger.exception("Auto-recuperacion PDF fallida | consentimiento_id=%s", consentimiento.id)
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.firmado:
            return Response(
                {"error": "No se puede eliminar un consentimiento firmado", "code": "CONSENT_SIGNED"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        self.perform_destroy(instance)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def _reusable_consentimiento(self, *, paciente_id: str, template_token: str, cita=None):
        hoy = timezone.localdate()
        queryset = self.get_queryset().filter(
            paciente_id=paciente_id,
            documenso_template_token=template_token,
        )

        if requiere_firma_cada_vez(cita, template_token):
            # Modo "cada vez": solo reutilizar un registro de esta misma cita
            # (p. ej. si el usuario recarga la pantalla); una firma de otra cita no cuenta.
            if cita is None:
                return None
            return queryset.filter(cita_id=cita.id).order_by("-firmado", "-created_at").first()

        vigente = (
            queryset.filter(firmado=True)
            .filter(Q(fecha_vencimiento__isnull=True) | Q(fecha_vencimiento__gte=hoy))
            .order_by("-fecha_firma", "-created_at")
            .first()
        )
        if vigente:
            return vigente

        borrador_hoy = (
            queryset.filter(firmado=False, created_at__date=hoy)
            .order_by("-created_at")
            .first()
        )
        return borrador_hoy

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if not serializer.is_valid():
            paciente_id = request.data.get("paciente")
            template_token = request.data.get("documenso_template_token")
            logger.warning(
                "DEBUG consentimiento create 400 | user_id=%s payload=%s errors=%s",
                getattr(request.user, "id", None),
                request.data,
                serializer.errors,
            )
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        paciente_id = serializer.validated_data["paciente"].id
        template_token = serializer.validated_data["documenso_template_token"]
        cita = serializer.validated_data.get("cita")
        existing = self._reusable_consentimiento(
            paciente_id=str(paciente_id),
            template_token=template_token,
            cita=cita,
        )
        if existing:
            template_nombre = serializer.validated_data.get("documenso_template_nombre")
            notas = serializer.validated_data.get("notas")
            update_fields = []
            if template_nombre and existing.documenso_template_nombre != template_nombre:
                existing.documenso_template_nombre = template_nombre
                update_fields.append("documenso_template_nombre")
            if notas and not existing.notas:
                existing.notas = notas
                update_fields.append("notas")
            if update_fields:
                update_fields.append("updated_at")
                existing.save(update_fields=update_fields)
            response_serializer = self.get_serializer(existing)
            return Response(response_serializer.data, status=status.HTTP_200_OK)

        self.perform_create(serializer)
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

    @action(detail=False, methods=["get"], url_path="resumen")
    def resumen(self, request, *args, **kwargs):
        paciente_id = request.query_params.get("paciente")
        if not paciente_id:
            return Response([], status=status.HTTP_200_OK)

        hoy = timezone.localdate()
        existentes_qs = self.get_queryset().filter(paciente_id=paciente_id)
        existentes = {
            item.documenso_template_token or f"legacy:{item.tipo}": item
            for item in existentes_qs
        }
        serializer_context = self.get_serializer_context()
        respuesta = [
            ConsentimientoInformadoSerializer(consentimiento, context=serializer_context).data
            for consentimiento in existentes_qs
        ]

        from apps.agenda.models import Cita

        citas_requeridas = Cita.objects.select_related("servicio").filter(
            paciente_id=paciente_id,
            estado__in=[Cita.Estado.PENDIENTE, Cita.Estado.CONFIRMADA],
            fecha_inicio__date__gte=hoy,
            servicio__consentimientos_requeridos__activo=True,
        ).distinct()

        clinica_activa = get_clinica_activa(request)
        if clinica_activa is not None:
            citas_requeridas = citas_requeridas.filter(sede__clinica=clinica_activa)

        for cita in citas_requeridas:
            for template in cita.servicio.consentimientos_requeridos.filter(activo=True):
                key = template.template_token
                if key in existentes:
                    continue
                respuesta.append(
                    {
                        "id": None,
                        "paciente": str(cita.paciente_id),
                        "tipo": template.tipo,
                        "documenso_template_token": template.template_token,
                        "documenso_template_nombre": template.get_tipo_display(),
                        "template_nombre": template.get_tipo_display(),
                        "firmado": False,
                        "vigente": False,
                        "fecha_firma": None,
                        "fecha_vencimiento": None,
                        "documenso_document_id": None,
                        "archivo": None,
                        "url_firmada": "",
                        "vigencia_meses": cita.servicio.vigencia_meses,
                        "notas": "",
                        "created_at": None,
                        "updated_at": None,
                    }
                )
                existentes[key] = True
        return Response(respuesta, status=status.HTTP_200_OK)

    @action(detail=True, methods=["patch"], url_path="completar_firma")
    def completar_firma(self, request, pk=None):
        """Lo llama la pantalla cuando el embed de Documenso avisa que se firmó.

        No se confía en el navegador: se confirma con Documenso (el sobre guardado
        al iniciar la firma) antes de marcarlo firmado. Si Documenso todavía no lo
        refleja, 409 y la pantalla ofrece "Reintentar sincronización".
        """
        from apps.consentimientos.services import RESPUESTA_FIRMA_NO_CONFIRMADA, confirmar_firma_con_documenso

        consentimiento = self.get_object()
        if not consentimiento.firmado:
            if not confirmar_firma_con_documenso(lambda: verificar_firma_consentimiento_en_documenso(consentimiento)):
                return Response(RESPUESTA_FIRMA_NO_CONFIRMADA, status=status.HTTP_409_CONFLICT)
            consentimiento.refresh_from_db()
        return Response(self.get_serializer(consentimiento).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="verificar_firma")
    def verificar_firma(self, request, pk=None):
        """Consulta directamente a Documenso si el paciente ya firmo (p. ej. desde el
        link de WhatsApp) y reconcilia el estado. Respaldo del webhook."""
        consentimiento = self.get_object()
        firmado = verificar_firma_consentimiento_en_documenso(consentimiento)
        consentimiento.refresh_from_db()
        data = dict(self.get_serializer(consentimiento).data)
        data["rechazado"] = (not firmado) and paciente_rechazo_consentimiento_en_documenso(consentimiento)
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="iniciar_firma")
    def iniciar_firma(self, request, pk=None):
        consentimiento = self.get_object()
        try:
            signing_token, document_id = iniciar_firma_consentimiento(consentimiento)
        except DocumensoIntegrationError as exc:
            return Response(
                {"error": str(exc), "code": "DOCUMENSO_ERROR"},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        return Response(
            {
                "signing_token": signing_token,
                "documenso_document_id": document_id,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["post"], url_path="enviar_link_firma")
    def enviar_link_firma(self, request, pk=None):
        consentimiento = self.get_object()
        try:
            signing_token, _ = iniciar_firma_consentimiento(consentimiento)
        except DocumensoIntegrationError as exc:
            return Response({"error": str(exc), "code": "DOCUMENSO_ERROR"}, status=status.HTTP_502_BAD_GATEWAY)

        link = url_firma_documenso(signing_token)
        if not link:
            return Response(
                {"error": "No se pudo obtener el enlace de firma de Documenso.", "code": "DOCUMENSO_ERROR"},
                status=status.HTTP_502_BAD_GATEWAY,
            )

        paciente = consentimiento.paciente
        telefono = (getattr(paciente, "telefono", "") or "").strip()
        enviado = False
        if telefono:
            try:
                enviar_whatsapp(
                    clinica=paciente.clinica,
                    cita=consentimiento.cita,
                    tipo=EnvioWhatsApp.Tipo.FIRMA_DOCUMENTO,
                    paciente=paciente,
                    documento_tipo=consentimiento.documenso_template_nombre or "consentimiento informado",
                    link=link,
                    metadata={"consentimiento_informado_id": str(consentimiento.id)},
                    usar_numero_cliniq=pidio_numero_cliniq(request),
                )
                enviado = True
            except NumeroPropioNoDisponibleError as exc:
                return Response(
                    {"error": str(exc), "code": exc.code, "signing_url": link, "telefono": enmascarar_cola(telefono)},
                    status=status.HTTP_409_CONFLICT,
                )
            except (ValueError, WhatsAppNoDisponibleError, requests.RequestException):
                # Sin WhatsApp el link igual se devuelve para copiarlo.
                pass

        return Response({"enviado": enviado, "signing_url": link, "telefono": enmascarar_cola(telefono)}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="reintentar_pdf")
    def reintentar_pdf(self, request, pk=None):
        consentimiento = self.get_object()
        if not consentimiento.documenso_document_id:
            return Response(
                {"error": "El consentimiento no tiene un documento de Documenso asociado.", "code": "SIN_DOCUMENTO"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pdf_bytes = descargar_pdf_documenso_sellado(consentimiento.documenso_document_id)
        if not pdf_bytes:
            return Response(
                {
                    "error": "El PDF firmado aún no está disponible en Documenso. Inténtalo de nuevo en unos segundos.",
                    "code": "DOCUMENSO_ERROR",
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )
        guardar_pdf_firmado(
            consentimiento,
            pdf_bytes,
            filename=f"consentimiento-documenso-{consentimiento.id}.pdf",
        )
        return Response(self.get_serializer(consentimiento).data, status=status.HTTP_200_OK)


class ResultadoExamenViewSet(ModelViewSet):
    """Resultados de exámenes de una historia.

    Se cargan en la atención (con `nota`) o después, desde la historia, cuando el
    paciente los envía (sin `nota`). Eliminar solo los desactiva: el registro de
    quién los cargó queda siempre, además del log de acciones.
    """

    serializer_class = ResultadoExamenSerializer
    queryset = (
        ResultadoExamen.objects.filter(activo=True)
        .select_related("historia", "historia__clinica", "historia__paciente", "nota", "nota__cita", "created_by")
        .prefetch_related("archivos", "archivos__subido_por")
    )
    http_method_names = ["get", "post", "patch", "delete"]

    def get_permissions(self):
        if self.action in {"create", "partial_update", "destroy", "archivos", "quitar_archivo"}:
            return [RequirePermission(PERM_CARGAR_EXAMENES)()]
        return [RequirePermission("historia.ver")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(historia__clinica=user.clinica)
        historia_id = self.request.query_params.get("historia")
        if self.action == "list":
            if not historia_id:
                return queryset.none()
            queryset = queryset.filter(historia_id=historia_id)
        elif historia_id:
            queryset = queryset.filter(historia_id=historia_id)
        return queryset

    def _registrar(self, accion, resultado, detalle=None):
        registrar_accion(
            self.request,
            accion,
            resultado,
            {
                "paciente_nombre": resultado.historia.paciente.nombre_completo,
                "historia_id": str(resultado.historia_id),
                "titulo": resultado.titulo,
                "cargado_por": resultado.created_by.nombre_completo if resultado.created_by_id else None,
                **(detalle or {}),
            },
        )

    def _guardar_archivos(self, resultado, archivos):
        for archivo in archivos:
            ArchivoResultadoExamen.objects.create(
                resultado=resultado, archivo=archivo, nombre=archivo.name[:255], subido_por=self.request.user,
            )

    def perform_create(self, serializer):
        nota = serializer.validated_data.get("nota")
        if nota is not None:
            if nota.historia_id != serializer.validated_data["historia"].id:
                raise serializers.ValidationError({"nota": "La nota no es de esta historia."})
            exigir_documentable(self.request.user, nota)
        archivos = serializer.validated_data.pop("adjuntos", [])
        with transaction.atomic():
            resultado = serializer.save(created_by=self.request.user)
            self._guardar_archivos(resultado, archivos)
        self._registrar(
            "historia.examen.cargar", resultado,
            {"en_atencion": bool(resultado.nota_id), "archivos": [a.name for a in archivos]},
        )

    def perform_update(self, serializer):
        instance = serializer.instance
        exigir_modificable_examen(self.request.user, instance)
        for campo in ("historia", "nota"):
            if campo in serializer.validated_data and serializer.validated_data[campo] != getattr(instance, campo):
                raise serializers.ValidationError({campo: "No se puede mover un examen a otra historia o nota."})
        archivos = serializer.validated_data.pop("adjuntos", [])
        with transaction.atomic():
            resultado = serializer.save()
            self._guardar_archivos(resultado, archivos)
        self._registrar("historia.examen.editar", resultado, {"campos": sorted(serializer.validated_data)})

    def perform_destroy(self, instance):
        exigir_modificable_examen(self.request.user, instance)
        instance.activo = False
        instance.save(update_fields=["activo", "updated_at"])
        self._registrar("historia.examen.eliminar", instance)

    @action(detail=True, methods=["post"], url_path="archivos")
    def archivos(self, request, pk=None):
        """Agrega archivos a un resultado ya cargado (p. ej. una página que llegó después)."""
        resultado = self.get_object()
        if resultado.nota_id:
            exigir_documentable(request.user, resultado.nota)
        datos = AgregarArchivosExamenSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        archivos = datos.validated_data["adjuntos"]
        with transaction.atomic():
            self._guardar_archivos(resultado, archivos)
        self._registrar("historia.examen.agregar_archivos", resultado, {"archivos": [a.name for a in archivos]})
        resultado = self.get_queryset().get(pk=resultado.pk)
        return Response(self.get_serializer(resultado).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["delete"], url_path=r"archivos/(?P<archivo_id>[^/.]+)")
    def quitar_archivo(self, request, pk=None, archivo_id=None):
        resultado = self.get_object()
        archivo = next((a for a in resultado.archivos.all() if str(a.id) == archivo_id and a.activo), None)
        if archivo is None:
            return Response({"error": "El archivo no existe."}, status=status.HTTP_404_NOT_FOUND)
        exigir_modificable_examen(request.user, resultado, autor_id=archivo.subido_por_id)
        archivo.activo = False
        archivo.save(update_fields=["activo", "updated_at"])
        self._registrar(
            "historia.examen.quitar_archivo", resultado,
            {"archivo": archivo.nombre, "subido_por": archivo.subido_por.nombre_completo if archivo.subido_por_id else None},
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlantillaOrdenViewSet(ModelViewSet):
    """Plantillas de órdenes.

    Quien gestiona la clínica ve y edita todas. Quien emite órdenes ve las
    compartidas y las suyas, puede crear (personal o compartida) y editar o
    desactivar solo las suyas.
    """

    serializer_class = PlantillaOrdenSerializer
    queryset = PlantillaOrden.objects.select_related("clinica", "created_by").all()
    http_method_names = ["get", "post", "patch", "delete"]

    def get_permissions(self):
        return [RequirePermission("historia.ver")()]

    def check_permissions(self, request):
        super().check_permissions(request)
        if self.action == "create" and not user_can_create_order_templates(request.user):
            self.permission_denied(request, message="No tienes permiso para crear plantillas de órdenes.")

    def check_object_permissions(self, request, obj):
        super().check_object_permissions(request, obj)
        if self.action in {"partial_update", "destroy"} and not (
            user_can_manage_order_templates(request.user) or obj.created_by_id == request.user.id
        ):
            self.permission_denied(request, message="Solo puedes cambiar las plantillas que creaste.")

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(clinica=user.clinica)
            if not user_can_manage_order_templates(user):
                queryset = queryset.filter(Q(compartida=True) | Q(created_by=user))
        if self.action == "list":
            activa = self.request.query_params.get("activa", "true")
            if activa.lower() in {"true", "1"}:
                queryset = queryset.filter(activa=True)
            elif activa.lower() in {"false", "0"}:
                queryset = queryset.filter(activa=False)
        return queryset.order_by("nombre", "-created_at")

    def perform_create(self, serializer):
        serializer.save(clinica=get_clinica_activa(self.request), created_by=self.request.user)

    def perform_destroy(self, instance):
        instance.activa = False
        instance.save(update_fields=["activa", "updated_at"])

    @action(detail=False, methods=["get"], url_path="sugeridas")
    def sugeridas(self, request):
        """Las plantillas más usadas para escribir una orden, en este orden:
        las usadas en el procedimiento de la cita (?cita=), las que más usa
        quien pide y las más usadas en la clínica. Nunca las personales de otros."""
        from apps.agenda.models import Cita

        try:
            limite = max(1, min(int(request.query_params.get("limite", 5)), 20))
        except ValueError:
            limite = 5
        user = request.user
        procedimiento = None  # filtro sobre la cita de cada orden
        try:
            cita_id = uuid.UUID(request.query_params.get("cita", ""))
        except ValueError:
            cita_id = None  # sin cita (o un id inválido): solo por uso
        if cita_id:
            citas = Cita.objects.filter(id=cita_id)
            if user.rol != "superadmin":
                citas = citas.filter(sede__clinica=user.clinica)
            # El procedimiento se reconoce por su nombre: según de dónde salió la
            # cita, lo guarda el servicio o el ítem de cotización (procedimiento o
            # tratamiento), pero el nombre está siempre.
            fila = citas.values_list("servicio_nombre", "servicio_id").first()
            if fila and fila[0].strip():
                procedimiento = Q(ordenes_generadas__cita__servicio_nombre__iexact=fila[0].strip())
            elif fila and fila[1]:
                procedimiento = Q(ordenes_generadas__cita__servicio_id=fila[1])

        visibles = self.get_queryset().filter(activa=True).filter(Q(compartida=True) | Q(created_by=user))
        usos = {"ordenes_generadas__activo": True}
        en_procedimiento = (
            Count("ordenes_generadas", filter=procedimiento & Q(**usos))
            if procedimiento is not None
            else Value(0, output_field=IntegerField())
        )
        plantillas = (
            visibles.annotate(
                usos_procedimiento=en_procedimiento,
                usos_mios=Count("ordenes_generadas", filter=Q(ordenes_generadas__profesional=user, **usos)),
                usos_total=Count("ordenes_generadas", filter=Q(**usos)),
            )
            .order_by("-usos_procedimiento", "-usos_mios", "-usos_total", "nombre")[:limite]
        )
        datos = PlantillaOrdenSerializer(plantillas, many=True, context={"request": request}).data
        for fila, plantilla in zip(datos, plantillas):
            fila["usos_procedimiento"] = plantilla.usos_procedimiento
        return Response(datos)


class OrdenMedicaViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, GenericViewSet):
    serializer_class = OrdenMedicaSerializer
    queryset = OrdenMedica.objects.select_related(
        "historia",
        "historia__paciente",
        "historia__clinica",
        "cita",
        "plantilla_origen",
        "profesional",
    ).prefetch_related("auditorias")
    http_method_names = ["get", "post"]

    def get_permissions(self):
        if self.action in {"create", "enviar_whatsapp", "guardar_como_plantilla"}:
            return [RequirePermission("historia.notas.crear")()]
        return [RequirePermission("historia.ver")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(historia__clinica=user.clinica)
        historia_id = self.request.query_params.get("historia")
        queryset = queryset.filter(activo=True)
        if self.action == "list":
            if not historia_id:
                return queryset.none()
            queryset = queryset.filter(historia_id=historia_id)
        elif historia_id:
            queryset = queryset.filter(historia_id=historia_id)
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        try:
            serializer.is_valid(raise_exception=True)
        except serializers.ValidationError as exc:
            return Response(normalize_error_response(exc.detail), status=status.HTTP_400_BAD_REQUEST)
        self.perform_create(serializer)
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

    @action(detail=True, methods=["get"], url_path="pdf")
    def pdf(self, request, pk=None):
        orden = self.get_object()
        pdf_bytes = render_order_pdf(orden)
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = f'inline; filename="orden-medica-{orden.id}.pdf"'
        return response

    @action(detail=True, methods=["post"], url_path="guardar_como_plantilla")
    def guardar_como_plantilla(self, request, pk=None):
        """Crea una plantilla con el texto de una orden emitida. Los datos del
        paciente no van en el texto: el PDF los pone en su encabezado."""
        orden = self.get_object()
        datos = GuardarComoPlantillaSerializer(data=request.data)
        datos.is_valid(raise_exception=True)
        plantilla = PlantillaOrden.objects.create(
            clinica=orden.historia.clinica,
            nombre=datos.validated_data["nombre"],
            contenido=orden.contenido,
            compartida=datos.validated_data["compartida"],
            created_by=request.user,
        )
        return Response(
            PlantillaOrdenSerializer(plantilla, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["post"], url_path="enviar_whatsapp")
    def enviar_whatsapp(self, request, pk=None):
        orden = self.get_object()
        if not getattr(settings, "WHATSAPP_OUTBOUND_WEBHOOK_URL", "") and not settings.ORDEN_WEBHOOK_URL:
            return Response(
                {"error": "Webhook no configurado", "code": "WEBHOOK_NOT_CONFIGURED"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        try:
            ruta = resolver_ruta_whatsapp(
                orden.historia.clinica,
                tipo=EnvioWhatsApp.Tipo.ENVIO_FORMULA, paciente=orden.historia.paciente, cita=orden.cita,
                usar_numero_cliniq=pidio_numero_cliniq(request),
            )
        except WhatsAppNoDisponibleError as exc:
            return Response({"error": str(exc), "code": exc.code}, status=status.HTTP_403_FORBIDDEN)

        pdf_bytes = render_order_pdf(orden)
        try:
            enviar_whatsapp(
                ruta=ruta,
                tipo=EnvioWhatsApp.Tipo.ENVIO_FORMULA,
                paciente=orden.historia.paciente,
                pdf_bytes=pdf_bytes,
                nombre_archivo_pdf=f"orden-medica-{orden.id}.pdf",
                metadata={
                    "orden_id": str(orden.id),
                    "historia_id": str(orden.historia_id),
                    "profesional_nombre": orden.profesional.nombre_completo if orden.profesional else "",
                    "fecha": timezone.localtime(orden.created_at).date().isoformat(),
                    "contenido": orden.contenido,
                },
            )
        except WhatsAppNoDisponibleError as exc:
            # NUMERO_PROPIO_NO_DISPONIBLE: el numero de la clinica fallo; el usuario confirma si usa el de CliniQ.
            return Response({"error": str(exc), "code": exc.code}, status=status.HTTP_403_FORBIDDEN)
        except ValueError:
            return Response(
                {"error": "Webhook no configurado", "code": "WEBHOOK_NOT_CONFIGURED"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except requests.RequestException as exc:
            logger.exception("Fallo enviando orden médica %s al webhook: %s", orden.id, exc)
            return Response(
                {"error": "No se pudo contactar el webhook", "code": "WEBHOOK_ERROR"},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response({"enviado": True}, status=status.HTTP_200_OK)


class AnotacionZonaViewSet(
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    GenericViewSet,
):
    serializer_class = AnotacionZonaSerializer
    queryset = AnotacionZona.objects.select_related("nota", "nota__historia", "nota__historia__clinica", "diagrama").all()
    http_method_names = ["get", "post", "patch", "delete"]

    def get_permissions(self):
        if self.action in {"create", "partial_update", "destroy"}:
            return [RequirePermission("historia.notas.crear")()]
        return [RequirePermission("historia.ver")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(nota__historia__clinica=user.clinica)
        nota_id = self.request.query_params.get("nota")
        if self.action == "list":
            if not nota_id:
                return queryset.none()
            queryset = queryset.filter(nota_id=nota_id, activo=True)
        return queryset

    def perform_create(self, serializer):
        nota = serializer.validated_data.get("nota")
        exigir_documentable(self.request.user, nota)
        anotacion = serializer.save()
        # Una marca siempre queda en un diagrama de la pestaña.
        zonas_nota.agregar(nota, [str(anotacion.diagrama_id)])

    def perform_update(self, serializer):
        exigir_documentable(self.request.user, serializer.instance.nota)
        if "nota" in serializer.validated_data and serializer.validated_data["nota"] != serializer.instance.nota:
            raise serializers.ValidationError({"nota": "No se puede mover una zona a otra nota."})
        serializer.save()

    def perform_destroy(self, instance):
        exigir_documentable(self.request.user, instance.nota)
        instance.activo = False
        instance.save(update_fields=["activo", "updated_at"])


class ConsumoInsumoViewSet(mixins.ListModelMixin, mixins.DestroyModelMixin, GenericViewSet):
    serializer_class = ConsumoInsumoSerializer
    queryset = ConsumoInsumo.objects.select_related(
        "nota", "nota__historia", "nota__historia__clinica", "insumo"
    ).all()
    http_method_names = ["get", "post", "delete"]

    def get_permissions(self):
        if self.action == "create":
            return [RequirePermission("inventario.consumo.registrar")()]
        if self.action == "destroy":
            # Quien registra consumos corrige los de la atención en curso, como con
            # las fotos; `perform_destroy` exige la nota abierta si no tiene
            # `inventario.consumo.eliminar` (06/11/2026).
            return [RequireAnyPermission("inventario.consumo.eliminar", "inventario.consumo.registrar")()]
        return [RequirePermission("historia.ver")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(nota__historia__clinica=user.clinica)
        nota_id = self.request.query_params.get("nota")
        if self.action == "list":
            if not nota_id:
                return queryset.none()
            queryset = queryset.filter(nota_id=nota_id, activo=True)
        elif self.action == "destroy":
            # Un consumo ya revertido responde 404 en vez de devolver el stock otra vez.
            queryset = queryset.filter(activo=True)
        return queryset

    def create(self, request, *args, **kwargs):
        serializer = RegistrarConsumoInsumoSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        exigir_documentable(request.user, serializer.validated_data["nota"])
        consumo = registrar_consumo_insumo(
            nota=serializer.validated_data["nota"],
            insumo=serializer.validated_data["insumo"],
            cantidad=serializer.validated_data["cantidad"],
            user=request.user,
            notas=serializer.validated_data.get("notas", ""),
            sede=serializer.validated_data.get("sede"),
        )
        return Response(ConsumoInsumoSerializer(consumo).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        puede_eliminar = user_has_permission(self.request.user, "inventario.consumo.eliminar", request=self.request)
        exigir_documentable(self.request.user, instance.nota, en_borrador=not puede_eliminar)
        eliminar_consumo_insumo(instance, self.request.user)


class TipoHistoriaViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                          mixins.UpdateModelMixin, GenericViewSet):
    """Tipos de historia de la clínica (docs/plan-tipos-de-historia.md). Los lee
    quien atiende o cotiza; los edita quien edita la configuración de la clínica.
    No se borran: se desactivan, porque las notas los referencian."""

    serializer_class = TipoHistoriaSerializer
    http_method_names = ["get", "post", "patch", "head", "options"]
    pagination_class = None

    def get_permissions(self):
        if self.action in {"create", "partial_update", "update", "desde_plantilla", "catalogo"}:
            return [RequirePermission("clinicas.editar")()]
        return [IsAuthenticated()]

    def _clinica(self):
        clinica = get_clinica_activa(self.request)
        if clinica is None:
            raise serializers.ValidationError({"clinica": "No hay clínica activa para esta solicitud."})
        return clinica

    def _asegurar(self, clinica):
        # Antes del primer tipo propio, los que reproducen lo de hoy: si no, la
        # clínica perdería sus pestañas de siempre al crear uno.
        for uso in TipoHistoria.Uso.values:
            tipos_historia.asegurar_tipos(clinica, uso)

    def get_queryset(self):
        clinica = self._clinica()
        if self.action == "list":
            self._asegurar(clinica)
        queryset = TipoHistoria.objects.filter(clinica=clinica).prefetch_related("roles", "servicios")
        uso = self.request.query_params.get("uso")
        if uso:
            queryset = queryset.filter(uso=uso)
        if self.request.query_params.get("inactivos") != "1":
            queryset = queryset.filter(activo=True)
        return queryset.order_by("uso", "orden", "nombre")

    def _siguiente_orden(self, clinica, uso):
        ultimo = TipoHistoria.objects.filter(clinica=clinica, uso=uso).order_by("-orden").values_list("orden", flat=True).first()
        return (ultimo or 0) + 1

    def perform_create(self, serializer):
        clinica = self._clinica()
        self._asegurar(clinica)
        uso = serializer.validated_data.get("uso", TipoHistoria.Uso.ATENCION)
        tipo = serializer.save(clinica=clinica, orden=self._siguiente_orden(clinica, uso))
        registrar_accion(self.request, "tipo_historia.crear", tipo, {"nombre": tipo.nombre})

    def perform_update(self, serializer):
        tipo = serializer.save()
        registrar_accion(self.request, "tipo_historia.editar", tipo, {"nombre": tipo.nombre})

    @action(detail=False, methods=["get"], url_path="plantillas")
    def plantillas(self, request):
        return Response(plantillas_historia.listar())

    @action(detail=False, methods=["post"], url_path="desde_plantilla")
    def desde_plantilla(self, request):
        clave = request.data.get("plantilla")
        if clave not in plantillas_historia.PLANTILLAS:
            raise serializers.ValidationError({"plantilla": "Plantilla desconocida."})
        plantilla = plantillas_historia.PLANTILLAS[clave]
        clinica = self._clinica()
        self._asegurar(clinica)
        nombre = (request.data.get("nombre") or plantilla["nombre"]).strip()[:80] or plantilla["nombre"]
        tipo = TipoHistoria.objects.create(
            clinica=clinica,
            nombre=nombre,
            uso=plantilla["uso"],
            secciones=plantillas_historia.secciones_de(clave),
            vista=plantilla.get("vista", TipoHistoria.Vista.COMPLETA),
            orden=self._siguiente_orden(clinica, plantilla["uso"]),
        )
        registrar_accion(request, "tipo_historia.crear", tipo, {"nombre": tipo.nombre, "plantilla": clave})
        return Response(self.get_serializer(tipo).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["get"], url_path="catalogo")
    def catalogo(self, request):
        """Lo que el editor ofrece: secciones del sistema por uso, tipos de campo, y
        los roles y servicios de la clínica para proponer el tipo. Van aquí y no
        en sus listados, que piden permisos de ver roles o el catálogo.
        Los tratamientos son un atajo para elegir de una vez sus procedimientos:
        el tipo se sigue proponiendo por servicio."""
        from apps.clinicas.models import Servicio, TratamientoCatalogo
        from apps.users.models import Rol

        clinica = self._clinica()
        tratamientos = (
            TratamientoCatalogo.objects.filter(clinica=clinica, activo=True)
            .prefetch_related("items")
            .order_by("nombre")
        )
        return Response({
            "roles": [
                {"id": str(r.id), "nombre": r.nombre}
                for r in Rol.objects.filter(clinica=clinica, activo=True).order_by("nombre")
            ],
            "servicios": [
                {"id": str(s.id), "nombre": s.nombre}
                for s in Servicio.objects.filter(clinica=clinica, activo=True).order_by("nombre")
            ],
            "tratamientos": [
                {
                    "id": str(t.id),
                    "nombre": t.nombre,
                    "procedimientos": [str(i.procedimiento_id) for i in sorted(t.items.all(), key=lambda i: i.orden)],
                }
                for t in tratamientos
            ],
            "secciones_sistema": [
                {"clave": clave, "titulo": titulo, "usos": sorted(usos)}
                for clave, (titulo, usos) in tipos_historia.SECCIONES_SISTEMA.items()
            ],
            "tipos_campo": [{"tipo": t, "nombre": n} for t, n in tipos_historia.TIPOS_CAMPO.items()],
        })
