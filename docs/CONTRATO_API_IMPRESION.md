# Cabana Print — contrato API propuesto

**Propuesta para revisión: ninguna de estas rutas existe todavía.** Identificadores, nombres, validaciones y códigos pueden cambiar antes de implementar. La API usará HTTPS, importes en centavos enteros y fechas ISO 8601 con zona explícita. El POS usa sesión Laravel, CSRF y permisos actuales; el agente usa credencial propia de estación. No enviar claves de agente a React ni aceptar bytes o comandos de impresora desde el POS.

## Flujo POS

La venta o apertura/cierre conserva su API existente. Como extensión futura, una respuesta comercial exitosa podría incluir:

```json
{"sale_id":123,"total_cents":2400,"print_job":{"id":"prj-ejemplo","status":"pending"}}
```

Si no hay estación vinculada, se propone mantener una incidencia visible `station_unassigned` y no dirigir la impresión a otra caja. La forma de respuesta exacta deberá acordarse con Antigravity. Una operación de caja/venta ya confirmada no se repite por un fallo de impresión. QR pendiente o en revisión no puede originar comprobante de venta; el backend solo autoriza un QR por venta definitiva verificada.

### Consultar impresión

`GET /api/print-jobs/{public_id}` — cajera responsable de la sesión o administrador autorizado en la sucursal; 200 propuesto:

```json
{"id":"prj-ejemplo","type":"sale_receipt","sale_id":123,"register_session_id":12,"register_id":2,"station_id":"st-ejemplo","status":"uncertain","issue_code":"ack_timeout","is_reprint":false,"created_at":"2026-12-20T16:00:00Z","updated_at":"2026-12-20T16:01:00Z"}
```

`spooled` significa únicamente aceptación comunicada por el spooler; no se presenta como papel confirmado. `uncertain` requiere revisión; no ofrecer reenvío automático como si fuera seguro. 401 sesión vencida, 403 permisos/asignación, 404 inexistente o no visible según política final.

### Reimpresión

`POST /api/print-jobs/{public_id}/reprints`, cabeceras CSRF e `Idempotency-Key` estable de la solicitud, JSON:

```json
{"reason":"El papel no salió; cola revisada"}
```

201 propuesto:

```json
{"id":"prj-copia","original_job_id":"prj-ejemplo","status":"pending","is_reprint":true}
```

Solo administrador asignado inicialmente; permiso final pendiente de decisión. Misma clave y cuerpo devuelven el mismo resultado; clave reutilizada con otro cuerpo, 409. El documento debe llevar `REIMPRESIÓN`; auditar usuario, motivo, fecha, documento, destino y resultado. No aceptar importes o contenido editado por cliente. 422 para motivo inválido, 409 para conflicto o falta de asignación; 429 si se limita. No vuelve a crear venta ni cierre.

### Incidencias

`GET /api/admin/branches/{branch}/print-incidents` lista paginada de `uncertain` y fallas de esa sucursal. `POST /api/admin/print-jobs/{id}/resolve` recibe `{"reason":"Revisión física realizada","resolution":"no_copy_needed"}` o una resolución definida en el contrato final. La resolución es auditada y no confirma que haya papel sin observación humana; la copia se solicita de modo explícito. Autorización, vínculo a sucursal y catálogo de resoluciones deben implementarse y probarse antes de habilitar.

## Agente por estación

Cada solicitud usa HTTPS con verificación de certificado y `Authorization: Bearer <credencial-de-estación>`; la credencial se provisiona por canal administrativo, se muestra una sola vez y nunca se registra. La estación está vinculada en el servidor a caja y sucursal. No confiar en un `station_id` o `register_id` suministrado por cliente como autorización.

* `POST /api/print-agent/jobs/claim` con `{}`: transacción corta y reclamo de un único trabajo elegible para esa estación; 204 si no hay trabajo. Propuesta 200:

```json
{"job":{"id":"prj-ejemplo","type":"sale_receipt","claim_id":"claim-ejemplo","lease_expires_at":"2026-12-20T16:02:00Z","document_version":1,"content":{"lines":["COMPROBANTE DE VENTA","Venta 123","Total Bs 24,00"]},"printer_profile":"star-bsc10ud-80"}}
```

El contenido ilustrativo se genera desde datos históricos autorizados, con tamaño máximo y codificación definidos; acordar si el render final ocurre en servidor o agente. El agente nunca usa un nombre de impresora elegido por la solicitud del POS. `claim_id` es sensible y de un solo uso; no incluirlo en logs.
* `POST /api/print-agent/jobs/{id}/dispatching` con `{"claim_id":"claim-ejemplo"}`: registra que se iniciará la entrega; el agente persiste su journal local antes de enviar. 200 propuesto `{"id":"prj-ejemplo","status":"dispatching"}`. Si la respuesta se pierde, recuperar el estado antes de actuar; una confirmación tardía o reclamo vencido no autoriza envío.
* `POST /api/print-agent/jobs/{id}/result` con `{"claim_id":"claim-ejemplo","result":"spooled"}` o `{"claim_id":"claim-ejemplo","result":"failed_before_send","error_code":"printer_missing"}`. 200 propuesto `{"id":"prj-ejemplo","status":"spooled"}`. Repetición idéntica del mismo resultado debe ser idempotente; resultado incompatible o reclamo ajeno/vencido: 409. Si no se puede probar no envío, informar `uncertain`, nunca `failed_before_send`.
* `GET /api/print-agent/jobs/{id}` recupera solo un trabajo asignado a la estación autenticada; permite reconciliar respuesta perdida sin reclamar/imprimir otra vez. El protocolo debe definir cómo autenticar reconocimiento tardío sin aceptar un reclamo reemplazado.

Credencial inválida/revocada: 401; estación sin acceso: 403; datos inválidos: 422; límites: 429 con `Retry-After` cuando proceda; indisponibilidad: 503. Una respuesta perdida después de entregar al spooler se trata como resultado incierto, no implica reimpresión. Las respuestas de error no deben revelar secretos ni datos de otras cajas. Toda concurrencia y aislamiento requiere pruebas en InnoDB dedicado.
