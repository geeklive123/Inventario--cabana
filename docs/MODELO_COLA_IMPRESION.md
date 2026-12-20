# Cabana Print — modelo propuesto de cola

**No implementado:** los nombres son propuestos y ninguna tabla se crea en Fase 4.2. Las tablas existentes relevantes son `branches`, `registers`, `register_sessions`, `users`, `sales`, `sale_lines` y `qr_payment_attempts`; los datos de impresión de Masa Maná son independientes.

```mermaid
erDiagram
  branches ||--o{ registers : contiene
  registers ||--o{ register_sessions : tiene
  users ||--o{ register_sessions : responsable
  register_sessions ||--o{ sales : registra
  registers ||--o{ print_stations : asignacion_propuesta
  print_stations o|--o{ print_jobs : destino_propuesto
  register_sessions ||--o{ print_jobs : apertura_cierre_venta
  sales o|--o{ print_jobs : comprobante_venta
  print_jobs ||--o{ print_events : auditoria
```

## Entidades propuestas

| Entidad | Campos esenciales | Restricciones propuestas |
| --- | --- | --- |
| `print_stations` | ID público, sucursal, caja asignada, estado, versión/agente, último contacto, perfil de impresora | Asignación autorizada y auditada; identificación única; historial de cambios; limitar una asignación activa por caja según política pendiente. Secreto individual almacenado como verificador seguro, revocable y rotado. |
| `print_jobs` | ID público, `branch_id`, `register_id`, `register_session_id`, `station_id` nullable hasta asignación, `sale_id` nullable, tipo, `original_key` nullable, estado, instantánea/versionado, intentos, actor, timestamps y versión de reclamo | FK coherentes; clave original única por tipo y entidad; tipo venta exige venta de esa sesión, apertura/cierre exigen la sesión correspondiente. Un trabajo enviable tiene un único destino; sin destino queda visible y no se reclama. Reimpresión enlaza el original. |
| `print_events` | ID, trabajo, actor o estación, transición, motivo acotado, fecha y correlación | Historial append-only a nivel de aplicación; proteger también SQL directo con política y permisos de base. No registrar secretos, respuestas bancarias ni contenido innecesario. |

Una clave lógica única explícita, p. ej. `sale:<id>:original`, `session:<id>:open:original` o `session:<id>:close:original`, evita duplicados incluso con múltiples solicitudes. La base impone unicidad e idempotencia, no solo una comprobación previa. Cada reimpresión lleva un ID propio y clave de solicitud estable por usuario: misma solicitud devuelve mismo trabajo; otra solicitud autorizada crea una copia auditada. No tratar valores `NULL` en índices únicos como unicidad universal: comprobar reglas reales SQLite e InnoDB. Definir límites de retención y disponibilidad de snapshots con el negocio.

## Estados y transiciones propuestas

| Estado | Significado | Transición permitida |
| --- | --- | --- |
| `pending` | Trabajo persistido, no reclamado. | `claimed` por estación autorizada. |
| `claimed` | Reclamo temporal exclusivo sin prueba de envío. | `dispatching` antes de enviar; si vence o se pierde el agente, `uncertain` salvo prueba durable verificable de que no se inició. |
| `dispatching` | Emisión pudo iniciarse. | `spooled`, `failed_before_send` solo con evidencia inequívoca de no envío, o `uncertain`. |
| `spooled` | Agente informa aceptación del spooler. | Estado terminal de entrega, **no** acredita papel. Reimpresión genera otro trabajo. |
| `failed_before_send` | El agente puede demostrar que no envió bytes. | Reintento del mismo trabajo autorizado bajo política, con evento. |
| `uncertain` | No se sabe si llegó al spooler o salió papel. | Resolución auditada; si se requiere copia, crear reimpresión explícita y marcada. |
| `resolved` | Incidencia cerrada por responsable con motivo. | Terminal, no modifica venta/cierre. |

Reclamar con transacción corta y bloqueo de fila, verificar estación habilitada y asignación, emitir identificador de reclamo de un solo uso y caducidad; no permitir terminar con reclamo viejo o de otra estación. Un reclamo vencido no prueba que la impresora no imprimió. El agente debe persistir `dispatching` antes del spooler y conservar journal local protegido; su falta o corrupción nunca autoriza asumir que no se envió. Al reiniciar, consultar estado del mismo trabajo y comunicar ambigüedad. Evitar carreras entre revocación, reclamo y envío mediante un protocolo de autorización y reconocimiento; un trabajo ya en manos del spooler no puede retirarse con garantía.

## Operaciones comerciales

En la transacción de venta/registro de apertura o cierre, insertar como máximo un original lógico junto con el evento comercial. La entrega es asíncrona. Una indisponibilidad de impresora o agente no anula una operación confirmada. Un fallo de transacción de base impide afirmar que la operación quedó confirmada; el cliente recupera con la idempotencia ya existente. Si se decide una reconciliación posterior por falta de estación, preservar trabajos sin destino en estado visible, sin escoger silenciosamente otra caja; definir destino antes del envío.

Para QR, la fuente es `sales` con `payment_method=qr` y relación válida a intento verificado y finalizado; no generar comprobantes de venta a partir de `qr_payment_attempts` pendientes/revisión. Actualmente la finalización QR solo funciona en pruebas y continúa bloqueada fuera de ellas. El documento impreso no representa confirmación bancaria.
