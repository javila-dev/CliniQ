# Aviso por WhatsApp: "tu paciente está listo"

Plan del 2026-12-16, decisiones cerradas el 2026-12-17. Estado: **implementado en la rama local `feature/aviso-paciente-listo` (2026-12-17), sin commit.**

## Qué se quiere

Cuando recepción termina de preparar al paciente y este queda listo para que
el profesional lo atienda, CliniQ le avisa al profesional por WhatsApp.

## Decisiones cerradas (2026-12-16)

| # | Decisión |
|---|---|
| D1 | Solo WhatsApp. Nada de push del navegador. |
| D2 | Un solo aviso por cita, cuando el paciente queda **listo para atención** (no al llegar). |
| D3 | Sale siempre por el **número compartido de CliniQ** (n8n → Lyvio), nunca por el número propio de la clínica. |
| D4 | **No descuenta cupo** de WhatsApp de la clínica. |
| D5 | Se configura solo a nivel de clínica, con un interruptor en Configuración → Recepción, apagado por defecto. No hay ajuste por profesional. |
| D6 | Se usa el `telefono` que ya guarda cada usuario. No hay campo nuevo. Con el interruptor encendido, recibe el aviso todo profesional que tenga teléfono. |
| D7 | Por ahora los teléfonos son de Colombia, pero el campo acepta indicativo de otro país desde el inicio. |
| D8 | No exige el add-on de WhatsApp de la clínica: es un aviso interno al equipo y no descuenta cupo (D4). |
| D9 | No se registra en `EnvioWhatsApp`, que es por paciente y cuenta para el cupo. Lleva su propio registro (`AvisoPacienteListo`). |
| D10 | Sin reintentos en la primera versión: un aviso que llega minutos tarde ya no sirve. Si n8n falla, queda en el registro y en el log. |

## "Listo para atención": definición

Es exactamente lo que hoy pide el botón **Iniciar** (`CitaViewSet.cambiar_estado` →
`en_curso`), menos lo que depende del propio profesional. Se reutilizan las
mismas funciones para que nunca diverjan:

1. La cita está **en espera** (recepción ya la recibió).
2. `pasos_recepcion_pendientes(cita)` está vacío: verificación de identidad,
   pago y firma de asistencia, según lo que la clínica tenga encendido.
3. `build_consentimiento_info(cita)["todos_firmados"]`: el paciente ya firmó
   sus consentimientos.
4. La clínica tiene encendido el aviso (`Clinica.avisar_profesional_paciente_listo`).
5. El profesional de la cita está activo y su `telefono` se puede pasar a un
   E.164 válido.
6. La cita es de hoy (no se avisa por citas de otros días que se regularizan).

No cuentan:

- La **firma del profesional** en el consentimiento: la hace él al iniciar.
- La mora: ya bloquea el paso a "en espera", así que una cita en espera la pasó.

## Cuándo se evalúa

El paciente queda listo con el **último** paso que se complete, y ese paso
cambia según la clínica. Se evalúa después de cada uno (al confirmar la
transacción, `transaction.on_commit`):

| Evento | Dónde ocurre hoy |
|---|---|
| La cita pasa a "en espera" | `apps/agenda/views.py` → `cambiar_estado` (único punto del backend) |
| Firma de asistencia confirmada | `apps/consentimientos/services.py` → `verificar_firma_asistencia` (`firma_asistencia_estado = "firmada"`) |
| Consentimiento firmado | `ConsentimientoInformado` (y el legado `ConsentimientoPaciente`) al confirmarse con Documenso |
| Pago registrado | `Cobro` pasa a pagado o pagado parcial |
| Verificación de identidad | Se crea un `CheckIn` (también el "Continuar sin verificar") |

Implementación: señales `post_save` en esos modelos, registradas en
`apps/notificaciones/signals.py`. Cada señal busca las citas afectadas que estén
en espera hoy y llama a `avisar_si_lista(cita)`. Las señales cubren también los
caminos que se agreguen después. Al implementar hay que revisar cada flujo: si
alguno guarda con `queryset.update()` (no dispara señales), ahí va una llamada
explícita a `avisar_si_lista`.

### Idempotencia

Modelo nuevo en `notificaciones`:

```
AvisoPacienteListo
  cita          FK agenda.Cita
  profesional   FK users.User
  telefono      el número al que se mandó (E.164)
  estado        enviado | fallido
  error         texto (vacío si salió bien)
  created_at
  unique (cita, profesional)
```

- La restricción única impide el doble envío aunque dos pasos terminen al mismo
  tiempo: se crea la fila **antes** de llamar a n8n y, si ya existía, no se
  manda nada.
- Si a la cita le cambian el profesional después de avisar, el nuevo profesional
  recibe su propio aviso. El anterior no recibe nada más.
- Si la atención se "desinicia" (de en curso a en espera), no se vuelve a avisar.

### Sin frenar a recepción

No hay Celery y el webhook de n8n tiene un timeout de 15 s. El envío corre en
un hilo aparte después del commit (cerrando su conexión a la base al terminar).
Si falla, recepción no se entera: la fila queda `fallido` con el error y se
registra en el log.

- El mensaje se arma **antes** de crear la fila. Si armarlo falla (un dato roto
  del tratamiento, por ejemplo), la fila se crea ya como `fallido` con el
  motivo, en vez de quedar en `enviando` para siempre.
- El hilo **no es daemon**: si gunicorn recicla el worker o hay un despliegue
  mientras se envía, Python espera a que termine (máximo 15 s, menos que la
  espera de apagado de gunicorn) en vez de cortarlo a medias.

## Configuración (solo clínica)

- Campo nuevo `Clinica.avisar_profesional_paciente_listo` (booleano, `False` por
  defecto). Va junto a `bloquear_agenda_por_deuda` en el serializer de la clínica.
- **Configuración → Clínica → Recepción** (`ClinicaConfig.tsx`, al lado del
  bloqueo por mora): fila con interruptor, mismo patrón que `BloqueoPorMora`
  (`SeccionAjustes`/`FilaAjuste`).
  - Título: **"Avisar al profesional cuando su paciente esté listo"**.
  - Descripción: *"Le enviamos un WhatsApp al profesional cuando recepción
    termina de preparar al paciente. Se usa el teléfono registrado en su
    usuario."*
  - Debajo, si el interruptor está encendido: *"Sin teléfono válido: Andrés
    Molina, Laura Pérez"*, la lista de profesionales activos que no recibirían
    el aviso, para que la clínica sepa a quién completarle el teléfono. La
    devuelve un endpoint pequeño en `notificaciones`. "Profesional activo" es lo
    mismo que al agendar (`clinicas.preparacion.profesionales_activos`: marcado
    como profesional y con el colaborador activo); los demás nunca reciben citas.
  - La lista se vuelve a pedir cada vez que se abre la pantalla, para que un
    teléfono recién corregido deje de aparecer. Si la consulta falla, lo dice.
  - El enlace "Completar en Usuarios" solo sale a quien puede ver usuarios.
- Lo cambia quien hoy puede editar la configuración de la clínica.

### Teléfono e indicativo (D6, D7)

- Se lee `User.telefono` tal como está, al momento de enviar
  (`telefono_del_profesional`), y se valida con `lyvio.telefono_valido(...)`:
  - Con `+`, se respeta el indicativo (`+56 912345678`).
  - Sin `+`, solo si se lee sin duda como de Colombia, igual que lo muestra el
    `PhoneInput`: 10 dígitos (`3001234567`, también un fijo `6012345678`) o 57
    + 10 dígitos (`573001234567`). No usa `lyvio.telefono_e164` tal cual,
    porque ese le pone `+` a cualquier otro número y un fijo `6012345678`
    terminaría en Malasia (+60).
  - Cualquier otro sin indicativo se toma como inválido.
  - Si después de normalizar no es válido, no se envía: la fila queda `fallido`
    con "teléfono inválido", y el profesional aparece en la lista de la
    configuración.
- **No se agrega validación al guardar el usuario.** Rechazar teléfonos viejos
  con formato raro impediría editar usuarios que hoy se guardan bien.
- **Para otros países:** el campo de teléfono del formulario de usuario
  (`ColaboradorDialog`) y el de "Mi perfil" pasan a usar el `PhoneInput` que ya
  existe (selector de indicativo, +57 por defecto). Guarda `"+56 912345678"` y
  `telefono_e164` lo respeta. Los valores viejos sin indicativo se muestran con
  +57.
- Los teléfonos de pacientes siguen como hoy: queda fuera de este plan.

## Plantilla de WhatsApp (la crea Jorge en Lyvio)

- **Nombre:** `cliniq_paciente_listo_v1`
- **Categoría:** UTILITY
- **Idioma:** es_CO
- **Formato de variables:** nombradas (`NAMED`)

**Cuerpo:**

```
¡Hola, {{nombre_profesional}}! 👋

Tu paciente *{{nombre_paciente}}* ya está listo para su cita de las {{hora_cita}}. 🙌

Hoy le corresponde: *{{tratamiento}}*

Pasó por recepción y te está esperando. ¡Que tengas una excelente atención! ✨

_Este es un aviso automático de CliniQ, no es necesario responder._
```

**Variables y ejemplos (Meta pide un ejemplo por variable):**

| Variable | Qué lleva | Ejemplo |
|---|---|---|
| `nombre_profesional` | Primer nombre del profesional; si no tiene, el apellido; si tampoco, "Doctor(a)". Nunca el correo | Paula |
| `nombre_paciente` | Nombres y primer apellido del paciente | Ana Gómez |
| `hora_cita` | Hora de inicio de la cita, hora local, **sin punto final** (lo pone la plantilla) | 10:30 a. m |
| `tratamiento` | Lo que se hace en la cita: tratamiento y número de sesión, o el procedimiento de una cita suelta | Depilación láser, sesión 3 de 6 |

Reglas de Meta que esta plantilla ya cumple:

- Nombres de variable en minúsculas, con guion bajo.
- Ninguna variable va al principio ni al final del texto.
- Una sola línea por valor: el backend limpia saltos de línea y espacios dobles
  igual que `catalogo_whatsapp._limpiar`.

> Si Lyvio no acepta variables nombradas al crear la plantilla, se crea igual con
> `{{1}}`…`{{4}}` en el orden de la tabla. El payload no cambia: n8n mapea
> por nombre.

## Payload al webhook de n8n

Mismo webhook outbound (`WHATSAPP_OUTBOUND_WEBHOOK_URL`, con `X-Webhook-Secret`),
rama nueva por `tipo_notificacion`:

```json
{
  "tipo_notificacion": "paciente_listo",
  "telefono": "+573001234567",
  "nombre": "Paula",
  "apellido": "Restrepo",
  "clinica_id": "…",
  "cita_id": "…",
  "nombre_profesional": "Paula",
  "nombre_paciente": "Ana Gómez",
  "hora_cita": "10:30 a. m",
  "tratamiento": "Depilación láser, sesión 3 de 6"
}
```

- `telefono`, `nombre` y `apellido` son los del **profesional**: n8n crea o busca
  el contacto de Lyvio con ellos, como hace con los pacientes.
- No va `paciente_id`: el destinatario no es el paciente.
- La rama de n8n **no** debe reportar fallos al endpoint de notificaciones
  fallidas (ese registro es por paciente y no conoce este tipo). El fallo queda
  en `AvisoPacienteListo`.
- Del paciente va solo el nombre y lo que se le hace en la cita; nada de su
  historia (diagnósticos, antecedentes, notas).

### Cómo se arma `tratamiento`

Igual que el "Sesión X de Y" de la pantalla de atención
(`protocolos.services.contexto_sesion_para_cita`):

| Cita | Valor |
|---|---|
| Sesión de un tratamiento | `Depilación láser, sesión 3 de 6` |
| El tipo de sesión tiene nombre propio | `Plan reductor: Tensamax, sesión 2 de 10` |
| Tratamiento de una sola sesión | `Limpieza facial` (sin "sesión 1 de 1") |
| Cita suelta | El procedimiento agendado: `Valoración` |
| Sin procedimiento | `Cita sin procedimiento asignado` (WhatsApp no acepta una variable vacía) |

## Cambios por capa

**Backend**

- `apps/clinicas`: campo `avisar_profesional_paciente_listo` (migración) en
  el modelo y el serializer. Es núcleo: pide la suite completa.
- `apps/notificaciones`:
  - la lista de profesionales sin teléfono válido para la configuración;
  - modelo `AvisoPacienteListo` (migración);
  - módulo `aviso_paciente_listo.py` con `lista_para_atender(cita)`,
    `avisar_si_lista(cita)` y el envío al webhook;
  - `signals.py` y su registro en `apps.py`.
- Tabla de dependencias de `CLAUDE.md`: `notificaciones` pasa a importar
  `cobros`, `consentimientos`, `historia_clinica` y `pacientes` (por las
  señales). Hay que actualizarla.

**Frontend**

- `ClinicaConfig.tsx`: fila del interruptor en Recepción, con la lista de
  profesionales sin teléfono válido.
- `ColaboradorDialog` y "Mi perfil": el teléfono pasa a `PhoneInput`.
- Tipos de la clínica (`types/clinicas.ts`) con el campo nuevo.
- `tsc --noEmit`.

**Ayuda**

- Actualizar el artículo de usuarios o recepción en `apps/ayuda/contenido`:
  qué es el aviso, cuándo llega y cómo activarlo.
- Después del despliegue: `cargar_ayuda` en producción.

**n8n y Lyvio (Jorge)**

- Crear la plantilla `cliniq_paciente_listo_v1` y esperar la aprobación de Meta.
- Agregar la rama `paciente_listo` al workflow `cliniq/envio-documentos`.
- No tocar n8n de producción hasta que el backend esté probado en local.

## Pruebas

- `lista_para_atender`: cada condición por separado (interruptor de la clínica
  apagado, en espera, pasos, consentimientos, profesional sin teléfono o
  inactivo, cita de otro día).
- Se avisa con el último paso, sea cual sea: llegada, firma de asistencia,
  consentimiento, pago o check-in.
- Un solo envío por (cita, profesional), también con dos eventos seguidos.
- Cambio de profesional → aviso al nuevo. Desiniciar → sin aviso.
- Falla del webhook → fila `fallido`, y recepción responde 200 igual.
- No suma al cupo (`uso_whatsapp_mes_actual` no cambia).
- Teléfono: `3001234567`, `+57 300…` y `+56 9…` salen en E.164; uno inválido
  no se envía y queda `fallido`.
- La lista de profesionales sin teléfono válido.

Corrida, según la política de pruebas: mientras se desarrolla, `notificaciones`,
`agenda` y `clinicas`. Antes de `main`, la suite completa, porque toca
`clinicas` y `agenda` (núcleo).

## Fuera de este plan

- Push del navegador (descartado, D1).
- Envío por el número propio de la clínica.
- Indicativo internacional para teléfonos de pacientes.
- Reintentos y una pantalla con los avisos enviados o fallidos.
