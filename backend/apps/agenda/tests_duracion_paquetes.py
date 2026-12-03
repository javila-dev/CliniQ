"""Duración de las sesiones de un tratamiento: en vivo, con su origen, y puesta al
día de los paquetes ya vendidos y sus citas futuras."""
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.agenda.models import Cita
from apps.agenda.services import duracion_de_sesion
from apps.clinicas.models import Servicio, TipoSesion, TipoSesionProcedimiento, TratamientoCatalogo
from apps.core.tests.factories import ClinicaFixtureMixin
from apps.cotizaciones.models import Cotizacion, ItemCotizacion
from apps.protocolos.models import SesionProcedimiento
from apps.protocolos.services import crear_tratamiento_desde_cotizacion

User = get_user_model()
URL = "/api/v1/clinicas/tratamientos/"


class DuracionPaquetesTests(ClinicaFixtureMixin, TestCase):
    def setUp(self):
        self.crear_clinica_base()
        self.admin = User.objects.create_user(
            email="admin-duracion@test.com", password="Secret123!", first_name="Ad", last_name="Min",
            rol=User.Role.ADMIN, clinica=self.clinica,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.laser = Servicio.objects.create(clinica=self.clinica, nombre="Laser facial", duracion_min=45)
        self.limpieza = Servicio.objects.create(clinica=self.clinica, nombre="Limpieza", duracion_min=15)
        self.tratamiento = TratamientoCatalogo.objects.create(clinica=self.clinica, nombre="Rejuvenecimiento")
        # Guardada como la guardaba el formulario: la suma de ese momento.
        self.bloque = TipoSesion.objects.create(
            tratamiento=self.tratamiento, nombre="Laser", cantidad=3, orden=1, duracion_min=60,
        )
        TipoSesionProcedimiento.objects.create(tipo_sesion=self.bloque, procedimiento=self.laser, orden=1)
        TipoSesionProcedimiento.objects.create(tipo_sesion=self.bloque, procedimiento=self.limpieza, orden=2)
        self.control = TipoSesion.objects.create(
            tratamiento=self.tratamiento, nombre="Control", cantidad=1, orden=2, duracion_min=20,
        )
        self.item = self._vender()
        self.paquete = self.item.tratamientos_paciente.get()

    def _vender(self):
        cotizacion = Cotizacion.objects.create(
            clinica=self.clinica, paciente=self.paciente, sede=self.sede, profesional=self.admin,
            estado=Cotizacion.Estado.ACEPTADA,
        )
        item = ItemCotizacion.objects.create(
            cotizacion=cotizacion, tipo=ItemCotizacion.Tipo.TRATAMIENTO, tratamiento=self.tratamiento,
            descripcion="Rejuvenecimiento", num_citas=1, valor_unitario=Decimal("900000"),
        )
        crear_tratamiento_desde_cotizacion(item)
        return item

    def _sesion(self, tipo, numero=1):
        return self.paquete.sesiones.get(tipo_sesion=tipo, numero=numero)

    def _cita(self, sesion, inicio, minutos):
        """Sin sesión: una cita ajena al paquete (otro procedimiento)."""
        cita = Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=self.profesional,
            item_cotizacion=self.item if sesion is not None else None,
            servicio=None if sesion is not None else self.servicio,
            servicio_nombre="Rejuvenecimiento", fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=minutos),
            duracion_min=minutos, estado=Cita.Estado.PENDIENTE, canal_confirmacion=self.paciente.canal_confirmacion,
        )
        if sesion is not None:
            SesionProcedimiento.objects.filter(pk=sesion.pk).update(cita=cita)
        return cita

    def _recrear_bloques(self):
        """Como el formulario anterior: guardar sin ids desactiva las sesiones y crea otras."""
        payload = {"tipos_sesion": [
            {"nombre": "Laser", "cantidad": 3, "orden": 1, "es_compromiso": True, "duracion_min": 60,
             "procedimientos": [{"procedimiento": str(self.laser.id), "orden": 1},
                                {"procedimiento": str(self.limpieza.id), "orden": 2}]},
            {"nombre": "Control", "cantidad": 1, "orden": 2, "es_compromiso": True, "duracion_min": 20,
             "procedimientos": []},
        ]}
        r = self.client.patch(f"{URL}{self.tratamiento.id}/", payload, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        return TipoSesion.objects.get(tratamiento=self.tratamiento, nombre="Laser", activo=True)

    # ── Duración en vivo ──────────────────────────────────────────────────────

    def test_cambiar_un_procedimiento_cambia_la_sesion_vendida(self):
        sesion = self._sesion(self.bloque)
        self.assertEqual(duracion_de_sesion(sesion)[0], 60)

        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)
        sesion = self._sesion(self.bloque)
        self.assertEqual(duracion_de_sesion(sesion)[0], 90)

    def test_sin_procedimientos_dura_lo_escrito_en_la_sesion(self):
        self.assertEqual(duracion_de_sesion(self._sesion(self.control))[0], 20)

    def test_el_catalogo_muestra_la_suma_de_hoy(self):
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)
        tipos = self.client.get(f"{URL}{self.tratamiento.id}/").json()["tipos_sesion"]
        self.assertEqual({t["nombre"]: t["duracion_min"] for t in tipos}, {"Laser": 90, "Control": 20})

    def test_el_paquete_dice_de_donde_sale_cada_duracion(self):
        grupos = self.client.get(f"/api/v1/protocolos/tratamientos/{self.paquete.id}/").json()["grupos"]
        laser, control = grupos
        self.assertEqual(laser["duracion"]["minutos"], 60)
        self.assertEqual(laser["duracion"]["fuente"], "procedimientos")
        self.assertEqual(
            [(p["nombre"], p["minutos"]) for p in laser["duracion"]["procedimientos"]],
            [("Laser facial", 45), ("Limpieza", 15)],
        )
        self.assertEqual(laser["duracion"]["tratamiento_nombre"], "Rejuvenecimiento")
        self.assertFalse(laser["duracion"]["version_anterior"])
        self.assertEqual(control["duracion"]["fuente"], "sesion")
        self.assertEqual(control["duracion"]["minutos"], 20)

    # ── Versión anterior del tratamiento ──────────────────────────────────────

    def test_el_paquete_en_una_version_anterior_lo_dice(self):
        TipoSesion.objects.filter(pk=self.bloque.pk).update(duracion_min=60)
        TipoSesionProcedimiento.objects.filter(tipo_sesion=self.bloque, procedimiento=self.limpieza).delete()
        nuevo = self._recrear_bloques()  # la de hoy: láser + limpieza = 60
        Servicio.objects.filter(pk=self.limpieza.pk).update(duracion_min=30)  # hoy 75; la vieja solo láser: 45

        grupos = self.client.get(f"/api/v1/protocolos/tratamientos/{self.paquete.id}/").json()["grupos"]
        self.assertTrue(grupos[0]["duracion"]["version_anterior"])
        self.assertEqual(grupos[0]["duracion"]["minutos"], 45)
        self.assertEqual(grupos[0]["duracion"]["minutos_vigentes"], 75)

        revision = self.client.get(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()
        self.assertTrue(revision["hay_cambios"])
        laser = next(b for b in revision["bloques"] if b["sesion"] == "Laser")
        self.assertEqual((laser["minutos_antes"], laser["minutos_hoy"]), (45, 75))
        self.assertEqual((laser["paquetes"], laser["sesiones_pendientes"]), (1, 3))
        self.assertNotEqual(nuevo.id, self.bloque.id)

    def test_actualizar_pasa_el_paquete_a_la_sesion_de_hoy(self):
        hecha = self._sesion(self.bloque, 1)
        SesionProcedimiento.objects.filter(pk=hecha.pk).update(
            estado=SesionProcedimiento.Estado.COMPLETADO, procedimiento=self.limpieza,
        )
        nuevo = self._recrear_bloques()

        r = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/")

        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()["paquetes_actualizados"], 1)
        self.assertEqual(r.json()["sesiones_actualizadas"], 4)
        self.assertEqual(r.json()["sesiones_sin_equivalente"], [])
        self.assertEqual(self.paquete.sesiones.filter(tipo_sesion__activo=False).count(), 0)
        self.assertEqual(self.paquete.sesiones.filter(tipo_sesion=nuevo).count(), 3)
        # Lo ya atendido conserva el procedimiento que se hizo.
        hecha.refresh_from_db()
        self.assertEqual(hecha.procedimiento_id, self.limpieza.id)
        self.assertFalse(self.client.get(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()["hay_cambios"])

    def test_sin_una_equivalente_clara_no_se_mueve(self):
        self.client.patch(f"{URL}{self.tratamiento.id}/", {"tipos_sesion": [
            {"nombre": "Otra cosa", "cantidad": 2, "orden": 1, "es_compromiso": True, "duracion_min": 30,
             "procedimientos": []},
        ]}, format="json")

        resultado = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()

        self.assertEqual(sorted(resultado["sesiones_sin_equivalente"]), ["Control", "Laser"])
        self.assertEqual(resultado["sesiones_actualizadas"], 0)
        self.assertEqual(self.paquete.sesiones.filter(tipo_sesion=self.bloque).count(), 3)

    # ── Citas futuras ─────────────────────────────────────────────────────────

    def test_ajusta_las_citas_futuras_que_caben(self):
        inicio = self.proximo_dia_habil_10am()
        cita = self._cita(self._sesion(self.bloque, 1), inicio, 60)
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)

        revision = self.client.get(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()
        self.assertEqual([(c["minutos_antes"], c["minutos_hoy"]) for c in revision["citas"]], [(60, 90)])

        resultado = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()

        self.assertEqual(len(resultado["citas_ajustadas"]), 1)
        cita.refresh_from_db()
        self.assertEqual(cita.duracion_min, 90)
        self.assertEqual(cita.fecha_fin, inicio + timedelta(minutes=90))

    def test_la_cita_que_se_cruzaria_queda_igual_y_dice_por_que(self):
        inicio = self.proximo_dia_habil_10am()
        cita = self._cita(self._sesion(self.bloque, 1), inicio, 60)
        self._cita(None, inicio + timedelta(minutes=60), 30)  # la siguiente, pegada
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)

        resultado = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()

        self.assertEqual(resultado["citas_ajustadas"], [])
        self.assertEqual(len(resultado["citas_no_ajustadas"]), 1)
        self.assertIn("no está disponible", resultado["citas_no_ajustadas"][0]["motivo"])
        cita.refresh_from_db()
        self.assertEqual(cita.duracion_min, 60)

    def test_acortar_siempre_cabe(self):
        inicio = self.proximo_dia_habil_10am()
        cita = self._cita(self._sesion(self.bloque, 1), inicio, 60)
        self._cita(None, inicio + timedelta(minutes=60), 30)
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=30)

        resultado = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()

        self.assertEqual(len(resultado["citas_ajustadas"]), 1)
        cita.refresh_from_db()
        self.assertEqual(cita.duracion_min, 45)

    def test_no_toca_citas_pasadas_ni_atendidas(self):
        inicio = self.proximo_dia_habil_10am()
        pasada = self._cita(self._sesion(self.bloque, 1), inicio - timedelta(days=7), 60)
        hecha = self._cita(self._sesion(self.bloque, 2), inicio, 60)
        Cita.objects.filter(pk=hecha.pk).update(estado=Cita.Estado.COMPLETADA)
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)

        self.assertEqual(self.client.get(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()["citas"], [])
        pasada.refresh_from_db()
        self.assertEqual(pasada.duracion_min, 60)

    def test_sin_permiso_de_catalogo_no_puede(self):
        self.client.force_authenticate(self.profesional)
        r = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/")
        self.assertEqual(r.status_code, 403)

    # ── Hallazgos de la revisión ──────────────────────────────────────────────

    def test_una_sesion_quitada_a_proposito_no_pasa_a_otra_con_el_mismo_procedimiento(self):
        retoque = TipoSesion.objects.create(
            tratamiento=self.tratamiento, nombre="Retoque", cantidad=1, orden=3, duracion_min=0,
        )
        TipoSesionProcedimiento.objects.create(tipo_sesion=retoque, procedimiento=self.laser, orden=1)
        item = self._vender()
        paquete = item.tratamientos_paciente.get()
        # Quedan "Laser" (con láser + limpieza) y una sesión nueva solo con láser; "Retoque" se quitó.
        TipoSesion.objects.filter(pk=retoque.pk).update(activo=False)
        solo_laser = TipoSesion.objects.create(
            tratamiento=self.tratamiento, nombre="Sesión láser", cantidad=2, orden=4, duracion_min=0,
        )
        TipoSesionProcedimiento.objects.create(tipo_sesion=solo_laser, procedimiento=self.laser, orden=1)

        resultado = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/").json()

        self.assertIn("Retoque", resultado["sesiones_sin_equivalente"])
        self.assertEqual(paquete.sesiones.filter(tipo_sesion=retoque).count(), 1)

    def test_solo_se_ajustan_las_citas_elegidas(self):
        inicio = self.proximo_dia_habil_10am()
        elegida = self._cita(self._sesion(self.bloque, 1), inicio, 60)
        a_mano = self._cita(self._sesion(self.bloque, 2), inicio + timedelta(days=1), 60)
        Servicio.objects.filter(pk=self.laser.pk).update(duracion_min=75)

        r = self.client.post(
            f"{URL}{self.tratamiento.id}/duracion-vendidos/", {"citas": [str(elegida.id)]}, format="json",
        )

        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([c["id"] for c in r.json()["citas_ajustadas"]], [str(elegida.id)])
        elegida.refresh_from_db()
        a_mano.refresh_from_db()
        self.assertEqual((elegida.duracion_min, a_mano.duracion_min), (90, 60))

    def test_citas_debe_ser_una_lista(self):
        r = self.client.post(f"{URL}{self.tratamiento.id}/duracion-vendidos/", {"citas": "x"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_sin_sesion_elegida_duracion_y_salas_salen_de_la_misma_sesion(self):
        from apps.agenda.recursos import tipo_sesion_por_defecto
        from apps.clinicas.duraciones import duracion_de_tratamiento

        # Guardado: Laser 60 y Control 20. Hoy Control lleva un procedimiento de 120 min.
        largo = Servicio.objects.create(clinica=self.clinica, nombre="Valoración", duracion_min=120)
        TipoSesionProcedimiento.objects.create(tipo_sesion=self.control, procedimiento=largo, orden=1)

        self.assertEqual(tipo_sesion_por_defecto(self.tratamiento), self.control)
        self.assertEqual(duracion_de_tratamiento(self.tratamiento), 120)
