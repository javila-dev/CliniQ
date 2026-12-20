from rest_framework.routers import DefaultRouter
from apps.historia_clinica.views import (
    AnotacionZonaViewSet,
    ConsentimientoInformadoViewSet,
    ConsumoInsumoViewSet,
    FotoClinicaViewSet,
    HistoriaClinicaViewSet,
    NotaClinicaViewSet,
    OrdenMedicaViewSet,
    PlantillaOrdenViewSet,
    TipoHistoriaViewSet,
    ResultadoExamenViewSet,
)


router = DefaultRouter()
router.register("historias", HistoriaClinicaViewSet, basename="historias-clinicas")
router.register("notas", NotaClinicaViewSet, basename="notas-clinicas")
router.register("fotos", FotoClinicaViewSet, basename="fotos-clinicas")
router.register("consentimientos", ConsentimientoInformadoViewSet, basename="consentimientos-informados")
router.register("resultados-examenes", ResultadoExamenViewSet, basename="resultados-examenes")
router.register("plantillas-ordenes", PlantillaOrdenViewSet, basename="plantillas-ordenes")
router.register("ordenes-medicas", OrdenMedicaViewSet, basename="ordenes-medicas")
router.register("anotaciones-zona", AnotacionZonaViewSet, basename="anotaciones-zona")
router.register("consumos-insumo", ConsumoInsumoViewSet, basename="consumos-insumo")
router.register("tipos-historia", TipoHistoriaViewSet, basename="tipos-historia")

urlpatterns = router.urls
