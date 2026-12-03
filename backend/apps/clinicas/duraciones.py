"""Duración de las sesiones de un tratamiento y de dónde sale.

Una sesión del tratamiento (``TipoSesion``) con procedimientos dura la suma de
sus procedimientos, leída en vivo: cambiar la duración de un procedimiento en el
catálogo cambia la de todas las sesiones que lo llevan, también las de paquetes
ya vendidos. Sin procedimientos dura lo escrito a mano en la sesión. El
formulario del tratamiento calcula igual; antes se guardaba la suma en
``TipoSesion.duracion_min`` y quedaba vieja al cambiar un procedimiento.

Un paquete vendido apunta a las sesiones del catálogo de cuando se vendió. Si
después el tratamiento se guardó recreando sus sesiones (el formulario anterior
lo hacía en cada guardado), el paquete sigue en la sesión vieja, desactivada:
``bloque_vigente`` busca su equivalente de hoy (mismo nombre).
"""


def _relaciones_activas(tipo):
    # .all() aprovecha el prefetch de quien llama; el filtro se hace en Python.
    return [tp for tp in tipo.procedimientos.all() if tp.activo]


def procedimientos_de_bloque(tipo) -> list:
    return [tp.procedimiento for tp in sorted(_relaciones_activas(tipo), key=lambda tp: (tp.orden, tp.created_at))]


def duracion_de_bloque(tipo) -> int:
    """Minutos de una sesión del tratamiento: la suma de sus procedimientos o, sin
    procedimientos, la escrita a mano."""
    procedimientos = procedimientos_de_bloque(tipo)
    if procedimientos:
        return sum(p.duracion_min or 0 for p in procedimientos)
    return tipo.duracion_min or 0


def bloque_mas_largo(tratamiento):
    """La sesión agendable más larga (a igual duración, la primera): con ella se
    agenda una cita del paquete sin sesión elegida. La duración y las salas y
    equipos de esa cita salen de esta misma sesión. ``None`` si ninguna dura algo."""
    tipos = tratamiento.tipos_sesion.filter(activo=True, es_compromiso=True).prefetch_related(
        "procedimientos__procedimiento"
    ).order_by("orden", "created_at")
    mejor, mejor_duracion = None, 0
    for tipo in tipos:
        duracion = duracion_de_bloque(tipo)
        if duracion > mejor_duracion:
            mejor, mejor_duracion = tipo, duracion
    return mejor


def duracion_de_tratamiento(tratamiento) -> int:
    """Lo que ocupa una cita del paquete sin sesión elegida: su sesión más larga."""
    tipo = bloque_mas_largo(tratamiento)
    return duracion_de_bloque(tipo) if tipo is not None else 0


def bloque_vigente(tipo):
    """La sesión del catálogo de hoy que corresponde a ``tipo``.

    Si ``tipo`` sigue activo es él mismo. Si se desactivó, la sesión activa del
    mismo tratamiento con el mismo nombre y el mismo «se agenda»; si hay varias,
    la que además tiene los mismos procedimientos. ``None`` si no hay una sola.

    No basta con los mismos procedimientos: una sesión quitada a propósito
    (p. ej. «Retoque», con el mismo láser que «Sesión láser») pasaría a otra.
    """
    from apps.clinicas.models import TipoSesion

    if tipo.activo:
        return tipo
    nombre = tipo.nombre.strip().lower()
    candidatos = [
        c for c in TipoSesion.objects.filter(
            tratamiento_id=tipo.tratamiento_id, activo=True, es_compromiso=tipo.es_compromiso,
        ).prefetch_related("procedimientos__procedimiento")
        if c.nombre.strip().lower() == nombre
    ]
    if len(candidatos) > 1:
        propios = {tp.procedimiento_id for tp in _relaciones_activas(tipo)}
        candidatos = [c for c in candidatos if {tp.procedimiento_id for tp in _relaciones_activas(c)} == propios]
    return candidatos[0] if len(candidatos) == 1 else None


def origen_de_bloque(tipo) -> dict:
    """La duración de una sesión del tratamiento y de dónde sale, para mostrar
    dónde se cambia."""
    procedimientos = procedimientos_de_bloque(tipo)
    datos = {
        "minutos": duracion_de_bloque(tipo),
        "fuente": "procedimientos" if procedimientos else "sesion",
        "procedimientos": [
            {"id": str(p.id), "nombre": p.nombre, "minutos": p.duracion_min or 0} for p in procedimientos
        ],
        "sesion_nombre": tipo.nombre,
        "tratamiento_id": str(tipo.tratamiento_id),
        "tratamiento_nombre": tipo.tratamiento.nombre,
        "version_anterior": not tipo.activo,
        "minutos_vigentes": None,
    }
    if not tipo.activo:
        vigente = bloque_vigente(tipo)
        if vigente is not None:
            datos["minutos_vigentes"] = duracion_de_bloque(vigente)
    return datos


def origen_de_procedimiento(procedimiento) -> dict:
    return {
        "minutos": procedimiento.duracion_min or 0,
        "fuente": "procedimiento",
        "procedimientos": [
            {"id": str(procedimiento.id), "nombre": procedimiento.nombre, "minutos": procedimiento.duracion_min or 0}
        ],
        "sesion_nombre": procedimiento.nombre,
        "tratamiento_id": None,
        "tratamiento_nombre": None,
        "version_anterior": False,
        "minutos_vigentes": None,
    }
