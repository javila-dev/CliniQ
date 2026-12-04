"""Evoluciones del paciente fuera de una atención, escritas desde la historia
(28/10/2026): nota sin cita, firmada y cerrada al guardar, que no se edita."""
import io
import os
import tempfile
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from apps.clinicas.models import Clinica
from apps.core.tests.factories import ClinicaFixtureMixin, User
from apps.historia_clinica.models import FotoClinica, HistoriaClinica, NotaClinica
from apps.historia_clinica.pdf import _build_notas
from apps.users.models import Permiso, Rol, RolPermiso


class EvolucionesTests(ClinicaFixtureMixin, TestCase):
    def setUp(self):
        self.crear_clinica_base()
        self.historia = HistoriaClinica.del_paciente(self.paciente)
        self.client = APIClient()
        self.client.force_authenticate(self.profesional)
        self.url = f"/api/v1/historia-clinica/historias/{self.historia.id}/evoluciones/"

    def _rol(self, *claves):
        rol = Rol.objects.create(clinica=self.clinica, slug="_".join(claves).replace(".", "-")[:45], nombre=" ".join(claves)[:90])
        for clave in claves:
            RolPermiso.objects.create(rol=rol, permiso=Permiso.objects.get(clave=clave))
        return rol

    def test_queda_firmada_cerrada_y_en_la_historia(self):
        r = self.client.post(self.url, {"texto": "  Llamada de control: sin molestias.  "}, format="json")

        self.assertEqual(r.status_code, 201, r.content[:300])
        nota = NotaClinica.objects.get(id=r.json()["id"])
        self.assertEqual(nota.estado, NotaClinica.EstadoNota.COMPLETADA)
        self.assertEqual(nota.firmada_por_id, self.profesional.id)
        self.assertIsNotNone(nota.firmada_en)
        self.assertIsNone(nota.cita_id)
        self.assertEqual(nota.motivo_consulta, "Llamada de control: sin molestias.")

        notas = self.client.get(f"/api/v1/historia-clinica/historias/{self.historia.id}/notas/").json()
        evolucion = next(n for n in notas if n["id"] == str(nota.id))
        self.assertTrue(evolucion["es_evolucion"])
        self.assertEqual(evolucion["profesional_nombre"], self.profesional.nombre_completo)

    def test_no_se_edita_despues_de_guardada(self):
        nota_id = self.client.post(self.url, {"texto": "Control"}, format="json").json()["id"]

        r = self.client.patch(f"/api/v1/historia-clinica/notas/{nota_id}/", {"motivo_consulta": "Otro texto"}, format="json")

        self.assertEqual(r.status_code, 400)
        self.assertEqual(NotaClinica.objects.get(id=nota_id).motivo_consulta, "Control")

    def test_sin_texto_no_se_guarda(self):
        r = self.client.post(self.url, {"texto": "   "}, format="json")

        self.assertEqual(r.status_code, 400)
        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())

    def test_hace_falta_el_permiso_de_crear_notas(self):
        lector = User.objects.create_user(
            email="lector-evol@example.com", password="Secret123!", rol=User.Role.RECEPCION,
            clinica=self.clinica, rol_dinamico=self._rol("historia.ver"),
        )
        self.client.force_authenticate(lector)

        r = self.client.post(self.url, {"texto": "Control"}, format="json")

        self.assertEqual(r.status_code, 403)

    def test_no_se_escribe_en_la_historia_de_otra_clinica(self):
        otra = Clinica.objects.create(nombre="Otra", nit="900111222")
        ajeno = User.objects.create_user(
            email="ajeno-evol@example.com", password="Secret123!", rol=User.Role.PROFESIONAL,
            clinica=otra, es_profesional=True,
        )
        self.client.force_authenticate(ajeno)

        r = self.client.post(self.url, {"texto": "Control"}, format="json")

        self.assertEqual(r.status_code, 404)

    def test_el_pdf_la_muestra_como_evolucion_con_su_autor(self):
        self.client.post(self.url, {"texto": "Control"}, format="json")

        [nota] = _build_notas(self.historia, include_fotos=False)

        self.assertTrue(nota["es_evolucion"])
        self.assertEqual(nota["profesional"], self.profesional.nombre_completo)
        self.assertEqual(nota["motivo_consulta"], "Control")


def png(nombre="foto.png"):
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buffer, format="PNG")
    return SimpleUploadedFile(nombre, buffer.getvalue(), content_type="image/png")


@override_settings(DEFAULT_FILE_STORAGE="django.core.files.storage.FileSystemStorage", MEDIA_ROOT=tempfile.gettempdir())
class EvolucionConFotosTests(ClinicaFixtureMixin, TestCase):
    """Fotos fuera de una atención (03/12/2026): van en una evolución, con texto
    obligatorio, firmada y cerrada al guardar; sus fotos no se borran."""

    def setUp(self):
        self.crear_clinica_base()
        self.historia = HistoriaClinica.del_paciente(self.paciente)
        self.client = APIClient()
        self.client.force_authenticate(self.profesional)
        self.url = f"/api/v1/historia-clinica/historias/{self.historia.id}/evoluciones/"

    def _enviar(self, fotos, **extra):
        return self.client.post(self.url, {"texto": "Fotos de control que mandó la paciente", "fotos": fotos, **extra}, format="multipart")

    def test_guarda_la_evolucion_con_sus_fotos_de_control(self):
        r = self._enviar([png("a.png"), png("b.png")])

        self.assertEqual(r.status_code, 201, r.content[:300])
        nota = NotaClinica.objects.get(id=r.json()["id"])
        self.assertEqual(nota.estado, NotaClinica.EstadoNota.COMPLETADA)
        self.assertEqual(nota.firmada_por_id, self.profesional.id)
        self.assertEqual(nota.fotos.count(), 2)
        self.assertEqual(set(nota.fotos.values_list("tipo", flat=True)), {FotoClinica.TipoFoto.CONTROL})
        self.assertEqual(len(r.json()["fotos"]), 2)

    def test_se_puede_elegir_otro_tipo_y_la_zona(self):
        r = self._enviar([png()], tipo="despues", zona="Abdomen")

        self.assertEqual(r.status_code, 201, r.content[:300])
        foto = FotoClinica.objects.get(nota_id=r.json()["id"])
        self.assertEqual(foto.tipo, FotoClinica.TipoFoto.DESPUES)
        self.assertEqual(foto.zona, "Abdomen")

    def test_tipo_invalido_no_guarda_nada(self):
        r = self._enviar([png()], tipo="otro")

        self.assertEqual(r.status_code, 400)
        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())

    def test_sin_texto_no_se_guardan_las_fotos(self):
        r = self.client.post(self.url, {"texto": " ", "fotos": [png()]}, format="multipart")

        self.assertEqual(r.status_code, 400)
        self.assertFalse(FotoClinica.objects.exists())

    def test_un_archivo_que_no_es_foto_frena_todo_y_dice_cual(self):
        texto = SimpleUploadedFile("notas.txt", b"hola", content_type="text/plain")

        r = self._enviar([png(), texto])

        self.assertEqual(r.status_code, 400)
        self.assertIn("Foto 2 (notas.txt)", r.json()["fotos"][0])
        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())

    def test_maximo_diez_fotos(self):
        r = self._enviar([png(f"{i}.png") for i in range(11)])

        self.assertEqual(r.status_code, 400)
        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())

    def test_hace_falta_poder_subir_fotos(self):
        def sin_fotos(user, clave, request=None):
            return clave != "historia.fotos.subir"

        with patch("apps.historia_clinica.views.user_has_permission", side_effect=sin_fotos):
            r = self._enviar([png()])

        self.assertEqual(r.status_code, 403)
        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())

    def test_si_falla_una_foto_no_queda_nada_ni_archivos_huerfanos(self):
        guardar = FotoClinica.save
        guardadas = []

        def falla_la_segunda(foto, *args, **kwargs):
            if guardadas:
                raise RuntimeError("storage caído")
            guardar(foto, *args, **kwargs)
            guardadas.append(foto.archivo.path)

        with patch.object(FotoClinica, "save", autospec=True, side_effect=falla_la_segunda):
            with self.assertRaises(RuntimeError):
                self._enviar([png("a.png"), png("b.png")])

        self.assertFalse(NotaClinica.objects.filter(historia=self.historia).exists())
        self.assertFalse(FotoClinica.objects.exists())
        self.assertEqual(len(guardadas), 1)
        self.assertFalse(os.path.exists(guardadas[0]))

    def test_las_fotos_de_una_evolucion_no_se_borran(self):
        nota_id = self._enviar([png()]).json()["id"]
        foto = FotoClinica.objects.get(nota_id=nota_id)

        r = self.client.delete(f"/api/v1/historia-clinica/fotos/{foto.id}/")

        self.assertEqual(r.status_code, 403)
        self.assertTrue(FotoClinica.objects.filter(id=foto.id).exists())

    def test_la_galeria_agrupa_la_evolucion_con_fecha_autor_y_texto(self):
        nota_id = self._enviar([png(), png()]).json()["id"]

        r = self.client.get(f"/api/v1/historia-clinica/historias/{self.historia.id}/galeria/")

        self.assertEqual(r.status_code, 200)
        datos = r.json()
        self.assertEqual(datos["por_tipo"]["control"], 2)
        for foto in datos["fotos"]:
            self.assertEqual(foto["nota"], nota_id)
            self.assertTrue(foto["es_evolucion"])
            self.assertEqual(foto["nota_autor"], self.profesional.nombre_completo)
            self.assertEqual(foto["nota_texto"], "Fotos de control que mandó la paciente")
            self.assertIsNotNone(foto["nota_fecha"])

    def test_el_pdf_muestra_las_fotos_de_la_evolucion_como_control(self):
        self._enviar([png()])

        with patch("apps.historia_clinica.pdf._b64_private", return_value="data:image/png;base64,AAAA"):
            [nota] = _build_notas(self.historia, include_fotos=True)

        self.assertTrue(nota["es_evolucion"])
        self.assertEqual(len(nota["fotos"]["Control"]), 1)
