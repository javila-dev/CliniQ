"""Plantillas para empezar un tipo de historia. Se copian al tipo de la clínica y
ahí se editan; cambiar una plantilla no toca los tipos ya creados.

Médica y Nutrición son un punto de partida: se ajustan con lo que pidió la visita
de inspección y con la hoja de nutrición de la clínica (docs/plan-tipos-de-historia.md).
"""
from apps.historia_clinica.tipos_historia import ATENCION, COTIZACION, normalizar_secciones


def _sis(clave, titulo=None, **config):
    seccion = {"clase": "sistema", "clave": clave}
    if titulo:
        seccion["titulo"] = titulo
    if config:
        seccion["config"] = config
    return seccion


def _propia(titulo, *campos):
    return {"clase": "propia", "titulo": titulo, "campos": list(campos)}


def _campo(etiqueta, tipo, *, opciones=None, obligatorio=False, unidad=None, ayuda=None):
    campo = {"etiqueta": etiqueta, "tipo": tipo, "obligatorio": obligatorio}
    if opciones:
        campo["opciones"] = opciones
    if unidad:
        campo["unidad"] = unidad
    if ayuda:
        campo["ayuda"] = ayuda
    return campo


ANGULOS = ["Frente", "Perfil derecho", "Perfil izquierdo", "Tres cuartos"]

PLANTILLAS = {
    "medica": {
        "nombre": "Médica",
        "uso": ATENCION,
        "vista": "completa",
        "descripcion": "Historia médica con valoración, procedimiento y fórmula.",
        "secciones": [
            _sis("motivo-consulta"),
            _propia(
                "Valoración médica",
                _campo("Enfermedad actual", "texto_largo", obligatorio=True),
                _campo("Revisión por sistemas", "texto_largo"),
                _campo("Examen físico", "texto_largo", obligatorio=True),
                _campo("Diagnóstico", "texto_corto", obligatorio=True),
            ),
            _sis("antecedentes"),
            _propia(
                "Procedimiento",
                _campo("Tipo", "opciones_varias", opciones=["Inyectables", "Láser", "Capilar", "Facial"], obligatorio=True),
                _campo("Qué se hizo", "texto_largo", obligatorio=True),
            ),
            _sis("zonas"),
            _sis("fotos"),
            _sis("ordenes", "Fórmula médica"),
        ],
    },
    "cosmetologia": {
        "nombre": "Cosmetología",
        "uso": ATENCION,
        "vista": "sencilla",
        "descripcion": "Procedimiento, fotos, medidas y evolución.",
        "secciones": [
            _propia(
                "Procedimiento",
                _campo("Tipo", "opciones_varias", opciones=["Facial", "Corporal", "Capilar"], obligatorio=True),
                _campo("Qué se hizo", "texto_largo", obligatorio=True),
            ),
            _sis("fotos"),
            _sis("mediciones", "Medidas y peso"),
            _sis("zonas"),
            _propia(
                "Evolución",
                _campo("Evolución y datos importantes", "texto_largo"),
            ),
        ],
    },
    "nutricion": {
        "nombre": "Nutrición",
        "uso": ATENCION,
        "vista": "intermedia",
        "descripcion": "Medidas con IMC, hábitos y plan alimentario.",
        "secciones": [
            _sis("motivo-consulta"),
            _sis("mediciones", "Medidas e IMC"),
            _propia(
                "Hábitos",
                _campo("Alimentación habitual", "texto_largo"),
                _campo("Actividad física", "opcion_unica", opciones=["Ninguna", "1 a 2 días por semana", "3 o más días por semana"]),
                _campo("Consumo de agua", "numero", unidad="vasos al día"),
            ),
            _sis("plan-manejo", "Plan alimentario"),
        ],
    },
    "valoracion": {
        "nombre": "Valoración comercial",
        "uso": COTIZACION,
        "vista": "completa",
        "descripcion": "La que llenan las comerciales al cerrar la cotización.",
        "secciones": [
            _sis("protocolo-vendido"),
            _propia(
                "Valoración",
                _campo("Expectativas del paciente", "texto_largo", obligatorio=True),
            ),
            _sis("disponibilidad"),
            _sis("antecedentes", "Antecedentes a tener en cuenta"),
            _sis("fotos", "Fotos en diferentes ángulos", angulos=ANGULOS),
            _sis("mediciones"),
        ],
    },
}


def listar():
    return [
        {"clave": clave, "nombre": p["nombre"], "uso": p["uso"], "vista": p["vista"], "descripcion": p["descripcion"]}
        for clave, p in PLANTILLAS.items()
    ]


def secciones_de(clave: str) -> list[dict]:
    """Las secciones de una plantilla, con ids nuevos."""
    plantilla = PLANTILLAS[clave]
    return normalizar_secciones(plantilla["secciones"], plantilla["uso"])
