# Operación de colas y eventos en vivo

## Webhooks

En Plataforma → Webhooks sin ruta, la sección de procesamiento muestra las notificaciones pendientes, su mayor antigüedad y las fallidas por orden de recepción, en páginas de 50. Solo se admiten diagnósticos predeterminados. El contenido sigue cifrado. Si se agotan diez intentos, revisar el registro de error y la alerta de esta sección. Verificar primero que el efecto no ocurrió, corregir la causa y comprobar que la fuente aún corresponde a la misma organización.

El administrador de plataforma puede solicitar una reposición con su contraseña si el último fallo ocurrió antes de ejecutar el consumidor. Solo se acepta una solicitud por evento fallido elegible. La reposición y el registro en bitácora se confirman en la misma transacción. El mensaje de aceptación indica que se encoló. Si el intento adicional falla, revisar el proveedor y el registro de negocio antes de actuar. Los errores con efectos inciertos, incluida conciliación de Stripe, no habilitan este control. El límite de siete días se cuenta desde la recepción original. La purga de fallidos registra el volumen eliminado.

El trabajador renueva cada 200 segundos el apartado de diez minutos. Cada renovación, cierre o reprogramación comprueba ID, estado e intento. Una caída durante una llamada externa aún puede producir otra entrega. Mantener la deduplicación por identificador del proveedor y contrastar sus registros. La prueba de dos consumidores en webhook-inbox.test.ts verifica entrega local de un único mensaje y rechazo de la finalización atrasada, tanto al terminar bien como al fallar.

## Importación

El sondeo asigna el primer turno de cada organización antes de repetir la misma. Se permiten hasta dos organizaciones simultáneas por proceso con el pool predeterminado, o una si DB_POOL_MAX es inferior a cinco. La combinación de progreso y transacción puede requerir dos conexiones por turno. La reserva por intento en PostgreSQL protege cada trabajo en todas las instancias. El límite de turnos por organización es local al proceso. Hay que dimensionar el pool para el conjunto de réplicas. Un fallo revierte la transacción del negocio. El progreso puede ser visible durante el procesamiento. El identificador de turno y su duración se registran sin el CSV.

## SSE

El envío inmediato usa un bus local. Para instalaciones con varios procesos, establecer SSE_RECONCILE=true en las réplicas y comprobar el presupuesto de peticiones. En cada revalidación satisfactoria, aproximadamente cada minuto, el servidor emite una señal sin contenido. Los consumidores web con recuperación de conexión vuelven a leer sus datos mediante las rutas autorizadas. Los clientes antiguos o sin función de recuperación no se sincronizan por esta vía. No hay reproducción persistente de eventos SSE ni garantía de que un aviso efímero aparezca en todas las réplicas.

La sesión se comprueba una vez por minuto. Se suspende el envío durante la comprobación. Ante error se conserva el canal silenciado hasta la siguiente verificación. Un segundo error, una consulta bloqueada diez segundos, otra identidad o la pérdida de la sesión cierran el canal. Si recupera la sesión, pide una sincronización.

Para el ensayo con dos réplicas, conectar navegadores a instancias distintas de la misma base de pruebas. Crear un mensaje en una, esperar la señal en la otra, desconectar y reconectar. Confirmar un único mensaje, permisos tras cambio de rol y recuperación del hilo. Registrar volumen de consultas y tiempo hasta convergencia. Esta prueba de despliegue es complementaria a los casos unitarios de sesión y conexión compartida.
