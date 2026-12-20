"""Tipos de historia: qué secciones se llenan en una nota (docs/plan-tipos-de-historia.md).

Un tipo es una lista ordenada de secciones:

- del sistema: las pestañas que ya existen (`clave` de SECCIONES_SISTEMA). Se
  ponen, quitan, ordenan y renombran; por dentro no se editan.
- propias: un título y unos campos que arma la clínica (TIPOS_CAMPO). Lo que se
  llena va en `NotaClinica.respuestas` como {campo_id: valor}.

Los campos y las secciones propias no se borran: si un tipo editado deja de
traer uno que tenía, vuelve archivado, para que las notas que lo usaron se sigan
leyendo.
"""
import copy
import uuid
from datetime import date
from decimal import Decimal, InvalidOperation

from django.db import transaction
from rest_framework.exceptions import ValidationError

ATENCION = "atencion"
COTIZACION = "cotizacion"

# clave -> (título por defecto, usos en que se puede poner)
SECCIONES_SISTEMA = {
    "motivo-consulta": ("Motivo de consulta", {ATENCION, COTIZACION}),
    "antecedentes": ("Antecedentes", {ATENCION, COTIZACION}),
    "mediciones": ("Seguimiento", {ATENCION, COTIZACION}),
    "examenes": ("Exámenes", {ATENCION}),
    "plan-manejo": ("Plan de manejo", {ATENCION, COTIZACION}),
    "ordenes": ("Órdenes médicas", {ATENCION}),
    "fotos": ("Fotos", {ATENCION, COTIZACION}),
    "insumos": ("Insumos", {ATENCION}),
    "zonas": ("Zonas", {ATENCION}),
    "protocolo-vendido": ("Protocolo vendido", {COTIZACION}),
    "disponibilidad": ("Disponibilidad", {COTIZACION}),
}

ORDEN_PANTALLA_ATENCION = [
    "motivo-consulta", "antecedentes", "mediciones", "examenes", "plan-manejo", "ordenes", "fotos", "insumos", "zonas",
]

TIPOS_CAMPO = {
    "texto_corto": "Texto corto",
    "texto_largo": "Texto largo",
    "opcion_unica": "Una opción",
    "opciones_varias": "Varias opciones",
    "numero": "Número",
    "si_no": "Sí / No",
    "fecha": "Fecha",
}
CON_OPCIONES = {"opcion_unica", "opciones_varias"}

MAX_SECCIONES = 20
MAX_CAMPOS = 30
MAX_OPCIONES = 30
MAX_ANGULOS = 8
MAX_TEXTO_CORTO = 500
MAX_TEXTO_LARGO = 10000

DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]
FRANJAS = ["manana", "tarde", "noche"]


def _nuevo_id() -> str:
    return uuid.uuid4().hex[:12]


def _texto(valor, campo: str, maximo: int, *, requerido=True) -> str:
    if valor is None:
        valor = ""
    if not isinstance(valor, str):
        raise ValidationError({"secciones": f"{campo}: debe ser texto."})
    valor = valor.strip()
    if requerido and not valor:
        raise ValidationError({"secciones": f"{campo}: no puede quedar vacío."})
    if len(valor) > maximo:
        raise ValidationError({"secciones": f"{campo}: máximo {maximo} caracteres."})
    return valor


def _lista_textos(valor, campo: str, maximo_items: int, maximo_largo: int) -> list[str]:
    if not isinstance(valor, list):
        raise ValidationError({"secciones": f"{campo}: debe ser una lista."})
    limpios = []
    for item in valor:
        texto = _texto(item, campo, maximo_largo)
        if texto.lower() in {t.lower() for t in limpios}:
            raise ValidationError({"secciones": f"{campo}: «{texto}» está repetido."})
        limpios.append(texto)
    if len(limpios) > maximo_items:
        raise ValidationError({"secciones": f"{campo}: máximo {maximo_items}."})
    return limpios


def _id(valor, usados: set) -> str:
    valor = str(valor).strip() if valor else _nuevo_id()
    if len(valor) > 40 or valor in usados:
        valor = _nuevo_id()
    usados.add(valor)
    return valor


def _campo(crudo, usados: set) -> dict:
    if not isinstance(crudo, dict):
        raise ValidationError({"secciones": "Cada campo debe ser un objeto."})
    etiqueta = _texto(crudo.get("etiqueta"), "Etiqueta del campo", 120)
    tipo = crudo.get("tipo")
    if tipo not in TIPOS_CAMPO:
        raise ValidationError({"secciones": f"«{etiqueta}»: tipo de campo no válido."})
    campo = {
        "id": _id(crudo.get("id"), usados),
        "tipo": tipo,
        "etiqueta": etiqueta,
        "obligatorio": bool(crudo.get("obligatorio", False)),
        "archivado": bool(crudo.get("archivado", False)),
    }
    ayuda = _texto(crudo.get("ayuda"), f"«{etiqueta}» ayuda", 200, requerido=False)
    if ayuda:
        campo["ayuda"] = ayuda
    if tipo in CON_OPCIONES:
        opciones = _lista_textos(crudo.get("opciones") or [], f"«{etiqueta}» opciones", MAX_OPCIONES, 80)
        if not opciones:
            raise ValidationError({"secciones": f"«{etiqueta}»: agrega al menos una opción."})
        campo["opciones"] = opciones
    if tipo == "numero":
        unidad = _texto(crudo.get("unidad"), f"«{etiqueta}» unidad", 20, requerido=False)
        if unidad:
            campo["unidad"] = unidad
    return campo


def _seccion(crudo, uso: str, usados: set, claves: set) -> dict:
    if not isinstance(crudo, dict):
        raise ValidationError({"secciones": "Cada sección debe ser un objeto."})
    clase = crudo.get("clase")
    if clase == "sistema":
        clave = crudo.get("clave")
        if clave not in SECCIONES_SISTEMA:
            raise ValidationError({"secciones": f"Sección del sistema desconocida: {clave}."})
        titulo_defecto, usos = SECCIONES_SISTEMA[clave]
        if uso not in usos:
            raise ValidationError({"secciones": f"«{titulo_defecto}» no se puede usar en este tipo."})
        if clave in claves:
            raise ValidationError({"secciones": f"«{titulo_defecto}» está dos veces."})
        claves.add(clave)
        seccion = {
            "id": _id(crudo.get("id"), usados),
            "clase": "sistema",
            "clave": clave,
            "titulo": _texto(crudo.get("titulo"), "Título de la sección", 80, requerido=False) or titulo_defecto,
        }
        config = crudo.get("config") or {}
        if clave == "fotos" and config.get("angulos"):
            seccion["config"] = {"angulos": _lista_textos(config["angulos"], "Ángulos de las fotos", MAX_ANGULOS, 40)}
        return seccion
    if clase == "propia":
        titulo = _texto(crudo.get("titulo"), "Título de la sección", 80)
        campos_crudos = crudo.get("campos") or []
        if not isinstance(campos_crudos, list):
            raise ValidationError({"secciones": f"«{titulo}»: los campos deben ser una lista."})
        campos = [_campo(c, usados) for c in campos_crudos]
        archivada = bool(crudo.get("archivada", False))
        if not archivada and not any(not c["archivado"] for c in campos):
            raise ValidationError({"secciones": f"«{titulo}»: agrega al menos un campo."})
        if len(campos) > MAX_CAMPOS:
            raise ValidationError({"secciones": f"«{titulo}»: máximo {MAX_CAMPOS} campos."})
        return {
            "id": _id(crudo.get("id"), usados),
            "clase": "propia",
            "titulo": titulo,
            "campos": campos,
            "archivada": archivada,
        }
    raise ValidationError({"secciones": "Cada sección es «sistema» o «propia»."})


def normalizar_secciones(crudas, uso: str, anteriores: list | None = None) -> list[dict]:
    """Valida y limpia las secciones de un tipo. Con `anteriores` (al editar), lo
    propio que desaparece vuelve archivado: las notas que lo usaron lo siguen leyendo."""
    if not isinstance(crudas, list):
        raise ValidationError({"secciones": "Las secciones deben ser una lista."})
    usados: set = set()
    claves: set = set()
    secciones = [_seccion(s, uso, usados, claves) for s in crudas]
    if len(secciones) > MAX_SECCIONES:
        raise ValidationError({"secciones": f"Máximo {MAX_SECCIONES} secciones."})
    if not any(s["clase"] == "sistema" or not s["archivada"] for s in secciones):
        raise ValidationError({"secciones": "El tipo necesita al menos una sección."})
    if anteriores:
        _conservar_archivados(secciones, anteriores, usados)
    return secciones


def _conservar_archivados(secciones: list, anteriores: list, usados: set) -> None:
    por_id = {s["id"]: s for s in secciones if s["clase"] == "propia"}
    for vieja in anteriores:
        if vieja.get("clase") != "propia":
            continue
        actual = por_id.get(vieja.get("id"))
        if actual is None:
            archivada = copy.deepcopy(vieja)
            archivada["archivada"] = True
            # Un id que la clínica reusó para otra cosa no se pisa.
            if archivada["id"] in usados or any(c["id"] in usados for c in archivada.get("campos", [])):
                continue
            usados.add(archivada["id"])
            usados.update(c["id"] for c in archivada.get("campos", []))
            secciones.append(archivada)
            continue
        ids = {c["id"] for c in actual["campos"]}
        for campo in vieja.get("campos", []):
            if campo["id"] not in ids and campo["id"] not in usados:
                usados.add(campo["id"])
                actual["campos"].append({**campo, "archivado": True})


def campos_vigentes(secciones: list) -> list[tuple[dict, dict]]:
    """(sección, campo) de lo propio que se muestra al llenar."""
    return [
        (s, c)
        for s in secciones or []
        if s.get("clase") == "propia" and not s.get("archivada")
        for c in s.get("campos", [])
        if not c.get("archivado")
    ]


def campos_por_id(secciones: list) -> dict[str, dict]:
    """Todos los campos propios, archivados incluidos."""
    return {c["id"]: c for s in secciones or [] if s.get("clase") == "propia" for c in s.get("campos", [])}


# ─── Valores ────────────────────────────────────────────────────────────────

def _vacio(valor) -> bool:
    return valor is None or valor == "" or valor == []


def limpiar_valor(campo: dict, valor):
    """El valor de un campo listo para guardar; None = borrar la respuesta."""
    if _vacio(valor):
        return None
    etiqueta = campo["etiqueta"]
    tipo = campo["tipo"]
    if tipo in {"texto_corto", "texto_largo"}:
        if not isinstance(valor, str):
            raise ValidationError({"respuestas": f"«{etiqueta}»: debe ser texto."})
        maximo = MAX_TEXTO_CORTO if tipo == "texto_corto" else MAX_TEXTO_LARGO
        if len(valor) > maximo:
            raise ValidationError({"respuestas": f"«{etiqueta}»: máximo {maximo} caracteres."})
        return valor if valor.strip() else None
    if tipo == "opcion_unica":
        if valor not in campo.get("opciones", []):
            raise ValidationError({"respuestas": f"«{etiqueta}»: opción no válida."})
        return valor
    if tipo == "opciones_varias":
        if not isinstance(valor, list) or any(v not in campo.get("opciones", []) for v in valor):
            raise ValidationError({"respuestas": f"«{etiqueta}»: opción no válida."})
        # En el orden de las opciones, sin repetidos.
        return [o for o in campo["opciones"] if o in valor] or None
    if tipo == "numero":
        if isinstance(valor, bool):
            raise ValidationError({"respuestas": f"«{etiqueta}»: debe ser un número."})
        try:
            numero = Decimal(str(valor).replace(",", "."))
        except InvalidOperation:
            raise ValidationError({"respuestas": f"«{etiqueta}»: debe ser un número."})
        if not numero.is_finite() or abs(numero) >= Decimal("1e12"):
            raise ValidationError({"respuestas": f"«{etiqueta}»: número fuera de rango."})
        return float(numero)
    if tipo == "si_no":
        if not isinstance(valor, bool):
            raise ValidationError({"respuestas": f"«{etiqueta}»: debe ser sí o no."})
        return valor
    if tipo == "fecha":
        try:
            return date.fromisoformat(str(valor)).isoformat()
        except ValueError:
            raise ValidationError({"respuestas": f"«{etiqueta}»: fecha no válida."})
    raise ValidationError({"respuestas": f"«{etiqueta}»: tipo de campo no válido."})


def aplicar_respuestas(actuales: dict, nuevas, secciones: list) -> dict:
    """Mezcla lo que llega (un PATCH puede traer un solo campo) con lo guardado."""
    if not isinstance(nuevas, dict):
        raise ValidationError({"respuestas": "Debe ser un objeto {campo: valor}."})
    campos = campos_por_id(secciones)
    resultado = dict(actuales or {})
    for campo_id, valor in nuevas.items():
        campo = campos.get(campo_id)
        if campo is None:
            raise ValidationError({"respuestas": "Uno de los campos ya no existe en este tipo de historia."})
        limpio = limpiar_valor(campo, valor)
        if limpio is None:
            resultado.pop(campo_id, None)
        else:
            resultado[campo_id] = limpio
    return resultado


def limpiar_disponibilidad(valor):
    if valor is None:
        return None
    if not isinstance(valor, dict):
        raise ValidationError({"disponibilidad": "Formato no válido."})
    dias = valor.get("dias") or []
    franjas = valor.get("franjas") or []
    if not isinstance(dias, list) or any(d not in DIAS for d in dias):
        raise ValidationError({"disponibilidad": "Día no válido."})
    if not isinstance(franjas, list) or any(f not in FRANJAS for f in franjas):
        raise ValidationError({"disponibilidad": "Franja no válida."})
    nota = valor.get("nota") or ""
    if not isinstance(nota, str) or len(nota) > 500:
        raise ValidationError({"disponibilidad": "La nota admite hasta 500 caracteres."})
    limpio = {
        "dias": [d for d in DIAS if d in dias],
        "franjas": [f for f in FRANJAS if f in franjas],
        "nota": nota.strip(),
    }
    return limpio if (limpio["dias"] or limpio["franjas"] or limpio["nota"]) else None


def faltantes(nota) -> list[dict]:
    """Campos obligatorios sin llenar, con la definición vigente del tipo."""
    tipo = nota.tipo_historia
    if tipo is None or not tipo.activo:
        return []
    respuestas = nota.respuestas or {}
    return [
        {"seccion_id": s["id"], "seccion": s["titulo"], "campo_id": c["id"], "campo": c["etiqueta"]}
        for s, c in campos_vigentes(tipo.secciones)
        if c.get("obligatorio") and _vacio(respuestas.get(c["id"]))
    ]


def exigir_completa(nota) -> None:
    falta = faltantes(nota)
    if falta:
        nombres = ", ".join(f["campo"] for f in falta[:5]) + ("…" if len(falta) > 5 else "")
        raise ValidationError({
            "error": f"Faltan campos obligatorios: {nombres}.",
            "code": "CAMPOS_OBLIGATORIOS",
            "faltan": falta,
        })


def fijar_definicion(nota) -> list[str]:
    """Copia el tipo en la nota al cerrarla. Devuelve los campos a guardar."""
    tipo = nota.tipo_historia
    if tipo is None:
        return []
    nota.tipo_historia_nombre = tipo.nombre
    nota.definicion = copy.deepcopy(tipo.secciones)
    return ["tipo_historia_nombre", "definicion"]


def cerrar_nota(nota) -> None:
    """Valida los obligatorios, copia el tipo y deja la nota completada (sin guardar
    otras cosas: quien llama decide la transacción)."""
    from apps.historia_clinica.models import NotaClinica

    exigir_completa(nota)
    campos = fijar_definicion(nota)
    nota.estado = NotaClinica.EstadoNota.COMPLETADA
    nota.save(update_fields=["estado", "updated_at", *campos])


def secciones_de_nota(nota) -> list:
    """Cómo se lee la nota: la copia si ya cerró, si no el tipo vigente."""
    if nota.definicion is not None:
        return nota.definicion
    if nota.tipo_historia_id:
        return nota.tipo_historia.secciones
    return []


# ─── Tipos de una clínica ───────────────────────────────────────────────────

def _seccion_sistema(clave: str, **extra) -> dict:
    return {"id": _nuevo_id(), "clase": "sistema", "clave": clave, "titulo": SECCIONES_SISTEMA[clave][0], **extra}


def secciones_general(clinica) -> list[dict]:
    """Las pestañas que la clínica muestra hoy en la atención."""
    from apps.configuracion.models import ATENCION_TABS_DISPONIBLES, ConfiguracionHistoria

    activos = (
        ConfiguracionHistoria.objects.filter(clinica=clinica).values_list("atencion_tabs_activos", flat=True).first()
    ) or []
    configurables = {slug for slug, _, _ in ATENCION_TABS_DISPONIBLES}
    # En el orden en que la pantalla de atención muestra hoy las pestañas.
    disponibles = [c for c in ORDEN_PANTALLA_ATENCION if c in configurables]
    claves = [slug for slug in disponibles if slug in activos] if activos else disponibles
    return [_seccion_sistema(c) for c in claves or disponibles]


def secciones_valoracion() -> list[dict]:
    """Lo que muestra hoy el modal de la cotización."""
    return [_seccion_sistema(c) for c in ("motivo-consulta", "mediciones", "fotos")]


def _crear_generales(clinica) -> None:
    """"General" con la vista que la clínica usa hoy. La vista ahora va con la
    plantilla: un rol que atendía con otra vista recibe una copia de "General"
    con la suya, así nadie nota el cambio."""
    from apps.configuracion.models import ConfiguracionHistoria
    from apps.historia_clinica.models import TipoHistoria
    from apps.users.models import Rol

    vista_clinica = (
        ConfiguracionHistoria.objects.filter(clinica=clinica).values_list("vista_atencion", flat=True).first()
        or TipoHistoria.Vista.COMPLETA
    )
    TipoHistoria.objects.create(
        clinica=clinica, uso=TipoHistoria.Uso.ATENCION, nombre="General",
        secciones=secciones_general(clinica), vista=vista_clinica,
    )
    otras = {}
    for rol in Rol.objects.filter(clinica=clinica).exclude(vista_atencion__isnull=True).exclude(vista_atencion=""):
        if rol.vista_atencion != vista_clinica:
            otras.setdefault(rol.vista_atencion, []).append(rol)
    for orden, (vista, roles) in enumerate(sorted(otras.items()), start=2):
        copia = TipoHistoria.objects.create(
            clinica=clinica, uso=TipoHistoria.Uso.ATENCION, nombre=f"General · vista {vista}",
            secciones=secciones_general(clinica), vista=vista, orden=orden,
        )
        copia.roles.set(roles)


def asegurar_tipos(clinica, uso: str):
    """Los tipos activos de un uso; si la clínica no tiene ninguno, crea el que
    reproduce lo de hoy ("General" o "Valoración"), así nadie nota el cambio."""
    from apps.historia_clinica.models import TipoHistoria

    tipos = TipoHistoria.objects.filter(clinica=clinica, uso=uso, activo=True)
    if tipos.exists():
        return tipos
    from apps.clinicas.models import Clinica

    with transaction.atomic():
        Clinica.objects.select_for_update().filter(pk=clinica.pk).first()
        if not TipoHistoria.objects.filter(clinica=clinica, uso=uso).exists():
            if uso == TipoHistoria.Uso.COTIZACION:
                TipoHistoria.objects.create(clinica=clinica, uso=uso, nombre="Valoración", secciones=secciones_valoracion())
            else:
                _crear_generales(clinica)
    return TipoHistoria.objects.filter(clinica=clinica, uso=uso, activo=True)


def tipo_propuesto(clinica, *, uso: str = ATENCION, servicio_id=None, rol_id=None):
    """El del servicio de la cita, si no el del rol de quien atiende, si no el primero."""
    tipos = asegurar_tipos(clinica, uso).order_by("orden", "nombre")
    if servicio_id:
        tipo = tipos.filter(servicios__id=servicio_id).first()
        if tipo:
            return tipo
    if rol_id:
        tipo = tipos.filter(roles__id=rol_id).first()
        if tipo:
            return tipo
    return tipos.first()


def tipo_para_nota(nota):
    """El tipo con que nace una nota: el de valoración si es de una cotización,
    el propuesto si es de una cita. Las evoluciones no llevan tipo."""
    clinica = nota.historia.clinica
    if nota.cotizacion_id:
        return tipo_propuesto(clinica, uso=COTIZACION)
    if nota.cita_id:
        cita = nota.cita
        return tipo_propuesto(
            clinica,
            servicio_id=cita.servicio_id,
            rol_id=getattr(cita.profesional, "rol_dinamico_id", None) if cita.profesional_id else None,
        )
    return None


def origen_del_tipo(nota):
    """Por qué la nota de una cita lleva su tipo, para que quien atiende sepa si
    conviene cambiarlo: el servicio de la cita, el rol de quien atiende, el
    primero de la lista, o lo cambió a mano. Solo para borradores de una cita."""
    if not nota.cita_id or nota.cotizacion_id or not nota.tipo_historia_id:
        return None
    if nota.estado != nota.EstadoNota.BORRADOR:
        return None
    tipo, cita = nota.tipo_historia, nota.cita
    propuesto = tipo_para_nota(nota)
    if propuesto is None or propuesto.id != tipo.id:
        return {"motivo": "a_mano", "nombre": None}
    if cita.servicio_id and tipo.servicios.filter(id=cita.servicio_id).exists():
        return {"motivo": "servicio", "nombre": cita.servicio.nombre}
    rol = getattr(cita.profesional, "rol_dinamico", None) if cita.profesional_id else None
    if rol and tipo.roles.filter(id=rol.id).exists():
        return {"motivo": "rol", "nombre": rol.nombre}
    return {"motivo": "primero", "nombre": None}


# ─── Impresión (PDF) ────────────────────────────────────────────────────────

NOMBRES_DIAS = dict(zip(DIAS, ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]))
NOMBRES_FRANJAS = {"manana": "mañana", "tarde": "tarde", "noche": "noche"}


def _lista(palabras: list[str]) -> str:
    if len(palabras) <= 1:
        return "".join(palabras)
    return f"{', '.join(palabras[:-1])} y {palabras[-1]}"


def texto_valor(campo: dict, valor) -> str:
    """El valor de un campo propio como se lee en el PDF."""
    if isinstance(valor, bool):
        return "Sí" if valor else "No"
    if isinstance(valor, list):
        return ", ".join(str(v) for v in valor)
    if campo.get("tipo") == "numero":
        numero = int(valor) if isinstance(valor, (int, float)) and float(valor).is_integer() else valor
        return f"{numero} {campo.get('unidad', '')}".strip()
    if campo.get("tipo") == "fecha" and isinstance(valor, str) and len(valor) == 10:
        anio, mes, dia = valor.split("-")
        return f"{dia}/{mes}/{anio}"
    return str(valor)


def texto_disponibilidad(valor) -> str:
    """"Lunes y Sábado · en la tarde · Después de las 3", o "" si no hay."""
    if not valor:
        return ""
    dias = [NOMBRES_DIAS[d] for d in DIAS if d in (valor.get("dias") or [])]
    franjas = [NOMBRES_FRANJAS[f] for f in FRANJAS if f in (valor.get("franjas") or [])]
    partes = [
        "Cualquier día" if len(dias) == 7 else _lista(dias),
        f"en la {_lista(franjas)}" if franjas else "",
        (valor.get("nota") or "").strip(),
    ]
    texto = " · ".join(p for p in partes if p)
    return texto[0].upper() + texto[1:] if texto else ""


def secciones_para_imprimir(nota, otros_campos: dict | None = None) -> list[dict]:
    """Las secciones propias con lo que se llenó: [{titulo, campos: [{etiqueta, valor}]}].

    Se leen con la definición de la nota (la copia si cerró). Las respuestas de un tipo
    anterior (se cambió de tipo en borrador) salen al final en "Otros datos" si
    `otros_campos` ({campo_id: campo} de los tipos de la clínica) trae su etiqueta.
    """
    respuestas = nota.respuestas or {}
    if not respuestas:
        return []
    resultado, usados = [], set()
    for seccion in secciones_de_nota(nota):
        if seccion.get("clase") != "propia":
            continue
        campos = []
        for campo in seccion.get("campos", []):
            valor = respuestas.get(campo["id"])
            if _vacio(valor):
                continue
            usados.add(campo["id"])
            campos.append({"etiqueta": campo["etiqueta"], "valor": texto_valor(campo, valor)})
        if campos:
            resultado.append({"titulo": seccion.get("titulo") or "", "campos": campos})
    sueltos = [
        {"etiqueta": otros_campos[cid]["etiqueta"], "valor": texto_valor(otros_campos[cid], valor)}
        for cid, valor in respuestas.items()
        if cid not in usados and not _vacio(valor) and otros_campos and cid in otros_campos
    ]
    if sueltos:
        resultado.append({"titulo": "Otros datos", "campos": sueltos})
    return resultado
