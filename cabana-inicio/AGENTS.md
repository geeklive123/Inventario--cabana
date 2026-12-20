# Instrucciones del proyecto
- Leer docs/01-reglas.md y docs/02-plan.md antes de implementar.
- Codex: backend, migración, datos y pruebas. Antigravity: interfaz y experiencia. Coordinar contratos antes de conectar pantallas.
- `backend/` es la fuente canónica de desarrollo; la interfaz React integrada está en `backend/resources/js/pos/`. Conservar `frontend/` como respaldo y coordinar antes de editar simultáneamente.
- Confirmar decisiones pendientes antes de tratarlas como hechos. No afirmar reutilización de la pizzería sin revisar el código.
- Operar únicamente sobre copias de prueba; no escribir en Google ni producción.
- Guardar SKU como texto, sin transformar, recortar ceros ni convertir a número; código de fábrica es referencia interna.
- Usar decimales exactos para dinero y transacciones para stock y ventas. Validar en servidor las reglas de precios y permisos.
- No guardar contraseñas, credenciales, claves bancarias ni archivos .env en el repositorio.
- Documentar cambios, pruebas y limitaciones. Evitar incorporar librerías o servicios que no estén disponibles sin señalarlo.
