> **Actualización de configuración:** las credenciales de Cabana se administran desde el panel cifrado, no mediante `.env`. Las instrucciones de variables bancarias de las fases anteriores son históricas y no describen el flujo nuevo. `APP_KEY` permanece como secreto del servidor y debe respaldarse de forma segura.
# Configuración bancaria QR — Fase 3.4

La integración está **deshabilitada fuera de `APP_ENV=testing`**, incluso si se habilita una variable. En pruebas se exige `Http::fake`; el adaptador activa `Http::preventStrayRequests()` para impedir llamadas no simuladas. No se ha contactado al banco ni se han usado credenciales reales. La Fase 3.5 finaliza ventas solo en pruebas cuando se inyecta un verificador ficticio; la correlación y finalización reales continúan bloqueadas. Antes de cualquier homologación o llamada real se requiere aprobación expresa, revisión del bloqueo de fase y configuración separada.

## Variables previstas

Configurar exclusivamente en el entorno privado de Laravel o su gestor de secretos; no introducir valores en frontend, Git, capturas ni mensajes. `.env.example` contiene solo nombres y valores vacíos o desactivados.

| Nombre | Función |
| --- | --- |
| `BANECO_ENABLED` | Habilita la ruta de prueba simulada; no anula el bloqueo fuera de testing. |
| `BANECO_BASE_URL` | Dirección HTTPS proporcionada por el banco para el ambiente autorizado. |
| `BANECO_USERNAME`, `BANECO_PASSWORD` | Identidad de API del comercio Cabana. |
| `BANECO_AES_KEY` | Parámetro de autenticación proporcionado por el proveedor. |
| `BANECO_ACCOUNT_CREDIT` | Cuenta de abono del comercio. |
| `BANECO_BRANCH_CODE` | Código bancario de sucursal, solo si el banco lo requiere. |

Laravel guarda temporalmente el token en caché cifrada y limita su duración; ante 401 en una consulta de estado renueva una vez. En una emisión respondida con 401 o timeout no reenvía el QR: el resultado se marca incierto. Los tiempos de conexión (5 s), respuesta (12 s), sondeo por intento (6 s) y plazo observado (un día comercial) son provisionales en `config/baneco.php`, no garantías del banco. La referencia numérica de 16 dígitos sigue el patrón observado en el POS interno de Masa Maná; verificarla con el proveedor. Un intento antiguo `prepared` con formato distinto queda bloqueado para revisión, sin cambiar su referencia.

El protocolo estudiado envía datos de autenticación al endpoint de preparación del banco como parámetros de consulta. En cualquier habilitación futura deben revisarse los registros y la instrumentación HTTP de la aplicación, proxy y proveedor para que no conserven esas URL o datos sensibles; consultar con el banco si ofrece una alternativa. Los errores del adaptador actual se reducen a códigos sin incluir la solicitud ni su contenido.

## Reutilización y diferencias

`BancoEconomicoAdapter` implementa `QrBankAdapter`, basado en los servicios de autenticación, emisión y consulta del POS interno documentados en [DISENO_TECNICO_QR.md](DISENO_TECNICO_QR.md). `QrBankOperations` conserva el intento antes de emitir, llama al proveedor fuera de transacciones y conserva el resultado o la incertidumbre. No se copia configuración ni credenciales de Masa Maná; su modelo de pedidos, pagos mixtos y checkout público no se incorporan. La comunicación real y el proveedor de producción no están habilitados.

El POS de referencia envía una referencia comercial en la generación, pero la consulta revisada no devuelve una relación contractual demostrada entre ella y el identificador de abono. Cabana valida ID QR, importe y moneda; por defecto, si el banco simulado indica pagado, lo conserva como **confirmado, referencia no verificada, en revisión**. Si los datos no coinciden, conserva una observación mínima y pide revisión. Solo las pruebas inyectan un verificador ficticio para ejercitar la venta; ningún verificador real está habilitado.

Si la base de datos falla después de recibir una respuesta y antes de guardar la evidencia, no se puede garantizar su persistencia: quedan el intento y la referencia preparados anteriormente, y es necesario volver a consultar o conciliar con el banco. Una interrupción después de reclamar emisión pero antes de registrar su resultado queda incierta; no se reenvía automáticamente. La recuperación por referencia sin ID QR depende de capacidades aún no confirmadas del proveedor.

## Antes de futuras pruebas reales

1. Confirmar con el banco documentación contractual, credenciales y ambiente de homologación propios de Cabana, formato y longitud de referencia, consulta cuando no se recibió ID QR, unicidad y correlación del abono, importe/moneda, vigencia, cancelación y pagos tardíos.
2. Acordar límites de sondeo globales para seis cajas, política de renovación de tokens, direcciones permitidas, certificados y procedimiento de conciliación/devolución. Confirmar capacidades de hosting y sus límites; no depender solo de tareas programadas.
3. Validar en un servidor de pruebas dedicado las restricciones y carreras de base de datos, recuperación, auditoría y la futura finalización idempotente de venta. Desarrollar y revisar esa fase por separado.
4. Obtener aprobación expresa antes de modificar el bloqueo de red y ejecutar pruebas de homologación. Definir monto autorizado, monitoreo, conciliación y restauración; no usar bases ni credenciales de otros proyectos. No ejecutar pruebas reales con el código de esta fase habilitado solo mediante variables.

## Configurar las credenciales propias sin habilitar el banco

El repositorio es público: no enviar credenciales por chat, Git, terminal compartida ni frontend. En el equipo autorizado, usar un archivo `backend/.env` existente y excluido de Git o el gestor de secretos del despliegue. No sobrescribir un `.env` existente ni utilizar el de otro proyecto. En PowerShell, desde la raíz del worktree, comprobar exclusión con `git check-ignore backend/.env`; abrir el archivo privadamente con `notepad backend/.env`. Si no existe, crear primero una copia local de `backend/.env.example` sin sobrescribir ningún archivo existente.

Dentro del archivo, completar cada variable con el valor propio entregado por el banco; los marcadores siguientes son explicativos, no credenciales:

```dotenv
BANECO_ENABLED=false
QR_POS_ENABLED=false
BANECO_BASE_URL="<URL HTTPS del ambiente autorizado>"
BANECO_USERNAME="<usuario API de Cabana>"
BANECO_PASSWORD="<contraseña API de Cabana>"
BANECO_AES_KEY="<parámetro de autenticación entregado por el banco>"
BANECO_ACCOUNT_CREDIT="<cuenta de abono de Cabana>"
BANECO_BRANCH_CODE="<código bancario si aplica; de lo contrario vacío>"
```

Conservar comillas y caracteres especiales según el formato dotenv; no imprimir el archivo o las variables ni subirlos. Verificar seguridad de acceso al archivo, exclusión por Git y que no exista configuración de Laravel en caché antes de operar. No ejecutar `config:cache` ni copiar secretos en capturas. El ambiente de prueba bancario y la URL deben ser los acordados con el banco, no una suposición.

**Estos valores no habilitan un cobro real.** `BANECO_ENABLED=false` y `QR_POS_ENABLED=false` permanecen desactivados; incluso si se cambian, el código bloquea la red y la finalización fuera de `testing`, y en testing rechaza HTTP no simulado. La activación futura requiere aprobación expresa, revisión del código de bloqueo, confirmación contractual de referencia/importe/moneda y un plan de homologación. El endpoint de autenticación heredado usa parámetros de URL: antes de cualquier conexión revisar que logs, proxy e instrumentación no registren secretos, y acordar con el banco una alternativa si está disponible.

Si `backend/.env` aún no existe, desde `C:\Dev\Mundo-Juguete-integracion` se puede crear la plantilla sin sobrescribir una existente:

```powershell
if (-not (Test-Path -LiteralPath 'backend/.env')) {
    Copy-Item -LiteralPath 'backend/.env.example' -Destination 'backend/.env'
}
git check-ignore backend/.env
notepad backend/.env
```

Guardar los valores privadamente en el editor, sin pegarlos en el chat ni imprimirlos con `Get-Content`. Mantener ambas banderas en `false` y cerrar el editor; la configuración no implica prueba ni activación bancaria.

## Fase 3.8 — requisitos de homologación aún pendientes

El adaptador contiene primitivas simuladas de cancelación y lectura de pagos por fecha; no hay operación administrativa conectada ni conciliación automática y no son una autorización para utilizarlas con la red real. El bloqueo del token y el bloqueo de consulta necesitan una caché compartida que implemente locks atómicos en todos los procesos y validación de tiempos de espera del proveedor.

Antes de solicitar autorización para una operación controlada: obtener del banco por escrito ambiente y credenciales de homologación propias; semántica de unicidad de qrId y su asociación inequívoca al pago consultado, referencia comercial y transactionId; campos, moneda y precisión; estados, límites de sondeo para seis cajas, plazos, cancelación simultánea y pagos tardíos; y procedimiento de conciliación por fecha y resolución de pagos. Si no existe garantía suficiente, conservar la revisión administrativa sin venta. Verificar también no registro de parámetros sensibles en proxy, observabilidad y errores; acceso privado a secretos; separación de ambientes; pruebas integrales de concurrencia en InnoDB aislado; y reconciliación sin duplicados. Preparar importe autorizado, operador, supervisión y reversión con el banco. Ninguno de estos pasos implica eliminar bloqueos ni enviar solicitudes reales sin nueva autorización.
## Contrato oficial revisado — avance 3.9

QR Connect v1.4.0, secciones 7.2 y 7.4 y anexo 1: qrId vincula el QR generado con PaymentQR; transactionId comercial y número de transacción bancario tienen funciones distintas. El verificador utiliza qrId, total y moneda exactos e identificador de pago; la base mantiene unicidad del identificador bancario. La respuesta debe ser exitosa, pagada y tener una única entrada PaymentQR compatible. No se requiere un campo commercialReference de respuesta. branchCode opcional admite máximo cinco caracteres (7.2). Se conserva singleUse=true y modifyAmount=false. Sección 3: AES de 256 bits; la sección 5 describe el servicio bancario de cifrado. El modo y demás parámetros no se deducen.

Antes de una futura certificación: completar cancelación segura según 7.3 y conciliación manual según 7.6, probar carrera pago-cancelación y recuperar incertidumbres, ensayar navegador-Laravel con proveedor simulado, verificar límites y concurrencia con motor dedicado, y revisar registros y proxies para que no almacenen parámetros sensibles. Acordar credenciales y ambiente de certificación propios, monto, responsable y conciliación con el banco. Mantener BANECO_ENABLED y QR_POS_ENABLED desactivados para uso real; las barreras de código exigen testing y HTTP simulado. La autorización para certificación no está concedida.
## Diagnóstico local con credenciales propias de producción

Las credenciales facilitadas para Cabana son de producción; no deben usarse en certificación. Mantener `BANECO_ENABLED=false` y `QR_POS_ENABLED=false`. En PowerShell, desde `C:\Dev\Mundo-Juguete-integracion\backend`, comprobar que `.env` se excluye con `git check-ignore .env`, abrirlo con `notepad .env` y completar privadamente `BANECO_BASE_URL` con la URL HTTPS de producción autorizada y las variables `BANECO_USERNAME`, `BANECO_PASSWORD`, `BANECO_AES_KEY`, `BANECO_ACCOUNT_CREDIT` y, si corresponde, `BANECO_BRANCH_CODE`. No imprimir ni enviar esos valores; no sobrescribir otro entorno. Si la configuración de Laravel está en caché, el diagnóstico puede reflejar valores anteriores y debe revisarse de manera segura.

Ejecutar `php artisan baneco:diagnostico`: solo comprueba localmente la URL exacta, presencia de variables y longitud del código de sucursal; no verifica credenciales. `php artisan baneco:diagnostico --autenticar` rechaza la llamada y no toca la red. Todavía no existe un comando habilitado para autenticar contra producción. Antes de implementarlo o ejecutarlo: autorización expresa para ese paso, revisión de logs y proxies porque el cifrado bancario usa parámetros sensibles en URL, control de acceso, aprobación de la configuración y acuerdo con el banco. Para un eventual cobro de Bs 1 también se requiere una autorización separada, límites confirmados, conciliación y resolución de errores; no está preparado como operación ejecutable. Certificación requiere credenciales y condiciones específicas proporcionadas por el banco.
## Configuración mediante el panel

Masa Maná usa un campo Eloquent `encrypted:array`, valores no visibles y actualización parcial; Cabana aplica el mismo principio en `bank_settings.credentials`. El panel está en **Configuración · Pagos QR**. Solo un administrador con `can_manage_bank_settings` puede acceder; cada guardado y solicitud de prueba exige su contraseña. El permiso se concede por consola de confianza con `php artisan baneco:autorizar-administrador correo-del-administrador`, que solicita la contraseña sin mostrarla y audita la concesión. Ejecutar únicamente cuando la migración esté aplicada a la base correcta; no se ha concedido ningún permiso real. Tras concederlo, volver a iniciar sesión para actualizar la navegación.

La migración aditiva `2026_12_21_000012_create_bank_settings` crea la configuración y auditoría y agrega el permiso; se ha ejecutado solo en SQLite en memoria. Antes de usar una base persistente debe comprobarse explícitamente la conexión y respaldarse conforme al entorno. No usar la MariaDB original ni apuntar comandos a bases reales. No se ha aplicado esta migración fuera de las pruebas.

El servidor valida la URL exacta contra el ambiente, requiere HTTPS fuera de local/testing, conserva credenciales con campos vacíos, exige datos completos al cambiar de ambiente, cifra con APP_KEY, registra únicamente actor y acción e invalida tokens anteriores tras guardar. El adaptador consume esta configuración únicamente bajo el bloqueo existente de testing y HTTP simulado. No editar `.env` para introducir credenciales bancarias. No registrar cuerpos de solicitudes, URL de cifrado con parámetros o datos sensibles en servidores, proxy, observabilidad o capturas. La rotación o pérdida de APP_KEY requiere un procedimiento seguro de respaldo y recuperación; no regenerarla para una base existente.

El botón **Probar conexión bancaria** está visible pero responde 503 sin red: no se comprueban credenciales ni se registra validación. La habilitación también permanece bloqueada y separada. Antes de conectar: revisión de seguridad y configuración de infraestructura, pruebas de concurrencia y navegador a Laravel con banco simulado, garantías operativas y autorización expresa para el ambiente exacto. Las credenciales disponibles son de producción; no usarlas como certificación. No se ejecutaron cobros reales.
## Preparación posterior a la configuración del propietario

La configuración introducida está en la SQLite temporal local; se verificó su descifrado sin exponer valores, pero no la validez de las credenciales. El simulador ahora usa una SQLite, clave y cookie independientes, creada sin copiar configuración y sin permitir guardar credenciales desde su panel. El servidor de prueba anterior fue detenido.

El botón preparado exige contraseña administrativa y confirmación; en pruebas ficticias actualiza resultado y fecha. Una futura vía real está desactivada por defecto y además exige entorno de producción sin debug, base MySQL y caché de bloqueos compartidos. No activar la barrera ni realizar solicitudes sin autorización explícita y revisión. La llamada real preparada solo cifra la contraseña en el servicio del proveedor y solicita token; no crea QR, no cobra, no devuelve ni almacena el token. El proveedor heredado recibe secretos en parámetros URL: se debe revisar exhaustivamente egress, proxies y registro externo; desactivar eventos HTTP de Laravel no garantiza que terceros no registren la URL.

La base local y su APP_KEY tienen ahora ACL restringidas según autorización, con copia local de ACL anterior. El directorio padre conserva permisos amplios y existen cuentas demo con permiso bancario; la configuración de producción no debe usarse desde esa base ni con esas cuentas. Preparar un entorno privado separado, cuentas administrativas reales con permisos revisados y un procedimiento de claves y respaldo antes de solicitar autorización de autenticación. No cambiar ni regenerar APP_KEY de una base con datos cifrados.