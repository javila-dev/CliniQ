"""Atenciones › Por cerrar (apps/agenda/por_cerrar.py).

- Sin cerrar: ya terminó su horario y sigue pendiente, confirmada, en espera o en curso.
- Falta la nota: completada sin nota cerrada.
- Cada profesional ve lo suyo; con agenda.por_cerrar.ver_todos (admin) elige.
- Registrar la atención deja la cita en curso sin pasar por recepción; con mora,
  quien no es admin necesita la aprobación de un admin para esa cita.
- Atendida se cierra siempre con la nota: cambiar_estado ya no acepta "completada".
"""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.agenda.models import AprobacionCierreMora, Cita
from apps.cartera.models import Cartera, CuotaCartera
from apps.clinicas.models import Clinica, FormaDePago, Sede, Servicio
from apps.core.models import LogAccion
from apps.cotizaciones.models import Cotizacion
from apps.historia_clinica.models import HistoriaClinica, NotaClinica
from apps.pacientes.models import Paciente

User = get_user_model()
URL = "/api/v1/agenda/citas/"


class PorCerrarTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.clinica = Clinica.objects.create(nombre="Clinica Por Cerrar", nit="901777001")
        self.sede = Sede.objects.create(
            clinica=self.clinica, nombre="Norte", ciudad="Bogota", direccion="Calle 1", telefono="3000000000",
        )
        self.admin = User.objects.create_user(
            email="admin-pc@example.com", password="secret123", first_name="Ada", last_name="Admin",
            rol=User.Role.ADMIN, clinica=self.clinica,
        )
        self.ana = User.objects.create_user(
            email="ana-pc@example.com", password="secret123", first_name="Ana", last_name="Pérez",
            rol=User.Role.PROFESIONAL, clinica=self.clinica, es_profesional=True,
        )
        self.beto = User.objects.create_user(
            email="beto-pc@example.com", password="secret123", first_name="Beto", last_name="Ruiz",
            rol=User.Role.PROFESIONAL, clinica=self.clinica, es_profesional=True,
        )
        self.recepcion = User.objects.create_user(
            email="rec-pc@example.com", password="secret123", first_name="Rita", last_name="Recepción",
            rol=User.Role.RECEPCION, clinica=self.clinica,
        )
        self.servicio = Servicio.objects.create(clinica=self.clinica, nombre="Valoración", duracion_min=30)
        self.paciente = Paciente.objects.create(
            clinica=self.clinica, tipo_documento=Paciente.TipoDocumento.CC, numero_documento="1012345999",
            nombres="Marta", apellidos="Gómez", fecha_nacimiento=timezone.localdate() - timedelta(days=30 * 365),
            sexo=Paciente.Sexo.FEMENINO, direccion="Calle 7", telefono="3001234567",
            canal_confirmacion=Paciente.CanalConfirmacion.WHATSAPP, autoriza_datos=True,
        )

    def _cita(self, dias=-2, *, profesional=None, estado=Cita.Estado.CONFIRMADA, **extra):
        inicio = (timezone.now() + timedelta(days=dias)).replace(microsecond=0)
        return Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=profesional or self.ana,
            servicio=self.servicio, servicio_nombre="Valoración",
            fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=30), duracion_min=30,
            estado=estado, created_by=self.admin, **extra,
        )

    def _nota(self, cita, estado=NotaClinica.EstadoNota.COMPLETADA):
        return NotaClinica.objects.create(
            historia=HistoriaClinica.del_paciente(self.paciente), cita=cita, estado=estado, motivo_consulta="Control",
        )

    def _mora(self):
        self.clinica.bloquear_agenda_por_deuda = True
        self.clinica.save(update_fields=["bloquear_agenda_por_deuda"])
        cotizacion = Cotizacion.objects.create(
            clinica=self.clinica, paciente=self.paciente, profesional=self.admin, estado=Cotizacion.Estado.ACEPTADA,
        )
        cartera = Cartera.objects.create(cotizacion=cotizacion, paciente=self.paciente, total="100000.00")
        CuotaCartera.objects.create(
            cartera=cartera, tipo=FormaDePago.objects.get(clinica=self.clinica, tipo_base="transferencia"),
            valor_esperado="100000.00", fecha_esperada=timezone.localdate() - timedelta(days=10), pagada=False,
        )

    def _get(self, user, **params):
        self.client.force_authenticate(user)
        r = self.client.get(f"{URL}por_cerrar/", params)
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    # ── Qué entra y quién lo ve ──────────────────────────────────────────────

    def test_grupos_y_situaciones(self):
        confirmada = self._cita(-3)
        en_espera = self._cita(-2, estado=Cita.Estado.EN_ESPERA)
        en_curso = self._cita(-1, estado=Cita.Estado.EN_CURSO)
        sin_nota = self._cita(-4, estado=Cita.Estado.COMPLETADA)
        borrador = self._cita(-5, estado=Cita.Estado.COMPLETADA)
        self._nota(borrador, NotaClinica.EstadoNota.BORRADOR)
        bien = self._cita(-6, estado=Cita.Estado.COMPLETADA)
        self._nota(bien)
        self._cita(2)  # futura: aún no se cierra
        self._cita(-7, estado=Cita.Estado.NO_ASISTIO)
        self._cita(-8, estado=Cita.Estado.COMPLETADA, es_migracion=True)  # sesión previa cargada

        data = self._get(self.ana)
        por_id = {c["id"]: c for c in data["citas"]}
        self.assertEqual(set(por_id), {str(c.id) for c in (confirmada, en_espera, en_curso, sin_nota, borrador)})
        self.assertEqual(por_id[str(confirmada.id)]["situacion"], "sin_registro")
        self.assertEqual(por_id[str(en_espera.id)]["situacion"], "en_espera")
        self.assertEqual(por_id[str(en_curso.id)]["situacion"], "en_curso")
        self.assertEqual(por_id[str(sin_nota.id)]["situacion"], "sin_nota")
        self.assertEqual(por_id[str(borrador.id)]["grupo"], "falta_nota")
        self.assertEqual(por_id[str(borrador.id)]["situacion"], "nota_borrador")
        self.assertEqual(set(por_id[str(confirmada.id)]["acciones"]), {"registrar", "no_asistio", "cancelar"})
        self.assertEqual(set(por_id[str(en_curso.id)]["acciones"]), {"terminar", "cancelar"})
        self.assertEqual(por_id[str(sin_nota.id)]["acciones"], ["completar_nota"])
        resumen = data["profesionales"][0]
        self.assertEqual((resumen["sin_cerrar"], resumen["falta_nota"]), (3, 2))
        self.assertFalse(data["puede_ver_todos"])

    def test_el_profesional_ve_solo_lo_suyo_aunque_pida_otros(self):
        self._cita(-2)
        self._cita(-2, profesional=self.beto)
        data = self._get(self.ana, profesionales=str(self.beto.id))
        self.assertEqual({c["profesional"] for c in data["citas"]}, {"Ana Pérez"})

    def test_el_admin_elige_profesionales(self):
        self._cita(-2)
        self._cita(-2, profesional=self.beto)
        self.assertEqual(len(self._get(self.admin)["citas"]), 2)
        solo_beto = self._get(self.admin, profesionales=str(self.beto.id))
        self.assertEqual([c["profesional"] for c in solo_beto["citas"]], ["Beto Ruiz"])
        self.assertTrue(solo_beto["puede_ver_todos"])

    def test_el_permiso_ver_todos_sin_atender_solo_deja_cerrar_como_no_asistio(self):
        from apps.users.models import Permiso, Rol

        rol = Rol.objects.create(clinica=self.clinica, nombre="Coordinación", slug="coordinacion")
        for clave in ("agenda.citas.ver", "agenda.citas.cambiar_estado", "agenda.por_cerrar.ver_todos"):
            rol.permisos.add(Permiso.objects.get(clave=clave))
        coordinadora = User.objects.create_user(
            email="coord-pc@example.com", password="secret123", first_name="Coco", last_name="Coord",
            rol=User.Role.RECEPCION, clinica=self.clinica, rol_dinamico=rol,
        )
        self._cita(-2, profesional=self.beto)
        cita = self._get(coordinadora)["citas"][0]
        self.assertEqual(set(cita["acciones"]), {"no_asistio", "cancelar"})

    def test_sin_atender_ni_permiso_no_hay_por_cerrar(self):
        self.client.force_authenticate(self.recepcion)
        self.assertEqual(self.client.get(f"{URL}por_cerrar/").status_code, 403)

    def test_conteo_del_menu(self):
        self._cita(-2)
        self._cita(-3, estado=Cita.Estado.COMPLETADA)
        self._cita(-2, profesional=self.beto)
        self.client.force_authenticate(self.ana)
        self.assertEqual(self.client.get(f"{URL}por_cerrar_conteo/").json(), {"mias": 2, "aprobaciones": 0})

    # ── Registrar la atención ────────────────────────────────────────────────

    def test_registrar_deja_en_curso_sin_pasar_por_recepcion(self):
        from apps.configuracion.models import ConfiguracionWizard

        ConfiguracionWizard.objects.update_or_create(clinica=self.clinica, defaults={"paso_firma_asistencia": True})
        cita = self._cita(-2)
        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/registrar_atencion/")
        self.assertEqual(r.status_code, 200, r.content)
        cita.refresh_from_db()
        self.assertEqual(cita.estado, Cita.Estado.EN_CURSO)
        self.assertEqual(cita.fecha_inicio_real, cita.fecha_inicio)
        self.assertTrue(LogAccion.objects.filter(accion="cita.registrar_atencion_posterior").exists())

    def test_registrar_una_cita_que_no_ha_pasado_no(self):
        cita = self._cita(1)
        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/registrar_atencion/")
        self.assertEqual(r.json()["code"], "CITA_NO_HA_PASADO")

    def test_solo_quien_atendio_registra(self):
        cita = self._cita(-2, profesional=self.beto)
        self.client.force_authenticate(self.ana)
        self.assertEqual(self.client.post(f"{URL}{cita.id}/registrar_atencion/").status_code, 403)

    def test_atendida_se_cierra_solo_con_la_nota(self):
        cita = self._cita(-1, estado=Cita.Estado.EN_CURSO)
        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/cambiar_estado/", {"estado": "completada"}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["code"], "NOTA_REQUERIDA")
        cita.refresh_from_db()
        self.assertEqual(cita.estado, Cita.Estado.EN_CURSO)

    def test_cerrar_tarde_deja_el_fin_real_de_la_cita(self):
        cita = self._cita(-20)
        self.client.force_authenticate(self.ana)
        self.assertEqual(self.client.post(f"{URL}{cita.id}/registrar_atencion/").status_code, 200)
        nota = self._nota(cita, NotaClinica.EstadoNota.BORRADOR)
        r = self.client.post(f"{URL}{cita.id}/completar_atencion/", {"nota": str(nota.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        cita.refresh_from_db()
        self.assertEqual(cita.estado, Cita.Estado.COMPLETADA)
        self.assertEqual(cita.fecha_fin_real, cita.fecha_fin)
        self.assertTrue(LogAccion.objects.get(accion="cita.completar").detalle["cierre_tardio"])

    def test_cerrar_a_tiempo_deja_la_hora_del_cierre(self):
        inicio = timezone.now().replace(microsecond=0) - timedelta(minutes=40)
        cita = Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=self.ana, servicio=self.servicio,
            servicio_nombre="Valoración", fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=30),
            duracion_min=30, estado=Cita.Estado.EN_CURSO, fecha_inicio_real=inicio, created_by=self.admin,
        )
        nota = self._nota(cita, NotaClinica.EstadoNota.BORRADOR)
        self.client.force_authenticate(self.ana)
        antes = timezone.now()
        r = self.client.post(f"{URL}{cita.id}/completar_atencion/", {"nota": str(nota.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        cita.refresh_from_db()
        self.assertGreaterEqual(cita.fecha_fin_real, antes)

    def test_completar_la_nota_de_una_atendida_sin_nota(self):
        cita = self._cita(-3, estado=Cita.Estado.COMPLETADA)
        nota = self._nota(cita, NotaClinica.EstadoNota.BORRADOR)
        self.client.force_authenticate(self.ana)
        self.assertEqual(self.client.post(f"{URL}{cita.id}/registrar_atencion/").status_code, 200)
        r = self.client.post(f"{URL}{cita.id}/completar_atencion/", {"nota": str(nota.id)}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        nota.refresh_from_db()
        self.assertEqual(nota.estado, NotaClinica.EstadoNota.COMPLETADA)
        cita.refresh_from_db()
        self.assertEqual(cita.estado, Cita.Estado.COMPLETADA)
        self.assertEqual(self._get(self.ana)["citas"], [])

    def test_una_atencion_cerrada_con_nota_no_abre_otra(self):
        cita = self._cita(-3, estado=Cita.Estado.COMPLETADA)
        self._nota(cita)
        self.client.force_authenticate(self.ana)
        historia = HistoriaClinica.del_paciente(self.paciente)
        r = self.client.post("/api/v1/historia-clinica/notas/", {"historia": str(historia.id), "cita": str(cita.id)}, format="json")
        self.assertEqual(r.status_code, 400, r.content)
        self.assertEqual(r.json()["code"], "NOTA_YA_CERRADA")
        self.assertEqual(self.client.post(f"{URL}{cita.id}/registrar_atencion/").json()["code"], "NOTA_YA_CERRADA")

    def test_otro_profesional_no_cierra_la_nota_ajena(self):
        cita = self._cita(-3, estado=Cita.Estado.COMPLETADA, profesional=self.beto)
        self._nota(cita, NotaClinica.EstadoNota.BORRADOR)
        self.client.force_authenticate(self.ana)
        self.assertEqual(self.client.post(f"{URL}{cita.id}/completar_atencion/").status_code, 403)

    # ── Mora ─────────────────────────────────────────────────────────────────

    def test_con_mora_el_profesional_pide_aprobacion_y_el_admin_decide(self):
        self._mora()
        cita = self._cita(-2)
        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/registrar_atencion/")
        self.assertEqual(r.json()["code"], "MORA_REQUIERE_APROBACION")
        fila = self._get(self.ana)["citas"][0]
        self.assertIn("solicitar_aprobacion", fila["acciones"])
        self.assertNotIn("registrar", fila["acciones"])
        self.assertEqual(fila["mora"]["cuotas_vencidas"], 1)

        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/solicitar_aprobacion_mora/")
        self.assertEqual(r.status_code, 201, r.content)
        aprobacion_id = r.json()["id"]
        fila = self._get(self.ana)["citas"][0]
        self.assertEqual(fila["aprobacion"]["estado"], "pendiente")
        self.assertNotIn("solicitar_aprobacion", fila["acciones"])

        # Un profesional no decide.
        r = self.client.post(f"{URL}aprobaciones_mora/{aprobacion_id}/decidir/", {"decision": "aprobar"}, format="json")
        self.assertEqual(r.status_code, 403)

        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.get(f"{URL}por_cerrar_conteo/").json()["aprobaciones"], 1)
        self.assertIn("aprobar", self._get(self.admin)["citas"][0]["acciones"])
        r = self.client.post(f"{URL}aprobaciones_mora/{aprobacion_id}/decidir/", {"decision": "aprobar"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)

        self.client.force_authenticate(self.ana)
        r = self.client.post(f"{URL}{cita.id}/registrar_atencion/")
        self.assertEqual(r.status_code, 200, r.content)
        log = LogAccion.objects.filter(accion="cita.registrar_atencion_posterior").latest("created_at")
        self.assertEqual(log.detalle["mora_aprobada_por"], "Ada Admin")

    def test_la_aprobacion_no_desbloquea_al_paciente(self):
        self._mora()
        cita = self._cita(-2)
        AprobacionCierreMora.objects.create(
            clinica=self.clinica, cita=cita, solicitada_por=self.ana, estado=AprobacionCierreMora.Estado.APROBADA,
        )
        hoy = self._cita(0, estado=Cita.Estado.CONFIRMADA)
        self.client.force_authenticate(self.admin)
        r = self.client.post(f"{URL}{hoy.id}/cambiar_estado/", {"estado": "en_espera"}, format="json")
        self.assertEqual(r.json()["code"], "PACIENTE_CON_DEUDA")

    def test_rechazar_pide_motivo(self):
        self._mora()
        cita = self._cita(-2)
        aprobacion = AprobacionCierreMora.objects.create(clinica=self.clinica, cita=cita, solicitada_por=self.ana)
        self.client.force_authenticate(self.admin)
        url = f"{URL}aprobaciones_mora/{aprobacion.id}/decidir/"
        self.assertEqual(self.client.post(url, {"decision": "rechazar"}, format="json").status_code, 400)
        r = self.client.post(url, {"decision": "rechazar", "motivo": "Primero que pague"}, format="json")
        self.assertEqual(r.json()["estado"], "rechazada")
        # Rechazada, se puede volver a pedir.
        fila = self._get(self.ana)["citas"][0]
        self.assertIn("solicitar_aprobacion", fila["acciones"])

    def test_el_admin_registra_con_mora_sin_pedir(self):
        self._mora()
        cita = self._cita(-2)
        self.client.force_authenticate(self.admin)
        r = self.client.post(f"{URL}{cita.id}/registrar_atencion/")
        self.assertEqual(r.status_code, 200, r.content)
        log = LogAccion.objects.filter(accion="cita.registrar_atencion_posterior").latest("created_at")
        self.assertEqual(log.detalle["mora_aprobada_por"], "Ada Admin")
