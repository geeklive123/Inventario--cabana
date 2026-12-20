# Instalación propuesta de Cabana Print y controlador Star

**No existe instalador Cabana Print todavía.** Esta guía documenta el equipo comunicado por el propietario y un procedimiento alternativo para validación futura; no se ejecutaron comandos, no se cambió Windows ni se imprimió en esta fase.

## Equipo comunicado

Windows 11 x64, Star Micronics BSC10UD por USB, puerto detectado `USB007`. El asistente oficial falló; la instalación manual de `smjb10.inf` con `pnputil` fue aceptada y Windows registró `oem48.inf`. Aún falta verificar que una cola de Windows use efectivamente el controlador, que el puerto corresponda a esa impresora y que una página de prueba se imprima. El identificador `oem48.inf` y `USB007` pueden ser diferentes en otra computadora o tras cambios del sistema.

La [ficha Star BSC10](https://starmicronics.com.au/wp-content/uploads/2021/01/Star-BSC10-AUS.pdf) describe el modelo y emulación ESC/POS; es histórica y no garantiza que la versión de controlador disponible esté soportada en Windows 11. Verificar la versión y firma ofrecidas por Star para el modelo y sistema antes de instalar. El driver, la cola Windows y el puerto USB son componentes diferentes.

## Alternativa manual de controlador, si es necesaria

1. Obtener del sitio oficial de Star el paquete apropiado, conservando todos los archivos juntos; verificar procedencia, firma, arquitectura y compatibilidad. No sustituirlo por un INF de origen desconocido ni desactivar comprobación de firmas.
2. Conectar la impresora mediante USB y encenderla. En PowerShell **como administrador**, sustituir la ruta siguiente por la ubicación real del INF oficial, sin cambiar archivos originales:

```powershell
pnputil.exe /add-driver "C:\Ruta\al\paquete\smjb10.inf" /install
```

3. Según [Microsoft](https://learn.microsoft.com/en-us/windows-hardware/drivers/devtest/pnputil-command-syntax), `/add-driver` agrega al almacén y `/install` intenta aplicarlo a dispositivos compatibles; el resultado no obliga a Windows a seleccionar ese paquete si otro tiene mayor prioridad. Leer la salida y anotar el `oemN.inf` publicado, sin asumir `oem48.inf` en otro equipo.
4. En **Configuración > Bluetooth y dispositivos > Impresoras y escáneres**, verificar o agregar la cola usando el nombre exacto de modelo/controlador y puerto USB detectados en esa computadora. Si la cola ya existe, inspeccionarla antes de crear otra; no borrar ni reemplazar otras impresoras. Si Windows no muestra el controlador correcto, consultar la documentación Star o soporte antes de forzar cambios.
5. Inspeccionar de forma opcional, en PowerShell normal:

```powershell
Get-Printer | Select-Object Name, DriverName, PortName, PrinterStatus
Get-PrinterDriver | Select-Object Name, Manufacturer
Get-PrinterPort | Select-Object Name
pnputil.exe /enum-drivers
```

Son consultas de solo lectura, pero pueden mostrar nombres de otras impresoras y proveedores: no publicar su salida sin revisarla. Verificar el nombre exacto de la cola y su relación con USB. `pnputil /enum-drivers` informa paquetes, no prueba que estén asociados a la cola. La salida varía con Windows y el idioma.
6. Solo cuando se autoricen pruebas físicas, usar las propiedades de esa impresora para una página de prueba supervisada y registrar si realmente salió papel. Después probar el modo ESC/POS RAW, ancho, caracteres y corte con datos ficticios. Si el controlador fue aceptado pero no aparece la cola, o la página falla, no afirmar que la instalación está completa; revisar dispositivo y soporte Star. No desinstalar paquetes, borrar colas ni reiniciar el spooler sin autorización y evaluación del impacto en otras impresoras.

## Instalación futura de Cabana Print

Tras aprobación e implementación: instalar una versión verificada por equipo; crear identidad individual y asignarla administrativamente a una caja; definir URL HTTPS, nombre exacto de cola local, perfil de impresora y papel; provisionar credencial sin exponerla en terminal o repositorio; probar conectividad e impresión ficticia. Configurar inicio automático con servicio o tarea Windows y cuenta de privilegios mínimos, confirmando que puede acceder a la cola instalada. Registrar versión y procedimiento de actualización/revocación. Estos pasos son un objetivo de despliegue, no instrucciones ejecutables disponibles hoy.

No abrir puertos a Internet en las cajas ni desactivar la validación TLS. La impresión de venta es automática únicamente cuando la implementación esté aprobada y validada; el QR real permanece bloqueado.
