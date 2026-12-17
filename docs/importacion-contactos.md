# Contactos · importación en segundo plano

La pantalla de importación sigue usando CSV de hasta 5 MB y 20,000 filas. La vista previa, la declaración de consentimiento, el tratamiento de bajas y la opción de agregar contactos nuevos al Pipeline no cambian. Al elegir **otro** archivo hay que confirmar de nuevo el consentimiento.

1. Mantén abierto el cuadro hasta que el servidor confirme que recibió el archivo. La barra superior aparece en todas las secciones del CRM y se puede minimizar. A partir de ese momento se puede cerrar la pestaña.
2. Se muestran filas procesadas y, si aplica, fichas de Pipeline procesadas. El porcentaje mide **trabajo total**, no tiempo; primero reserva un paso por cada posible prospecto y al terminar Contactos solo cuenta los nuevos. El 100 % exige confirmación de la transacción. Las filas inválidas se omiten y no inflan el porcentaje.
3. **Ver resumen** muestra resultados y permite descargar incidencias. El aviso corresponde a la última carga de quien la inició; descarga los detalles antes de descartarlo o iniciar la siguiente. Al finalizar se actualizan Contactos y Ventas si están visibles.
4. No se envían mensajes ni se inicia ninguna campaña. Tras un error definitivo no quedan altas, etiquetas ni cambios de consentimiento parciales del intento.

## Contrato y operación

- `POST /api/contacts/import` sin `background=true` mantiene la respuesta inmediata anterior. Con `background=true` y un `requestId` aleatorio reutilizado al reintentar, responde 202 con `job`. Otra solicitud distinta del mismo usuario y organización mientras hay una activa devuelve 409. La clave se conserva solo durante la vida del trabajo.
- `GET /api/contacts/import` devuelve únicamente ID, estado y contadores. `GET /api/contacts/import?result=<id>` devuelve el detalle del trabajo terminado. Ambos requieren `contacts.import`, filtran sesión y organización y no se almacenan en caché.
- PostgreSQL y el proceso Node existente bastan: no se necesita otra cola ni pestaña abierta. Se despierta al recibir, al arrancar y cada 10 s. Si un proceso cae, el siguiente puede retomar el intento cuando venza su reserva de 120 s. Se vuelve a ejecutar desde el principio en una transacción aislada, hasta tres intentos. Un intento que perdió su reserva no puede confirmar datos.
- Contactos, etiquetas, consentimiento, Pipeline, reparto y resultado se confirman juntos. El avance por lotes usa otra conexión de la misma organización; con `DB_POOL_MAX=1` solo se ve el estado inicial/final. Para avance intermedio usa al menos dos conexiones.
- La tabla temporal tiene RLS forzada. El servicio de sistema solo descubre identificadores. La carga se cifra con el servicio AES-GCM de la aplicación. Al terminar se sustituye por el resumen cifrado; al fallar definitivamente se descarta. El acceso al detalle vence a las 24 h y el servicio elimina lo vencido. No se eliminan los contactos confirmados ni la bitácora normal del CRM.

## Verificación y reversión

Aplicar la migración 0092 tras validar que el índice y la fecha del journal sigan posteriores a las demás migraciones. Antes de fusionar, revisar el orden si otra rama también incorpora migraciones. Ejecutar `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` y `pnpm test:db` contra una base desechable con roles separados. El arnés `pnpm test:e2e:campanas` incluye el contrato de alta en cola, reenvío, sondeo y resultado; usar solo con los mocks locales.

Prueba de navegador: importar una lista sintética con duplicados y filas inválidas, marcar Pipeline, ir a Bandeja, minimizar, recargar, cerrar la pestaña y volver a abrir. Cotejar resumen, descarga y conteos de fichas sin mensajes generados.

Reversión: dejar terminar las cargas y detener los trabajadores antes de volver a la versión anterior. La tabla es aditiva y puede conservarse. Si hace falta retirarla, `scripts/sql/0092-reversa.sql` requiere el rol de migraciones con visibilidad de todas las organizaciones; rechaza trabajos aún activos y elimina solo esta cola y sus resúmenes, no los contactos ya importados.
