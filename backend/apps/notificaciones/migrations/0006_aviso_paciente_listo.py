import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("agenda", "0021_aprobacion_cierre_mora"),
        ("notificaciones", "0005_numero_whatsapp_limite"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="AvisoPacienteListo",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("telefono", models.CharField(blank=True, max_length=20)),
                (
                    "estado",
                    models.CharField(
                        choices=[("enviando", "Enviando"), ("enviado", "Enviado"), ("fallido", "Fallido")],
                        default="enviando",
                        max_length=10,
                    ),
                ),
                ("error", models.TextField(blank=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "cita",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="avisos_paciente_listo",
                        to="agenda.cita",
                    ),
                ),
                (
                    "profesional",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="avisos_paciente_listo",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={
                "db_table": "avisos_paciente_listo",
                "ordering": ["-created_at"],
                "constraints": [
                    models.UniqueConstraint(
                        fields=("cita", "profesional"), name="aviso_listo_unico_por_cita_profesional"
                    )
                ],
            },
        ),
    ]
