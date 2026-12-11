"""Al editar una cita de una venta se corrige la sesión del tratamiento o el
procedimiento de la venta que se eligió por error."""
from datetime import date, timedelta
from decimal import Decimal

from apps.agenda.models import Cita
from apps.agenda.tests_filtro_profesionales import FiltroProfesionalesBase, proximo_lunes
from apps.clinicas.models import Servicio, TipoSesion, TipoSesionProcedimiento, TratamientoCatalogo
from apps.cotizaciones.models import Cotizacion, ItemCotizacion
from apps.protocolos.models import SesionProcedimiento, TratamientoPaciente


class EditarSesionDeLaCitaTests(FiltroProfesionalesBase):
    def setUp(self):
        super().setUp()
        self.cotizacion = Cotizacion.objects.create(
            clinica=self.clinica, paciente=self.paciente, profesional=self.admin,
            estado=Cotizacion.Estado.ACEPTADA,
        )
        catalogo = TratamientoCatalogo.objects.create(clinica=self.clinica, nombre="Rejuvenecimiento")
        corta = TipoSesion.objects.create(tratamiento=catalogo, nombre="Limpieza", cantidad=1)
        TipoSesionProcedimiento.objects.create(tipo_sesion=corta, procedimiento=self.limpieza, orden=1)
        larga = TipoSesion.objects.create(tratamiento=catalogo, nombre="Limpieza + laser", cantidad=1)
        TipoSesionProcedimiento.objects.create(tipo_sesion=larga, procedimiento=self.limpieza, orden=1)
        TipoSesionProcedimiento.objects.create(tipo_sesion=larga, procedimiento=self.laser, orden=2)
        self.item = ItemCotizacion.objects.create(
            cotizacion=self.cotizacion, tipo=ItemCotizacion.Tipo.TRATAMIENTO, tratamiento=catalogo,
            descripcion="Rejuvenecimiento", num_citas=1, valor_unitario=Decimal("300000"),
        )
        self.tratamiento = TratamientoPaciente.objects.create(
            paciente=self.paciente, servicio=self.limpieza, tratamiento_catalogo=catalogo,
            fecha_inicio=date.today(), cotizacion_item=self.item,
        )
        self.sesion_corta = SesionProcedimiento.objects.create(
            tratamiento=self.tratamiento, tipo_sesion=corta, numero=1, procedimiento=self.limpieza,
        )
        self.sesion_larga = SesionProcedimiento.objects.create(
            tratamiento=self.tratamiento, tipo_sesion=larga, numero=2, procedimiento=self.limpieza,
        )
        self.cita = self._cita(self.item, minutos=30)
        self.sesion_corta.cita = self.cita
        self.sesion_corta.save(update_fields=["cita", "updated_at"])

    def _cita(self, item, *, minutos, hora=10):
        inicio = proximo_lunes(hora)
        return Cita.objects.create(
            paciente=self.paciente, sede=self.sede, profesional=self.prof_ambos, item_cotizacion=item,
            servicio_nombre=item.descripcion, fecha_inicio=inicio, fecha_fin=inicio + timedelta(minutes=minutos),
            duracion_min=minutos, estado=Cita.Estado.PENDIENTE,
            canal_confirmacion=self.paciente.canal_confirmacion, canal_origen=Cita.CanalOrigen.PRESENCIAL,
            created_by=self.admin,
        )

    def _patch(self, payload):
        return self.client.patch(f"/api/v1/agenda/citas/{self.cita.id}/", payload, format="json")

    def test_cambiar_la_sesion_mueve_el_enganche_y_la_duracion(self):
        response = self._patch({"sesion_ejecutada": str(self.sesion_larga.id)})

        self.assertEqual(response.status_code, 200, response.content)
        self.sesion_corta.refresh_from_db()
        self.sesion_larga.refresh_from_db()
        self.cita.refresh_from_db()
        self.assertIsNone(self.sesion_corta.cita_id)
        self.assertEqual(self.sesion_larga.cita_id, self.cita.id)
        self.assertEqual(self.cita.duracion_min, 60)
        self.assertEqual(self.cita.fecha_fin - self.cita.fecha_inicio, timedelta(minutes=60))
        self.assertEqual(response.json()["sesion_ejecutada_id"], str(self.sesion_larga.id))

    def test_quitar_la_sesion_la_deja_libre(self):
        response = self._patch({"sesion_ejecutada": None})

        self.assertEqual(response.status_code, 200, response.content)
        self.sesion_corta.refresh_from_db()
        self.assertIsNone(self.sesion_corta.cita_id)

    def test_reenviar_la_misma_sesion_no_falla_ni_cambia_nada(self):
        response = self._patch({"sesion_ejecutada": str(self.sesion_corta.id), "notas_internas": "Llamar"})

        self.assertEqual(response.status_code, 200, response.content)
        self.sesion_corta.refresh_from_db()
        self.cita.refresh_from_db()
        self.assertEqual(self.sesion_corta.cita_id, self.cita.id)
        self.assertEqual(self.cita.duracion_min, 30)

    def test_una_sesion_agendada_en_otra_cita_se_rechaza(self):
        otra = self._cita(self.item, minutos=60, hora=14)
        self.sesion_larga.cita = otra
        self.sesion_larga.save(update_fields=["cita", "updated_at"])

        response = self._patch({"sesion_ejecutada": str(self.sesion_larga.id)})

        self.assertEqual(response.status_code, 400)
        self.assertIn("SESION_YA_VINCULADA", str(response.json()))
        self.sesion_corta.refresh_from_db()
        self.assertEqual(self.sesion_corta.cita_id, self.cita.id)

    def test_una_sesion_de_otro_item_se_rechaza(self):
        otro_item = ItemCotizacion.objects.create(
            cotizacion=self.cotizacion, tipo=ItemCotizacion.Tipo.TRATAMIENTO, tratamiento=self.item.tratamiento,
            descripcion="Otro paquete", num_citas=1, valor_unitario=Decimal("100000"),
        )
        otro_tratamiento = TratamientoPaciente.objects.create(
            paciente=self.paciente, servicio=self.limpieza, tratamiento_catalogo=self.item.tratamiento,
            fecha_inicio=date.today(), cotizacion_item=otro_item,
        )
        ajena = SesionProcedimiento.objects.create(tratamiento=otro_tratamiento, numero=1, procedimiento=self.limpieza)

        response = self._patch({"sesion_ejecutada": str(ajena.id)})

        self.assertEqual(response.status_code, 400)
        self.assertIn("SESION_DE_OTRO_ITEM", str(response.json()))

    def test_cambiar_al_procedimiento_individual_de_la_venta(self):
        peeling = Servicio.objects.create(clinica=self.clinica, nombre="Peeling", duracion_min=45)
        item_peeling = ItemCotizacion.objects.create(
            cotizacion=self.cotizacion, tipo=ItemCotizacion.Tipo.PROCEDIMIENTO, procedimiento=peeling,
            descripcion="Peeling", num_citas=2, valor_unitario=Decimal("80000"),
        )

        response = self._patch({"item_cotizacion": str(item_peeling.id)})

        self.assertEqual(response.status_code, 200, response.content)
        self.cita.refresh_from_db()
        self.sesion_corta.refresh_from_db()
        self.assertEqual(self.cita.item_cotizacion_id, item_peeling.id)
        self.assertEqual(self.cita.duracion_min, 45)
        self.assertEqual(self.cita.servicio_nombre, "Peeling")
        # La sesión del tratamiento anterior queda libre para agendarla otro día.
        self.assertIsNone(self.sesion_corta.cita_id)

    def test_cambiar_a_un_item_sin_sesiones_disponibles_se_rechaza(self):
        peeling = Servicio.objects.create(clinica=self.clinica, nombre="Peeling", duracion_min=45)
        item_peeling = ItemCotizacion.objects.create(
            cotizacion=self.cotizacion, tipo=ItemCotizacion.Tipo.PROCEDIMIENTO, procedimiento=peeling,
            descripcion="Peeling", num_citas=1, valor_unitario=Decimal("80000"),
        )
        self._cita(item_peeling, minutos=45, hora=15)

        response = self._patch({"item_cotizacion": str(item_peeling.id)})

        self.assertEqual(response.status_code, 400)
        self.assertIn("SIN_SESIONES_DISPONIBLES", str(response.json()))
