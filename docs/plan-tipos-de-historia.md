# Plan: tipos de historia con editor

Pedido de la gerente de la clínica de la Dra. Maróly González (WhatsApp, 7/12/2026: notas a mano y un audio).
Plan escrito el 10/12/2026 y reescrito ese mismo día: los tipos ya no se programan uno por uno, sino que la
clínica los arma en un editor. No hay código todavía.

## Qué pidió y por qué

- **Motivo (audio):** "tuvimos una pequeña visita y algunas cositas del desarrollo de la historia clínica no
  fueron aprobadas para el punto médico y el punto de cosmetología". Es un tema de cumplimiento, no solo de
  comodidad.
- **Valoración comercial:** la llenan las comerciales al cerrar la cotización. Según ella "es una cosa
  diferente" de la historia clínica. Lleva datos generales, protocolo vendido, expectativas, fotos en
  diferentes ángulos, solicitudes puntuales (horarios y tiempos disponibles) y antecedentes.
- **Tipos de historia en la atención:** el profesional escoge cuál llena (confirmado en el chat).
  - Médica: historia general, procedimientos (inyectables, láser, capilar, facial), evolución con fotos y
    fórmula médica.
  - Cosmetología: procedimiento facial, corporal o capilar, descripción de lo que se hizo, fotos, medidas y
    peso, evolución y datos importantes.
  - Nutrición: la hoja llegó cortada; solo se lee "tabla IMC".

Ya se le avisó a la gerente cómo lo vamos a hacer (sin pedirle aprobación). Se le pidieron dos cosas: la hoja
de nutrición completa y el acta de la visita (qué no se aprobó).

## Por qué un editor y no tipos fijos

- **El contenido de la historia queda en manos de la clínica**, igual que el texto legal de los
  consentimientos. Si una visita pide un campo, la clínica lo agrega el mismo día, sin esperar un despliegue.
- **Hay menos código.** Las secciones nuevas que salieron (procedimiento, valoración médica, hábitos,
  expectativas) son simples combinaciones de textos y opciones. Se programa una sola vez el "campo" y la
  clínica arma el resto.
- **La valoración comercial no es un caso aparte:** es un tipo que se usa en la cotización en vez de en la
  atención.

## Lo que hay hoy

- `ConfiguracionHistoria.atencion_tabs_activos`: **una sola lista** de pestañas por clínica para toda
  atención (`configuracion/models.py`, catálogo `ATENCION_TABS_DISPONIBLES`). Se edita con `clinicas.editar`
  desde `PestanasClinicaAjustes`.
- Vista completa o sencilla (`users/vista_atencion.py`): cambia **cómo se ve** la atención, no qué se llena.
  La sencilla escribe en `NotaClinica.motivo_consulta`.
- `NotaClinica` solo guarda dos textos propios: `motivo_consulta` y `plan_manejo`. El resto cuelga de la
  nota: fotos, órdenes, exámenes, zonas, insumos y mediciones.
- La atención se cierra en `CitaViewSet.completar_atencion` (`agenda/views.py`).
- Antecedentes: `AntecedentePaciente`, uno por paciente. Mediciones: `MedicionAntropometrica`, con IMC ya
  calculado y signos vitales.
- Valoración desde la cotización: `POST /cotizaciones/{id}/nota_clinica/` crea una nota con `cotizacion` y
  sin cita. El modal `DatosClinicosCotizacionModal` muestra Motivo, Seguimiento y Fotos. Sirve con
  `cotizaciones.gestionar`, sin permisos clínicos.
- `@dnd-kit/sortable` ya está en el frontend, para ordenar arrastrando.

## Diseño

### 1. Tipo de historia

Nuevo modelo `TipoHistoria` en `historia_clinica` (no en `configuracion`, que ya importa de
`historia_clinica`: así no hay importación circular y vive junto a `NotaClinica`), por clínica:

| Campo | Qué es |
|---|---|
| `nombre` | Médica, Cosmetología, Nutrición, Valoración comercial… |
| `uso` | `atencion` o `cotizacion`: dónde se llena |
| `secciones` | JSON con la lista ordenada de secciones (abajo) |
| `roles`, `servicios` | M2M: para quién se propone por defecto (solo `uso = atencion`) |
| `orden`, `activo` | Orden en la lista; desactivar en vez de borrar |

Las M2M viven del lado de `TipoHistoria`, así no hay que migrar `users` ni `clinicas`, que son núcleo.
La estructura de `secciones`, su validación y los valores están en `historia_clinica/tipos_historia.py`;
las plantillas en `historia_clinica/plantillas_historia.py`.

### 2. Secciones: del sistema y propias

```json
[
  {"id": "…", "clase": "sistema", "clave": "fotos", "titulo": "Fotos en ángulos",
   "config": {"angulos": ["Frente", "Perfil derecho", "Perfil izquierdo", "¾"]}},
  {"id": "…", "clase": "propia", "titulo": "Procedimiento", "campos": [
    {"id": "…", "tipo": "opciones_varias", "etiqueta": "Tipo", "opciones": ["Facial", "Corporal", "Capilar"],
     "obligatorio": true},
    {"id": "…", "tipo": "texto_largo", "etiqueta": "Qué se hizo", "obligatorio": true}
  ]}
]
```

**Del sistema:** las pestañas que ya existen. Se ponen, quitan, ordenan y renombran, pero por dentro no se
editan.

- Motivo de consulta, Antecedentes, Seguimiento (medidas, con IMC), Exámenes, Plan de manejo, Órdenes médicas,
  Fotos, Insumos, Zonas.
- **Fotos** acepta una lista opcional de ángulos: se muestra una casilla por ángulo y el ángulo se guarda en
  `FotoClinica.zona`, sin modelo nuevo.
- Dos secciones nuevas, solo para `uso = cotizacion`:
  - **Protocolo vendido:** solo lectura, con los ítems de la cotización.
  - **Disponibilidad:** días y franjas más una nota. Se guarda estructurada para mostrarla al agendar las
    sesiones de esa venta.

**Propias:** un título y una lista de campos. Hay siete tipos de campo:

| Tipo | Se ve como | Valor guardado |
|---|---|---|
| `texto_corto` | Una línea | texto |
| `texto_largo` | Área de texto | texto |
| `opcion_unica` | Chips, se elige uno | texto |
| `opciones_varias` | Chips, se eligen varios | lista de textos |
| `numero` | Número con unidad opcional | número |
| `si_no` | Sí / No | booleano |
| `fecha` | Selector de fecha | fecha ISO |

Cada campo puede ser `obligatorio` y llevar un texto de `ayuda` corto. Los campos no se borran: se
**archivan**, para que las notas que los usaron se sigan leyendo.

El servidor valida el JSON: claves del sistema conocidas, tipos de campo válidos, ids únicos, opciones no
vacías en los campos de opciones y al menos una sección por tipo.

### 3. La nota

`NotaClinica` gana cuatro campos:

- `tipo_historia`: FK, null en las notas viejas.
- `tipo_historia_nombre`: copia del nombre, para que el PDF no cambie si renombran el tipo.
- `respuestas`: JSON `{campo_id: valor}` con lo que se llena en las secciones propias.
- `definicion`: copia de las secciones propias del tipo (etiquetas, tipos, opciones), guardada **al cerrar la
  atención**. Mientras la nota está en borrador se usa la definición vigente del tipo.

Así, si después editan el tipo, las notas cerradas se siguen leyendo exactamente como se llenaron.

### 4. Escoger el tipo al atender

- El tipo viene propuesto en este orden: el del **servicio** de la cita, si no el del **rol** del
  profesional, si no el primero.
- El servicio va primero porque una médica que también hace nutrición atiende las dos cosas: el rol no
  alcanza para saber cuál toca.
- Hay un selector en la cabecera de la atención, que solo se ve si la clínica tiene más de un tipo de
  atención. Se puede cambiar mientras la nota está en borrador.
- Al cambiar de tipo no se borra nada: las respuestas ya escritas se conservan y salen en el PDF.
- **Obligatorios:** `completar_atencion` responde 400 con la lista de campos que faltan, y la pantalla lleva
  al profesional a la sección.

**Vista sencilla:** queda como está y no aplica tipos. Sus notas quedan sin tipo y sin obligatorios. Para
esta clínica, la cosmetóloga usaría la vista completa con el tipo Cosmetología: tiene pocas secciones e
incluye medidas y peso, que la sencilla no tiene.

**Evoluciones** (nota sin cita en la historia): siguen igual, sin tipo, en la primera versión.

### 5. Valoración comercial

- El modal de la cotización se llama "Valoración" y pinta el tipo de la clínica con `uso = cotizacion`.
- Se resuelve con el mismo endpoint `nota_clinica`, que guarda el tipo en la nota. Las comerciales siguen sin
  necesitar permisos clínicos.
- Los antecedentes se llenan con un endpoint bajo la cotización, por la misma razón.
- En la historia del paciente esta nota aparece marcada como "Valoración comercial", aparte de las notas
  clínicas.

### 6. El editor

Va en **Configuración → Historia clínica → Tipos de historia**, con `clinicas.editar`, igual que las
pestañas de hoy. Sigue el patrón de las pantallas de ajustes (`SeccionAjustes`).

- **A la izquierda**, la lista de tipos, con dos botones: "Nuevo tipo" y "Desde plantilla".
- **A la derecha**, el tipo elegido:
  - el nombre;
  - dónde se usa;
  - para quién se propone (roles y servicios);
  - las secciones como tarjetas que se arrastran para ordenar (`@dnd-kit/sortable`). Cada tarjeta tiene
    botones de renombrar y quitar.
- **"+ Sección del sistema"** abre un menú con las que faltan. **"+ Sección propia"** crea una tarjeta con su
  lista de campos, editable en el sitio:
  - etiqueta;
  - tipo;
  - opciones;
  - obligatorio;
  - "Agregar campo".
- **Vista previa:** muestra el tipo tal como lo vería el profesional, con los mismos componentes de la
  atención.
- **Guardar:** se guarda el tipo completo de una vez, con un solo botón (regla de guardado de ajustes).

**Plantillas** (JSON en el código, se copian al tipo de la clínica y luego se editan):

| Plantilla | Uso | Secciones |
|---|---|---|
| Médica | atención | Motivo · *Valoración médica* (enfermedad actual, revisión por sistemas, examen físico, diagnóstico) · Antecedentes · *Procedimiento* (inyectables, láser, capilar, facial + qué se hizo) · Fotos · Órdenes médicas |
| Cosmetología | atención | *Procedimiento* (facial, corporal, capilar + qué se hizo) · Fotos · Seguimiento · Zonas · *Evolución* (datos importantes) |
| Nutrición | atención | Seguimiento · *Hábitos* · Plan de manejo, como "Plan alimentario" |
| Valoración comercial | cotización | Protocolo vendido · *Valoración* (expectativas) · Disponibilidad · Antecedentes · Fotos en ángulos · Seguimiento |

En cursiva, las secciones propias. Médica y Nutrición se ajustan con el acta de la visita y la hoja completa.

### 7. Sin cambios para las demás clínicas

En vez de una migración de datos, los tipos se crean **al primer uso** (`tipos_historia.asegurar_tipos`), y
así también los tiene una clínica nueva. Si una clínica no tiene ningún tipo de un uso, se crea:

- un tipo **"General"** (`uso = atencion`) con sus `atencion_tabs_activos` de hoy;
- un tipo **"Valoración"** (`uso = cotizacion`) con Motivo, Seguimiento y Fotos, que es lo que muestra hoy el
  modal.

Se crean al listar los tipos, al proponer el tipo de una nota y antes de crear el primer tipo propio, para
que la clínica no pierda sus pestañas de siempre.

Con un solo tipo de atención no aparece selector. La pantalla `PestanasClinicaAjustes` de la atención se
reemplaza por el editor; la de la historia del paciente (`tabs_activos`) sigue igual.

### 8. Atención y PDF

- Un componente `SeccionPropia` pinta cualquier sección propia a partir de su definición. Guarda en
  `respuestas` con el mismo borrador automático que ya usan los textos de la nota (`useBorradorNota`).
- En el PDF, cada nota lleva como título su tipo ("Historia de cosmetología — 10/12/2026"). Las secciones
  propias salen como "etiqueta: valor" según su `definicion`, y solo se imprime lo que tiene contenido. Las
  notas viejas salen como hoy.

## Fuera de la primera versión

- Campos que dependen de otros ("si responde sí, mostrar…").
- Cálculos en campos propios: el IMC sigue en Seguimiento.
- Reportes o búsquedas por un campo propio.
- Diagnóstico con buscador CIE-10: más adelante puede ser un tipo de campo; por ahora es texto.
- Tipos en la vista sencilla y en las evoluciones.

## Fases

0. **Brecha normativa (sin código).** Con el acta de la visita, o en su defecto con la norma (Res. 1995 de
   1999 y Res. 866 de 2021 para la historia médica, y la de centros de estética para cosmetología;
   verificar que sigan vigentes), ajustar las plantillas Médica y Cosmetología.
1. **Backend.** *Hecha el 10/12/2026 en la rama local `feature/tipos-de-historia`, sin commit.*
   - `TipoHistoria`, validación del JSON y creación de "General" y "Valoración" al primer uso.
   - Campos nuevos en `NotaClinica` y copia de la `definicion` al cerrar.
   - Obligatorios en `completar_atencion`.
   - Endpoints de tipos (lectura para quien atiende, escritura con `clinicas.editar`) y de plantillas.
   - Antecedentes bajo la cotización.
2. **Atención.** Selector de tipo, secciones según el tipo, `SeccionPropia`, aviso de obligatorios.
3. **Editor.** Lista de tipos, tarjetas ordenables, campos, plantillas, vista previa.
4. **Valoración comercial.** Modal según el tipo, protocolo vendido, fotos en ángulos, disponibilidad
   (también al agendar).
5. **PDF y ayuda.** Título por tipo y secciones propias en el PDF. Artículo en `apps/ayuda/contenido` y
   `cargar_ayuda` en prod.

Para esta clínica: crear sus tipos desde las plantillas y asignarlos a roles y servicios. Conviene hacerlo con
ella.

## Lo que quedó en la fase 1

- `GET/POST/PATCH /api/v1/historia-clinica/tipos-historia/` (`?uso=`, `?inactivos=1`), más `plantillas/`,
  `desde_plantilla/` y `catalogo/` (secciones del sistema por uso y tipos de campo). Leer: cualquier usuario
  de la clínica. Escribir: `clinicas.editar`. No se borran: `activo = false`, y siempre queda uno activo por
  uso. Un tipo con notas no cambia de uso.
- La nota trae `tipo_historia`, `tipo_historia_nombre`, `secciones` (la copia si cerró, si no las vigentes),
  `respuestas` y `disponibilidad`. El PATCH acepta `tipo_historia` (otro activo del mismo uso, solo en
  borrador), `respuestas` (se mezclan; vacío borra) y `disponibilidad`.
- La nota toma su tipo al crearse; una nota abierta de antes lo toma al volver a abrirla.
- `completar_atencion` y `notas/{id}/completar/` responden 400 `CAMPOS_OBLIGATORIOS` con `faltan`
  (`seccion_id`, `seccion`, `campo_id`, `campo`), y al cerrar copian el tipo en la nota.
- `GET/PATCH /api/v1/cotizaciones/{id}/antecedentes/` con `cotizaciones.gestionar` o `historia.notas.crear`.
- `respuestas` y `tipo_historia_nombre` tienen valor por defecto en la base: el código anterior sigue
  creando notas mientras se despliega.

## Lo que quedó en las fases 2 y 3

- **Atención** (`atenciones/[citaId]/page.tsx`): las pestañas salen de `nota.secciones`; el selector de tipo va a la
  izquierda de las pestañas (solo con más de un tipo activo); `SeccionPropia` con autoguardado
  (`useRespuestasNota`, incluido en `guardarBorradoresDeNota`); diálogo de obligatorios con "Ir a <sección>".
- **Vista sencilla:** a diferencia de lo escrito arriba, la nota sí toma tipo (se asigna al abrirla, sin mirar la
  vista). Si faltan obligatorios al terminar, avisa y abre la vista completa. Pendiente de confirmar.
- **Editor** en Configuración → Atención clínica → Tipos de historia (`/configuracion/tipos-historia`): lista por
  uso, "Agregar" (en blanco o desde plantilla), nombre, "Se propone para" (servicios y roles, avisa si otro tipo
  ya los propone), interruptor Activo (se guarda al tocarlo), secciones arrastrables con campos editables en el
  sitio, ángulos de Fotos, vista previa y barra de guardado.
- `catalogo/` trae también los roles y servicios activos de la clínica y pide `clinicas.editar`: así el editor
  no depende de `roles.ver`.
- "Pantalla del profesional" deja solo la columna de la historia; la de la atención la reemplaza el editor.

## Lo que quedó en la fase 4

- El botón de la venta se llama "Valoración" y el modal pinta las secciones del tipo con uso cotización
  (`DatosClinicosCotizacionModal`): protocolo vendido (solo lectura, desde `sesiones/`), secciones propias,
  disponibilidad, antecedentes (por `cotizaciones/{id}/antecedentes/`), fotos y seguimiento.
- Los obligatorios de la valoración **no bloquean** la venta: el modal avisa "Falta llenar…". Pendiente de confirmar.
- Fotos por ángulo (`FotosPorAngulo`): una casilla por ángulo, la foto se guarda con el ángulo en `zona`. También en
  la atención, arriba de la galería, cuando la sección Fotos del tipo tiene ángulos.
- Disponibilidad (`Disponibilidad.tsx`): días, franjas y nota con autoguardado. `GET /cotizaciones/{id}/sesiones/`
  la devuelve, y se muestra en "Seguimiento de sesiones" de la venta y en Nueva cita al elegir un ítem de esa venta.

## Lo que quedó en la fase 5

- PDF de la historia: cada nota lleva su tipo ("Atención · Cosmetología"; la valoración sale con el nombre de su
  tipo), las secciones propias como "etiqueta: valor" (solo lo llenado, según la copia de la nota) y la
  disponibilidad. Las respuestas de un tipo cambiado en borrador salen en "Otros datos".
- La valoración de cada venta entra al PDF aunque no se cierre (no tiene cierre), si tiene algo escrito.
- Si la clínica tiene un solo tipo de atención y se llama "General", el PDF no muestra el tipo: sale "Atención" como antes.
- Ayuda: artículo nuevo "Tipos de historia: qué se llena en cada atención" (configuración) y se corrigieron los
  que mandaban a "Pantalla de atención". En prod: `cargar_ayuda` después de desplegar.

## Pruebas

- Toca `historia_clinica`, `configuracion`, `cotizaciones` y `agenda` (`completar_atencion`). `agenda` es
  núcleo, y la migración toca la atención de todas las clínicas, así que se corre la **suite completa** antes
  de `main`.
- Pruebas nuevas:
  - validación del JSON de secciones;
  - migración "General" y "Valoración" igual a las pestañas de hoy;
  - tipo propuesto (servicio → rol → primero);
  - obligatorios al cerrar;
  - la copia de la definición mantiene legibles las notas al editar el tipo;
  - valoración con solo `cotizaciones.gestionar`;
  - PDF con secciones propias.

## Decisiones abiertas

1. Contenido de la valoración médica y de nutrición: depende del acta y de la hoja.
2. ¿La valoración comercial debe quedar dentro de la historia clínica del paciente, o aparte? Este plan la
   deja en la historia, marcada como comercial.
3. ¿Quién edita los tipos? Este plan usa `clinicas.editar`, como las pestañas de hoy. Una alternativa es un
   permiso propio, para que la directora médica los edite sin tocar el resto de la configuración.

## Vista sencilla con tipos (2026-12-11)

- La vista (completa o sencilla) decide cómo se ve; el tipo de historia decide qué se llena. Se combinan.
- La sencilla arma los pasos de "Hoy" con las secciones del tipo y tiene arriba el mismo selector de tipo.
- Antecedentes, medidas, exámenes, órdenes e insumos son un paso con resumen y botón "Abrir", que muestra la misma pestaña de la vista completa en un panel lateral.
- Los obligatorios se revisan al terminar y se marcan en su paso, sin pasar a la vista completa.

## La vista va con la plantilla (2026-12-11)

- Cada tipo de atención tiene `vista`: sencilla, intermedia o completa (migración 0026). En la atención se cambia de tipo, no de vista.
- Intermedia: formulario en una página con índice a la izquierda y alergias y sesión arriba; lo pesado se abre en panel lateral.
- Se quitaron los ajustes de vista de Pantalla del profesional, Roles y la ficha del usuario (las columnas siguen en la base, sin uso).
- Al crear "General", toma la vista de la clínica; cada rol que tenía otra vista recibe una copia "General · vista X" asignada a ese rol. La vista elegida por usuario no se conserva.
- Plantillas: Médica completa, Cosmetología sencilla, Nutrición intermedia.
