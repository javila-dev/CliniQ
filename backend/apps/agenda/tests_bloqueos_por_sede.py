"""El bloqueo de un profesional en una sede no lo bloquea en las demás: ese día
puede estar atendiendo en otra sede. Sin sede, el bloqueo vale en todas."""

from datetime import timedelta

from django.test import TestCase
from rest_framework.test import APIClient

from apps.agenda.models import BloqueoAgenda, Cita
from apps.clinicas.models import Sede
from apps.core.tests.factories import HORARIO_LUN_VIE, ClinicaFixtureMixin, User


class BloqueosPorSedeTests(ClinicaFixtureMixin, TestCase):
    clinica_nit = "900777555"

    def setUp(self):
        self.crear_clinica_base(nombre="Clinica Dos Sedes")
        self.otra_sede = Sede.objects.create(
            clinica=self.clinica, nombre="Norte", ciudad="Bogota", direccion="Calle 9",
            telefono="3000000001", horario=dict(HORARIO_LUN_VIE),
        )
        self.admin = User.objects.create_user(
            email="admin-bloqueos-sede@test.com", password="Secret123!", first_name="Ad", last_name="Min",
            rol=User.Role.ADMIN, clinica=self.clinica,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.inicio = self.proximo_dia_habil_10am()

    def _bloqueo(self, sede):
        return BloqueoAgenda.objects.create(
            clinica=self.clinica, profesional=self.profesional, sede=sede,
            fecha_inicio=self.inicio.replace(hour=0), fecha_fin=self.inicio.replace(hour=23),
            estado=BloqueoAgenda.Estado.APROBADO,
        )

    def _slots(self, sede):
        return self.client.get("/api/v1/agenda/citas/slots_disponibles/", {
            "profesional_id": self.profesional.id, "sede_id": sede.id,
            "fecha": self.inicio.date().isoformat(), "duracion_min": 30,
        }).json()

    def _crear_cita(self, sede):
        return self.client.post("/api/v1/agenda/citas/", {
            "paciente": self.paciente.id, "sede": sede.id, "profesional": self.profesional.id,
            "servicio": self.servicio.id, "fecha_inicio": self.inicio.isoformat(), "canal_origen": "presencial",
        }, format="json")

    def test_bloqueo_en_una_sede_deja_agendar_en_la_otra(self):
        self._bloqueo(self.sede)
        self.assertEqual(self._slots(self.sede), [])
        self.assertIn(self.inicio.isoformat(), self._slots(self.otra_sede))
        self.assertEqual(self._crear_cita(self.sede).json().get("code"), "HORARIO_BLOQUEADO")
        response = self._crear_cita(self.otra_sede)
        self.assertEqual(response.status_code, 201, response.content)

    def test_bloqueo_sin_sede_bloquea_al_profesional_en_todas(self):
        self._bloqueo(None)
        self.assertEqual(self._slots(self.sede), [])
        self.assertEqual(self._slots(self.otra_sede), [])
        self.assertEqual(self._crear_cita(self.otra_sede).json().get("code"), "HORARIO_BLOQUEADO")

    def test_aviso_de_citas_afectadas_solo_mira_la_sede_del_bloqueo(self):
        Cita.objects.create(
            paciente=self.paciente, sede=self.otra_sede, profesional=self.profesional,
            fecha_inicio=self.inicio, fecha_fin=self.inicio + timedelta(minutes=30), duracion_min=30,
            canal_confirmacion=self.paciente.canal_confirmacion,
        )
        datos = {
            "profesional": str(self.profesional.id),
            "fecha_inicio": self.inicio.replace(hour=8).isoformat(),
            "fecha_fin": self.inicio.replace(hour=18).isoformat(),
            "motivo": "Atiende en Norte",
        }
        response = self.client.post("/api/v1/agenda/bloqueos/", {**datos, "sede": str(self.sede.id)}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        response = self.client.post("/api/v1/agenda/bloqueos/", {**datos, "sede": str(self.otra_sede.id)}, format="json")
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json().get("code"), "BLOQUEO_CON_CITAS")
