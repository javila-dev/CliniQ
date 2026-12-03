import logging
from uuid import UUID

from django.contrib.auth import get_user_model

User = get_user_model()
from django.db import IntegrityError, transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.decorators import action
from rest_framework.exceptions import MethodNotAllowed, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from apps.clinicas.models import (
    Campana,
    CampanaItem,
    Clinica,
    DiagramaCorporal,
    FormaDePago,
    GrupoZonas,
    GrupoZonasDiagrama,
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
from apps.clinicas.serializers import (
    AdminTenantCreateSerializer,
    AdminTenantSerializer,
    AdminTenantUpdateSerializer,
    AdminTenantUsuarioSerializer,
    CrearAdminTenantSerializer,
    CampanaItemSerializer,
    CampanaSerializer,
    ClinicaRecordatorioConfigSerializer,
    ClinicaSerializer,
    ClinicaSlotIntervalSerializer,
    DiagramaCorporalSerializer,
    FormaDePagoSerializer,
    GrupoZonasSerializer,
    GrupoZonasDiagramaSerializer,
    MiClinicaSerializer,
    PasoProtocoloSerializer,
    PlantillaAsistenciaSerializer,
    PlanPublicoSerializer,
    PlanSerializer,
    PlanUsageSerializer,
    ProcedimientoSerializer,
    RecursoSerializer,
    SedeSerializer,
    ServicioSerializer,
    ServicioConsentimientoSerializer,
    ServicioDiagramaSerializer,
    ServicioGrupoZonasSerializer,
    TipoSesionSerializer,
    TratamientoCatalogoSerializer,
    sede_tiene_citas,
)
from apps.consentimientos.models import PlantillaAsistencia
from apps.configuracion.models import DocumensoConsentimientoTemplate
from apps.core.logging import registrar_accion
from apps.core.models import LogAccion
from apps.core.serializers import LogAccionSerializer
from apps.clinicas.preparacion import (
    construir_preparacion,
    guardar_preferencias,
    marcar_como_profesional,
    procedimientos_sin_profesional as _procedimientos_sin_profesional,
    profesionales_activos as _profesionales_activos,
)
from apps.core.storage import delete_public_file, get_public_url, upload_public_file
from apps.users.authorization import user_has_permission, user_sede_ids_acotadas
from apps.users.permissions import (
    HasClinicamente,
    IsAdmin,
    IsSuperAdmin,
    RequireAnyPermission,
    RequirePermission,
    get_clinica_activa,
)


logger = logging.getLogger(__name__)



class ClinicaViewSet(ModelViewSet):
    serializer_class = ClinicaSerializer
    http_method_names = ["get", "patch", "post", "delete", "head", "options"]
    search_fields = ("nombre", "nit")
    ordering_fields = ("nombre", "created_at")
    queryset = Clinica.objects.prefetch_related("sedes").all().order_by("nombre")

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol == "superadmin":
            return queryset
        if user.clinica_id:
            return queryset.filter(id=user.clinica_id)
        return queryset.none()

    def create(self, request, *args, **kwargs):
        raise MethodNotAllowed("POST")

    def destroy(self, request, *args, **kwargs):
        raise MethodNotAllowed("DELETE")

    def get_permissions(self):
        if self.action in {
            "partial_update", "update", "slot_interval", "recordatorio_config", "mi_clinica_logo", "clinica_logo",
            "asignar_profesionales_a_procedimientos", "preparacion", "preparacion_yo_atiendo",
        }:
            permission_classes = (RequirePermission("clinicas.editar"),)
        elif self.action == "asignar_plan":
            permission_classes = (IsSuperAdmin,)
        elif self.action == "plan_usage":
            # Cupo del plan (sedes, usuarios): lo consultan Configuración → Plan y
            # Sedes; no es solo del administrador.
            permission_classes = (RequireAnyPermission("clinicas.ver", "clinicas.editar", "sedes.ver"),)
        elif self.action == "mi_clinica":
            # El GET trae nombre, logo y módulos habilitados que necesita toda la
            # app (agenda, atención, banner de prueba): no exige `clinicas.ver`.
            permission_classes = (
                (RequirePermission("clinicas.editar"),)
                if self.request.method.lower() == "patch"
                else (IsAuthenticated,)
            )
        else:
            permission_classes = (RequirePermission("clinicas.ver"),)
        return [permission() for permission in permission_classes]

    def get_serializer_class(self):
        if self.action == "slot_interval":
            return ClinicaSlotIntervalSerializer
        if self.action == "recordatorio_config":
            return ClinicaRecordatorioConfigSerializer
        if self.action == "mi_clinica":
            return MiClinicaSerializer
        return super().get_serializer_class()

    def _get_request_clinica(self):
        clinica = get_clinica_activa(self.request)
        if clinica is None:
            raise ValidationError({"error": "No hay clínica activa para esta solicitud.", "code": "CLINICA_REQUERIDA"})
        return get_object_or_404(Clinica.objects.prefetch_related("sedes"), id=clinica.id)

    @action(detail=True, methods=["get", "patch"], url_path="slot_interval")
    def slot_interval(self, request, pk=None):
        clinica = self.get_object()
        if request.method.lower() == "patch":
            serializer = self.get_serializer(clinica, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
        else:
            serializer = self.get_serializer(clinica)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "patch"], url_path="recordatorio_config")
    def recordatorio_config(self, request, pk=None):
        clinica = self.get_object()
        if request.method.lower() == "patch":
            serializer = self.get_serializer(clinica, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
        else:
            serializer = self.get_serializer(clinica)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=False, methods=["get"], url_path="procedimientos-sin-profesional")
    def procedimientos_sin_profesional(self, request):
        """Resumen previo a activar el filtro por procedimiento."""
        clinica = self._get_request_clinica()
        return Response({
            "procedimientos": [
                {"id": str(procedimiento.id), "nombre": procedimiento.nombre}
                for procedimiento in _procedimientos_sin_profesional(clinica)
            ],
            "total_profesionales": _profesionales_activos(clinica).count(),
        })

    @action(detail=False, methods=["post"], url_path="asignar-profesionales-a-procedimientos")
    def asignar_profesionales_a_procedimientos(self, request):
        """Asigna todos los profesionales activos a los procedimientos que no tienen ninguno."""
        clinica = self._get_request_clinica()
        profesionales = list(_profesionales_activos(clinica))
        if not profesionales:
            raise ValidationError(
                {"error": "No hay profesionales activos a quienes asignar.", "code": "SIN_PROFESIONALES"}
            )
        procedimientos = _procedimientos_sin_profesional(clinica)
        with transaction.atomic():
            for colaborador in profesionales:
                colaborador.especialidades.add(*procedimientos)
        return Response({
            "procedimientos_actualizados": len(procedimientos),
            "profesionales": len(profesionales),
        })

    @action(detail=False, methods=["get"], url_path="setup-checklist")
    def setup_checklist(self, request):
        """Estado de "Preparar mi clínica", calculado desde los datos reales."""
        clinica = self._get_request_clinica()
        return Response(construir_preparacion(clinica, request.user))

    @action(detail=False, methods=["post"], url_path="preparacion")
    def preparacion(self, request):
        """Guarda qué vende la clínica y qué pasos opcionales se omiten o se restauran."""
        clinica = self._get_request_clinica()
        guardar_preferencias(
            clinica,
            modelo=request.data.get("modelo"),
            omitir=request.data.get("omitir"),
            restaurar=request.data.get("restaurar"),
        )
        return Response(construir_preparacion(clinica, request.user))

    @action(detail=False, methods=["post"], url_path="preparacion/yo-atiendo")
    def preparacion_yo_atiendo(self, request):
        """Atajo para quien configura y también atiende pacientes."""
        clinica = self._get_request_clinica()
        marcar_como_profesional(request.user, clinica)
        return Response(construir_preparacion(clinica, request.user))

    def mi_clinica(self, request):
        clinica = self._get_request_clinica()
        if request.method.lower() == "patch":
            serializer = self.get_serializer(clinica, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
        else:
            serializer = self.get_serializer(clinica)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def _save_or_delete_logo(self, request, clinica):
        if request.method.lower() == "post":
            logo = request.FILES.get("logo")
            if logo is None:
                raise ValidationError({"logo": "Debes adjuntar un archivo en el campo logo."})
            if logo.content_type not in {"image/png", "image/jpeg", "image/jpg"}:
                raise ValidationError({"logo": "Solo se permiten archivos PNG o JPG."})
            previous_path = clinica.logo.name if clinica.logo else ""
            path = clinica.logo.field.generate_filename(clinica, logo.name)
            upload_public_file(logo.read(), path, logo.content_type or "application/octet-stream")
            clinica.logo = path
            clinica.save(update_fields=["logo", "updated_at"])
            if previous_path and previous_path != path:
                delete_public_file(previous_path)
            return Response({"logo_url": get_public_url(path)}, status=status.HTTP_200_OK)

        if clinica.logo:
            delete_public_file(clinica.logo.name)
            clinica.logo = None
            clinica.save(update_fields=["logo", "updated_at"])
        return Response({"logo_url": None}, status=status.HTTP_200_OK)

    def mi_clinica_logo(self, request):
        clinica = self._get_request_clinica()
        return self._save_or_delete_logo(request, clinica)

    def clinica_logo(self, request, pk=None):
        clinica = self.get_object()
        return self._save_or_delete_logo(request, clinica)

    def plan_usage(self, request):
        from apps.users.services import contar_usuarios_que_ocupan_cupo

        clinica = self._get_request_clinica()
        plan = getattr(clinica, "plan_vigente", None)  # en prueba, el plan de prueba

        activos = contar_usuarios_que_ocupan_cupo(clinica)
        sedes_activas = Sede.objects.filter(clinica=clinica, activo=True).count()

        sin_limite_usuarios = plan is None or plan.max_usuarios == 0
        sin_limite_sedes = plan is None or plan.max_sedes == 0

        if sin_limite_usuarios:
            slots_usuarios = None
            puede_agregar = True
        else:
            slots_usuarios = max(0, plan.max_usuarios - activos)
            puede_agregar = activos < plan.max_usuarios

        if sin_limite_sedes:
            slots_sedes = None
            puede_agregar_sede = True
        else:
            slots_sedes = max(0, plan.max_sedes - sedes_activas)
            puede_agregar_sede = sedes_activas < plan.max_sedes

        data = {
            "plan": PlanSerializer(plan).data if plan else None,
            "usuarios_activos": activos,
            "puede_agregar": puede_agregar,
            "slots_disponibles": slots_usuarios,
            "sin_limite": sin_limite_usuarios,
            "sedes_activas": sedes_activas,
            "puede_agregar_sede": puede_agregar_sede,
            "slots_disponibles_sedes": slots_sedes,
            "sin_limite_sedes": sin_limite_sedes,
        }
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["patch"], url_path="asignar_plan")
    def asignar_plan(self, request, pk=None):
        clinica = self.get_object()
        plan_id = request.data.get("plan")
        if plan_id in (None, ""):
            clinica.plan = None
        else:
            clinica.plan = get_object_or_404(Plan, id=plan_id)
        clinica.save(update_fields=["plan", "updated_at"])
        return Response(ClinicaSerializer(clinica, context={"request": request}).data, status=status.HTTP_200_OK)


def _provisionar_admin_tenant(request, clinica, email):
    """Crea el usuario admin de una clinica, genera su link de invitacion y lo
    deja registrado en el historial. Devuelve (user, url, email_enviado).

    El caller es responsable de validar que el email no exista y de envolver la
    llamada en una transaccion.
    """
    from apps.users.rbac import ensure_default_roles_for_clinica
    from apps.users.models import Rol
    from apps.users import services as user_services

    ensure_default_roles_for_clinica(clinica)
    rol_admin = Rol.objects.filter(clinica=clinica, slug="admin", activo=True).first()
    admin_user = User(email=email, clinica=clinica, rol="admin", rol_dinamico=rol_admin)
    admin_user.set_unusable_password()
    admin_user.save()

    _, url, email_enviado = user_services.generar_link_invitacion(admin_user)

    registrar_accion(
        request, "usuario.crear", admin_user,
        {
            "resumen": f"Usuario admin {admin_user.email} creado con invitación",
            "usuario_email": admin_user.email,
            "rol": "admin",
            "email_enviado": email_enviado,
        },
        clinica=clinica,
    )
    return admin_user, url, email_enviado


class AdminTenantViewSet(ModelViewSet):
    http_method_names = ["get", "post", "patch", "head", "options"]
    permission_classes = [IsSuperAdmin]
    search_fields = ("nombre", "nit", "email")
    filterset_fields = ("activo",)
    ordering_fields = ("nombre", "created_at")

    def get_queryset(self):
        from django.db.models import Count, Q
        return (
            Clinica.objects.select_related("plan", "suscripcion")
            .annotate(
                total_usuarios=Count("usuarios", distinct=True),
                # "Ocupan cupo": activados + invitaciones pendientes (colaborador activo).
                usuarios_activos=Count(
                    "usuarios",
                    filter=Q(usuarios__activo=True) | Q(usuarios__colaborador__activo=True),
                    distinct=True,
                ),
                total_sedes=Count("sedes", filter=Q(sedes__activo=True), distinct=True),
                # Un tenant sin ningun usuario con rol admin queda "huerfano":
                # nadie puede administrarlo. Se resuelve con la accion crear-admin.
                total_admins=Count(
                    "usuarios",
                    filter=Q(usuarios__rol="admin") | Q(usuarios__rol_dinamico__slug="admin"),
                    distinct=True,
                ),
            )
            .order_by("nombre")
        )

    def get_serializer_class(self):
        if self.action == "create":
            return AdminTenantCreateSerializer
        if self.action in {"update", "partial_update"}:
            return AdminTenantUpdateSerializer
        return AdminTenantSerializer

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "request": self.request}

    # Campos de la clinica cuyo cambio queda registrado en el historial (LogAccion).
    _TENANT_TRACKED_FIELDS = (
        "nombre", "nit", "email", "telefono", "activo", "plan_id",
        "facial_verificacion_override", "modulo_estetico_override",
        "whatsapp_override", "whatsapp_envios_incluidos_override",
        "whatsapp_numero_propio_override", "whatsapp_numeros_incluidos_override",
        "modo_puesta_en_marcha",
    )
    _MODULO_LABELS = {
        "facial_verificacion_override": "Verificación facial",
        "modulo_estetico_override": "Módulo estético",
        "whatsapp_override": "WhatsApp",
        "whatsapp_envios_incluidos_override": "Cupo de envíos de WhatsApp",
        "whatsapp_numero_propio_override": "WhatsApp con número propio",
        "whatsapp_numeros_incluidos_override": "Números propios de WhatsApp incluidos",
        "modo_puesta_en_marcha": "Modo puesta en marcha",
    }

    def create(self, request, *args, **kwargs):
        serializer = AdminTenantCreateSerializer(data=request.data, context=self.get_serializer_context())
        # admin_email es obligatorio y su unicidad se valida aca: si algo falla,
        # no se persiste ninguna clinica (nada de tenants huerfanos sin admin).
        serializer.is_valid(raise_exception=True)
        admin_email = serializer.validated_data["admin_email"].strip()

        with transaction.atomic():
            clinica = serializer.save()
            registrar_accion(
                request, "tenant.crear", clinica,
                {"resumen": f"Clínica «{clinica.nombre}» creada"},
                clinica=clinica,
            )
            _provisionar_admin_tenant(request, clinica, admin_email)

        clinica_data = self.get_queryset().get(pk=clinica.pk)
        return Response(AdminTenantSerializer(clinica_data).data, status=status.HTTP_201_CREATED)

    def partial_update(self, request, pk=None):
        clinica = self.get_object()
        antes = {f: getattr(clinica, f) for f in self._TENANT_TRACKED_FIELDS}
        serializer = AdminTenantUpdateSerializer(clinica, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        clinica.refresh_from_db()
        self._registrar_cambios_tenant(request, clinica, antes)
        clinica_data = self.get_queryset().get(pk=clinica.pk)
        return Response(AdminTenantSerializer(clinica_data).data, status=status.HTTP_200_OK)

    def _registrar_cambios_tenant(self, request, clinica, antes):
        def _plain(value):
            return str(value) if isinstance(value, UUID) else value

        despues = {f: getattr(clinica, f) for f in antes}
        cambios = {
            f: {"antes": _plain(antes[f]), "despues": _plain(despues[f])}
            for f in antes
            if antes[f] != despues[f]
        }
        if not cambios:
            return

        if "activo" in cambios:
            cambios.pop("activo")
            registrar_accion(
                request,
                "tenant.activar" if clinica.activo else "tenant.desactivar",
                clinica,
                {"resumen": f"Clínica {'activada' if clinica.activo else 'desactivada'}"},
                clinica=clinica,
            )

        if "plan_id" in cambios:
            cambios.pop("plan_id")
            plan_nombre = clinica.plan.nombre if clinica.plan_id else "sin plan"
            registrar_accion(
                request, "tenant.plan_cambiar", clinica,
                {"resumen": f"Plan cambiado a {plan_nombre}", "plan": plan_nombre},
                clinica=clinica,
            )

        for f in [c for c in cambios if c in self._MODULO_LABELS]:
            cambios.pop(f)
            valor = getattr(clinica, f)
            if f == "modo_puesta_en_marcha":
                estado_texto = "activado" if valor else "desactivado"
            else:
                estado_texto = "según el plan" if valor is None else ("forzado activado" if valor else "forzado desactivado")
            registrar_accion(
                request, "tenant.modulo", clinica,
                {
                    "resumen": f"Add-on «{self._MODULO_LABELS[f]}» {estado_texto}",
                    "modulo": f,
                    "habilitado": valor,
                },
                clinica=clinica,
            )

        if cambios:
            registrar_accion(
                request, "tenant.editar", clinica,
                {"resumen": "Datos de la clínica actualizados", "cambios": cambios},
                clinica=clinica,
            )

    @action(detail=True, methods=["get"], url_path="usuarios")
    def usuarios(self, request, pk=None):
        clinica = self.get_object()
        usuarios = (
            User.objects.filter(clinica=clinica)
            .select_related("rol_dinamico")
            .order_by("-activo", "last_name", "first_name", "email")
        )
        return Response(AdminTenantUsuarioSerializer(usuarios, many=True).data)

    @action(detail=True, methods=["post"], url_path="crear-admin")
    def crear_admin(self, request, pk=None):
        """Resuelve un tenant huerfano: crea su usuario admin y devuelve el link
        de invitacion. No requiere impersonar la clinica."""
        from django.db.models import Q

        clinica = self.get_object()
        serializer = CrearAdminTenantSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"].strip()

        if clinica.usuarios.filter(Q(rol="admin") | Q(rol_dinamico__slug="admin")).exists():
            return Response(
                {"error": "La clínica ya tiene un administrador.", "code": "ADMIN_ALREADY_EXISTS"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if User.objects.filter(email__iexact=email).exists():
            return Response(
                {"error": "Ya existe un usuario con ese email.", "code": "ADMIN_EMAIL_DUPLICATE"},
                status=status.HTTP_400_BAD_REQUEST,
            )

        with transaction.atomic():
            user, url, email_enviado = _provisionar_admin_tenant(request, clinica, email)

        return Response(
            {
                "ok": True,
                "usuario": {"id": str(user.id), "email": user.email},
                "url": url,
                "email_enviado": email_enviado,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=["get"], url_path="historial")
    def historial(self, request, pk=None):
        clinica = self.get_object()
        queryset = (
            LogAccion.objects.filter(clinica=clinica)
            .select_related("clinica", "usuario")
            .order_by("-created_at")
        )

        grupo = request.query_params.get("grupo")
        if grupo == "gestion":
            queryset = queryset.filter(accion__regex=r"^(tenant|usuario|rol|suscripcion)\.")
        elif grupo == "accesos":
            queryset = queryset.filter(accion__startswith="auth.")

        accion = request.query_params.get("accion")
        if accion:
            queryset = queryset.filter(accion__startswith=accion)
        usuario = request.query_params.get("usuario")
        if usuario:
            queryset = queryset.filter(usuario_id=usuario)

        page = self.paginate_queryset(queryset)
        if page is not None:
            return self.get_paginated_response(LogAccionSerializer(page, many=True).data)
        return Response(LogAccionSerializer(queryset, many=True).data)


class PlanViewSet(ModelViewSet):
    serializer_class = PlanSerializer
    queryset = Plan.objects.all()
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_permissions(self):
        if self.action in {"create", "update", "partial_update", "destroy"}:
            return [IsSuperAdmin()]
        return [IsAdmin()]

    def destroy(self, request, pk=None):
        plan = self.get_object()
        if plan.clinicas.filter(activo=True).exists():
            return Response(
                {"error": "No se puede eliminar un plan asignado a clinicas activas.", "code": "PLAN_IN_USE"},
                status=status.HTTP_400_BAD_REQUEST,
            )
        plan.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SedeViewSet(HasClinicamente, ModelViewSet):
    serializer_class = SedeSerializer
    search_fields = ("nombre", "ciudad", "direccion")
    ordering_fields = ("nombre", "ciudad", "created_at")
    queryset = Sede.objects.select_related("clinica").all().order_by("nombre")

    def get_permissions(self):
        if self.action in {"create", "update", "partial_update"}:
            permission_classes = (RequirePermission("sedes.gestionar"),)
        elif self.action == "destroy":
            permission_classes = (RequirePermission("sedes.eliminar"),)
        else:
            # Leer sedes es dato de referencia que necesitan todos los selectores
            # (agenda, cotizaciones, caja...). Exigir `sedes.ver` dejaba vacios esos
            # selectores en roles personalizados que no marcaban esa capacidad.
            # HasClinicamente ya acota el queryset a la clinica activa.
            permission_classes = (IsAuthenticated,)
        return [permission() for permission in permission_classes]

    def get_queryset(self):
        queryset = super().get_queryset()
        activa = self.request.query_params.get("activa")
        ciudad = self.request.query_params.get("ciudad")
        clinica = self.request.query_params.get("clinica")

        if activa is not None:
            queryset = queryset.filter(activo=activa.lower() == "true")
        if ciudad:
            queryset = queryset.filter(ciudad__iexact=ciudad)
        if clinica and self.request.user.rol == "superadmin":
            queryset = queryset.filter(clinica_id=clinica)
        # Usuarios acotados a sedes (perfil de colaborador) solo ven las suyas;
        # quien gestiona sedes necesita verlas todas en configuracion.
        if not user_has_permission(self.request.user, "sedes.gestionar", request=self.request):
            sede_ids = user_sede_ids_acotadas(self.request.user)
            if sede_ids is not None:
                queryset = queryset.filter(id__in=sede_ids)
        return queryset

    def perform_create(self, serializer):
        clinica = serializer.validated_data.get("clinica")
        if clinica is None:
            clinica_id = self.request.headers.get("X-Clinica-Id", "").strip() or getattr(self.request.user, "clinica_id", None)
            if not clinica_id:
                raise ValidationError({"clinica": "No se pudo determinar la clinica."})
            clinica = get_object_or_404(Clinica, pk=clinica_id)
        if clinica and clinica.pk:
            self._validar_limite_de_sedes(clinica.pk)
        serializer.save(clinica=clinica)

    def perform_update(self, serializer):
        # Reactivar una sede también ocupa cupo del plan (M1-27).
        if serializer.validated_data.get("activo") is True and not serializer.instance.activo:
            self._validar_limite_de_sedes(serializer.instance.clinica_id)
        serializer.save()

    @staticmethod
    def _validar_limite_de_sedes(clinica_id):
        c = Clinica.objects.select_related("plan").filter(pk=clinica_id).first()
        if c and c.plan_vigente and c.plan_vigente.max_sedes > 0:
            total_activas = c.sedes.filter(activo=True).count()
            if total_activas >= c.plan_vigente.max_sedes:
                raise ValidationError(
                    f"La clínica alcanzó el límite de {c.plan_vigente.max_sedes} sedes de su plan '{c.plan_vigente.nombre}'."
                )

    def perform_destroy(self, instance):
        if sede_tiene_citas(instance):
            raise ValidationError({"error": "No se puede eliminar una sede con citas asociadas."})
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError({
                "error": "La sede tiene cabinas, consultorios o equipos. Elimínalos primero o desactiva la sede.",
                "code": "SEDE_CON_RECURSOS",
            })


class FormaDePagoViewSet(ModelViewSet):
    serializer_class = FormaDePagoSerializer
    queryset = FormaDePago.objects.select_related("clinica").all()
    ordering_fields = ("orden", "nombre", "created_at")
    filterset_fields = ("activo", "tipo_base")

    def get_permissions(self):
        if self.action in {"create", "update", "partial_update", "destroy"}:
            return [RequirePermission("configuracion.formas_pago.gestionar")()]
        # Leer el catálogo no exige `configuracion.formas_pago.ver`: lo usan
        # cotizaciones, cobros, cartera y la puesta en marcha, y un rol
        # personalizado sin permisos de configuración igual necesita los
        # dropdowns. El queryset ya queda acotado a la clínica activa.
        return [IsAuthenticated()]

    def get_queryset(self):
        queryset = super().get_queryset()
        clinica = get_clinica_activa(self.request)
        if clinica is not None:
            queryset = queryset.filter(clinica=clinica)
        elif self.request.user.rol != "superadmin":
            queryset = queryset.none()
        return queryset

    def perform_create(self, serializer):
        clinica = get_clinica_activa(self.request)
        if clinica is None:
            raise ValidationError({"clinica": "No hay una clínica activa.", "code": "CLINICA_REQUERIDA"})
        serializer.save(clinica=clinica)

    def perform_destroy(self, instance):
        if instance.es_sistema:
            raise ValidationError(
                {"error": "Esta forma de pago viene por defecto: desactívala en vez de eliminarla.", "code": "FORMA_PAGO_SISTEMA"}
            )
        try:
            instance.delete()
        except ProtectedError:
            raise ValidationError(
                {"error": "No se puede eliminar: ya tiene pagos o cuotas registrados. Desactívala en su lugar.", "code": "FORMA_PAGO_EN_USO"}
            )


class ClinicaWriteMixin:
    def _get_write_clinica(self):
        clinica_header = self.request.headers.get("X-Clinica-Id", "").strip()
        clinica_id = clinica_header or self.request.data.get("clinica")
        user = self.request.user

        if clinica_id:
            clinica = get_object_or_404(Clinica, id=clinica_id)
            if user.rol != "superadmin" and str(clinica.id) != str(user.clinica_id):
                raise ValidationError({"clinica": "No tienes permiso para asignar recursos a esta clinica."})
            return clinica

        if getattr(user, "clinica_id", None):
            return get_object_or_404(Clinica, id=user.clinica_id)

        raise ValidationError(
            {
                "clinica": "Debes enviar X-Clinica-Id para esta operacion.",
                "code": "CLINICA_REQUERIDA",
            }
        )


def sedes_con_recursos(clinica_id):
    # Orden fijo: dos reacomodos a la vez bloquean las salas en el mismo orden.
    return list(Sede.objects.filter(clinica_id=clinica_id, recursos__isnull=False).distinct().order_by("id"))


class RecursoViewSet(HasClinicamente, ModelViewSet):
    """Salas y equipos de las sedes (docs/plan-salas-y-equipos.md).

    Leerlos es dato de referencia para la agenda y los selectores: cualquiera
    autenticado de la clínica. Crearlos y editarlos: `sedes.gestionar`. Cada
    cambio reacomoda las citas futuras de la sede.
    """

    serializer_class = RecursoSerializer
    queryset = Recurso.objects.select_related("sede").prefetch_related(
        "horarios", "procedimientos_del_equipo",
    ).order_by("sede__nombre", "tipo", "orden", "nombre")

    def get_permissions(self):
        if self.action in {"list", "retrieve"}:
            return [IsAuthenticated()]
        if self.action == "previsualizar":
            return [RequireAnyPermission("sedes.gestionar", "servicios.gestionar")()]
        return [RequirePermission("sedes.gestionar")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params
        if params.get("sede"):
            queryset = queryset.filter(sede_id=params["sede"])
        if params.get("tipo"):
            queryset = queryset.filter(tipo=params["tipo"])
        if params.get("activo") is not None and params.get("activo") != "":
            queryset = queryset.filter(activo=params["activo"].lower() == "true")
        return queryset

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "clinica": get_clinica_activa(self.request)}

    def _reacomodar(self, *sedes):
        from apps.agenda.recursos import reasignar_citas_futuras

        unicas = {s.id: s for s in sedes if s is not None}
        return reasignar_citas_futuras([unicas[k] for k in sorted(unicas)])

    @transaction.atomic
    def perform_create(self, serializer):
        clinica = get_clinica_activa(self.request)
        if clinica is None:
            raise ValidationError({"clinica": "No hay una clínica activa.", "code": "CLINICA_REQUERIDA"})
        recurso = serializer.save(clinica=clinica)
        self._reacomodar(recurso.sede)

    @transaction.atomic
    def perform_update(self, serializer):
        sede_anterior = serializer.instance.sede
        recurso = serializer.save()
        self._reacomodar(sede_anterior, recurso.sede)

    @transaction.atomic
    def perform_destroy(self, instance):
        from apps.agenda.models import CitaRecurso

        if CitaRecurso.objects.filter(recurso=instance).exists():
            raise ValidationError({
                "error": "Ya tiene citas. Desactívalo en lugar de eliminarlo.",
                "code": "RECURSO_CON_CITAS",
            })
        sede = instance.sede
        # Un procedimiento "solo estas salas" que se queda sin ninguna en su
        # lista ya funcionaba como "cualquiera"; se guarda así para que el
        # formulario no quede pidiendo elegir una sala que no existe.
        solo_esta = list(
            Servicio.objects.filter(salas=instance, necesita_sala=Servicio.NecesitaSala.ALGUNAS)
            .annotate(total_salas=Count("salas"))
            .filter(total_salas=1)
            .values_list("id", flat=True)
        )
        instance.delete()
        Servicio.objects.filter(id__in=solo_esta).update(necesita_sala=Servicio.NecesitaSala.CUALQUIERA)
        self._reacomodar(sede)

    @action(detail=True, methods=["post"], url_path="no_disponible")
    @transaction.atomic
    def no_disponible(self, request, pk=None):
        """"No disponible…": bloqueo ya aprobado de esta sala o equipo (equipo en
        mantenimiento, que no llegó). Las citas afectadas se reacomodan; las que
        no caben quedan con "Falta"."""
        from apps.agenda.models import BloqueoAgenda
        from apps.agenda.serializers import BloqueoAgendaSerializer

        recurso = self.get_object()
        # Como al agendar: nadie toma esta sala o equipo mientras se bloquea.
        Recurso.objects.select_for_update().filter(pk=recurso.pk).exists()
        entrada = request.data.dict() if hasattr(request.data, "dict") else dict(request.data)
        datos = BloqueoAgendaSerializer(
            data={**entrada, "recurso": str(recurso.id), "profesional": None}, context={"request": request},
        )
        datos.is_valid(raise_exception=True)
        ahora = timezone.now()
        bloqueo = datos.save(
            clinica=recurso.clinica,
            sede=recurso.sede,
            recurso=recurso,
            estado=BloqueoAgenda.Estado.APROBADO,
            creado_por=request.user,
            aprobado_por=request.user,
            aprobado_en=ahora,
        )
        resumen = self._reacomodar(recurso.sede)
        return Response(
            {"bloqueo": BloqueoAgendaSerializer(bloqueo, context={"request": request}).data, "citas": resumen},
            status=status.HTTP_201_CREATED,
        )

    @action(detail=False, methods=["post"], url_path="previsualizar")
    def previsualizar(self, request):
        """Qué pasaría con las citas ya agendadas si se guarda un cambio, sin
        guardarlo: `{"recurso_id"?, "recurso": {...}}` (crear o editar una sala o
        un equipo) o `{"procedimiento_id", "procedimiento": {necesita_sala,
        salas, equipos}}`. Responde cuántas citas futuras se revisan y cuáles
        quedarían sin sala o equipo."""
        from apps.agenda.recursos import reasignar_citas_futuras

        clinica = get_clinica_activa(request)
        if clinica is None:
            raise ValidationError({"clinica": "No hay una clínica activa.", "code": "CLINICA_REQUERIDA"})
        with transaction.atomic():
            if "procedimiento" in request.data:
                servicio = get_object_or_404(Servicio, pk=request.data.get("procedimiento_id"), clinica=clinica)
                serializer = ServicioSerializer(
                    servicio, data=request.data["procedimiento"], partial=True, context={"request": request},
                )
                serializer.is_valid(raise_exception=True)
                serializer.save()
                sedes = sedes_con_recursos(clinica.id)
            elif "recurso" in request.data:
                instancia = None
                if request.data.get("recurso_id"):
                    instancia = get_object_or_404(Recurso, pk=request.data["recurso_id"], clinica=clinica)
                serializer = RecursoSerializer(
                    instancia, data=request.data["recurso"], partial=instancia is not None,
                    context={"request": request, "clinica": clinica},
                )
                serializer.is_valid(raise_exception=True)
                sede_anterior = instancia.sede if instancia is not None else None
                recurso = serializer.save(**({} if instancia is not None else {"clinica": clinica}))
                sedes = [s for s in dict.fromkeys([sede_anterior, recurso.sede]) if s is not None]
            else:
                raise ValidationError({"error": "Envía el cambio de un procedimiento o de una cabina, consultorio o equipo."})
            resumen = reasignar_citas_futuras(sedes)
            transaction.set_rollback(True)
        return Response(resumen)


class ServicioViewSet(ClinicaWriteMixin, HasClinicamente, ModelViewSet):
    serializer_class = ServicioSerializer
    search_fields = ("nombre", "descripcion")
    ordering_fields = ("nombre", "precio", "duracion_min", "created_at")
    queryset = Servicio.objects.select_related("clinica").prefetch_related(
        Prefetch(
            "pasos_protocolo",
            queryset=PasoProtocolo.objects.filter(activo=True).order_by("orden"),
            to_attr="_pasos_protocolo_prefetched",
        ),
        Prefetch(
            "consentimientos_requeridos_set",
            queryset=ServicioConsentimiento.objects.filter(activo=True).select_related("template").order_by("orden"),
            to_attr="_consentimientos_requeridos_prefetched",
        ),
        "salas__sede",
        "equipos__sede",
    ).all().order_by("nombre")

    def get_permissions(self):
        if self.action in {
            "create",
            "update",
            "partial_update",
            "destroy",
            "eliminar_consentimiento",
            "reordenar_consentimientos",
            "paso_detalle",
            "reordenar_pasos",
        }:
            permission_classes = (RequirePermission("servicios.gestionar"),)
        elif self.action in {"consentimientos", "pasos"} and self.request.method.lower() == "post":
            permission_classes = (RequirePermission("servicios.gestionar"),)
        else:
            # Catálogo de referencia para los selectores de agenda, cotizaciones y
            # puesta en marcha: leerlo no exige `servicios.ver` (un rol personalizado
            # sin esa capacidad dejaba vacíos esos selectores). HasClinicamente ya
            # acota el queryset a la clínica activa.
            permission_classes = (IsAuthenticated,)
        return [permission() for permission in permission_classes]

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params
        activo = params.get("activo")
        clinica = params.get("clinica")
        tiene_protocolo = params.get("tiene_protocolo")
        tiene_consentimiento = params.get("tiene_consentimiento")
        tiene_zonas = params.get("tiene_zonas")

        if activo is not None:
            queryset = queryset.filter(activo=activo.lower() == "true")
        if clinica and self.request.user.rol == "superadmin":
            queryset = queryset.filter(clinica_id=clinica)
        if tiene_protocolo is not None:
            queryset = queryset.filter(tiene_protocolo=tiene_protocolo.lower() == "true")
        if tiene_consentimiento is not None:
            con_consentimiento = Exists(
                ServicioConsentimiento.objects.filter(servicio=OuterRef("pk"), activo=True)
            )
            queryset = queryset.filter(con_consentimiento if tiene_consentimiento.lower() == "true" else ~con_consentimiento)
        if tiene_zonas is not None:
            con_zonas = Exists(
                ServicioGrupoZonas.objects.filter(
                    servicio=OuterRef("pk"), activo=True, grupo__diagramas__isnull=False
                )
            )
            queryset = queryset.filter(con_zonas if tiene_zonas.lower() == "true" else ~con_zonas)
        return queryset

    def _debug_validation_error(self, request, serializer, *, instance=None):
        logger.warning(
            "Servicio validation failed path=%s method=%s user_id=%s role=%s instance_id=%s payload=%s errors=%s",
            request.path,
            request.method,
            getattr(request.user, "id", None),
            getattr(request.user, "rol", None),
            getattr(instance, "id", None) if instance is not None else None,
            request.data,
            serializer.errors,
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        if not serializer.is_valid():
            self._debug_validation_error(request, serializer)
            raise ValidationError(serializer.errors)
        self.perform_create(serializer)
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if not serializer.is_valid():
            self._debug_validation_error(request, serializer, instance=instance)
            raise ValidationError(serializer.errors)
        self.perform_update(serializer)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def partial_update(self, request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    def _guardar_con_nombre_unico(self, serializer, clinica, save_kwargs=None):
        nombre = serializer.validated_data.get("nombre")
        if nombre is not None:
            en_uso = Servicio.objects.filter(clinica=clinica, nombre__iexact=nombre.strip())
            if serializer.instance is not None:
                en_uso = en_uso.exclude(pk=serializer.instance.pk)
            if en_uso.exists():
                raise ValidationError({"nombre": ["Ya existe un procedimiento con ese nombre."]})
        try:
            with transaction.atomic():
                serializer.save(**(save_kwargs or {}))
        except IntegrityError:
            # Carrera entre dos escrituras simultáneas: la restricción de BD tiene la última palabra.
            raise ValidationError({"nombre": ["Ya existe un procedimiento con ese nombre."]})

    def perform_create(self, serializer):
        clinica = self._get_write_clinica()
        self._guardar_con_nombre_unico(serializer, clinica, {"clinica": clinica})

    @staticmethod
    def _sala_y_equipos(servicio):
        return (
            servicio.necesita_sala,
            frozenset(servicio.salas.values_list("id", flat=True)),
            frozenset(servicio.equipos.values_list("id", flat=True)),
        )

    @transaction.atomic
    def perform_update(self, serializer):
        # El formulario manda siempre sala y equipos: solo se reacomoda si cambian.
        toca_recursos = any(c in serializer.validated_data for c in ("necesita_sala", "salas", "equipos"))
        antes = self._sala_y_equipos(serializer.instance) if toca_recursos else None
        self._guardar_con_nombre_unico(serializer, serializer.instance.clinica)
        if toca_recursos and self._sala_y_equipos(serializer.instance) != antes:
            # Lo ya agendado de este procedimiento toma sala y equipo; lo que no
            # cabe queda con "Falta sala/equipo" (apps/agenda/recursos.py).
            from apps.agenda.recursos import reasignar_citas_futuras

            reasignar_citas_futuras(sedes_con_recursos(serializer.instance.clinica_id))

    # Datos de negocio que impiden eliminar un procedimiento: (accesores, singular, plural).
    # Su configuración propia (pasos, zonas, consentimientos requeridos, profesionales
    # asignados) no cuenta: se elimina junto con él.
    _USOS_SERVICIO = (
        (("citas",), "cita", "citas"),
        (("items_cotizacion", "items_cotizacion_procedimiento"), "ítem de cotización", "ítems de cotización"),
        (("itemcobro_set",), "cobro", "cobros"),
        (("tratamientos",), "tratamiento de paciente", "tratamientos de pacientes"),
        (("sesiones_tratamiento", "sesiones_completadas"), "sesión de tratamiento", "sesiones de tratamiento"),
        (("consentimientos_pacientes",), "consentimiento de paciente", "consentimientos de pacientes"),
        (("plantillas_consentimiento",), "plantilla de consentimiento", "plantillas de consentimiento"),
        (("tratamientos_catalogo",), "tratamiento del catálogo", "tratamientos del catálogo"),
        (("tipos_sesion",), "tipo de sesión de tratamiento", "tipos de sesión de tratamiento"),
        (("campana_items",), "campaña", "campañas"),
    )

    def _usos_servicio(self, servicio):
        usos = []
        for accesores, singular, plural in self._USOS_SERVICIO:
            pks = set()
            for accesor in accesores:
                pks.update(getattr(servicio, accesor).values_list("pk", flat=True))
            if pks:
                usos.append(f"{len(pks)} {singular if len(pks) == 1 else plural}")
        return usos

    def _respuesta_en_uso(self, usos):
        return Response(
            {
                "detail": (
                    f"No se puede eliminar: está asociado a {', '.join(usos)}. "
                    "Puedes desactivarlo para que deje de usarse."
                ),
                "code": "PROCEDIMIENTO_EN_USO",
                "usos": usos,
            },
            status=status.HTTP_409_CONFLICT,
        )

    def destroy(self, request, *args, **kwargs):
        servicio = self.get_object()
        usos = self._usos_servicio(servicio)
        if usos:
            return self._respuesta_en_uso(usos)
        servicio_id = servicio.pk
        try:
            with transaction.atomic():
                servicio.delete()
        except ProtectedError:
            # Algo se asoció entre la verificación y el borrado.
            return self._respuesta_en_uso(["otros registros"])
        logger.info(
            "Servicio eliminado id=%s nombre=%s clinica_id=%s user_id=%s",
            servicio_id, servicio.nombre, servicio.clinica_id, request.user.id,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def _parse_template_uuid(self, raw_template_id):
        try:
            return UUID(str(raw_template_id))
        except (TypeError, ValueError, AttributeError) as exc:
            raise ValidationError(
                {
                    "template_id": (
                        "Debes enviar el UUID del template configurado en la clinica. "
                        "No uses el id numerico de Documenso."
                    )
                }
            ) from exc

    def _resolve_consentimiento_template(self, servicio, *, template_id=None, template_token=None, tipo=None):
        queryset = DocumensoConsentimientoTemplate.objects.filter(clinica_id=servicio.clinica_id, activo=True)

        if template_id not in (None, ""):
            parsed_template_id = self._parse_template_uuid(template_id)
            template = queryset.filter(id=parsed_template_id).first()
            if template is None:
                raise ValidationError({"template_id": "No existe un template activo configurado con ese id para la clinica."})
            return template

        if template_token:
            template = queryset.filter(template_token=template_token).first()
            if template is None:
                raise ValidationError({"template_token": "No existe un template activo configurado con ese token para la clinica."})
            return template

        if tipo:
            templates = list(queryset.filter(tipo=tipo).order_by("-updated_at", "-created_at")[:2])
            if not templates:
                raise ValidationError({"tipo": "No existe un template activo configurado con ese tipo para la clinica."})
            if len(templates) > 1:
                raise ValidationError(
                    {"tipo": "Hay multiples templates activos con ese tipo. Usa template_id o template_token."}
                )
            return templates[0]

        raise ValidationError(
            {
                "template_id": (
                    "Debes enviar template_id, template_token o tipo para asociar el consentimiento requerido."
                )
            }
        )

    @action(detail=False, methods=["get"], url_path="activos", pagination_class=None)
    def activos(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset().filter(activo=True)).prefetch_related("precios_sede__sede")
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "post"], url_path="consentimientos")
    def consentimientos(self, request, pk=None):
        servicio = self.get_object()
        if request.method.lower() == "get":
            relaciones = servicio.consentimientos_requeridos_set.select_related("template").filter(activo=True).order_by("orden")
            return Response(ServicioConsentimientoSerializer(relaciones, many=True).data, status=status.HTTP_200_OK)

        template_id = request.data.get("template_id") or request.data.get("template")
        template_token = request.data.get("template_token")
        tipo = request.data.get("tipo")
        orden = request.data.get("orden") or servicio.consentimientos_requeridos_set.filter(activo=True).count() + 1
        requiere_firma_cada_vez = bool(request.data.get("requiere_firma_cada_vez", False))
        logger.warning(
            "DEBUG procedimiento consentimiento POST | user_id=%s servicio_id=%s clinica_id=%s payload=%s template_id=%s template_token=%s tipo=%s orden=%s",
            getattr(request.user, "id", None),
            servicio.id,
            servicio.clinica_id,
            request.data,
            template_id,
            template_token,
            tipo,
            orden,
        )
        try:
            template = self._resolve_consentimiento_template(
                servicio,
                template_id=template_id,
                template_token=template_token,
                tipo=tipo,
            )
        except ValidationError as exc:
            logger.warning(
                "DEBUG procedimiento consentimiento 400 | user_id=%s servicio_id=%s clinica_id=%s payload=%s errors=%s",
                getattr(request.user, "id", None),
                servicio.id,
                servicio.clinica_id,
                request.data,
                exc.detail,
            )
            raise
        relacion, created = ServicioConsentimiento.objects.get_or_create(
            servicio=servicio,
            template=template,
            defaults={"orden": orden, "requiere_firma_cada_vez": requiere_firma_cada_vez},
        )
        if not created:
            if not relacion.activo:
                relacion.activo = True
            relacion.orden = orden
            relacion.requiere_firma_cada_vez = requiere_firma_cada_vez
            relacion.save(update_fields=["activo", "orden", "requiere_firma_cada_vez", "updated_at"])
        logger.warning(
            "DEBUG procedimiento consentimiento OK | user_id=%s servicio_id=%s relacion_id=%s template_uuid=%s template_token=%s created=%s orden=%s activo=%s",
            getattr(request.user, "id", None),
            servicio.id,
            relacion.id,
            relacion.template_id,
            relacion.template.template_token,
            created,
            relacion.orden,
            relacion.activo,
        )
        return Response(ServicioConsentimientoSerializer(relacion).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    # Solo un UUID: con `[^/.]+` esta ruta capturaba "consentimientos/reordenar" (M1-31).
    @action(detail=True, methods=["delete"], url_path=r"consentimientos/(?P<template_id>[0-9a-fA-F-]{36})")
    def eliminar_consentimiento(self, request, pk=None, template_id=None):
        servicio = self.get_object()
        parsed_template_id = self._parse_template_uuid(template_id)
        relacion = get_object_or_404(
            ServicioConsentimiento.objects.filter(servicio=servicio, template_id=parsed_template_id, activo=True)
        )
        relacion.activo = False
        relacion.save(update_fields=["activo", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="consentimientos/reordenar")
    def reordenar_consentimientos(self, request, pk=None):
        servicio = self.get_object()
        items = request.data if isinstance(request.data, list) else request.data.get("items", [])
        if not isinstance(items, list):
            raise ValidationError({"items": "Debe ser una lista."})
        with transaction.atomic():
            for item in items:
                template_id = item.get("template_id") or item.get("template")
                template_token = item.get("template_token")
                tipo = item.get("tipo")
                orden = item.get("orden")
                if orden in (None, ""):
                    raise ValidationError({"error": "Cada item debe incluir orden."})
                template = self._resolve_consentimiento_template(
                    servicio,
                    template_id=template_id,
                    template_token=template_token,
                    tipo=tipo,
                )
                updated = ServicioConsentimiento.objects.filter(
                    servicio=servicio,
                    template=template,
                    activo=True,
                ).update(orden=orden)
                if not updated:
                    identificador = template_id or template_token or tipo
                    raise ValidationError({"error": f"No existe template asociado: {identificador}"})
        return Response({"ok": True}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "post"], url_path="pasos")
    def pasos(self, request, pk=None):
        servicio = self.get_object()
        if request.method.lower() == "get":
            pasos = servicio.pasos_protocolo.filter(activo=True).order_by("orden")
            return Response(PasoProtocoloSerializer(pasos, many=True).data, status=status.HTTP_200_OK)

        serializer = PasoProtocoloSerializer(data={**request.data, "servicio": str(servicio.id)})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    # Solo un UUID: con `[^/.]+` esta ruta capturaba "pasos/reordenar" (M1-31).
    @action(detail=True, methods=["patch", "delete"], url_path=r"pasos/(?P<paso_id>[0-9a-fA-F-]{36})")
    def paso_detalle(self, request, pk=None, paso_id=None):
        servicio = self.get_object()
        paso = get_object_or_404(PasoProtocolo.objects.filter(servicio=servicio), id=paso_id)
        if request.method.lower() == "patch":
            serializer = PasoProtocoloSerializer(paso, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            serializer.save()
            return Response(serializer.data, status=status.HTTP_200_OK)

        if paso.sesiones_protocolo.exclude(estado="pendiente").exists():
            raise ValidationError({"error": "No se puede desactivar un paso con sesiones ya ejecutadas o inasistidas."})
        paso.activo = False
        paso.save(update_fields=["activo", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="pasos/reordenar")
    def reordenar_pasos(self, request, pk=None):
        servicio = self.get_object()
        items = request.data if isinstance(request.data, list) else request.data.get("items", [])
        if not isinstance(items, list):
            raise ValidationError({"items": "Debe ser una lista."})
        with transaction.atomic():
            offset = servicio.pasos_protocolo.count() + len(items) + 100
            for item in items:
                paso_id = item.get("id")
                if not paso_id:
                    raise ValidationError({"error": "Cada item debe incluir id y orden."})
                updated = PasoProtocolo.objects.filter(servicio=servicio, id=paso_id).update(
                    orden=item.get("orden", 0) + offset
                )
                if not updated:
                    raise ValidationError({"error": f"No existe paso: {paso_id}"})
            for item in items:
                paso_id = item.get("id")
                orden = item.get("orden")
                if not paso_id or not orden:
                    raise ValidationError({"error": "Cada item debe incluir id y orden."})
                updated = PasoProtocolo.objects.filter(servicio=servicio, id=paso_id).update(orden=orden)
                if not updated:
                    raise ValidationError({"error": f"No existe paso: {paso_id}"})
        return Response({"ok": True}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "post"], url_path="grupos")
    def grupos(self, request, pk=None):
        servicio = self.get_object()
        if request.method == "GET":
            rels = (
                servicio.grupos_zonas
                .filter(activo=True)
                .select_related("grupo")
                .prefetch_related("grupo__diagramas__diagrama")
                .order_by("orden")
            )
            return Response(ServicioGrupoZonasSerializer(rels, many=True).data)

        self._check_gestion_permission(request)
        grupo_id = request.data.get("grupo")
        orden = request.data.get("orden", servicio.grupos_zonas.filter(activo=True).count() + 1)
        grupo = get_object_or_404(GrupoZonas, id=grupo_id, activo=True)
        rel, created = ServicioGrupoZonas.objects.get_or_create(
            servicio=servicio,
            grupo=grupo,
            defaults={"orden": orden},
        )
        if not created:
            rel.activo = True
            rel.orden = orden
            rel.save(update_fields=["activo", "orden", "updated_at"])
        rel_fresh = ServicioGrupoZonas.objects.select_related("grupo").prefetch_related("grupo__diagramas__diagrama").get(pk=rel.pk)
        return Response(ServicioGrupoZonasSerializer(rel_fresh).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["delete"], url_path=r"grupos/(?P<grupo_id>[^/.]+)")
    def eliminar_grupo(self, request, pk=None, grupo_id=None):
        self._check_gestion_permission(request)
        servicio = self.get_object()
        rel = get_object_or_404(ServicioGrupoZonas, servicio=servicio, grupo_id=grupo_id)
        rel.activo = False
        rel.save(update_fields=["activo", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    def _check_gestion_permission(self, request):
        from apps.users.permissions import RequirePermission
        perm = RequirePermission("servicios.gestionar")()
        if not perm.has_permission(request, self):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied()


class GrupoZonasViewSet(ModelViewSet):
    serializer_class = GrupoZonasSerializer
    queryset = GrupoZonas.objects.prefetch_related("diagramas__diagrama").all()
    http_method_names = ["get", "post", "patch", "delete"]

    def get_permissions(self):
        if self.action in {"create", "update", "partial_update", "destroy", "agregar_diagrama", "eliminar_diagrama"}:
            return [RequirePermission("servicios.gestionar")()]
        return [RequirePermission("servicios.ver")()]

    def get_queryset(self):
        qs = super().get_queryset()
        activo = self.request.query_params.get("activo")
        if activo is not None:
            qs = qs.filter(activo=activo.lower() == "true")
        return qs.order_by("nombre")

    @action(detail=True, methods=["post"], url_path="diagramas")
    def agregar_diagrama(self, request, pk=None):
        grupo = self.get_object()
        diagrama_id = request.data.get("diagrama")
        orden = request.data.get("orden", grupo.diagramas.count() + 1)
        diagrama = get_object_or_404(DiagramaCorporal, id=diagrama_id, activo=True)
        rel, _ = GrupoZonasDiagrama.objects.get_or_create(
            grupo=grupo, diagrama=diagrama, defaults={"orden": orden}
        )
        rel.orden = orden
        rel.save(update_fields=["orden", "updated_at"])
        return Response(GrupoZonasDiagramaSerializer(rel).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["delete"], url_path=r"diagramas/(?P<diagrama_id>[^/.]+)")
    def eliminar_diagrama(self, request, pk=None, diagrama_id=None):
        grupo = self.get_object()
        rel = get_object_or_404(GrupoZonasDiagrama, grupo=grupo, diagrama_id=diagrama_id)
        rel.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class DiagramaCorporalViewSet(ModelViewSet):
    serializer_class = DiagramaCorporalSerializer
    queryset = DiagramaCorporal.objects.all().order_by("orden", "nombre")

    def get_permissions(self):
        if self.action in {"create", "update", "partial_update", "destroy"}:
            return [IsSuperAdmin()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = super().get_queryset()
        # En escritura y detalle se necesita el objeto sin importar su estado activo
        if self.action in {"update", "partial_update", "destroy", "retrieve"}:
            return qs
        if self.request.query_params.get("activo", "").lower() == "false":
            return qs
        return qs.filter(activo=True)

    def _save_imagen_publica(self, imagen_file, instance_id: str) -> str:
        import os
        _, ext = os.path.splitext(imagen_file.name)
        path = f"diagramas_corporales/{instance_id}{ext.lower()}"
        upload_public_file(imagen_file.read(), path, imagen_file.content_type or "image/png")
        return path

    def perform_create(self, serializer):
        imagen = self.request.FILES.get("imagen")
        instance = serializer.save(imagen=None)
        if imagen:
            path = self._save_imagen_publica(imagen, str(instance.id))
            instance.imagen = path
            instance.save(update_fields=["imagen"])

    def perform_update(self, serializer):
        imagen = self.request.FILES.get("imagen")
        if imagen:
            instance = serializer.instance
            path = self._save_imagen_publica(imagen, str(instance.id))
            serializer.save(imagen=path)
        else:
            serializer.save()


class ProcedimientoViewSet(ServicioViewSet):
    serializer_class = ProcedimientoSerializer

    def get_queryset(self):
        return super().get_queryset().prefetch_related("colaboradores__user", "grupos_atencion", "precios_sede__sede")


class TratamientoCatalogoViewSet(ClinicaWriteMixin, HasClinicamente, ModelViewSet):
    serializer_class = TratamientoCatalogoSerializer
    search_fields = ("nombre", "descripcion")
    ordering_fields = ("nombre", "precio_estimado", "created_at")
    queryset = TratamientoCatalogo.objects.select_related("clinica").prefetch_related(
        "precios_sede__sede",
        Prefetch(
            "tipos_sesion",
            queryset=TipoSesion.objects.filter(activo=True).prefetch_related(
                Prefetch(
                    "procedimientos",
                    queryset=TipoSesionProcedimiento.objects.filter(activo=True)
                    .select_related("procedimiento")
                    .order_by("orden"),
                )
            ).order_by("orden"),
        )
    ).all().order_by("nombre")

    def get_permissions(self):
        if self.action in {
            "create", "update", "partial_update", "destroy", "agregar_tipo", "tipo_detalle", "duracion_vendidos",
        }:
            permission_classes = (RequirePermission("servicios.gestionar"),)
        else:
            # Catálogo de referencia para los selectores de agenda, cotizaciones y
            # puesta en marcha: leerlo no exige `servicios.ver` (un rol personalizado
            # sin esa capacidad dejaba vacíos esos selectores). HasClinicamente ya
            # acota el queryset a la clínica activa.
            permission_classes = (IsAuthenticated,)
        return [permission() for permission in permission_classes]

    def get_queryset(self):
        queryset = super().get_queryset()
        activo = self.request.query_params.get("activo")
        clinica = self.request.query_params.get("clinica")
        queryset = queryset.annotate(_pacientes_con_tratamiento=Count("ejecuciones", distinct=True))
        if activo is not None:
            queryset = queryset.filter(activo=activo.lower() == "true")
        if clinica and self.request.user.rol == "superadmin":
            queryset = queryset.filter(clinica_id=clinica)
        return queryset

    def _debug_request(self, request, *, instance=None):
        logger.warning(
            "DEBUG tratamiento catalogo request | path=%s method=%s user_id=%s role=%s instance_id=%s payload=%s",
            request.path,
            request.method,
            getattr(request.user, "id", None),
            getattr(request.user, "rol", None),
            getattr(instance, "id", None) if instance is not None else None,
            request.data,
        )

    def _debug_validation_error(self, request, errors, *, instance=None):
        logger.warning(
            "DEBUG tratamiento catalogo 400 | path=%s method=%s user_id=%s role=%s instance_id=%s payload=%s errors=%s",
            request.path,
            request.method,
            getattr(request.user, "id", None),
            getattr(request.user, "rol", None),
            getattr(instance, "id", None) if instance is not None else None,
            request.data,
            errors,
        )

    def create(self, request, *args, **kwargs):
        self._debug_request(request)
        serializer = self.get_serializer(data=request.data)
        if not serializer.is_valid():
            self._debug_validation_error(request, serializer.errors)
            raise ValidationError(serializer.errors)
        try:
            self.perform_create(serializer)
        except ValidationError as exc:
            self._debug_validation_error(request, exc.detail)
            raise
        headers = self.get_success_headers(serializer.data)
        return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

    def perform_create(self, serializer):
        serializer.save(clinica=self._get_write_clinica())

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        self._debug_request(request, instance=instance)
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        if not serializer.is_valid():
            self._debug_validation_error(request, serializer.errors, instance=instance)
            raise ValidationError(serializer.errors)
        try:
            self.perform_update(serializer)
        except ValidationError as exc:
            self._debug_validation_error(request, exc.detail, instance=instance)
            raise
        return Response(serializer.data, status=status.HTTP_200_OK)

    def partial_update(self, request, *args, **kwargs):
        kwargs["partial"] = True
        return self.update(request, *args, **kwargs)

    def perform_destroy(self, instance):
        instance.activo = False
        instance.save(update_fields=["activo", "updated_at"])

    @action(detail=False, methods=["get"], url_path="activos", pagination_class=None)
    def activos(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset().filter(activo=True)).prefetch_related("precios_sede__sede")
        payload = [
            {
                "id": str(tratamiento.id),
                "nombre": tratamiento.nombre,
                "precio_estimado": tratamiento.precio_estimado,
                "descuento_maximo_pct": tratamiento.descuento_maximo_pct,
                # Precio propio por sede (si una sede no aparece, usa el general).
                "precios_sede": [
                    {"sede": str(p.sede_id), "sede_nombre": p.sede.nombre, "precio": p.precio}
                    for p in tratamiento.precios_sede.all()
                    if p.activo
                ],
                "total_sesiones": tratamiento.total_sesiones,
                # Detalle de bloques (ya prefetcheado): la cotización lo muestra
                # en el modal "ver sesiones" del tratamiento.
                "tipos_sesion": TipoSesionSerializer(tratamiento.tipos_sesion.all(), many=True).data,
            }
            for tratamiento in queryset
        ]
        return Response(payload, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="tipos")
    def agregar_tipo(self, request, pk=None):
        tratamiento = self.get_object()
        serializer = TipoSesionSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        tipo = serializer.save(tratamiento=tratamiento)
        return Response(TipoSesionSerializer(tipo).data, status=status.HTTP_201_CREATED)

    # PATCH edita y DELETE desactiva. Eran dos acciones con la misma ruta y el
    # DELETE caía en la de editar (M1-31).
    @action(detail=True, methods=["patch", "delete"], url_path=r"tipos/(?P<tipo_id>[^/.]+)")
    def tipo_detalle(self, request, pk=None, tipo_id=None):
        tratamiento = self.get_object()
        tipo = get_object_or_404(TipoSesion.objects.filter(tratamiento=tratamiento, activo=True), id=tipo_id)
        if request.method == "DELETE":
            tipo.activo = False
            tipo.save(update_fields=["activo", "updated_at"])
            return Response(status=status.HTTP_204_NO_CONTENT)
        serializer = TipoSesionSerializer(tipo, data=request.data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(TipoSesionSerializer(tipo).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get", "post"], url_path="duracion-vendidos")
    def duracion_vendidos(self, request, pk=None):
        """GET: qué paquetes vendidos y citas futuras no tienen la duración de hoy.
        POST: los pone al día (ver apps.agenda.duracion_paquetes)."""
        from apps.agenda import duracion_paquetes

        tratamiento = self.get_object()
        if request.method == "GET":
            return Response(duracion_paquetes.revisar(tratamiento))
        citas = request.data.get("citas") if isinstance(request.data, dict) else None
        if citas is not None and not isinstance(citas, list):
            raise ValidationError({"citas": "Debe ser una lista de ids de citas."})
        resultado = duracion_paquetes.actualizar(tratamiento, citas)
        registrar_accion(
            request,
            "tratamiento.actualizar_duracion_vendidos",
            tratamiento,
            {
                "paquetes": resultado["paquetes_actualizados"],
                "sesiones": resultado["sesiones_actualizadas"],
                "citas_ajustadas": [c["id"] for c in resultado["citas_ajustadas"]],
                "citas_no_ajustadas": [c["id"] for c in resultado["citas_no_ajustadas"]],
            },
        )
        return Response(resultado)


# ─── Campañas ─────────────────────────────────────────────────────────────────


def _textos_error(errores):
    """Mensajes legibles de los errores de un serializer (anidados o no)."""
    if isinstance(errores, dict):
        for valor in errores.values():
            yield from _textos_error(valor)
    elif isinstance(errores, (list, tuple)):
        for valor in errores:
            yield from _textos_error(valor)
    elif errores:
        yield str(errores)


class CampanaViewSet(HasClinicamente, ModelViewSet):
    serializer_class = CampanaSerializer
    queryset = Campana.objects.select_related("clinica").prefetch_related("items", "sedes").all()
    search_fields = ("nombre", "descripcion")
    ordering_fields = ("nombre", "fecha_inicio", "fecha_fin", "created_at")

    def get_permissions(self):
        if self.action in {"list", "retrieve", "activas"}:
            permission_classes = (RequirePermission("campanas.gestionar"),)
        else:
            permission_classes = (RequirePermission("campanas.gestionar"),)
        return [p() for p in permission_classes]

    def get_queryset(self):
        queryset = super().get_queryset()
        activo = self.request.query_params.get("activo")
        if activo is not None:
            queryset = queryset.filter(activo=activo.lower() == "true")
        return queryset

    def _stats_context(self, campanas):
        from apps.clinicas.campana_stats import get_stats_map

        from datetime import date

        def fecha(param):
            try:
                return date.fromisoformat(self.request.query_params.get(param) or "")
            except ValueError:
                return None

        campana_ids = [campana.id for campana in campanas]
        stats_map = get_stats_map(campana_ids, desde=fecha("ventas_desde"), hasta=fecha("ventas_hasta"))
        return {**self.get_serializer_context(), "stats_map": stats_map}

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())
        page = self.paginate_queryset(queryset)
        campanas = page if page is not None else queryset
        serializer = self.get_serializer(campanas, many=True, context=self._stats_context(campanas))
        if page is not None:
            return self.get_paginated_response(serializer.data)
        return Response(serializer.data)

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        serializer = self.get_serializer(instance, context=self._stats_context([instance]))
        return Response(serializer.data)

    def create(self, request, *args, **kwargs):
        """Crea la promoción con sus ítems en una sola operación. Antes eran
        llamadas separadas: si un ítem fallaba la promoción quedaba creada y al
        reintentar se duplicaba."""
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        clinica = get_clinica_activa(request)
        items = []
        for n, datos in enumerate(request.data.get("items") or [], start=1):
            item_serializer = CampanaItemSerializer(data=datos, context={"request": request})
            if not item_serializer.is_valid():
                mensaje = next(iter(_textos_error(item_serializer.errors)), "Revisa los datos.")
                raise ValidationError({"items": [f"Ítem {n}: {mensaje}"]})
            for campo in ("procedimiento", "tratamiento"):
                objeto = item_serializer.validated_data.get(campo)
                if objeto and clinica and objeto.clinica_id != clinica.id:
                    raise ValidationError({"items": [f"Ítem {n}: no pertenece a esta clínica."]})
            items.append(item_serializer)
        with transaction.atomic():
            campana = serializer.save(clinica=clinica)
            for item_serializer in items:
                item_serializer.save(campana=campana)
        data = self.get_serializer(campana, context=self._stats_context([campana])).data
        return Response(data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        instance.activo = False
        instance.save(update_fields=["activo", "updated_at"])

    @action(detail=False, methods=["get"], url_path="activas")
    def activas(self, request):
        from datetime import date
        from django.db.models import Q

        hoy = date.today()
        queryset = self.get_queryset().filter(activo=True, fecha_inicio__lte=hoy, fecha_fin__gte=hoy)

        sede_id = request.query_params.get("sede_id")
        if sede_id:
            queryset = queryset.filter(Q(sedes__isnull=True) | Q(sedes__id=sede_id)).distinct()

        campanas = list(queryset)
        serializer = self.get_serializer(campanas, many=True, context=self._stats_context(campanas))
        return Response(serializer.data)

    @action(detail=True, methods=["post"], url_path="items")
    def agregar_item(self, request, pk=None):
        campana = self.get_object()
        serializer = CampanaItemSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)

        procedimiento = serializer.validated_data.get("procedimiento")
        tratamiento = serializer.validated_data.get("tratamiento")
        clinica = campana.clinica
        if procedimiento and procedimiento.clinica_id != clinica.id:
            return Response({"procedimiento": "No pertenece a esta clinica."}, status=status.HTTP_400_BAD_REQUEST)
        if tratamiento and tratamiento.clinica_id != clinica.id:
            return Response({"tratamiento": "No pertenece a esta clinica."}, status=status.HTTP_400_BAD_REQUEST)

        item = serializer.save(campana=campana)
        return Response(CampanaItemSerializer(item).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["patch", "delete"], url_path=r"items/(?P<item_id>[^/.]+)")
    def editar_item(self, request, pk=None, item_id=None):
        campana = self.get_object()
        item = get_object_or_404(CampanaItem.objects.filter(campana=campana, activo=True), id=item_id)

        if request.method == "DELETE":
            item.activo = False
            item.save(update_fields=["activo", "updated_at"])
            return Response(status=status.HTTP_204_NO_CONTENT)

        serializer = CampanaItemSerializer(item, data=request.data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(CampanaItemSerializer(item).data)


class PlantillaAsistenciaViewSet(HasClinicamente, ModelViewSet):
    queryset = PlantillaAsistencia.objects.all()
    serializer_class = PlantillaAsistenciaSerializer

    def get_permissions(self):
        if self.action in {"list", "retrieve"}:
            return [RequirePermission("clinicas.ver")()]
        return [RequirePermission("clinicas.editar")()]

    def get_queryset(self):
        queryset = super().get_queryset()
        user = self.request.user
        if user.rol != "superadmin":
            queryset = queryset.filter(clinica=user.clinica)
        activo = self.request.query_params.get("activo")
        if activo is not None:
            queryset = queryset.filter(activo=activo.lower() == "true")
        return queryset

    def perform_create(self, serializer):
        serializer.save(clinica=get_clinica_activa(self.request))


class RegistroClinicaThrottle(SimpleRateThrottle):
    """Registro público de clínicas: cada intento manda un correo. Sin límite servía
    para bombardear un correo ajeno o probar qué emails y NIT ya existen."""

    rate = "5/hour"

    def get_cache_key(self, request, view):
        return f"registro_clinica_{self.get_ident(request)}"


class RegistroClinicaView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = (RegistroClinicaThrottle,)

    def post(self, request):
        from apps.clinicas.serializers import RegistroClinicaSerializer
        from apps.clinicas.services import iniciar_registro_clinica

        serializer = RegistroClinicaSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data

        try:
            iniciar_registro_clinica(
                nombre_clinica=d["nombre_clinica"],
                nombre_admin=d["nombre_admin"],
                apellido_admin=d["apellido_admin"],
                email=d["email"],
                telefono=d["telefono"],
                acepta_whatsapp=d["acepta_whatsapp"],
                cargo=d["cargo"],
            )
        except Exception:
            logger.exception("Registro de clinica fallido | email=%s", d["email"])
            return Response(
                {
                    "error": "No pudimos completar el registro en este momento. Intenta de nuevo en unos minutos.",
                    "code": "REGISTRO_FALLIDO",
                },
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return Response(
            {
                "mensaje": "Revisa tu correo para confirmar tu dirección y completar el registro.",
                "email": d["email"],
            },
            status=status.HTTP_201_CREATED,
        )


class PlanesPublicosView(generics.ListAPIView):
    """Planes marcados para la tabla de precios publica de la landing. Sin auth."""

    authentication_classes = []
    permission_classes = []
    serializer_class = PlanPublicoSerializer
    pagination_class = None
    queryset = Plan.objects.filter(activo=True, mostrar_publico=True).order_by("precio")


class VerificarRegistroClinicaView(APIView):
    authentication_classes = []
    permission_classes = []

    def get(self, request, token: str):
        from apps.clinicas.services import confirmar_registro_clinica

        try:
            invite_token = confirmar_registro_clinica(token)
        except ValueError as exc:
            return Response(
                {"ok": False, "error": str(exc)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        except Exception:
            return Response(
                {"ok": False, "error": "Error interno. Contacta a soporte."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return Response({"ok": True, "invite_token": invite_token}, status=status.HTTP_200_OK)
