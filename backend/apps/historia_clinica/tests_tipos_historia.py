"""Tipos de historia con secciones propias (docs/plan-tipos-de-historia.md)."""
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from apps.agenda.models import Cita
from apps.clinicas.models import FormaDePago, TratamientoCatalogo, TratamientoProcedimiento
from apps.configuracion.models import ConfiguracionHistoria
from apps.core.tests.factories import ClinicaFixtureMixin, User
from apps.cotizaciones.models import Cotizacion
from apps.historia_clinica import plantillas_historia
from apps.historia_clinica.models import HistoriaClinica, NotaClinica, TipoHistoria
from apps.historia_clinica.tipos_historia import normalizar_secciones
from apps.pacientes.models import AntecedentePaciente
from apps.users.models import Permiso, Rol, RolPermiso

TIPOS = "/api/v1/historia-clinica/tipos-historia/"
NOTAS = "/api/v1/historia-clinica/notas/"


def propia(titulo, *campos, **extra):
    return {"clase": "propia", "titulo": titulo, "campos": list(campos), **extra}


def campo(etiqueta, tipo="texto_largo", **extra):
    return {"etiqueta": etiqueta, "tipo": tipo, **extra}


class NormalizarSeccionesTests(TestCase):
    def test_genera_ids_y_titulos_por_defecto(self):
        secciones = normalizar_secciones(
            [{"clase": "sistema", "clave": "fotos"}, propia("Procedimiento", campo("Qué se hizo"))], "atencion",
        )
        self.assertEqual(secciones[0]["titulo"], "Fotos")
        self.assertTrue(secciones[0]["id"])
        self.assertTrue(secciones[1]["campos"][0]["id"])
        self.assertFalse(secciones[1]["campos"][0]["obligatorio"])

    def test_rechaza_lo_que_no_cuadra(self):
        casos = [
            [{"clase": "sistema", "clave": "no-existe"}],
            [{"clase": "sistema", "clave": "protocolo-vendido"}],  # solo en la cotización
            [{"clase": "sistema", "clave": "fotos"}, {"clase": "sistema", "clave": "fotos"}],
            [propia("Vacía")],
            [propia("Tipo", campo("Zona", "opcion_unica", opciones=[]))],
            [propia("Malo", campo("X", "color"))],
            [],
        ]
        for secciones in casos:
            with self.subTest(secciones=secciones), self.assertRaises(ValidationError):
                normalizar_secciones(secciones, "atencion")

    def test_lo_propio_que_se_quita_vuelve_archivado(self):
        antes = normalizar_secciones(
            [propia("Valoración", campo("Enfermedad actual", id="ea"), campo("Examen físico", id="ef"), id="val"),
             propia("Hábitos", campo("Agua", "numero", id="agua"), id="hab")],
            "atencion",
        )
        despues = normalizar_secciones(
            [propia("Valoración", campo("Enfermedad actual", id="ea"), id="val")], "atencion", antes,
        )
        valoracion = next(s for s in despues if s["id"] == "val")
        self.assertEqual([c["id"] for c in valoracion["campos"]], ["ea", "ef"])
        self.assertTrue(valoracion["campos"][1]["archivado"])
        habitos = next(s for s in despues if s["id"] == "hab")
        self.assertTrue(habitos["archivada"])

    def test_las_plantillas_son_validas(self):
        for clave in plantillas_historia.PLANTILLAS:
            with self.subTest(plantilla=clave):
                self.assertTrue(plantillas_historia.secciones_de(clave))


class TiposHistoriaBase(ClinicaFixtureMixin, TestCase):
    def setUp(self):
        self.crear_clinica_base()
        self.client = APIClient()
        self.admin = User.objects.create_user(
            email="admin-tipos@example.com", password="Secret123!", first_name="Ada", last_name="Admin",
            rol=User.Role.ADMIN, clinica=self.clinica,
        )
        self.rol_cosme = Rol.objects.create(clinica=self.clinica, slug="cosmetologa", nombre="Cosmetóloga", es_profesional=True)
        for clave in ("historia.ver", "historia.notas.crear"):
            RolPermiso.objects.create(rol=self.rol_cosme, permiso=Permiso.objects.get(clave=clave))
        self.cosmetologa = User.objects.create_user(
            email="cosme-tipos@example.com", password="Secret123!", first_name="Cami", last_name="Lopez",
            rol=User.Role.PROFESIONAL, clinica=self.clinica, es_profesional=True, rol_dinamico=self.rol_cosme,
        )
        self.historia = HistoriaClinica.del_paciente(self.paciente)

    def cita_en_curso(self, profesional=None, servicio=None):
        inicio = timezone.now() - timedelta(minutes=10)
        servicio = servicio or self.servicio
        return Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=profesional or self.cosmetologa, servicio=servicio,
            servicio_nombre=servicio.nombre, fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=30),
            duracion_min=30, estado=Cita.Estado.EN_CURSO, canal_origen=Cita.CanalOrigen.PRESENCIAL,
        )

    def crear_tipo(self, nombre, secciones, **extra):
        self.client.force_authenticate(self.admin)
        r = self.client.post(TIPOS, {"nombre": nombre, "secciones": secciones, **extra}, format="json")
        self.assertEqual(r.status_code, 201, r.content[:400])
        return TipoHistoria.objects.get(id=r.json()["id"])

    def abrir_nota(self, cita, user=None):
        self.client.force_authenticate(user or self.cosmetologa)
        r = self.client.post(NOTAS, {"historia": str(self.historia.id), "cita": str(cita.id)}, format="json")
        self.assertIn(r.status_code, (200, 201), r.content[:400])
        return r.json()


class TiposDeLaClinicaTests(TiposHistoriaBase):
    def test_sin_tipos_se_crean_general_y_valoracion_con_lo_de_hoy(self):
        ConfiguracionHistoria.objects.create(clinica=self.clinica, atencion_tabs_activos=["datos-generales", "motivo-consulta", "fotos"])
        self.client.force_authenticate(self.cosmetologa)

        r = self.client.get(TIPOS)

        self.assertEqual(r.status_code, 200, r.content[:300])
        tipos = {t["nombre"]: t for t in r.json()}
        self.assertEqual(set(tipos), {"General", "Valoración"})
        self.assertEqual([s["clave"] for s in tipos["General"]["secciones"]], ["motivo-consulta", "fotos"])
        self.assertEqual(tipos["Valoración"]["uso"], "cotizacion")
        self.assertEqual([s["clave"] for s in tipos["Valoración"]["secciones"]], ["motivo-consulta", "mediciones", "fotos"])
        # Leer otra vez no los duplica.
        self.client.get(TIPOS)
        self.assertEqual(TipoHistoria.objects.filter(clinica=self.clinica).count(), 2)

    def test_la_vista_de_hoy_pasa_a_las_plantillas(self):
        # Clínica en sencilla y un rol que atendía en completa: "General" toma la de
        # la clínica y el rol recibe una copia con la suya.
        ConfiguracionHistoria.objects.create(clinica=self.clinica, vista_atencion="sencilla")
        rol_medico = Rol.objects.create(clinica=self.clinica, slug="medico", nombre="Médico", vista_atencion="completa")
        Rol.objects.filter(id=self.rol_cosme.id).update(vista_atencion="sencilla")
        self.client.force_authenticate(self.admin)

        tipos = {t["nombre"]: t for t in self.client.get(TIPOS, {"uso": "atencion"}).json()}

        self.assertEqual(tipos["General"]["vista"], "sencilla")
        copia = tipos["General · vista completa"]
        self.assertEqual(copia["vista"], "completa")
        self.assertEqual(copia["roles"], [str(rol_medico.id)])
        self.assertEqual(len(tipos), 2)

    def test_editar_tipos_pide_permiso_de_configuracion(self):
        self.client.force_authenticate(self.cosmetologa)
        r = self.client.post(TIPOS, {"nombre": "Mío", "secciones": [{"clase": "sistema", "clave": "fotos"}]}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.client.post(f"{TIPOS}desde_plantilla/", {"plantilla": "medica"}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_catalogo_del_editor_trae_roles_y_servicios_de_la_clinica(self):
        self.client.force_authenticate(self.cosmetologa)
        self.assertEqual(self.client.get(f"{TIPOS}catalogo/").status_code, 403)
        self.client.force_authenticate(self.admin)
        r = self.client.get(f"{TIPOS}catalogo/")
        self.assertEqual(r.status_code, 200, r.content[:300])
        self.assertIn(str(self.rol_cosme.id), [x["id"] for x in r.json()["roles"]])
        self.assertEqual([x["id"] for x in r.json()["servicios"]], [str(self.servicio.id)])
        self.assertIn("fotos", [x["clave"] for x in r.json()["secciones_sistema"]])

    def test_catalogo_trae_los_tratamientos_con_sus_procedimientos(self):
        """Atajo del editor: elegir un tratamiento marca sus procedimientos."""
        tratamiento = TratamientoCatalogo.objects.create(clinica=self.clinica, nombre="Plan facial")
        TratamientoProcedimiento.objects.create(tratamiento=tratamiento, procedimiento=self.servicio)
        TratamientoCatalogo.objects.create(clinica=self.clinica, nombre="Viejo", activo=False)
        self.client.force_authenticate(self.admin)
        r = self.client.get(f"{TIPOS}catalogo/")
        self.assertEqual(
            r.json()["tratamientos"],
            [{"id": str(tratamiento.id), "nombre": "Plan facial", "procedimientos": [str(self.servicio.id)]}],
        )

    def test_desde_plantilla(self):
        self.client.force_authenticate(self.admin)
        r = self.client.post(f"{TIPOS}desde_plantilla/", {"plantilla": "cosmetologia"}, format="json")
        self.assertEqual(r.status_code, 201, r.content[:300])
        self.assertEqual(r.json()["nombre"], "Cosmetología")
        self.assertEqual(r.json()["secciones"][0]["titulo"], "Procedimiento")
        self.assertEqual(r.json()["vista"], "sencilla")
        # La vista se cambia en el editor.
        r = self.client.patch(f"{TIPOS}{r.json()['id']}/", {"vista": "intermedia"}, format="json")
        self.assertEqual(r.json()["vista"], "intermedia")

    def test_no_se_desactiva_el_ultimo_tipo_de_un_uso(self):
        self.client.force_authenticate(self.admin)
        general = next(t for t in self.client.get(TIPOS).json() if t["nombre"] == "General")
        r = self.client.patch(f"{TIPOS}{general['id']}/", {"activo": False}, format="json")
        self.assertEqual(r.status_code, 400, r.content[:300])


class NotaConTipoTests(TiposHistoriaBase):
    def setUp(self):
        super().setUp()
        self.cosmetologia = self.crear_tipo("Cosmetología", [
            propia("Procedimiento",
                   campo("Tipo", "opciones_varias", opciones=["Facial", "Corporal", "Capilar"], obligatorio=True, id="tipo"),
                   campo("Qué se hizo", obligatorio=True, id="hizo"), id="proc"),
            {"clase": "sistema", "clave": "fotos"},
        ], roles=[str(self.rol_cosme.id)])

    def test_la_nota_toma_el_tipo_del_servicio_antes_que_el_del_rol(self):
        nutricion = self.crear_tipo("Nutrición", [{"clase": "sistema", "clave": "mediciones"}],
                                    servicios=[str(self.servicio.id)])

        nota = self.abrir_nota(self.cita_en_curso())

        self.assertEqual(nota["tipo_historia"], str(nutricion.id))
        self.assertEqual(nota["tipo_historia_nombre"], "Nutrición")
        # Quien atiende ve de dónde salió la propuesta.
        self.assertEqual(nota["origen_tipo"], {"motivo": "servicio", "nombre": self.servicio.nombre})

    def test_la_nota_toma_el_tipo_del_rol(self):
        nota = self.abrir_nota(self.cita_en_curso())
        self.assertEqual(nota["tipo_historia"], str(self.cosmetologia.id))
        self.assertEqual(nota["secciones"][0]["titulo"], "Procedimiento")
        # La atención se ve con la vista de su plantilla.
        self.assertEqual(nota["vista"], "completa")
        self.assertEqual(nota["origen_tipo"], {"motivo": "rol", "nombre": "Cosmetóloga"})
        TipoHistoria.objects.filter(id=self.cosmetologia.id).update(vista="sencilla")
        self.assertEqual(self.client.get(f"{NOTAS}{nota['id']}/").json()["vista"], "sencilla")

    def test_respuestas_se_mezclan_y_se_validan(self):
        nota = self.abrir_nota(self.cita_en_curso())
        url = f"{NOTAS}{nota['id']}/"

        self.assertEqual(self.client.patch(url, {"respuestas": {"tipo": ["Capilar", "Facial"]}}, format="json").status_code, 200)
        r = self.client.patch(url, {"respuestas": {"hizo": "Limpieza profunda"}}, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        # Se guardan en el orden de las opciones y sin pisar lo anterior.
        self.assertEqual(r.json()["respuestas"], {"tipo": ["Facial", "Capilar"], "hizo": "Limpieza profunda"})

        self.assertEqual(self.client.patch(url, {"respuestas": {"tipo": ["Láser"]}}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(url, {"respuestas": {"no-existe": "x"}}, format="json").status_code, 400)
        # Vacío borra esa respuesta.
        r = self.client.patch(url, {"respuestas": {"hizo": ""}}, format="json")
        self.assertEqual(r.json()["respuestas"], {"tipo": ["Facial", "Capilar"]})

    def test_cambia_de_tipo_solo_por_uno_de_atencion(self):
        nota = self.abrir_nota(self.cita_en_curso())
        valoracion = TipoHistoria.objects.get(clinica=self.clinica, uso="cotizacion", nombre="Valoración")
        general = TipoHistoria.objects.get(clinica=self.clinica, nombre="General")
        url = f"{NOTAS}{nota['id']}/"

        self.assertEqual(self.client.patch(url, {"tipo_historia": str(valoracion.id)}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(url, {"tipo_historia": str(general.id)}, format="json").status_code, 200)
        self.assertEqual(self.client.get(url).json()["origen_tipo"], {"motivo": "a_mano", "nombre": None})

    def test_no_cierra_la_atencion_sin_los_obligatorios(self):
        cita = self.cita_en_curso()
        nota = self.abrir_nota(cita)
        url = f"/api/v1/agenda/citas/{cita.id}/completar_atencion/"

        r = self.client.post(url, {"nota": nota["id"]}, format="json")
        self.assertEqual(r.status_code, 400, r.content[:300])
        self.assertEqual(r.json()["code"], "CAMPOS_OBLIGATORIOS")
        self.assertEqual({f["campo_id"] for f in r.json()["faltan"]}, {"tipo", "hizo"})
        cita.refresh_from_db()
        self.assertEqual(cita.estado, Cita.Estado.EN_CURSO)

        self.client.patch(f"{NOTAS}{nota['id']}/", {"respuestas": {"tipo": ["Facial"], "hizo": "Peeling"}}, format="json")
        r = self.client.post(url, {"nota": nota["id"]}, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        guardada = NotaClinica.objects.get(id=nota["id"])
        self.assertEqual(guardada.estado, NotaClinica.EstadoNota.COMPLETADA)
        self.assertEqual(guardada.tipo_historia_nombre, "Cosmetología")
        self.assertEqual(guardada.definicion[0]["campos"][1]["etiqueta"], "Qué se hizo")

    def test_completar_la_nota_tambien_exige_los_obligatorios(self):
        nota = self.abrir_nota(self.cita_en_curso())
        r = self.client.post(f"{NOTAS}{nota['id']}/completar/")
        self.assertEqual(r.status_code, 400, r.content[:300])
        self.assertEqual(r.json()["code"], "CAMPOS_OBLIGATORIOS")

    def test_editar_el_tipo_no_cambia_las_notas_cerradas(self):
        cita = self.cita_en_curso()
        nota = self.abrir_nota(cita)
        self.client.patch(f"{NOTAS}{nota['id']}/", {"respuestas": {"tipo": ["Facial"], "hizo": "Peeling"}}, format="json")
        self.assertEqual(self.client.post(f"/api/v1/agenda/citas/{cita.id}/completar_atencion/", {}, format="json").status_code, 200)

        self.client.force_authenticate(self.admin)
        r = self.client.patch(f"{TIPOS}{self.cosmetologia.id}/", {"nombre": "Estética", "secciones": [
            propia("Procedimiento", campo("Tipo", "opciones_varias", opciones=["Facial"], id="tipo"), id="proc"),
        ]}, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        # "Qué se hizo" quedó archivado en el tipo, no borrado.
        hizo = next(c for c in r.json()["secciones"][0]["campos"] if c["id"] == "hizo")
        self.assertTrue(hizo["archivado"])

        leida = self.client.get(f"{NOTAS}{nota['id']}/").json()
        self.assertEqual(leida["tipo_historia_nombre"], "Cosmetología")
        self.assertEqual([c["etiqueta"] for c in leida["secciones"][0]["campos"]], ["Tipo", "Qué se hizo"])

        # En el PDF la nota sale con su tipo y "etiqueta: valor" de lo que se llenó.
        from apps.historia_clinica.pdf import build_historia_pdf_context
        impresa = build_historia_pdf_context(NotaClinica.objects.get(id=nota["id"]).historia)["notas"][0]
        self.assertEqual(impresa["tipo"], "Cosmetología")
        self.assertEqual(impresa["secciones_propias"], [{"titulo": "Procedimiento", "campos": [
            {"etiqueta": "Tipo", "valor": "Facial"}, {"etiqueta": "Qué se hizo", "valor": "Peeling"},
        ]}])

        # Una clínica que no usa tipos (solo "General") ve el PDF como siempre, sin "· General".
        guardada = NotaClinica.objects.get(id=nota["id"])
        guardada.tipo_historia_nombre = "General"
        guardada.save(update_fields=["tipo_historia_nombre"])
        self.assertEqual(build_historia_pdf_context(guardada.historia)["notas"][0]["tipo"], "General")
        TipoHistoria.objects.filter(clinica=self.clinica, uso="atencion").exclude(nombre="General").update(activo=False)
        self.assertIsNone(build_historia_pdf_context(guardada.historia)["notas"][0]["tipo"])
        self.assertEqual(leida["respuestas"]["hizo"], "Peeling")


class ValoracionComercialTests(TiposHistoriaBase):
    def setUp(self):
        super().setUp()
        self.crear_superadmin()
        self.client.force_authenticate(self.superadmin)
        r = self.client.post("/api/v1/cotizaciones/", {
            "paciente": str(self.paciente.id), "validez_dias": 30, "notas": "",
            "items": [{"servicio": str(self.servicio.id), "num_citas": 1}],
            "formas_pago": [{
                "tipo": str(FormaDePago.objects.get(clinica=self.clinica, tipo_base="transferencia").id),
                "descripcion": "Banco", "valor": "150000.00",
            }],
        }, format="json")
        self.assertEqual(r.status_code, 201, r.content[:400])
        self.cotizacion = Cotizacion.objects.get(id=r.json()["id"])
        rol = Rol.objects.create(clinica=self.clinica, slug="comercial", nombre="Comercial")
        for clave in ("cotizaciones.ver", "cotizaciones.gestionar"):
            RolPermiso.objects.create(rol=rol, permiso=Permiso.objects.get(clave=clave))
        self.comercial = User.objects.create_user(
            email="comercial-tipos@example.com", password="Secret123!", first_name="Coco", last_name="Mercial",
            rol=User.Role.RECEPCION, clinica=self.clinica, rol_dinamico=rol,
        )
        self.client.force_authenticate(self.admin)
        self.client.post(f"{TIPOS}desde_plantilla/", {"plantilla": "valoracion"}, format="json")
        # Queda una sola valoración: la de la plantilla.
        TipoHistoria.objects.filter(clinica=self.clinica, uso="cotizacion").exclude(nombre="Valoración comercial").update(activo=False)

    def test_la_comercial_llena_la_valoracion_sin_permisos_clinicos(self):
        self.client.force_authenticate(self.comercial)
        r = self.client.post(f"/api/v1/cotizaciones/{self.cotizacion.id}/nota_clinica/")
        self.assertEqual(r.status_code, 200, r.content[:300])
        nota = r.json()
        self.assertEqual(nota["tipo_historia_nombre"], "Valoración comercial")
        expectativas = next(s for s in nota["secciones"] if s["clase"] == "propia")["campos"][0]

        r = self.client.patch(f"{NOTAS}{nota['id']}/", {
            "respuestas": {expectativas["id"]: "Verse más joven"},
            "disponibilidad": {"dias": ["sabado", "lunes"], "franjas": ["tarde"], "nota": "Después de las 3"},
        }, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        guardada = NotaClinica.objects.get(id=nota["id"])
        self.assertEqual(guardada.respuestas[expectativas["id"]], "Verse más joven")
        self.assertEqual(guardada.disponibilidad["dias"], ["lunes", "sabado"])

        # Al agendar las sesiones de la venta se ve la disponibilidad.
        self.client.force_authenticate(self.admin)
        r = self.client.get(f"/api/v1/cotizaciones/{self.cotizacion.id}/sesiones/")
        self.assertEqual(r.status_code, 200, r.content[:300])
        self.assertEqual(r.json()["disponibilidad"]["franjas"], ["tarde"])
        from apps.historia_clinica.pdf import build_historia_pdf_context
        impresa = build_historia_pdf_context(guardada.historia)["notas"][0]
        self.assertTrue(impresa["es_valoracion"])
        self.assertEqual(impresa["tipo"], "Valoración comercial")
        self.assertEqual(impresa["disponibilidad"], "Lunes y Sábado · en la tarde · Después de las 3")
        self.client.force_authenticate(self.comercial)

        r = self.client.patch(f"/api/v1/cotizaciones/{self.cotizacion.id}/antecedentes/", {"alergias": "Penicilina"}, format="json")
        self.assertEqual(r.status_code, 200, r.content[:300])
        self.assertEqual(AntecedentePaciente.objects.get(paciente=self.paciente).alergias, "Penicilina")

    def test_disponibilidad_valida_dias_y_franjas(self):
        self.client.force_authenticate(self.comercial)
        nota = self.client.post(f"/api/v1/cotizaciones/{self.cotizacion.id}/nota_clinica/").json()
        r = self.client.patch(f"{NOTAS}{nota['id']}/", {"disponibilidad": {"dias": ["feriado"]}}, format="json")
        self.assertEqual(r.status_code, 400)
