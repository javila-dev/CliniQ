from django.apps import AppConfig


class NotificacionesConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.notificaciones"
    label = "notificaciones"

    def ready(self):
        import apps.notificaciones.signals  # noqa: F401
