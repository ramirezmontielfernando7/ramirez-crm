# Dashfort CRM · seguimiento del PR #347

La única rama candidata es [codex/dashfort-integracion-347](https://github.com/ramirezmontielfernando7/ramirez-crm/pull/347). Esta carpeta conserva las pruebas y capturas fuera de la aplicación. La rama de evidencia no requiere fusión.

## Cierre de Checkout y HTTPS en eff9fee4

Se usó la cuenta de pruebas en MXN, con `livemode=false`, la compilación aislada de Dashfort y sesiones nuevas creadas con los servicios `createLink` y `startCheckout` de la candidata. No se modificó la aplicación.

**Diagnóstico de Checkout.** El formulario está en un iframe de otro origen, alojado en `js.stripe.com`. La lectura anterior del documento principal mostraba cero campos. En Chrome for Testing 149.0.7827.55 con Playwright se reprodujo esa lectura y se localizaron los controles dentro del iframe. Los scripts de Stripe, documentos y llamadas a la API respondieron 200. Se observaron advertencias de precarga y de un parámetro beta, y una solicitud de hCaptcha abortada. El pago funcionó sin cambiar recursos, políticas de seguridad ni controles de Stripe. Las sesiones de pago ofrecían tarjeta, OXXO y saldo del cliente. La mensual ofrecía tarjeta. Se verificaron las URLs HTTPS de éxito y cancelación, con el identificador de la sesión en el retorno de éxito.

| Prueba oficial | Stripe y retorno | Resultado en Dashfort |
| --- | --- | --- |
| Tarjeta, $25 MXN | Checkout completado y pagado. Retorno automático 200. | Un cobro pagado con tarjeta y confirmación visible. |
| OXXO, $25 MXN | Checkout completado sin pagar. El mecanismo oficial de prueba inmediata produjo el evento asíncrono de pago tres segundos después. | El aviso actualizó el CRM antes de abrir la URL de éxito. Se abrió esa URL por separado en Chromium y respondió 200 con pago confirmado. No hubo redirección automática desde la ficha. |
| Mensual, $25 MXN | Checkout completado y pagado. Retorno automático 200. | Una suscripción activa y un pago. Tras cancelar la suscripción ficticia en Stripe, el aviso la dejó cancelada en el CRM. |
| Expiración y recuperación | Se expiró una cuarta sesión sin cobro. El filtro devolvió intencionalmente 503 después de que el CRM aceptara el aviso. Stripe reintentó unos 15 segundos después y recibió 200. | Una sesión expirada, sin cargo. Otro reenvío oficial al mismo endpoint recibió 200. |

La vista Pagados mostró los tres conceptos una vez cada uno. Los importes y fechas de los tres pagos coincidieron con los eventos de éxito. El total se mantuvo en $75 MXN tras los reenvíos y la cancelación. La cola local quedó vacía.

**HTTPS.** Cloudflare no pudo conectarse desde la instancia. Se utilizó un túnel temporal por WebSocket seguro con Tunnelmole y un filtro que admitía exclusivamente POST al webhook de la organización de prueba y GET de los retornos exactos de las sesiones creadas. La ruta de salud externa devolvió 404. El receptor real validó las firmas. Un aviso con firma inválida obtuvo 400. La conexión de Dashfort registró automáticamente un endpoint habilitado de prueba con 13 eventos y la versión 2025-09-30.clover. El secreto de ese endpoint se almacenó cifrado con IV y etiqueta de autenticación. No se usó el secreto de Stripe CLI ni un reenvío local de CLI. Se usó la orden oficial de reenvío para solicitar a Stripe entregas adicionales al mismo destino HTTPS.

**Alcance de la entrega.** Stripe tenía dos endpoints habilitados en modo de pruebas durante el ejercicio. El contador de cuenta `pending_webhooks` siguió en 1 para los eventos de suscripción inspeccionados, incluso tras retirar el endpoint temporal. Este contador no identifica el destino pendiente. Los dos reenvíos de la sesión mensual dirigidos específicamente al endpoint temporal dieron 200, con el mismo hash del cuerpo, y se confirmó el alta y la baja en el CRM. No se certifica ni se modificó el otro destino.

**Cierre y recomendación.** Aprobación técnica para producción de los dos pendientes solicitados. No se detectó un defecto que requiriese cambiar el código. El problema inicial de visualización fue el alcance del selector de la prueba. Se eliminó exclusivamente el endpoint creado para este ejercicio, verificando el conjunto de endpoints antes y después. Se retiró la conexión de la base aislada, se cerró el túnel y se detuvo el servidor de retorno. Sin fusión ni despliegue. Se mantiene el procedimiento de reversión descrito al final. La prueba previa de reembolso fue de API directa y el mínimo de $1 no se validó para transferencias reales.

## Primera validación con Stripe México, antes del cierre de Checkout y HTTPS

**Resultado histórico.** Se probó `eff9fee48d432f45e153fea38656173d19155e4a` en una instancia aislada con PostgreSQL y el adaptador real de Dashfort. La API de Stripe confirmó modo de pruebas, MXN y las tres capacidades activas. Las cifras siguientes son pesos mexicanos ficticios. Sin cambios en producción ni en la configuración global de conciliación.

### Stripe oficial y Dashfort

| Operación | Evidencia |
| --- | --- |
| CLABE sin monto | Se generaron instrucciones SPEI sin importe para dos contactos desde el servicio real y un tercero desde la interfaz. Las dos primeras CLABEs de 18 dígitos fueron distintas. Repetir la consulta del primer contacto devolvió la misma. |
| $1 | El simulador oficial `fund_cash_balance` respondió HTTP 400, `amount_too_small`, mínimo $10. Stripe y el panel quedaron en cero, sin movimiento ni venta. No permite inferir el destino de una transferencia bancaria real de $1. |
| Automática | Una venta de $110 pasó a parcial con $10 y dejó $100 pendientes. El segundo abono de $100 la liquidó. Saldo disponible $0. |
| Manual | Se configuró solo el segundo cliente ficticio en modo manual. Los $1,000 quedaron disponibles hasta aplicar $900 a una venta autorizada. Quedaron $100 disponibles. |
| Interfaz y retorno SPEI | En Crear cobro → Transferencia libre se eligió un tercer contacto. Se cotejó la CLABE con el enlace público. Un depósito de $10 llegó por webhook y se visualizó después de recargar el panel, sin ejecutar la sincronización manual. Sin venta, los $10 quedaron como saldo. |
| Totales y fechas | Cuatro depósitos por $1,120, dos ventas pagadas por $1,010 y $110 disponibles. Coincidieron los importes y segundos de los cuatro movimientos de ingreso con Stripe. Las dos fechas de pago coincidieron con los eventos de éxito firmados. Los asientos de balance tenían una marca un segundo anterior en ambos casos. |
| Webhooks | Stripe CLI oficial entregó 12 avisos firmados al receptor local con HTTP 200, siete de movimientos de saldo y cinco de pagos exitosos. El receptor usó la clave del listener en la base aislada y una configuración temporal local de disponibilidad. No se verificó el alta automática ni la entrega a un endpoint HTTPS público. |
| Aislamiento | La sesión de la segunda organización recibió 404 al solicitar la sincronización del contacto de la primera. Se verificó una cuenta Stripe en una organización. No se ensayaron dos cuentas Stripe conectadas a la vez. |

### Checkout y pruebas directas de la API oficial

Se crearon desde la API de Dashfort dos enlaces de $25 y se abrieron las páginas públicas. Stripe creó una sesión de pago con tarjeta, OXXO y transferencia y otra de suscripción mensual con tarjeta. Se comprobó en el navegador la página alojada de ambas sesiones, el concepto, el modo de pruebas y el importe. Los campos de pago no aparecieron. No se pudo confirmar el pago, retorno y registro en Dashfort de esas sesiones. Se expiraron ambas al terminar.

| Prueba independiente en Stripe | Resultado |
| --- | --- |
| Tarjeta | Pago de $25 confirmado con el método de prueba Visa. |
| OXXO | Ficha de $25 en estado de acción requerida, seguida de éxito por el mecanismo de prueba inmediato de Stripe. |
| Suscripción | Activa y primera factura de $25 pagada. Se canceló la suscripción y se archivó el producto de prueba. |
| Reembolso | Devolución total de $25 completada. El cargo de tarjeta quedó marcado como reembolsado. |

Estos pagos directos no estaban asociados a las sesiones de Checkout de Dashfort. No acreditan el registro de la devolución, la suscripción o los pagos de Checkout en el CRM. Se detuvo el listener y se retiró la credencial de la base aislada.

### Pruebas locales complementarias y criterio de salida

Se recuperaron cinco eventos oficiales y se volvieron a firmar localmente para simular entregas tardías, simultáneas y duplicadas. Diez solicitudes en orden inverso por fecha con seis trabajadores recibieron 200. Se conservaron tres depósitos por $1,110 y dos ventas por $1,010, antes del cuarto depósito de la prueba de interfaz. Una firma de una hora de antigüedad recibió 400. Las pruebas de CI de Checkout usan simulación.

El cierre de Checkout y HTTPS figura al inicio. La devolución de un pago vinculado al CRM quedó fuera de ese cierre. Para ofrecer depósitos de $1 se necesita confirmación de Stripe sobre SPEI México. El simulador no admite ese importe. No se identificó un defecto nuevo reproducible en el código de la candidata.

Se volvió a ejecutar la ruta de enlaces sobre el clon de reversión con Pagos desactivado. Se obtuvo 404 al arrancar con caché vacía y después de invalidarla. El procedimiento de reversión al final sigue siendo obligatorio para evitar la reapertura de permisos.

## Validación de [eff9fee4](https://github.com/ramirezmontielfernando7/ramirez-crm/commit/eff9fee48d432f45e153fea38656173d19155e4a)

**Comprobaciones previas.** La candidata incorpora `main` en `0569f53d`. GitHub indica que no hay conflictos. El PR sigue en borrador. Los 12 trabajos de CI y los tres flujos adicionales de GitHub Actions pasaron en este commit. Ver [CI](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978945), [Seguridad](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998979009), [Imagen](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978964), [Revisión extra](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978983).

### Panel financiero con escrituras concurrentes

La prueba local usó la compilación de Next.js, 1.001 perfiles, 100.000 depósitos iniciales y seis sesiones de Checkout en una restauración de PostgreSQL 18.7. Dos escritores concurrentes añadieron abonos sintéticos de un peso y actualizaron el saldo correspondiente en la misma transacción. Tres lectores consultaron los índices de página 0, 1 y 900 simultáneamente en ocho rondas. Los tiempos corresponden al endpoint del panel, sin renderizado.

| Versión | Movimientos al iniciar | Escrituras confirmadas | Lecturas inconsistentes | Mediana | p95 | Máximo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0b04180b | 100.006 | 755 | 24 de 24 | 861 ms | 1.485 ms | 1.527 ms |
| eff9fee4 | 100.761 | 764 | 0 de 24 | 947,5 ms | 1.274 ms | 1.306 ms |

Antes de la corrección, las consultas separadas mostraban diferencias transitorias de hasta 4 MXN en una misma respuesta. La regresión en `tests/db/stripe-finance.test.ts` reprodujo el caso. Ahora una sola sentencia de PostgreSQL obtiene los perfiles, las suscripciones, el resumen y la página. Las ocho pruebas de base de datos de finanzas, pagos Stripe y permisos pasaron. Sin cambios de esquema.

Se verificaron 50 movimientos distintos por respuesta, ventas acreditadas por 3.499,50 MXN, tres cobros sin fecha y 101.525 movimientos al terminar. La igualdad entre el saldo agregado de los perfiles y los depósitos solo corresponde a estos datos sin aplicaciones de saldo. Cada respuesta refleja un instante. Las páginas solicitadas después pueden incluir abonos nuevos. Estas muestras locales no establecen la capacidad de producción.

### Permisos y aislamiento

En la instancia aislada sin conexión configurada a Stripe, dos organizaciones ficticias con Pagos habilitado rechazaron delegaciones cruzadas en ambos sentidos (404). Se rechazó conceder administración a un asesor (422) y guardar una revisión obsoleta (409). La lectura del panel pasó de 200 a 403 al revocar el permiso sin cerrar sesión. Los permisos de la segunda organización quedaron intactos. La prueba posterior con Stripe se detalla al inicio.

### Respaldo y reversión

El respaldo sintético de 223,8 MB en disco generó un archivo de 8,9 MB en 2 s. Se verificaron los SHA-256 de la base y los medios. La restauración aislada tardó unos 7 s. Coincidieron recuentos y sumas de hashes de 132 tablas, políticas y estado de RLS y siete archivos. La clave de prueba conservada por separado permitió abrir los registros cifrados. Pasó también el verificador de restauración del proyecto con 95 migraciones. Este ensayo no certifica las copias de producción.

**Riesgo confirmado al volver a main.** En otro clon, `0569f53d` conservó las 95 migraciones y los siete eventos de permisos. Con Pagos habilitado, la consulta de enlaces de pago del chat propio devolvió 200 a un asesor revocado en #347. Con el módulo desactivado y la caché renovada devolvió 404. El esquema es compatible, pero esa versión no respeta la revocación. Aplicar el procedimiento al final de este documento.

## Paginación móvil y tiempos del panel en 0b04180b

En la compilación anterior, a 390 px, la barra de navegación interceptaba el toque sobre «Siguiente». El cambio [0b04180b](https://github.com/ramirezmontielfernando7/ramirez-crm/commit/0b04180bbe6864855b24ffe44e8b1fc32e389bb1) reserva los 78 px de la barra y su separación, además del área segura del dispositivo. La vista de escritorio conserva sus dimensiones. El guion de pagos incluye 51 depósitos para comprobar el avance y el regreso a la primera página en móvil.

Se midió la compilación de Next.js en Chromium local con 100.000 depósitos de un peso, seis sesiones de Checkout y 1.001 perfiles en PostgreSQL aislado. Las capturas usan información ficticia. Cada ancho se ensayó tres veces. La tabla muestra las medianas de cada métrica por separado.

| Ancho | Solicitud de movimientos | Tras la respuesta | Tiempo total | Capturas |
| --- | ---: | ---: | ---: | --- |
| 320 px | 427 ms | 76 ms | 724 ms | [Resumen](Libro-320.png) · [Página 2](Paginacion-320.png) |
| 390 px | 426 ms | 83 ms | 680 ms | [Resumen](Libro-390.png) · [Página 2](Paginacion-390.png) |
| 1440 px | 450 ms | 117 ms | 779 ms | [Resumen](Libro-1440.png) · [Página 2](Paginacion-1440.png) |

El tiempo total empieza antes de pulsar Movimientos con Pagos abierto. Incluye el retardo de la interfaz, la solicitud y el tiempo hasta observar las filas y dos ciclos de animación del navegador. El tiempo tras la respuesta estima la actualización visible e incluye la instrumentación de la prueba. No mide exclusivamente el trabajo de React. Las pruebas simulan tamaños de pantalla, sin emular la CPU ni la red de un teléfono real.

En los nueve recorridos se comprobaron 50 filas por página, 100 identificadores distintos entre las páginas uno y dos, la misma secuencia al volver y la ausencia de desbordamiento horizontal del documento. En móvil se verificó la separación entre los controles y la barra. Tres lecturas simultáneas de las páginas 1, 2 y 2.000 terminaron en 1,063 s en conjunto, con 150 movimientos distintos. El cuerpo de la primera respuesta ocupó 147.295 bytes sin comprimir. Incluye todos los perfiles del selector, lo que puede aumentar el coste en negocios con más clientes.

El resumen separó 100.000,00 MXN recibidos por depósito de 3.499,50 MXN en ventas con fecha acreditada. Los tres cobros sin fecha quedaron excluidos y señalados. El caso mixto complementa la prueba original con movimientos de un solo perfil.

## Validación anterior de 0b04180b

Candidata [0b04180b](https://github.com/ramirezmontielfernando7/ramirez-crm/commit/0b04180bbe6864855b24ffe44e8b1fc32e389bb1). PR en borrador para revisión, sin fusión ni despliegue.

| GitHub Actions | Resultado |
| --- | --- |
| [CI](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49986733989) | 12 de 12 trabajos aprobados, incluida plataforma. Compilaciones, TypeScript, ESLint, pruebas unitarias y PostgreSQL aprobados. |
| [Seguridad](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49986733979) | Aprobada |
| [Imagen](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49986734117) | Aprobada |
| [Revisión extra](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49986734108) | Aprobada, incluye axe-core informativo |

En una segunda ejecución local, el estado ya era pagado cuando la fecha seguía temporalmente vacía. Después apareció la fecha original. Un aviso anterior puede consultar la sesión pagada antes de procesar el evento que acredita la fecha. En `f91ecba0` el E2E exige que ambos valores coincidan en la misma lectura dentro del plazo existente. Se preservó la segunda comprobación y se reforzó la del evento tardío. Resultado final local de pagos con Chromium y Stripe simulado **112 de 112**, incluidas la revocación en sesión abierta y las cuatro comprobaciones nuevas de paginación móvil. El componente de SPEI superó las comprobaciones de 1152, 390 y 320 px. La revisión de accesibilidad automatizada no sustituye una auditoría manual.

## Qué se recuperó

El trabajo partió de #346 en `20cae218`. Durante la integración, #342 entró en main como `0569f53d`. Su árbol era idéntico al de `93348d52`. Se actualizó la base en `cd951e0d` sin reemplazar las mejoras de Coexistencia. No se encontró una rama adicional del panel financiero.

| Origen | Resolución |
| --- | --- |
| #337, diseño de `df74e92e` | Ya estaba recuperado en #346 con las migraciones corregidas. Se conservaron las seis referencias de diseño. |
| #344, `984d6cf9` y Finance, `f8043c42` | Ambos eran antecesores de #346. No se volvieron a aplicar. |
| Imports, `29528e55` y `4988b92c` | `047e1d0e` y `b1891a6d`. CSV sin nombre, columnas adicionales, fichas y registros protegidos. |
| Bulk, `8c47320e` | `efe6a8d2`. Revalida el alcance tras adquirir bloqueos. |
| Coex, `5521c102` | `f5de175d`. Nombres manuales, agenda, historial y doble origen. |
| Roles, `b7ab6e34` | `32c3df9c`, `4e28cfba`, `3e2a195e` y `c40a94ea`. Permisos por operación, historial, revocación y controles de equipo. |
| Cobros y movimientos | `ec2485b1`, `1ee14c6d` y `d1efee43`. Fechas verificadas, resumen SQL, filtros y páginas de 50 movimientos. |

## Resultados locales anteriores

El simulador de eventos omitía `created`. El PaymentIntent ficticio tampoco incluía una transacción de saldo fechada. El E2E ahora compara la fecha exacta de un aviso emitido dos minutos antes de la entrega. La prueba de PostgreSQL comprueba que sin evidencia la fecha queda vacía y que los eventos posteriores no sustituyen la fecha ya verificada. El caso del 31 de diciembre al 2 de enero cuenta la venta en enero. El resumen distingue depósitos, ventas y cargos sin fecha verificable.

Se ejecutó PostgreSQL 18.7 aislado con roles de aplicación y sistema, RLS y modo estricto. Se mantuvieron 0090–0094 y se agregó 0095 para la bitácora de permisos. Instalación limpia, actualización desde 0089, 0091 y 0092, doble ejecución y fallo deliberado a mitad de 0093 con reversión y reintento pasaron. Tres pruebas temporales de conexión directa fallaron con la zona local del clúster y pasaron al repetirlas en UTC como en CI. El control de escritura de fichas detectó una palabra en un comentario, corregida sin cambiar la prueba.

Se importaron 100.000 contactos ficticios en seis archivos de 13.000, 20.000, 17.000, 20.000, 20.000 y 10.000 filas. Los seis trabajos terminaron al primer intento. La base conservó los dos contactos iniciales y terminó con 100.002 identidades distintas. En 5.000 filas sin nombre se usó el teléfono. La primera carga de 20.000 tardó 20,05 s desde el envío hasta la comprobación de finalización. Las otras dos tardaron 11,12 y 11,00 s. Se respetó el máximo de 20.000 por archivo.

En el embudo se leyeron 100.101 oportunidades estables mediante la implementación de `list_pipeline`. La prueba local recorrió 501 páginas de hasta 200 filas en 230,20 s. Verificó el total y el desplazamiento en cada paso y obtuvo 100.101 contactos distintos sin duplicados ni omisiones. La prueba midió la función de dominio y no incluye latencia de transporte.

Con 100.000 movimientos SPEI sintéticos del mismo contacto y fecha se validaron primera, segunda y última página. Una consulta tardó 1,41 s y dos en paralelo 2,34 s en conjunto. El proceso de prueba registró 171 MiB de memoria residente, incluida la infraestructura de pruebas. En esa versión, cada lectura del libro realizaba tres consultas de dominio para perfiles, movimientos con totales y suscripciones. Los tiempos son muestras locales, sin percentiles ni medición independiente del renderizado. Se mantienen el recorrido SQL para agregar el historial, la lista de perfiles y la paginación por desplazamiento. La medición adicional con 1.001 perfiles se detalla arriba. La prueba con escrituras concurrentes se detalla al inicio. No se añadió un índice sin evidencia de beneficio.

## Capturas con datos ficticios

Las capturas de Contactos se hicieron en la aplicación compilada durante la integración. El texto de ayuda del CSV se ajustó después para indicar que el nombre es opcional. Las del panel y los permisos se obtuvieron de la compilación de `d1efee43` con cuenta simulada. Las de SPEI usan los componentes reales ejecutados por `scripts/spei-ui.mjs` con respuestas locales. No se abrió WhatsApp ni se efectuaron cobros.

| Vista | Escritorio | Móvil |
| --- | --- | --- |
| Panel de Pagos | [Ver](Pagos-panel-1440.png) | [Ver](Pagos-panel-390.png) |
| Permisos financieros | [Ver](Pagos-permisos-1440.png) | [Ver](Pagos-permisos-390.png) |
| Crear cobro | [Ver](Pagos-crear.png) | [Ver](Pagos-crear-movil.png) |
| Transferencia libre | [Ver](Pagos-libre.png) | [Ver](Pagos-libre-movil.png) |
| Tarjeta CLABE | [Ver](Pagos-CLABE.png) | [Ver](Pagos-movil.png) |
| Conciliación | [Ver](Pagos-conciliacion.png) | [Ver](Pagos-conciliacion-movil.png) |
| Movimientos | [Ver](Pagos-movimientos.png) | [Ver](Pagos-movimientos-movil.png) |
| Importación | [Ver](Importacion-1440.png) | [Ver](Importacion-390.png) |
| Progreso flotante | [Ver](Progreso-1440.png) | [Ver](Progreso-390.png) |
| Gestión masiva | [Ver](Gestion-1440.png) | [Ver](Gestion-390.png) |
| Recuperación de papelera | [Ver](Papelera-1440.png) | [Ver](Papelera-390.png) |
| Coexistencia | [Ver](Coexistencia-1440.png) | [Ver](Coexistencia-390.png) |

## Condiciones para aprobar y revertir

Se consultó la [documentación de Stripe para transferencias bancarias en México](https://docs.stripe.com/payments/bank-transfers/accept-a-payment?payment-ui=direct-api&bank-transfer-type=mx_bank_transfer) sobre el saldo del cliente y los datos SPEI de la CLABE. El resultado y los puntos pendientes de la prueba oficial se detallan al inicio.

Revisar #347 contra main y autorizar únicamente esa integración si supera la validación. Sustituiría #337, #344 y #346. #342 ya se fusionó por separado. No se cerraron PR ni se desplegó.

1. Antes del despliegue, registrar la imagen y el esquema previos y verificar la restauración aislada de una copia vigente con su clave de cifrado separada.
2. Ante un incidente, detener operaciones de pago e importación, conservar la cola y las evidencias. Antes de volver a `0569f53d`, desactivar Pagos para las organizaciones afectadas, invalidar la caché en todas las réplicas y verificar el bloqueo de las rutas. Mantener el módulo desactivado durante la reversión.
3. Conservar el esquema aditivo y la bitácora. Si se necesita recuperar datos, restaurar en una base separada y conciliar movimientos y eventos posteriores a la copia antes del corte. Evitar duplicar cargos.
4. Reactivar Pagos únicamente con una imagen que respete las revocaciones, tras verificar permisos, aislamiento y conciliación.
