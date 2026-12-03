"""Citas por cerrar: lo que un profesional dejó abierto.

Dos grupos:

- ``sin_cerrar``: ya terminó su horario y sigue pendiente, confirmada, en espera
  o en curso (la misma definición del reporte de citas por profesional).
- ``falta_nota``: quedó completada sin una nota de la historia cerrada (vacía o
  en borrador). Ya no se puede completar una cita sin nota; quedan las de antes.

Cada profesional ve lo suyo. Con ``agenda.por_cerrar.ver_todos`` (el admin lo
tiene) se eligen otros profesionales o todos.

Cerrar como atendida exige siempre la nota: "Registrar atención" deja la cita en
curso para documentarla, sin pasar por la sala de espera ni por los pasos de
recepción (la cita ya ocurrió). Si el paciente tiene mora, quien no es admin
necesita que un admin lo apruebe solo para esa cita (``AprobacionCierreMora``).
Los consentimientos sin firmar no frenan: quedan anotados en la auditoría.
"""
from django.db import transaction
from django.db.models import Exists, OuterRef
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.agenda.models import AprobacionCierreMora, Cita
from apps.users.authorization import (
    puede_atender_la_cita,
    sede_ids_para_filtro,
    user_has_permission,
    user_is_tenant_admin,
)

PERMISO_VER_TODOS = "agenda.por_cerrar.ver_todos"
ABIERTOS = (Cita.Estado.PENDIENTE, Cita.Estado.CONFIRMADA, Cita.Estado.EN_ESPERA, Cita.Estado.EN_CURSO)
SIN_INICIAR = (Cita.Estado.PENDIENTE, Cita.Estado.CONFIRMADA, Cita.Estado.EN_ESPERA)
LIMITE = 300
# Cerrar una atención más de estas horas después del fin de la cita es cerrarla
# tarde: la sesión del paquete y el fin real se fechan con la cita.
CIERRE_TARDIO_HORAS = 12


def puede_ver_todos(user, request=None) -> bool:
    return user_is_tenant_admin(user) or user_has_permission(user, PERMISO_VER_TODOS, request=request)


def _nota_cerrada():
    from apps.historia_clinica.models import NotaClinica

    return NotaClinica.objects.filter(cita=OuterRef("pk"), activo=True, estado=NotaClinica.EstadoNota.COMPLETADA)


def _nota_borrador():
    from apps.historia_clinica.models import NotaClinica

    return NotaClinica.objects.filter(cita=OuterRef("pk"), activo=True, estado=NotaClinica.EstadoNota.BORRADOR)


def tiene_nota_cerrada(cita) -> bool:
    from apps.historia_clinica.models import NotaClinica

    return NotaClinica.objects.filter(cita=cita, activo=True, estado=NotaClinica.EstadoNota.COMPLETADA).exists()


def citas_por_cerrar(clinica, *, ahora=None):
    """Todas las citas por cerrar de la clínica, anotadas con ``grupo``."""
    from django.db.models import Case, CharField, Q, Value, When

    ahora = ahora or timezone.now()
    sin_cerrar = Q(estado__in=ABIERTOS, fecha_fin__lte=ahora)
    falta_nota = Q(estado=Cita.Estado.COMPLETADA, tiene_nota=False)
    return (
        Cita.objects
        .filter(sede__clinica=clinica, es_migracion=False)
        .annotate(tiene_nota=Exists(_nota_cerrada()), nota_en_borrador=Exists(_nota_borrador()))
        .filter(sin_cerrar | falta_nota)
        .annotate(grupo=Case(
            When(estado=Cita.Estado.COMPLETADA, then=Value("falta_nota")),
            default=Value("sin_cerrar"),
            output_field=CharField(),
        ))
    )


def acotar(qs, user, request=None, *, profesionales=None, sede=None, desde=None, hasta=None):
    """Lo que este usuario puede ver, con los filtros pedidos.

    ``profesionales``: lista de ids; vacía o ``None`` = todos (si puede verlos)
    o solo los suyos.
    """
    if puede_ver_todos(user, request):
        if profesionales:
            qs = qs.filter(profesional_id__in=profesionales)
    elif getattr(user, "es_profesional", False):
        qs = qs.filter(profesional=user)
    else:
        raise PermissionDenied("No tienes citas por cerrar: no atiendes pacientes.")
    sede_ids = sede_ids_para_filtro(user, sede)
    if sede_ids is not None:
        qs = qs.filter(sede_id__in=sede_ids)
    if desde:
        qs = qs.filter(fecha_inicio__date__gte=desde)
    if hasta:
        qs = qs.filter(fecha_inicio__date__lte=hasta)
    return qs


def _situacion(cita) -> str:
    if cita.grupo == "falta_nota":
        return "nota_borrador" if cita.nota_en_borrador else "sin_nota"
    if cita.estado == Cita.Estado.EN_CURSO:
        return "en_curso"
    if cita.estado == Cita.Estado.EN_ESPERA:
        return "en_espera"
    return "sin_registro"


def _puede_cambiar_estado(user, cita, request=None) -> bool:
    if user_has_permission(user, "agenda.citas.cambiar_estado", request=request):
        return True
    return bool(getattr(user, "es_profesional", False)) and cita.profesional_id == user.id


def _aprobacion_vigente(cita):
    """La última aprobación de mora de la cita, si la hay."""
    # .all() aprovecha el prefetch de la vista.
    return max(cita.aprobaciones_cierre_mora.all(), key=lambda a: a.created_at, default=None)


def _aprobacion_payload(aprobacion):
    if aprobacion is None:
        return None
    return {
        "id": str(aprobacion.id),
        "estado": aprobacion.estado,
        "solicitada_por": aprobacion.solicitada_por.nombre_completo if aprobacion.solicitada_por_id else "",
        "solicitada_en": aprobacion.created_at.isoformat(),
        "decidida_por": aprobacion.decidida_por.nombre_completo if aprobacion.decidida_por_id else "",
        "motivo_rechazo": aprobacion.motivo_rechazo,
        "deuda": aprobacion.deuda,
    }


def serializar(cita, user, request=None, *, deudas: dict) -> dict:

    situacion = _situacion(cita)
    atiende = puede_atender_la_cita(user, cita)
    cambia = _puede_cambiar_estado(user, cita, request)
    deuda = deudas.get(cita.paciente_id)
    aprobacion = _aprobacion_vigente(cita) if deuda is not None or cita.estado in SIN_INICIAR else None
    aprobada = aprobacion is not None and aprobacion.estado == AprobacionCierreMora.Estado.APROBADA
    pendiente = aprobacion is not None and aprobacion.estado == AprobacionCierreMora.Estado.PENDIENTE
    # La mora frena registrar una cita que no se inició; la que ya está en curso
    # o completada ya pasó por la recepción.
    frena_mora = deuda is not None and cita.estado in SIN_INICIAR and not aprobada and not user_is_tenant_admin(user)

    acciones = []
    if situacion == "en_curso" and atiende:
        acciones.append("terminar")
    if situacion in {"en_espera", "sin_registro"} and atiende:
        if not frena_mora:
            acciones.append("registrar")
        elif not pendiente:
            acciones.append("solicitar_aprobacion")
    if situacion in {"nota_borrador", "sin_nota"} and atiende:
        acciones.append("completar_nota")
    if situacion == "sin_registro" and cambia:
        acciones.append("no_asistio")
    if cita.grupo == "sin_cerrar" and cambia:
        acciones.append("cancelar")
    if pendiente and user_is_tenant_admin(user):
        acciones += ["aprobar", "rechazar"]

    return {
        "id": str(cita.id),
        "grupo": cita.grupo,
        "situacion": situacion,
        "estado": cita.estado,
        "fecha_inicio": cita.fecha_inicio.isoformat(),
        "fecha_fin": cita.fecha_fin.isoformat(),
        "paciente_id": str(cita.paciente_id),
        "paciente": cita.paciente.nombre_completo,
        "servicio": cita.servicio_nombre or (cita.servicio.nombre if cita.servicio_id else ""),
        "profesional_id": str(cita.profesional_id),
        "profesional": cita.profesional.nombre_completo,
        "sede_id": str(cita.sede_id),
        "sede": cita.sede.nombre,
        "mora": deuda if cita.estado in SIN_INICIAR else None,
        "aprobacion": _aprobacion_payload(aprobacion),
        "acciones": acciones,
    }


def deudas_de(pacientes, clinica) -> dict:
    """Deuda que bloquea a cada paciente (solo los que tienen): {paciente_id: info}."""
    from apps.agenda.services import deuda_bloqueante_info

    if not clinica.bloquear_agenda_por_deuda:
        return {}
    resultado = {}
    for paciente in pacientes:
        info = deuda_bloqueante_info(paciente, clinica)
        if info is not None:
            resultado[paciente.id] = info
    return resultado


def resumen(qs) -> list[dict]:
    """Por profesional: cuántas sin cerrar, cuántas sin nota y desde cuándo.
    Cuenta todo lo filtrado, aunque la lista se corte en ``LIMITE``."""
    from django.db.models import Count, Min, Q

    filas = (
        qs.order_by()
        .values("profesional_id", "profesional__first_name", "profesional__last_name")
        .annotate(
            sin_cerrar=Count("id", filter=Q(grupo="sin_cerrar")),
            falta_nota=Count("id", filter=Q(grupo="falta_nota")),
            mas_antigua=Min("fecha_inicio"),
        )
    )
    por_profesional = {
        f["profesional_id"]: {
            "profesional_id": str(f["profesional_id"]),
            "profesional": f"{f['profesional__first_name']} {f['profesional__last_name']}".strip(),
            "sin_cerrar": f["sin_cerrar"],
            "falta_nota": f["falta_nota"],
            "mas_antigua": f["mas_antigua"].isoformat(),
        }
        for f in filas
    }
    return sorted(por_profesional.values(), key=lambda f: (-(f["sin_cerrar"] + f["falta_nota"]), f["profesional"]))


def aprobaciones_pendientes(clinica, sede_ids=None):
    qs = AprobacionCierreMora.objects.filter(clinica=clinica, estado=AprobacionCierreMora.Estado.PENDIENTE)
    if sede_ids is not None:
        qs = qs.filter(cita__sede_id__in=sede_ids)
    return qs


# ── Acciones ────────────────────────────────────────────────────────────────


def registrar_atencion(cita_id, user, request=None) -> dict:
    """Deja en curso una cita ya pasada para documentarla (o abre la nota de una
    completada sin nota). Devuelve qué se saltó, para avisarlo."""
    from apps.agenda.confirmacion import crear_registro_confirmacion
    from apps.agenda.serializers import build_consentimiento_info
    from apps.agenda.services import deuda_bloqueante_info
    from apps.core.logging import registrar_accion

    with transaction.atomic():
        cita = Cita.objects.select_for_update().select_related("sede__clinica", "profesional", "paciente").get(pk=cita_id)
        if not puede_atender_la_cita(user, cita):
            raise PermissionDenied("Solo quien atendió esta cita (o el admin) puede registrar su atención.")

        if cita.estado == Cita.Estado.EN_CURSO:
            return {"cita": cita, "consentimientos_pendientes": []}

        if cita.estado == Cita.Estado.COMPLETADA:
            if tiene_nota_cerrada(cita):
                raise ValidationError({"error": "Esta atención ya tiene su nota cerrada.", "code": "NOTA_YA_CERRADA"})
            # No cambia de estado: se documenta y "Terminar atención" cierra la nota.
            registrar_accion(request, "cita.completar_nota_pendiente", cita)
            return {"cita": cita, "consentimientos_pendientes": []}

        if cita.estado not in SIN_INICIAR:
            raise ValidationError({"error": "Esta cita ya está cerrada.", "code": "INVALID_TRANSITION"})
        if cita.fecha_fin > timezone.now():
            raise ValidationError({
                "error": "Esta cita aún no termina: se atiende desde la cola de hoy.",
                "code": "CITA_NO_HA_PASADO",
            })
        if not cita.profesional.activo:
            raise ValidationError({
                "error": f"{cita.profesional.nombre_completo} ya no está en la clínica. Cambia el profesional de la cita primero.",
                "code": "PROFESIONAL_NO_DISPONIBLE",
            })

        clinica = cita.sede.clinica
        aprobacion = None
        deuda = deuda_bloqueante_info(cita.paciente, clinica)
        if deuda is not None and not user_is_tenant_admin(user):
            aprobacion = (
                cita.aprobaciones_cierre_mora
                .filter(estado=AprobacionCierreMora.Estado.APROBADA)
                .order_by("-created_at").first()
            )
            if aprobacion is None:
                raise ValidationError({
                    "error": "El paciente tiene cuotas vencidas: para registrar esta atención un administrador debe aprobarlo.",
                    "code": "MORA_REQUIERE_APROBACION",
                    "detalle": deuda,
                })

        info = build_consentimiento_info(cita)
        consentimientos = [c["template_nombre"] for c in info["consentimientos"] if not c["vigente"]]

        cita.estado = Cita.Estado.EN_CURSO
        update_fields = ["estado", "updated_at"]
        if cita.fecha_inicio_real is None:
            # La hora real no se conoce: la de la agenda.
            cita.fecha_inicio_real = cita.fecha_inicio
            update_fields.append("fecha_inicio_real")
        cita.save(update_fields=update_fields)

    crear_registro_confirmacion(
        cita=cita, estado_resultante=Cita.Estado.EN_CURSO, usuario=user,
        nota="Atención registrada después de la cita",
    )
    detalle = {"resumen": "Atención registrada después de la cita"}
    if consentimientos:
        detalle["consentimientos_sin_firmar"] = consentimientos
    if deuda is not None:
        detalle["mora"] = deuda
        detalle["mora_aprobada_por"] = (
            aprobacion.decidida_por.nombre_completo if aprobacion and aprobacion.decidida_por_id
            else user.nombre_completo
        )
    registrar_accion(request, "cita.registrar_atencion_posterior", cita, detalle)
    return {"cita": cita, "consentimientos_pendientes": consentimientos}


def solicitar_aprobacion(cita_id, user, request=None) -> AprobacionCierreMora:
    from apps.agenda.services import deuda_bloqueante_info
    from apps.core.logging import registrar_accion

    with transaction.atomic():
        cita = Cita.objects.select_for_update().select_related("sede__clinica", "paciente").get(pk=cita_id)
        if not puede_atender_la_cita(user, cita):
            raise PermissionDenied("Solo quien atendió esta cita puede pedir registrarla.")
        if cita.estado not in SIN_INICIAR or cita.fecha_fin > timezone.now():
            raise ValidationError({"error": "Esta cita no está por registrar.", "code": "INVALID_TRANSITION"})
        deuda = deuda_bloqueante_info(cita.paciente, cita.sede.clinica)
        if deuda is None:
            raise ValidationError({"error": "El paciente ya no tiene mora: puedes registrar la atención.", "code": "SIN_MORA"})
        existente = cita.aprobaciones_cierre_mora.filter(
            estado__in=[AprobacionCierreMora.Estado.PENDIENTE, AprobacionCierreMora.Estado.APROBADA],
        ).first()
        if existente is not None:
            return existente
        aprobacion = AprobacionCierreMora.objects.create(
            clinica=cita.sede.clinica, cita=cita, solicitada_por=user, deuda=deuda,
        )
    registrar_accion(request, "cita.solicitar_aprobacion_mora", cita, {"monto": deuda.get("monto_total")})
    return aprobacion


def decidir_aprobacion(aprobacion_id, user, *, aprobar: bool, motivo="", request=None) -> AprobacionCierreMora:
    from apps.core.logging import registrar_accion

    if not user_is_tenant_admin(user):
        raise PermissionDenied("Solo un administrador aprueba registrar atenciones con mora.")
    with transaction.atomic():
        aprobacion = AprobacionCierreMora.objects.select_for_update().select_related("cita").get(pk=aprobacion_id)
        if aprobacion.estado != AprobacionCierreMora.Estado.PENDIENTE:
            raise ValidationError({"error": "Esta solicitud ya se decidió.", "code": "YA_DECIDIDA"})
        if not aprobar and not motivo.strip():
            raise ValidationError({"error": "Escribe por qué se rechaza.", "code": "MOTIVO_REQUERIDO"})
        aprobacion.estado = AprobacionCierreMora.Estado.APROBADA if aprobar else AprobacionCierreMora.Estado.RECHAZADA
        aprobacion.decidida_por = user
        aprobacion.decidida_en = timezone.now()
        aprobacion.motivo_rechazo = "" if aprobar else motivo.strip()[:500]
        aprobacion.save(update_fields=["estado", "decidida_por", "decidida_en", "motivo_rechazo", "updated_at"])
    registrar_accion(
        request,
        "cita.aprobar_registro_con_mora" if aprobar else "cita.rechazar_registro_con_mora",
        aprobacion.cita,
        {} if aprobar else {"motivo": aprobacion.motivo_rechazo},
    )
    return aprobacion
