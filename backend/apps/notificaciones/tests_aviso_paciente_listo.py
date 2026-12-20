"""Aviso por WhatsApp al profesional cuando su paciente queda listo para
atención (docs/plan-aviso-paciente-listo-whatsapp.md).

Recepción recibe al paciente (confirmada → en espera) y completa sus pasos
(firma de asistencia y pago, encendidos por defecto). Con el último paso, y
solo si la clínica tiene el aviso encendido, sale un WhatsApp al teléfono de
usuario del profesional por el webhook de n8n. Uno por cita y profesional, sin
cupo, y sin frenar nunca a recepción.
"""
from datetime import date, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.agenda.models import Cita
from apps.clinicas.models import Clinica, Sede, Servicio, TipoSesion, TratamientoCatalogo
from apps.cobros.models import Cobro
from apps.cobros.services import _actualizar_estado_cobro
from apps.colaboradores.models import Colaborador
from apps.configuracion.models import ConfiguracionWizard
from apps.notificaciones import aviso_paciente_listo
from apps.notificaciones.models import AvisoPacienteListo, EnvioWhatsApp
from apps.pacientes.models import Paciente
from apps.protocolos.models import SesionProcedimiento, TratamientoPaciente

User = get_user_model()

HORARIO = {dia: ["00:00", "23:59"] for dia in ("lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo")}


# El de verdad: la clase lo reemplaza por `_en_linea` en todas sus pruebas.
_EN_SEGUNDO_PLANO_REAL = aviso_paciente_listo._en_segundo_plano


def _en_linea(funcion, *args):
    funcion(*args)


@mock.patch.object(aviso_paciente_listo, "_en_segundo_plano", _en_linea)
@mock.patch("apps.notificaciones.services.get_whatsapp_outbound_webhook_url", return_value="http://n8n.test/webhook")
@mock.patch("apps.notificaciones.aviso_paciente_listo.requests.post")
class AvisoPacienteListoTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.clinica = Clinica.objects.create(
            nombre="Clínica Bella", nit="900888001", avisar_profesional_paciente_listo=True,
        )
        self.sede = Sede.objects.create(
            clinica=self.clinica, nombre="Norte", ciudad="Bogota", direccion="Calle 1",
            telefono="3000000000", horario=HORARIO,
        )
        self.admin = User.objects.create_user(
            email="admin-aviso@example.com", password="secret123", first_name="Ada", last_name="Admin",
            rol=User.Role.ADMIN, clinica=self.clinica,
        )
        self.client.force_authenticate(self.admin)
        self.profesional = self._profesional("paula@example.com", "Paula Andrea", "Restrepo", "3001234567")
        self.paciente = Paciente.objects.create(
            clinica=self.clinica, tipo_documento=Paciente.TipoDocumento.CC, numero_documento="2020",
            nombres="Ana María", apellidos="Gómez Ruiz",
            fecha_nacimiento=timezone.localdate() - timedelta(days=30 * 365),
            sexo=Paciente.Sexo.FEMENINO, direccion="Calle 2", telefono="3109998877",
            canal_confirmacion=Paciente.CanalConfirmacion.WHATSAPP, autoriza_datos=True,
        )
        # Pasos por defecto de recepción: pago y firma de asistencia.
        ConfiguracionWizard.objects.get_or_create(clinica=self.clinica)
        self.cita = self._cita()

    def _profesional(self, email, nombres, apellidos, telefono, *, es_profesional=True, colaborador_activo=True):
        user = User.objects.create_user(
            email=email, password="secret123", first_name=nombres, last_name=apellidos,
            rol=User.Role.PROFESIONAL, es_profesional=es_profesional, clinica=self.clinica, telefono=telefono,
        )
        Colaborador.objects.create(
            user=user, sede_principal=self.sede, tipo_contrato=Colaborador.TipoContrato.EMPLEADO,
            fecha_ingreso=date.today(), numero_documento=f"doc-{email}", activo=colaborador_activo,
        )
        return user

    def _cita(self, *, inicio=None, estado=Cita.Estado.CONFIRMADA):
        inicio = inicio or (timezone.now() + timedelta(minutes=10)).replace(second=0, microsecond=0)
        return Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=self.profesional, servicio_nombre="Limpieza",
            fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=30), duracion_min=30, estado=estado,
            canal_confirmacion=self.paciente.canal_confirmacion, canal_origen=Cita.CanalOrigen.PRESENCIAL,
            created_by=self.admin,
        )

    def _apagar_pasos(self):
        ConfiguracionWizard.objects.filter(clinica=self.clinica).update(paso_pago=False, paso_firma_asistencia=False)

    def _recibir(self):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                f"/api/v1/agenda/citas/{self.cita.id}/cambiar_estado/", {"estado": "en_espera"}, format="json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        self.cita.refresh_from_db()
        return response

    def _firmar_asistencia(self):
        with self.captureOnCommitCallbacks(execute=True):
            self.cita.firma_asistencia_estado = Cita.FirmaAsistenciaEstado.FIRMADA
            self.cita.save(update_fields=["firma_asistencia_estado", "updated_at"])

    def _pagar(self):
        cobro = Cobro.objects.create(
            cita=self.cita, paciente=self.paciente, sede=self.sede, profesional=self.profesional,
            created_by=self.admin,
        )
        with self.captureOnCommitCallbacks(execute=True):
            _actualizar_estado_cobro(cobro)  # cobro de $0: queda pagado

    # ── Cuándo sale ──────────────────────────────────────────────────────────

    def test_sale_con_el_ultimo_paso_de_recepcion(self, post, _url):
        self._recibir()
        self._firmar_asistencia()
        post.assert_not_called()  # todavía falta el pago

        self._pagar()

        post.assert_called_once()
        aviso = AvisoPacienteListo.objects.get()
        self.assertEqual(aviso.profesional, self.profesional)
        self.assertEqual(aviso.estado, AvisoPacienteListo.Estado.ENVIADO)
        self.assertEqual(aviso.telefono, "+573001234567")

    def test_sale_al_recibir_si_no_hay_pasos(self, post, _url):
        self._apagar_pasos()

        self._recibir()

        post.assert_called_once()
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload, {
            "tipo_notificacion": "paciente_listo",
            "telefono": "+573001234567",
            "nombre": "Paula Andrea",
            "apellido": "Restrepo",
            "clinica_id": str(self.clinica.id),
            "cita_id": str(self.cita.id),
            "nombre_profesional": "Paula",
            "nombre_paciente": "Ana María Gómez",
            "hora_cita": aviso_paciente_listo.hora_legible(self.cita.fecha_inicio),
            "tratamiento": "Limpieza",
        })

    def test_no_sale_si_la_clinica_no_lo_activo(self, post, _url):
        Clinica.objects.filter(pk=self.clinica.pk).update(avisar_profesional_paciente_listo=False)
        self._apagar_pasos()

        self._recibir()

        post.assert_not_called()
        self.assertFalse(AvisoPacienteListo.objects.exists())

    def test_no_sale_si_la_cita_no_es_de_hoy(self, post, _url):
        self._apagar_pasos()
        self.cita.delete()
        self.cita = self._cita(inicio=timezone.now() - timedelta(days=2))

        self._recibir()

        post.assert_not_called()

    def test_un_solo_aviso_por_cita(self, post, _url):
        self._apagar_pasos()
        self._recibir()
        # Otro guardado de la cita en espera (notas, firma, etc.).
        with self.captureOnCommitCallbacks(execute=True):
            self.cita.notas_internas = "Llegó con acompañante"
            self.cita.save(update_fields=["notas_internas", "updated_at"])

        post.assert_called_once()
        self.assertEqual(AvisoPacienteListo.objects.count(), 1)

    def test_si_cambian_el_profesional_avisa_al_nuevo(self, post, _url):
        self._apagar_pasos()
        self._recibir()
        nuevo = self._profesional("laura@example.com", "Laura", "Pérez", "+56 912345678")

        with self.captureOnCommitCallbacks(execute=True):
            self.cita.profesional = nuevo
            self.cita.save(update_fields=["profesional", "updated_at"])

        self.assertEqual(post.call_count, 2)
        self.assertEqual(post.call_args.kwargs["json"]["telefono"], "+56912345678")
        self.assertEqual(AvisoPacienteListo.objects.filter(profesional=nuevo).count(), 1)

    # ── Sin frenar a recepción ───────────────────────────────────────────────

    def test_profesional_sin_telefono_no_se_envia(self, post, _url):
        User.objects.filter(pk=self.profesional.pk).update(telefono="")
        self._apagar_pasos()

        self._recibir()

        post.assert_not_called()
        aviso = AvisoPacienteListo.objects.get()
        self.assertEqual(aviso.estado, AvisoPacienteListo.Estado.FALLIDO)
        self.assertIn("teléfono", aviso.error)

    def test_si_n8n_falla_recepcion_sigue_y_queda_fallido(self, post, _url):
        post.side_effect = aviso_paciente_listo.requests.ConnectionError("n8n caído")
        self._apagar_pasos()

        response = self._recibir()

        self.assertEqual(response.json()["estado"], "en_espera")
        aviso = AvisoPacienteListo.objects.get()
        self.assertEqual(aviso.estado, AvisoPacienteListo.Estado.FALLIDO)
        self.assertIn("n8n caído", aviso.error)

    def test_si_el_mensaje_no_se_arma_queda_fallido_y_no_enviando(self, post, _url):
        self._apagar_pasos()

        with mock.patch.object(aviso_paciente_listo, "payload_aviso", side_effect=ValueError("dato roto")):
            response = self._recibir()

        self.assertEqual(response.json()["estado"], "en_espera")
        post.assert_not_called()
        aviso = AvisoPacienteListo.objects.get()
        self.assertEqual(aviso.estado, AvisoPacienteListo.Estado.FALLIDO)
        self.assertIn("dato roto", aviso.error)

    def test_el_envio_no_corre_en_hilo_daemon(self, post, _url):
        with mock.patch.object(aviso_paciente_listo.threading, "Thread") as hilo:
            _EN_SEGUNDO_PLANO_REAL(lambda: None)
        self.assertIs(hilo.call_args.kwargs["daemon"], False)
        hilo.return_value.start.assert_called_once()

    def test_no_cuenta_para_el_cupo(self, post, _url):
        self._apagar_pasos()

        self._recibir()

        post.assert_called_once()
        self.assertFalse(EnvioWhatsApp.objects.exists())

    # ── Datos del mensaje ────────────────────────────────────────────────────

    def _tratamiento(self, nombre, tipos):
        """Tratamiento del paciente con sus sesiones; ``tipos`` = [(nombre, cantidad)]."""
        servicio = Servicio.objects.create(clinica=self.clinica, nombre="Procedimiento", duracion_min=30, precio="1000.00")
        catalogo = TratamientoCatalogo.objects.create(clinica=self.clinica, nombre=nombre, precio_estimado="1000.00")
        tratamiento = TratamientoPaciente.objects.create(
            paciente=self.paciente, servicio=servicio, tratamiento_catalogo=catalogo,
        )
        sesiones = []
        for orden, (tipo_nombre, cantidad) in enumerate(tipos, start=1):
            tipo = TipoSesion.objects.create(tratamiento=catalogo, nombre=tipo_nombre, cantidad=cantidad, orden=orden)
            sesiones += [
                SesionProcedimiento.objects.create(tratamiento=tratamiento, tipo_sesion=tipo, numero=n, procedimiento=servicio)
                for n in range(1, cantidad + 1)
            ]
        return sesiones

    def _enganchar(self, sesion):
        sesion.cita = self.cita
        sesion.save(update_fields=["cita"])

    def test_tratamiento_dice_la_sesion_que_toca(self, post, _url):
        sesiones = self._tratamiento("Depilación láser", [("Depilación láser", 6)])
        self._enganchar(sesiones[2])
        self.assertEqual(aviso_paciente_listo.tratamiento_de_la_cita(self.cita), "Depilación láser, sesión 3 de 6")

    def test_tratamiento_con_tipo_de_sesion_propio(self, post, _url):
        sesiones = self._tratamiento("Plan reductor", [("Valoración", 1), ("Tensamax", 4)])
        self._enganchar(sesiones[2])  # la segunda de Tensamax, tercera del plan
        self.assertEqual(
            aviso_paciente_listo.tratamiento_de_la_cita(self.cita), "Plan reductor: Tensamax, sesión 3 de 5",
        )

    def test_tratamiento_de_una_sola_sesion_sin_numero(self, post, _url):
        sesiones = self._tratamiento("Limpieza facial", [("Limpieza facial", 1)])
        self._enganchar(sesiones[0])
        self.assertEqual(aviso_paciente_listo.tratamiento_de_la_cita(self.cita), "Limpieza facial")

    def test_cita_suelta_lleva_el_procedimiento(self, post, _url):
        self.assertEqual(aviso_paciente_listo.tratamiento_de_la_cita(self.cita), "Limpieza")

    def test_cita_sin_procedimiento_no_queda_vacia(self, post, _url):
        Cita.objects.filter(pk=self.cita.pk).update(servicio_nombre="")
        self.cita.refresh_from_db()
        self.assertEqual(aviso_paciente_listo.tratamiento_de_la_cita(self.cita), "Cita sin procedimiento asignado")

    def test_variables_en_una_sola_linea(self, post, _url):
        Cita.objects.filter(pk=self.cita.pk).update(servicio_nombre="Limpieza\n  facial\tprofunda")
        self.cita.refresh_from_db()
        payload = aviso_paciente_listo.payload_aviso(self.cita, "+573001234567")
        self.assertEqual(payload["tratamiento"], "Limpieza facial profunda")

    def test_saludo_nunca_es_el_correo(self, post, _url):
        casos = [
            (User(first_name="Paula Andrea", last_name="Restrepo", email="p@x.com"), "Paula"),
            (User(first_name="", last_name="Restrepo", email="p@x.com"), "Restrepo"),
            (User(first_name="", last_name="", email="dra@clinica.com"), "Doctor(a)"),
        ]
        for usuario, esperado in casos:
            with self.subTest(esperado=esperado):
                self.assertEqual(aviso_paciente_listo.saludo_profesional(usuario), esperado)

    def test_hora_legible(self, post, _url):
        manana = timezone.make_aware(timezone.datetime(2026, 12, 17, 9, 5))
        tarde = timezone.make_aware(timezone.datetime(2026, 12, 17, 15, 30))
        # Sin punto final: lo pone la plantilla ("de las {{hora_cita}}.").
        self.assertEqual(aviso_paciente_listo.hora_legible(manana), "9:05 a. m")
        self.assertEqual(aviso_paciente_listo.hora_legible(tarde), "3:30 p. m")

    def test_telefono_del_profesional(self, post, _url):
        casos = {
            "3001234567": "+573001234567",
            "+57 3001234567": "+573001234567",
            "+56 912345678": "+56912345678",
            "300 123 4567": "+573001234567",
            "573001234567": "+573001234567",
            "57 300 123 4567": "+573001234567",
            # Fijo guardado sin indicativo: Colombia, no Malasia (+60).
            "6012345678": "+576012345678",
            # Sin "+" y sin forma colombiana clara: inválido, sale en la lista.
            "912345678": "",
            "56912345678": "",
            "123": "",
            "": "",
        }
        for guardado, esperado in casos.items():
            with self.subTest(guardado=guardado):
                self.assertEqual(aviso_paciente_listo.telefono_del_profesional(User(telefono=guardado)), esperado)

    # ── Configuración ────────────────────────────────────────────────────────

    def test_lista_de_profesionales_sin_telefono(self, post, _url):
        self._profesional("sin@example.com", "Sofía", "Sin", "")
        self._profesional("malo@example.com", "Mario", "Malo", "123")
        inactivo = self._profesional("ido@example.com", "Iván", "Ido", "")
        User.objects.filter(pk=inactivo.pk).update(is_active=False)
        # Ninguno de estos dos se puede elegir al agendar: nunca reciben citas.
        self._profesional("rol@example.com", "Rocío", "Rol", "", es_profesional=False)
        self._profesional("baja@example.com", "Beto", "Baja", "", colaborador_activo=False)

        response = self.client.get(
            "/api/v1/notificaciones/aviso-paciente-listo/profesionales/",
            HTTP_X_CLINICA_ID=str(self.clinica.id),
        )

        self.assertEqual(response.status_code, 200, response.content)
        nombres = [p["nombre"] for p in response.json()["sin_telefono"]]
        # Paula (con teléfono) no aparece, ni el usuario inactivo, ni quien no
        # es profesional o tiene el colaborador desactivado.
        self.assertEqual(nombres, ["Mario Malo", "Sofía Sin"])

    def test_el_interruptor_se_guarda_desde_la_clinica(self, post, _url):
        response = self.client.patch(
            f"/api/v1/clinicas/clinicas/{self.clinica.id}/", {"avisar_profesional_paciente_listo": False}, format="json",
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.clinica.refresh_from_db()
        self.assertFalse(self.clinica.avisar_profesional_paciente_listo)
