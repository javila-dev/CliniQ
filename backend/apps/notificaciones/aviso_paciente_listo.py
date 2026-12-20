"""WhatsApp al profesional cuando su paciente queda listo para atención.

Plan: docs/plan-aviso-paciente-listo-whatsapp.md (decisiones del 17/12/2026).

- "Listo" es lo mismo que pide el botón Iniciar, menos la firma del propio
  profesional: la cita está en espera, recepción terminó sus pasos y el paciente
  firmó sus consentimientos.
- Un aviso por (cita, profesional), con el último paso que se complete.
- Sale por el número compartido (n8n -> Lyvio), no exige el add-on de WhatsApp
  y no cuenta para el cupo.
- Nunca frena a recepción: se revisa al confirmar la transacción, el envío
  corre en un hilo aparte y cualquier error solo queda en el registro y el log.
"""
import logging
import threading

import requests
from django.conf import settings
from django.db import IntegrityError, close_old_connections, transaction
from django.utils import timezone

from apps.notificaciones import lyvio
from apps.notificaciones.catalogo_whatsapp import _limpiar
from apps.notificaciones.models import AvisoPacienteListo

logger = logging.getLogger(__name__)

TIPO_NOTIFICACION = "paciente_listo"
TIMEOUT_SEGUNDOS = 15


# ── Cuándo está listo ────────────────────────────────────────────────────────


def telefono_del_profesional(usuario) -> str:
    """Teléfono del usuario en E.164, o "" si no se puede usar.

    Con "+" se respeta el indicativo ("+56 912345678"). Sin él solo se aceptan
    los que se leen sin duda como de Colombia, igual que los muestra la pantalla:
    10 dígitos (3001234567) o 57 + 10 dígitos (573001234567). Cualquier otro sin
    indicativo se marca inválido para que aparezca en la lista de configuración,
    en vez de mandar el aviso a un número de otro país (6012345678 no es +60)."""
    texto = (getattr(usuario, "telefono", "") or "").strip()
    digitos = "".join(c for c in texto if c.isdigit())
    if texto.startswith("+"):
        telefono = f"+{digitos}"
    elif len(digitos) == 10:
        telefono = f"+57{digitos}"
    elif len(digitos) == 12 and digitos.startswith("57"):
        telefono = f"+{digitos}"
    else:
        return ""
    return telefono if lyvio.telefono_valido(telefono) else ""


def lista_para_atender(cita) -> bool:
    """Recepción ya no tiene nada que hacer con el paciente. Reutiliza las mismas
    revisiones del botón Iniciar para que nunca diverjan. No cuenta la firma del
    profesional en el consentimiento (la hace él al iniciar) ni la mora (ya
    impide pasar la cita a "en espera")."""
    from apps.agenda.models import Cita
    from apps.agenda.serializers import build_consentimiento_info
    from apps.agenda.services import pasos_recepcion_pendientes

    if cita.estado != Cita.Estado.EN_ESPERA:
        return False
    if timezone.localtime(cita.fecha_inicio).date() != timezone.localdate():
        return False
    if pasos_recepcion_pendientes(cita):
        return False
    return bool(build_consentimiento_info(cita)["todos_firmados"])


# ── Qué se manda ─────────────────────────────────────────────────────────────


def _primera_palabra(texto: str) -> str:
    partes = (texto or "").split()
    return partes[0] if partes else ""


def hora_legible(fecha) -> str:
    """'10:30 a. m' en la zona horaria local. Sin el punto final a propósito: en la
    plantilla aprobada la variable va seguida de un punto ("de las {{hora_cita}}.")
    y con él el mensaje decía "10:30 a. m.."."""
    fecha = timezone.localtime(fecha)
    hora = fecha.hour % 12 or 12
    sufijo = "a. m" if fecha.hour < 12 else "p. m"
    return f"{hora}:{fecha.minute:02d} {sufijo}"


SIN_PROCEDIMIENTO = "Cita sin procedimiento asignado"


def tratamiento_de_la_cita(cita) -> str:
    """Lo que se le hace al paciente en esta cita, como lo ve el profesional al
    atender: 'Depilación láser, sesión 3 de 6'. Si el tipo de sesión tiene un
    nombre propio, va también: 'Plan reductor: Tensamax, sesión 2 de 10'. Una cita
    suelta lleva el procedimiento agendado. Nunca vacío: WhatsApp rechaza una
    plantilla con una variable vacía."""
    from apps.protocolos.services import contexto_sesion_para_cita

    contexto = contexto_sesion_para_cita(cita)
    if contexto:
        nombre = contexto["tratamiento_nombre"].strip()
        tipo = contexto["tipo_sesion_nombre"].strip()
        if tipo and tipo.casefold() != nombre.casefold():
            nombre = f"{nombre}: {tipo}" if nombre else tipo
        if contexto["total"] > 1:
            nombre = f"{nombre}, sesión {contexto['numero']} de {contexto['total']}"
        if nombre:
            return nombre

    servicio = (cita.servicio_nombre or "").strip() or (cita.servicio.nombre if cita.servicio_id else "")
    if servicio:
        return servicio
    item = cita.item_cotizacion
    if item is not None:
        return (item.tratamiento.nombre if item.tratamiento_id else item.descripcion) or SIN_PROCEDIMIENTO
    return SIN_PROCEDIMIENTO


SALUDO_SIN_NOMBRE = "Doctor(a)"


def saludo_profesional(profesional) -> str:
    """Con quién se saluda: el primer nombre, o el apellido si no hay nombre.
    Nunca el correo (nombre_completo cae en él)."""
    return (
        _primera_palabra(profesional.first_name)
        or (profesional.last_name or "").strip()
        or SALUDO_SIN_NOMBRE
    )


def payload_aviso(cita, telefono: str) -> dict:
    """Lo que recibe la rama `paciente_listo` del webhook outbound de n8n. Los
    nombres de las variables son los de la plantilla cliniq_paciente_listo_v1.
    `telefono`, `nombre` y `apellido` son del profesional: n8n crea o busca el
    contacto de Lyvio con ellos. Del paciente va solo el nombre y lo que se le
    hace en la cita, nada de su historia."""
    profesional = cita.profesional
    paciente = cita.paciente
    nombre_paciente = " ".join(p for p in (paciente.nombres.strip(), _primera_palabra(paciente.apellidos)) if p)
    return {
        "tipo_notificacion": TIPO_NOTIFICACION,
        "telefono": telefono,
        "nombre": profesional.first_name,
        "apellido": profesional.last_name,
        "clinica_id": str(cita.sede.clinica_id),
        "cita_id": str(cita.id),
        # Las variables de la plantilla, en una línea: Meta rechaza saltos de línea.
        "nombre_profesional": _limpiar(saludo_profesional(profesional)),
        "nombre_paciente": _limpiar(nombre_paciente),
        "hora_cita": hora_legible(cita.fecha_inicio),
        "tratamiento": _limpiar(tratamiento_de_la_cita(cita)),
    }


# ── Envío ────────────────────────────────────────────────────────────────────


def _en_segundo_plano(funcion, *args) -> None:
    """Corre `funcion` en un hilo para no hacer esperar a recepción por n8n.
    No es daemon: si el proceso se apaga (gunicorn recicla el worker o hay un
    despliegue), Python espera a que el envío termine (máximo TIMEOUT_SEGUNDOS)
    en vez de cortarlo a medias y dejar el registro en "enviando".
    Las pruebas lo reemplazan para correrla en línea."""
    def correr():
        try:
            funcion(*args)
        finally:
            close_old_connections()

    threading.Thread(target=correr, daemon=False).start()


def _enviar(aviso_id, payload: dict) -> None:
    """Llama al webhook de n8n y deja el resultado en el registro."""
    from apps.notificaciones.services import get_whatsapp_outbound_webhook_url

    estado, error = AvisoPacienteListo.Estado.ENVIADO, ""
    try:
        url = get_whatsapp_outbound_webhook_url()
        if not url:
            raise ValueError("Webhook de WhatsApp no configurado.")
        headers = {}
        if settings.N8N_WEBHOOK_SECRET:
            headers["X-Webhook-Secret"] = settings.N8N_WEBHOOK_SECRET
        response = requests.post(url, json=payload, headers=headers, timeout=TIMEOUT_SEGUNDOS)
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001 - un aviso fallido nunca sube
        estado, error = AvisoPacienteListo.Estado.FALLIDO, str(exc)[:1000]
        logger.warning("[aviso_paciente_listo] fallo el envio | aviso_id=%s | error=%s", aviso_id, error)
    AvisoPacienteListo.objects.filter(pk=aviso_id).update(estado=estado, error=error, updated_at=timezone.now())


def avisar_si_lista(cita) -> AvisoPacienteListo | None:
    """Manda el aviso si la clínica lo tiene encendido, el paciente quedó listo
    y el profesional todavía no fue avisado por esta cita. Devuelve el registro
    creado, o None si no correspondía."""
    clinica = cita.sede.clinica
    profesional = cita.profesional
    if not clinica.avisar_profesional_paciente_listo or profesional is None:
        return None
    if not (profesional.activo and profesional.is_active):
        return None
    if AvisoPacienteListo.objects.filter(cita=cita, profesional=profesional).exists():
        return None
    if not lista_para_atender(cita):
        return None

    # El mensaje se arma antes de crear el registro: si algo falla aquí, el
    # registro queda como fallido con el motivo, no en "enviando" para siempre.
    telefono = telefono_del_profesional(profesional)
    payload, error = None, ""
    if not telefono:
        error = "El profesional no tiene un teléfono válido en su usuario."
    else:
        try:
            payload = payload_aviso(cita, telefono)
        except Exception as exc:  # noqa: BLE001 - un aviso fallido nunca sube
            logger.exception("[aviso_paciente_listo] no se pudo armar el mensaje | cita_id=%s", cita.id)
            error = f"No se pudo armar el mensaje: {exc}"[:1000]

    try:
        with transaction.atomic():
            aviso = AvisoPacienteListo.objects.create(
                cita=cita,
                profesional=profesional,
                telefono=telefono,
                estado=AvisoPacienteListo.Estado.FALLIDO if error else AvisoPacienteListo.Estado.ENVIANDO,
                error=error,
            )
    except IntegrityError:
        return None  # otro paso terminó al mismo tiempo y ya avisó

    if payload is not None:
        _en_segundo_plano(_enviar, aviso.id, payload)
    return aviso


# ── Disparadores ─────────────────────────────────────────────────────────────


def revisar_citas_del_paciente(paciente_id, *, cita_id=None) -> None:
    """Busca las citas de hoy en espera del paciente (o solo `cita_id`) en
    clínicas con el aviso encendido y avisa las que quedaron listas."""
    from apps.agenda.models import Cita

    citas = Cita.objects.filter(
        estado=Cita.Estado.EN_ESPERA,
        sede__clinica__avisar_profesional_paciente_listo=True,
    ).select_related("sede__clinica", "profesional", "paciente", "servicio", "item_cotizacion__tratamiento")
    if cita_id is not None:
        citas = citas.filter(pk=cita_id)
    else:
        citas = citas.filter(paciente_id=paciente_id)
    hoy = timezone.localdate()
    for cita in citas:
        if timezone.localtime(cita.fecha_inicio).date() != hoy:
            continue
        try:
            avisar_si_lista(cita)
        except Exception:  # noqa: BLE001 - un aviso fallido nunca sube
            logger.exception("[aviso_paciente_listo] no se pudo revisar la cita | cita_id=%s", cita.id)


def programar_revision(*, paciente_id=None, cita_id=None) -> None:
    """Revisa al confirmar la transacción: así se ve el estado final de todos los
    pasos guardados en la misma petición. Nunca levanta."""
    if paciente_id is None and cita_id is None:
        return

    def revisar():
        try:
            revisar_citas_del_paciente(paciente_id, cita_id=cita_id)
        except Exception:  # noqa: BLE001
            logger.exception(
                "[aviso_paciente_listo] fallo la revision | paciente_id=%s cita_id=%s", paciente_id, cita_id,
            )

    transaction.on_commit(revisar)


# ── Configuración ────────────────────────────────────────────────────────────


def profesionales_sin_telefono(clinica) -> list[dict]:
    """Profesionales activos de la clínica que no recibirían el aviso porque su
    teléfono falta o no es válido."""
    from apps.clinicas.preparacion import profesionales_activos

    # Los mismos que se pueden elegir al agendar: los demás nunca reciben citas.
    usuarios = [
        colaborador.user
        for colaborador in profesionales_activos(clinica)
        .filter(user__activo=True)
        .select_related("user")
        .order_by("user__first_name", "user__last_name")
    ]
    return [
        {"id": str(u.id), "nombre": u.nombre_completo, "telefono": u.telefono}
        for u in usuarios
        if not telefono_del_profesional(u)
    ]
