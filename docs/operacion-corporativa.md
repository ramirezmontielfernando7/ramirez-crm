# Controles de operación de Dashfort

## Publicación

En un push a main que construya imagen, la etapa de publicación comprueba CI y Seguridad para el mismo SHA, evento y rama. Si faltan resultados espera hasta veinte minutos. Ante fallo, cancelación, tiempo agotado o una versión más reciente se detiene antes de etiquetar. La verificación de Trivy y la comparación de la imagen con GHCR se mantienen. Los despliegues directos desde el repositorio, las etiquetas de versión y las reglas de protección de rama son controles distintos. Revisar en GitHub y Coolify qué origen consume cada servicio. La rama de producción debe consumir la imagen revisada por digest si se necesita garantizar la identidad del artefacto.

Para diagnosticar un bloqueo, consultar la ejecución por SHA y corregir el primer trabajo fallido. No publicar manualmente una imagen sin revisar. Si la versión anterior sigue sana, mantenerla hasta recuperar la validación. Si la nueva ya recibió tráfico, conservar la evidencia de errores y comprobar compatibilidad del esquema antes de volver al digest anterior.

## Disponibilidad y respuesta

La variable de repositorio HEALTH_ORIGIN habilita la sonda para un origen HTTPS autorizado sin ruta, usuario ni parámetros. Dejarla sin definir para desactivarla. El flujo de GitHub Actions se programa cada quince minutos y se puede ejecutar manualmente en main. Los horarios de Actions pueden retrasarse. La ejecución consume minutos del repositorio. Antes de activar, acordar destinatarios de las notificaciones de fallos de Actions, coste y una prueba de recepción en un entorno de ensayo.

El comando equivalente es `HEALTH_ORIGIN=https://crm.example node scripts/vigilar-salud.mjs`. Para comprobar una versión concreta se puede establecer EXPECTED_COMMIT en el proceso o HEALTH_EXPECTED_COMMIT como variable del repositorio. El contrato público solo acredita los primeros siete caracteres. Actualizar o retirar esa referencia al cambiar de versión. Sin referencia se exige igualmente una versión verificada.

Se hacen hasta tres lecturas de /api/health?ready=1 con ocho segundos por intento, cinco segundos entre intentos y sin seguir redirecciones. Un fallo sostenido deja el trabajo en rojo. No se inicia sesión ni se registra la respuesta. Si falla, comparar desde otra red, revisar proxy y TLS, comprobar disponibilidad de ambos pools y revisar el rol y las políticas aplicables. Mantener el tráfico fuera de una instancia sin aislamiento confirmado. Confirmar recuperación con una nueva ejecución y revisar cola de eventos, tiempos de respuesta y la recepción de mensajes en una cuenta de ensayo. Esta sonda no prueba los proveedores ni el procesamiento de colas.

## Restauración y privacidad

El trabajo de respaldos comprueba sumas, restaura PostgreSQL 18, verifica el rechazo de una llave equivocada y extrae adjuntos sintéticos de dos organizaciones a una carpeta vacía para cotejarlos byte a byte. Para el simulacro externo seguir [respaldos](respaldos.md). Registrar fecha del último dato recuperable, inicio y fin de la recuperación, intervalo de datos perdido y tiempo hasta volver a operar. Medir ambos frente a los objetivos acordados. No conectar los procesos recuperados a proveedores activos durante la prueba.

| Datos | Comportamiento verificable | Control al operar |
|---|---|---|
| Negocio y adjuntos | La baja registra una tarea de limpieza. Una respuesta 202 indica trabajo pendiente. | Comprobar la limpieza en todos los volúmenes y revisar [borrado](borrado-del-negocio.md). El ZIP de exportación excluye adjuntos. |
| Importaciones | src/server/contacts-io/jobs.ts calcula vencimientos a 24 horas. | Comprobar la purga tras vencer. Los contactos importados tienen un ciclo de vida distinto. |
| Dispositivos móviles | src/server/mobile-push/devices.ts define 60 días para actividad. | Distinguir caducidad de entrega, revocación y eliminación física. |
| Respaldos, registros y terceros | La baja local no elimina todas las copias externas. | Documentar responsables, períodos, excepciones y tratamiento al restaurar. Verificar solicitudes de baja posteriores al respaldo antes de reabrir el acceso. |

No pegar secretos ni registros de clientes en incidencias. Anotar hora UTC, versión, operación, estado y una referencia interna con acceso restringido. La base legal, plazos contractuales, residencia y políticas de recuperación de segundo factor requieren una decisión del responsable.
