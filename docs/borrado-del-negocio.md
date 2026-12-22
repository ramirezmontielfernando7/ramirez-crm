# Eliminación solicitada por el propietario

En Ajustes → Datos del negocio, el propietario puede descargar los CSV antes de eliminar el negocio de forma irreversible. El ZIP no contiene adjuntos. Las cuentas que pertenecen también a otra organización se conservan. Las copias de respaldo y los proveedores externos quedan fuera. El plazo de conservación de las copias depende de la política de cada instalación.

El contrato de `POST /api/data-erase` requiere sesión, permiso `data.erase`, `confirm` con la frase indicada y `password` con la contraseña actual de la propia cuenta. Una cuenta sin contraseña local no puede completar esta operación. La autenticación se repite en cada solicitud. La política de cinco intentos por hora y organización permanece vigente. Actualizar el cliente y el servidor juntos. Los clientes anteriores sin contraseña reciben 422.

## Confirmación y recuperación

La transacción en PostgreSQL incluye la eliminación de los datos del negocio y el evento de bitácora `organization.self_erase_cleanup_requested`. Si falla la transacción se revierten ambos. El evento contiene el identificador y nombre del negocio, IP si está disponible, fecha y conteos. La bitácora anterior no se purga. No eliminar manualmente las solicitudes pendientes de esa bitácora.

La limpieza abarca los directorios del negocio en `MEDIA_DIR` y su subdirectorio `team-chat`. Tras confirmarla, el servidor añade `organization.self_erase_cleanup_completed` con el mismo identificador de negocio. El identificador de la confirmación se obtiene anteponiendo `cleanup_` al de la solicitud.

- HTTP 200 confirma ambas etapas.
- HTTP 202 y `cleanupPending: true` indican que el negocio ya se eliminó. El servidor reintenta la limpieza al iniciar y cada cinco minutos. No volver a solicitar el borrado.
- Si se pierde la conexión, consultar la bitácora de plataforma antes de repetir la operación.

El operador debe comprobar que todas las instancias accedan al mismo volumen persistente y que esté montado en la ruta de archivos correcta. Una ruta vacía por un volumen ausente puede ser indistinguible de una carpeta ya eliminada. Ante una solicitud sin confirmación, revisar almacenamiento, permisos y registro de errores. Tras restaurar el acceso al volumen, comprobar la confirmación en la bitácora. Los eventos históricos `organization.self_erased` no se reejecutan. El script de purga administrativa tiene otro flujo.
