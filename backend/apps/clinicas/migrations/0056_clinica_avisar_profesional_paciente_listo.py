from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("clinicas", "0055_recurso_sala_nombre_unico_por_clinica"),
    ]

    operations = [
        migrations.AddField(
            model_name="clinica",
            name="avisar_profesional_paciente_listo",
            field=models.BooleanField(
                default=False,
                help_text=(
                    "Si True, CliniQ le escribe por WhatsApp al profesional (a su teléfono "
                    "de usuario) cuando recepción termina de preparar a su paciente."
                ),
            ),
        ),
    ]
