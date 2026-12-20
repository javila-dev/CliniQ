from django.urls import path

from apps.notificaciones.views import (
    AvisoPacienteListoProfesionalesView,
    LyvioWebhookView,
    NotificacionFallidaCallbackView,
    NotificacionFallidaListView,
    NotificacionFallidaResolverView,
    WhatsappPropioConectarView,
    WhatsappPropioDarDeBajaView,
    WhatsappPropioReconectarView,
    WhatsappPropioView,
)


urlpatterns = [
    path(
        "aviso-paciente-listo/profesionales/",
        AvisoPacienteListoProfesionalesView.as_view(),
        name="aviso-paciente-listo-profesionales",
    ),
    path("fallidas/", NotificacionFallidaListView.as_view(), name="notificacion-fallida-list"),
    path("fallidas/<uuid:pk>/resolver/", NotificacionFallidaResolverView.as_view(), name="notificacion-fallida-resolver"),
    path("n8n-callback/", NotificacionFallidaCallbackView.as_view(), name="notificacion-n8n-callback"),
    path("lyvio-webhook/", LyvioWebhookView.as_view(), name="lyvio-webhook"),
    path("whatsapp-propio/", WhatsappPropioView.as_view(), name="whatsapp-propio"),
    path("whatsapp-propio/conectar/", WhatsappPropioConectarView.as_view(), name="whatsapp-propio-conectar"),
    path(
        "whatsapp-propio/numeros/<uuid:pk>/reconectar/",
        WhatsappPropioReconectarView.as_view(),
        name="whatsapp-propio-reconectar",
    ),
    path(
        "whatsapp-propio/numeros/<uuid:pk>/dar-de-baja/",
        WhatsappPropioDarDeBajaView.as_view(),
        name="whatsapp-propio-dar-de-baja",
    ),
]
