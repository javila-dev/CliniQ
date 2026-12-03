"""Poner al día la duración de los paquetes ya vendidos de un tratamiento.

La duración de una sesión vendida se lee en vivo de su sesión del catálogo
(ver ``apps.clinicas.duraciones``), así que casi siempre ya está al día. Quedan
dos cosas que no se mueven solas:

- Paquetes que siguen en una sesión del catálogo ya desactivada: el tratamiento
  se guardó recreando sus sesiones y el paquete quedó en la versión anterior. Se
  pasan a la sesión equivalente de hoy (mismo nombre; ver ``bloque_vigente``); si
  no hay una sola equivalente, quedan como están y se avisa.
- Citas futuras ya agendadas: guardan su hora de fin. Quien pone al día elige
  cuáles ajustar (una pudo cambiarse a mano a propósito). Si alargarla la cruza
  con otra cita, un bloqueo, el horario o la sala, queda como está y se dice por qué.

Lo vendido no cambia: ni el número de sesiones ni el precio.
"""
from collections import defaultdict

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.agenda import recursos, services
from apps.agenda.models import Cita
from apps.clinicas.duraciones import bloque_vigente, duracion_de_bloque, duracion_de_tratamiento, procedimientos_de_bloque

ESTADOS_AJUSTABLES = (Cita.Estado.PENDIENTE, Cita.Estado.CONFIRMADA)


def _bloques_version_anterior(tratamiento) -> list[dict]:
    """Sesiones del catálogo desactivadas en las que aún hay paquetes con algo pendiente."""
    from apps.protocolos.models import SesionProcedimiento

    sesiones = (
        SesionProcedimiento.objects
        .filter(
            tratamiento__tratamiento_catalogo=tratamiento,
            tipo_sesion__tratamiento=tratamiento,
            tipo_sesion__activo=False,
        )
        .select_related("tipo_sesion")
        .prefetch_related("tipo_sesion__procedimientos__procedimiento")
    )
    por_tipo = defaultdict(list)
    for sesion in sesiones:
        por_tipo[sesion.tipo_sesion_id].append(sesion)

    bloques = []
    for lista in por_tipo.values():
        tipo = lista[0].tipo_sesion
        pendiente = SesionProcedimiento.Estado.PENDIENTE
        paquetes = {s.tratamiento_id for s in lista if s.estado == pendiente}
        if not paquetes:
            continue
        # Todo el paquete pasa junto: partirlo dejaría la misma sesión en dos grupos.
        del_paquete = [s for s in lista if s.tratamiento_id in paquetes]
        bloques.append({
            "tipo": tipo,
            "vigente": bloque_vigente(tipo),
            "sesiones": del_paquete,
            "paquetes": paquetes,
            "pendientes": sum(1 for s in del_paquete if s.estado == pendiente),
        })
    bloques.sort(key=lambda b: (b["tipo"].orden, b["tipo"].nombre))
    return bloques


def _citas_por_ajustar(tratamiento, destino_de_tipo: dict) -> list[tuple]:
    """Citas futuras del tratamiento cuya duración no es la de hoy: [(cita, minutos_hoy)].

    `destino_de_tipo`: sesión del catálogo vieja -> la de hoy, para calcular con la
    sesión a la que va a pasar el paquete.
    """
    citas = (
        Cita.objects
        .filter(
            estado__in=ESTADOS_AJUSTABLES,
            fecha_inicio__gt=timezone.now(),
            sede__clinica_id=tratamiento.clinica_id,
        )
        .filter(
            Q(sesiones_protocolo__tratamiento__tratamiento_catalogo=tratamiento)
            | Q(item_cotizacion__tratamiento=tratamiento)
        )
        .distinct()
        .select_related("paciente", "profesional", "sede", "item_cotizacion")
        .prefetch_related(
            "sesiones_protocolo__tipo_sesion__procedimientos__procedimiento",
            "sesiones_protocolo__procedimiento",
        )
        .order_by("fecha_inicio")
    )
    sin_sesion = None
    resultado = []
    for cita in citas:
        sesion = recursos.sesion_de_cita(cita)
        if sesion is not None and sesion.tipo_sesion_id:
            tipo = destino_de_tipo.get(sesion.tipo_sesion_id) or sesion.tipo_sesion
            minutos = duracion_de_bloque(tipo)
        elif sesion is not None and sesion.procedimiento_id:
            minutos = sesion.procedimiento.duracion_min or 0
        elif cita.servicio_id:
            # Agendada con un procedimiento y sin sesión: dura lo de ese procedimiento.
            continue
        else:
            if sin_sesion is None:
                sin_sesion = duracion_de_tratamiento(tratamiento)
            minutos = sin_sesion
        if minutos and minutos != _minutos_de(cita):
            resultado.append((cita, minutos))
    return resultado


def _minutos_de(cita) -> int:
    return cita.duracion_min or int((cita.fecha_fin - cita.fecha_inicio).total_seconds() // 60)


def _destinos(bloques) -> dict:
    return {b["tipo"].id: b["vigente"] for b in bloques if b["vigente"] is not None}


def _cita_payload(cita, minutos_hoy) -> dict:
    return {
        "id": str(cita.id),
        "paciente": cita.paciente.nombre_completo,
        "fecha_inicio": cita.fecha_inicio.isoformat(),
        "profesional": cita.profesional.nombre_completo,
        "sede": cita.sede.nombre,
        "minutos_antes": _minutos_de(cita),
        "minutos_hoy": minutos_hoy,
    }


def revisar(tratamiento) -> dict:
    """Qué está desactualizado en los paquetes vendidos del tratamiento, sin cambiar nada."""
    bloques = _bloques_version_anterior(tratamiento)
    citas = _citas_por_ajustar(tratamiento, _destinos(bloques))
    return {
        "bloques": [
            {
                "sesion": b["tipo"].nombre,
                "minutos_antes": duracion_de_bloque(b["tipo"]),
                "sesion_hoy": b["vigente"].nombre if b["vigente"] else None,
                "minutos_hoy": duracion_de_bloque(b["vigente"]) if b["vigente"] else None,
                "paquetes": len(b["paquetes"]),
                "sesiones_pendientes": b["pendientes"],
            }
            for b in bloques
        ],
        "citas": [_cita_payload(c, m) for c, m in citas],
        "hay_cambios": any(b["vigente"] for b in bloques) or bool(citas),
    }


def _texto_error(exc: ValidationError) -> str:
    detalle = exc.detail
    if isinstance(detalle, dict):
        detalle = detalle.get("error") or next(iter(detalle.values()), "")
    if isinstance(detalle, list):
        detalle = detalle[0] if detalle else ""
    return str(detalle) or "No se pudo ajustar."


def _ajustar_cita(cita_id, minutos) -> None:
    """Deja la cita con la duración de hoy o levanta ValidationError si no cabe."""
    cita = (
        Cita.objects.select_related("sede", "profesional", "item_cotizacion", "servicio")
        .prefetch_related("sesiones_protocolo__tipo_sesion", "recursos_asignados")
        .get(pk=cita_id)
    )
    fin = services.calcular_fecha_fin(cita.fecha_inicio, minutos)
    asignacion = None
    if fin > cita.fecha_fin:
        # Más larga: tiene que caber. Más corta siempre cabe y conserva sus salas.
        services._bloquear_agenda_del_profesional(cita.profesional_id)
        services.validar_horario_cita(
            sede=cita.sede, profesional=cita.profesional,
            fecha_inicio=cita.fecha_inicio, fecha_fin=fin, excluir_cita_id=cita.id,
        )
        asignacion = recursos.resolver_recursos(
            sede=cita.sede,
            procedimientos=recursos.procedimientos_de_cita(cita),
            fecha_inicio=cita.fecha_inicio,
            fecha_fin=fin,
            excluir_cita_id=cita.id,
            actuales=recursos.asignacion_actual(cita),
        )
    Cita.objects.filter(pk=cita.pk).update(fecha_fin=fin, duracion_min=minutos, updated_at=timezone.now())
    if asignacion is not None:
        recursos.guardar_asignacion(cita, asignacion)


@transaction.atomic
def actualizar(tratamiento, citas_elegidas=None) -> dict:
    """Pasa los paquetes a la versión de hoy y ajusta las citas futuras que caben.

    `citas_elegidas`: ids de las citas que se quieren ajustar (las demás quedan
    como están); ``None`` = todas las que tienen otra duración.
    """
    from apps.protocolos.models import SesionProcedimiento

    bloques = _bloques_version_anterior(tratamiento)
    destinos = _destinos(bloques)
    # Las citas se calculan antes de mover nada, con la sesión a la que irá cada paquete.
    citas = _citas_por_ajustar(tratamiento, destinos)
    if citas_elegidas is not None:
        elegidas = {str(i) for i in citas_elegidas}
        citas = [(c, m) for c, m in citas if str(c.id) in elegidas]
    # Los bloqueos por profesional se toman siempre en el mismo orden: dos puestas
    # al día a la vez no se esperan una a la otra en cruz.
    citas.sort(key=lambda par: (str(par[0].profesional_id), par[0].fecha_inicio))

    ahora = timezone.now()
    movidas, paquetes, sin_equivalente = [], set(), []
    for bloque in bloques:
        vigente = bloque["vigente"]
        if vigente is None:
            sin_equivalente.append(bloque["tipo"].nombre)
            continue
        principales = procedimientos_de_bloque(vigente)
        principal = principales[0] if principales else None
        for sesion in bloque["sesiones"]:
            sesion.tipo_sesion = vigente
            # Lo ya atendido conserva el procedimiento que se hizo.
            if sesion.estado == SesionProcedimiento.Estado.PENDIENTE and principal is not None:
                sesion.procedimiento = principal
            sesion.updated_at = ahora
            movidas.append(sesion)
        paquetes |= bloque["paquetes"]
    SesionProcedimiento.objects.bulk_update(movidas, ["tipo_sesion", "procedimiento", "updated_at"])

    ajustadas, no_ajustadas = [], []
    for cita, minutos in citas:
        payload = _cita_payload(cita, minutos)
        try:
            with transaction.atomic():
                _ajustar_cita(cita.id, minutos)
        except ValidationError as exc:
            no_ajustadas.append({**payload, "motivo": _texto_error(exc)})
        else:
            ajustadas.append(payload)

    return {
        "paquetes_actualizados": len(paquetes),
        "sesiones_actualizadas": len(movidas),
        "sesiones_sin_equivalente": sin_equivalente,
        "citas_ajustadas": ajustadas,
        "citas_no_ajustadas": no_ajustadas,
    }
