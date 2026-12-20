"""Artículos de la categoría «Atención al paciente»."""

ARTICULOS = [
    {
        "slug": "como-funciona-la-cola-de-atencion",
        "categoria": "atenciones",
        "titulo": "Cómo funciona la cola de atención",
        "resumen": "La pantalla donde recepción prepara a los pacientes y el profesional los llama: qué muestra la cola, por qué a veces el botón de iniciar está apagado y por qué no se pueden abrir dos atenciones a la vez.",
        "area": "atenciones",
        "keywords": "cola, sala de espera, atenciones, iniciar, llamar paciente, turno, atención activa",
        "destacado": True,
        "contenido": """
**Atenciones** es la pantalla del día a día: muestra los pacientes citados para
hoy, en qué punto va cada uno y cuál sigue.

## Qué muestra la cola

Cada paciente en la cola aparece con:

- Su **posición** en el orden del día.
- La **hora** de su cita.
- El **nombre del paciente** y el procedimiento que viene a recibir.
- Un **escudo verde o ámbar** según si sus consentimientos están al día.
- Su **estado**: confirmada, en espera, en curso.

El primero de la lista queda resaltado: es el siguiente en pasar.

![Pantalla de atenciones con el resumen del día y la cola de espera](/img/ayuda/como-funciona-la-cola-de-atencion/01-cola-de-espera.png)

## Los dos roles de esta pantalla

- **Recepción** prepara al paciente: registra la llegada, resuelve los
  consentimientos pendientes, cobra si corresponde y recoge la firma del registro
  de asistencia.
- **El profesional** pulsa **Iniciar** y pasa a la pantalla de atención.

## Por qué el botón de iniciar puede estar apagado

Tres motivos, en orden de frecuencia:

1. **Faltan pasos previos.** Si el paciente todavía no registró llegada, tiene un
   consentimiento sin firmar o falta el cobro, el botón queda deshabilitado con
   el aviso de que recepción debe completar los pasos.
2. **El paciente no ha llegado.** Una cita solo confirmada, sin llegada
   registrada, muestra la etiqueta «Sin llegar».
3. **No tienes el permiso** de iniciar atenciones. Recepción prepara, pero no
   inicia.

## Una atención a la vez

No se puede abrir una atención nueva mientras haya otra en curso sin cerrar. Si
lo intentas, CliniQ te avisa con quién está la atención abierta y te ofrece ir a
ella.

Es una protección deliberada: dos atenciones abiertas terminan con notas
clínicas cruzadas entre pacientes. Si la anterior ya terminó, ciérrala; si se
abrió por error, ciérrala igual y deja constancia.

## Pacientes con deuda vencida

Si la clínica bloquea por mora, *Preparar paciente* muestra el aviso con las
cuotas vencidas y no deja registrar la llegada ni iniciar la atención. Se resuelve cobrando, registrando
un acuerdo de pago o aprobando una excepción sobre esa cuota.

## Cerrar la atención

Al terminar, el profesional cierra la atención. Con eso la cita pasa a
**completada**, la nota clínica queda registrada y, si la cita pertenecía a un
tratamiento, esa sesión queda marcada como realizada.

> Al final del día la cola debería quedar vacía. Un paciente que se quedó «en
> curso» toda la noche bloquea al profesional a la mañana siguiente. Lo que
> quede abierto aparece en **Atenciones › Por cerrar** (ver «Cerrar las citas
> que quedaron abiertas»).
""",
    },
    {
        "slug": "cerrar-citas-pendientes",
        "categoria": "atenciones",
        "titulo": "Cerrar las citas que quedaron abiertas",
        "resumen": "La pestaña Por cerrar de Atenciones: las citas que ya pasaron y nadie cerró, y las atendidas sin nota. Cómo registrar una atención días después, qué pasa si el paciente tiene mora y quién ve las citas de los demás.",
        "area": "atenciones",
        "keywords": "por cerrar, sin cerrar, citas abiertas, registrar atención, nota pendiente, no asistió, mora, aprobación, pendientes",
        "destacado": False,
        "contenido": """
En **Atenciones › Por cerrar** está todo lo que quedó abierto. El número junto a
**Atenciones** en el menú dice cuántas te esperan.

## Qué aparece

**Sin cerrar**: ya pasó su hora y nadie dijo qué pasó.

| Lo que dice | Qué hacer |
|---|---|
| Nadie registró si vino | Si vino: **Sí vino, registrar**. Si no: **No asistió**. |
| Llegó y no se inició la atención | **Registrar atención**. |
| Se inició y no se cerró | **Terminar atención**: abre la nota donde quedó. |

**Falta la nota**: quedaron como atendidas con la historia vacía o en borrador.
**Escribir nota** o **Terminar nota** abre la atención para completarla.

Para marcar varias como **No asistió** a la vez, selecciónalas con la casilla y
usa el botón de arriba.

## Atendida se cierra con su nota

Una cita solo queda atendida cuando su nota está cerrada: no hay forma de
marcarla como completada sin escribirla.

**Registrar atención** abre la pantalla de la atención aunque la cita sea de
días atrás, sin pasar por la sala de espera ni por los pasos de recepción (la
cita ya ocurrió). La hora de inicio queda la de la agenda. Si el paciente tenía
consentimientos sin firmar, CliniQ avisa y lo deja anotado en el historial de la
cita.

## Si el paciente tiene mora

Con el bloqueo por mora encendido, una cita de un paciente con cuotas vencidas
no se registra directamente: el botón cambia a **Pedir aprobación**. La solicitud
le aparece a los administradores en **Por cerrar › Esperan tu aprobación**.

- Si la **aprueban**, ya puedes registrar esa atención.
- Si la **rechazan**, ves el motivo y puedes volver a pedirla.

La aprobación vale solo para esa cita: el paciente sigue bloqueado para recibirlo
o atenderlo de nuevo hasta que se resuelva la deuda. Un administrador registra
sin pedir aprobación, y queda anotado que fue él.

## Ver las citas de los demás

Cada profesional ve las suyas. Quien tiene el permiso **Ver las citas por cerrar
de todos** (los administradores lo tienen) elige arriba **Mías**, **Todos** o
**Elegir profesionales**, y ve un resumen por profesional con la cita más vieja.

Las citas de otro profesional se pueden marcar como **No asistió** o cancelar
(desde **Ver cita**), pero solo quien atendió escribe la nota.

> Revisar Por cerrar al final de cada día deja la agenda y los reportes del mes
> limpios.
""",
    },
    {
        "slug": "asistente-de-inicio-de-atencion",
        "categoria": "atenciones",
        "titulo": "El asistente de inicio de atención, paso a paso",
        "resumen": "Los cinco pasos que pueden pedirse antes de que el paciente entre al consultorio: llegada, identidad, consentimiento, pago y firma, y cómo se configuran por clínica.",
        "area": "atenciones",
        "keywords": "wizard, asistente, llegada, check-in, otp, consentimiento, pago, firma, pasos, recepción",
        "destacado": False,
        "contenido": """
Antes de que el paciente pase al consultorio, recepción abre **Preparar
paciente**, un asistente con los pasos que tu clínica haya decidido exigir. Cada
paso se marca en verde cuando se cumple, y el asistente avanza solo hasta el
siguiente pendiente.

Debajo del encabezado está el recorrido completo, con el nombre de cada paso y
cuántos faltan. Al terminar, el asistente muestra **Listo para atender**: la
atención la inicia el profesional.

![Recorrido del asistente: Llegada, Consentimiento, Pago y Firma](/img/ayuda/asistente-de-inicio-de-atencion/02-pasos-del-asistente.png)

## Los pasos

### 1. Llegada

Registra que el paciente está físicamente en la clínica. Es un **addon de
pago**: solo aparece en el asistente si tu plan lo incluye. Si no lo tiene, el
paso completo se salta y la cita pasa directo a los siguientes.

El mecanismo principal es un **código por WhatsApp**: se envía un código de 6
dígitos al teléfono del paciente y él lo dicta en el mostrador para
confirmarlo.

Si el envío del código falla, se habilita como respaldo la opción de **foto**:
se toma una foto en recepción como constancia de la llegada. No es una
alternativa libre, solo aparece disponible cuando el WhatsApp no pudo enviarse,
y no existe si tu clínica ya tiene activo el paso de **Identidad**: al haber
verificación facial más adelante, ese respaldo por foto deja de ser necesario.

![Paso de llegada con el envío del código por WhatsApp](/img/ayuda/asistente-de-inicio-de-atencion/01-paso-llegada.png)

Con la llegada registrada, la cita pasa a **en espera**.

### 2. Identidad

Verificación facial del paciente contra su foto de control. Es otro addon de
pago: el paso solo aparece si tu clínica lo tiene habilitado. Si el servicio de
reconocimiento falla, **Continuar sin verificar** deja registrado quién saltó
la verificación.

### 3. Consentimiento

Revisa los consentimientos que exige el procedimiento del día. Si falta alguno,
desde aquí mismo se firma. Este paso **no se puede desactivar**: si el
procedimiento exige consentimiento, hay que resolverlo antes de atender.

### 4. Pago

Registra el cobro de la sesión: medio de pago y valor recibido. Lo puede
registrar quien prepara al paciente, aunque su rol no cobre en otras pantallas.
Si tu clínica no cobra al momento de la cita, apaga este paso.

Cuando la cita corresponde a un **tratamiento ya vendido**, este paso no pide
dinero, porque el cobro va por la cartera de la cotización. En ese caso el paso
aparece como «Tratamiento» y solo confirma el contexto.

### 5. Firma del registro de asistencia

El paciente firma la constancia de que asistió y recibió la sesión. Puede
firmarse en una tableta o en el celular del propio paciente, con un enlace
enviado por WhatsApp. Mientras el paciente firma en su teléfono, la pantalla se
actualiza sola en cuanto llega la firma.

## Qué se puede activar y desactivar

En **Configuración** cada clínica decide qué pasos exigir. Los pasos encendidos
son obligatorios: mientras falte alguno, el profesional no puede iniciar la
atención y ve qué falta.

| Paso | ¿Se puede desactivar? |
|---|---|
| Llegada | Sí, y requiere el addon de check-in por OTP |
| Identidad | Sí, y requiere el addon de verificación facial |
| Consentimiento | No |
| Pago | Sí |
| Firma de asistencia | Sí |

La recomendación general: si cobras al momento, deja el paso de pago activo; si
todo tu cobro va por cartera de tratamientos, apágalo y evita pasos vacíos.

## Errores frecuentes

- **Saltarse la llegada** y registrarla al final del día. La hora de llegada deja
  de servir para medir esperas.
- **Firmar el consentimiento por el paciente.** Además de inválido, deja una
  firma que no corresponde a nadie.
- **Registrar el pago en la cita equivocada** cuando hay dos pacientes con
  nombres parecidos. Verifica el nombre en el encabezado del asistente.

> El asistente es también un guion de atención en mostrador. Si el equipo lo
> sigue en orden, ningún paciente entra al consultorio sin consentimiento ni sale
> sin cobro registrado.
""",
    },
    {
        "slug": "registrar-la-nota-clinica-de-la-atencion",
        "categoria": "atenciones",
        "titulo": "Registrar la nota clínica de la atención",
        "resumen": "Qué se escribe durante la atención, cómo se organizan las pestañas, cuándo la nota pasa de borrador a completada y qué queda registrado al cerrar.",
        "area": "atenciones",
        "keywords": "nota clínica, evolución, registrar, atender, borrador, completar, cerrar atención, zonas",
        "destacado": False,
        "contenido": """
La pantalla de atención es donde el profesional trabaja mientras el paciente está
en el consultorio. Todo lo que se registra allí forma **una sola nota clínica**
asociada a esa cita.

## Las pestañas de la atención

Las pestañas salen del **tipo de historia** de la atención (General,
Cosmetología, Nutrición…), que se arma en Configuración → Tipos de historia. Si la
clínica tiene varios, el tipo se elige a la izquierda de las pestañas. Además de
sus secciones propias, un tipo puede llevar estas:

- **Datos generales** del paciente.
- **Motivo de consulta**: qué refiere el paciente hoy.
- **Antecedentes**: consulta y actualización de lo que ya está registrado.
- **Exámenes**: cargar resultados con su archivo.
- **Plan de manejo**: conducta, indicaciones y recomendaciones.
- **Órdenes médicas**: generar órdenes a partir de plantillas.
- **Fotos**: registro fotográfico de la sesión.
- **Seguimiento**: mediciones que se comparan en el tiempo.
- **Zonas**: qué zonas del cuerpo se trataron y con qué parámetros.

Mostrar menos pestañas hace la consulta más rápida. Si tu clínica no usa
exámenes, apágala y deja de verla todos los días.

## Borrador y completada

Mientras la atención está abierta, la nota está **en borrador** y se puede
editar libremente. Al cerrar la atención, la nota queda **completada** y forma
parte del registro clínico del paciente.

Por eso conviene escribir durante la consulta y no después: al cerrar, la nota
queda como constancia del acto clínico.

## Qué pasa al cerrar la atención

1. La cita pasa a **completada**.
2. La nota se marca como completada y aparece en la historia del paciente.
3. Si la cita era de un tratamiento, **esa sesión queda como realizada** y el
   contador de sesiones restantes baja.
4. El cobro asociado, si lo hubo, queda registrado en ingresos y en cartera.

## Qué escribir

Sin recetas mágicas, pero sí un mínimo útil:

- El **motivo** en las palabras del paciente.
- Los **hallazgos** relevantes de la valoración.
- Lo que **se hizo**, con parámetros si el equipo los tiene: zona, producto,
  unidades, energía.
- Lo que **se indicó**: cuidados posteriores, señales de alarma, cuándo volver.
- Lo que **no se hizo y por qué**, cuando corresponda.

## Fotos y zonas

Si el procedimiento trabaja sobre zonas del cuerpo, regístralas en la pestaña de
zonas con sus parámetros. Junto con las fotos de antes y después, es lo que
permite reconstruir después qué se hizo exactamente en cada sesión.

> Una nota de dos líneas es rápida hoy y cara dentro de seis meses, cuando haya
> que explicar qué se hizo y con qué parámetros. Escribe pensando en el colega
> que atenderá la próxima sesión.
""",
    },
    {
        "slug": "ordenes-medicas-y-examenes",
        "categoria": "atenciones",
        "titulo": "Órdenes médicas y exámenes",
        "resumen": "Cómo generar una orden médica desde una plantilla, qué se puede editar, cómo se firma y dónde se cargan los resultados que trae el paciente.",
        "area": "atenciones",
        "keywords": "órdenes médicas, fórmula, receta, plantilla, exámenes, laboratorio, resultados, firma",
        "destacado": False,
        "contenido": """
## Órdenes médicas

Una orden se genera durante la atención, desde la pestaña de **Órdenes médicas**.

1. Empiezas **en blanco** o desde una **plantilla**: las de la clínica o las tuyas
   (en «Mis plantillas»).
2. Si la plantilla lo permite, puedes **editar el texto** antes de emitirla.
3. Solo escribes el contenido: el nombre, documento, edad del paciente, la fecha
   y tus datos salen solos en el encabezado del PDF.
4. La orden queda guardada en la historia del paciente, con la fecha, el
   profesional y la nota clínica a la que pertenece.

Cuando una orden se edita sobre la plantilla, queda marcada como editada. Así se
distingue de las que salieron tal cual estaban definidas.

### Reutilizar una orden

En el menú **…** de cualquier orden emitida, en la atención o en la historia:

- **Usar de nuevo** abre una orden nueva con el mismo texto, para ajustarla y emitirla.
- **Guardar como plantilla** guarda su texto para emitirlo con otros pacientes.

### Plantillas

Al escribir una orden puedes marcar **Guardar también como plantilla**. Queda en
«Mis plantillas» (solo la ves tú) o, si marcas **Compartir con toda la clínica**,
la ven todos los profesionales.

El administrador gestiona todas en **Configuración → Atención clínica →
Plantillas de órdenes**: puede editarlas, compartir las personales y decidir si
el profesional puede modificar el texto al emitirlas.

Sirven para cualquier documento repetitivo: órdenes de laboratorio, remisiones,
indicaciones posteriores a un procedimiento, incapacidades.

### Firma del profesional

La orden se imprime con el nombre, el registro profesional y la firma digital del
profesional que la emite, siempre que estén cargados en su perfil. Si faltan,
la orden sale sin ellos y hay que firmarla a mano.

### Enviar la orden al paciente

Además de imprimirla, la orden se le puede hacer llegar al paciente por sus
canales de contacto.

## Exámenes

En la pestaña de **Exámenes** se cargan los resultados que el paciente trae o los
que la clínica solicita:

- **Título** del examen.
- **Descripción** o interpretación breve.
- **Archivos adjuntos**: uno o varios PDF o imágenes, de hasta 15 MB cada uno.
- **Fecha** del examen.

Los que se cargan durante la atención quedan ligados a ella.

### Resultados que llegan después

Si el paciente envía los resultados días después, se cargan desde la pestaña
**Exámenes** de su historia clínica, sin abrir una atención. Quedan marcados como
«Cargado desde la historia». Si llega otra página, **Agregar archivo** la suma al
mismo resultado.

Los cargan quienes atienden pacientes. Otros roles, como recepción, solo pueden
si el administrador les da el permiso **Cargar resultados de exámenes** en
**Roles**.

Siempre queda registrado quién cargó cada resultado y cada archivo. Un resultado
solo lo puede eliminar quien lo cargó, o el administrador. Lo eliminado deja de
verse, pero el registro se conserva. Los resultados cargados fuera de una
atención también salen en el PDF de la historia.

## Buenas prácticas

- Carga el resultado el día que llega, no cuando el paciente vuelve. Un examen
  archivado en el correo de recepción no existe para la historia clínica.
- Ponle título claro: «Perfil lipídico 12/03» dice más que «examen».
- Si un resultado cambia la conducta, anótalo también en el plan de manejo; el
  archivo adjunto respalda, la nota explica.
""",
    },
]
