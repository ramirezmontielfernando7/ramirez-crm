# Dashfort CRM · seguimiento del PR #347

La única rama candidata es [codex/dashfort-integracion-347](https://github.com/ramirezmontielfernando7/ramirez-crm/pull/347). Esta carpeta conserva las pruebas y capturas fuera de la aplicación. La rama de evidencia no requiere fusión.

## Validación de [eff9fee4](https://github.com/ramirezmontielfernando7/ramirez-crm/commit/eff9fee48d432f45e153fea38656173d19155e4a)

**Producción pendiente de aprobación.** La candidata incorpora `main` en `0569f53d`. GitHub indica que no hay conflictos. El PR sigue en borrador. Los 12 trabajos de CI y los tres flujos adicionales de GitHub Actions pasaron en este commit. Ver [CI](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978945), [Seguridad](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998979009), [Imagen](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978964), [Revisión extra](https://github.com/ramirezmontielfernando7/ramirez-crm/actions/runs/49998978983).

### Panel financiero con escrituras concurrentes

La prueba local usó la compilación de Next.js, 1.001 perfiles, 100.000 depósitos iniciales y seis sesiones de Checkout en una restauración de PostgreSQL 18.7. Dos escritores concurrentes añadieron abonos sintéticos de un peso y actualizaron el saldo correspondiente en la misma transacción. Tres lectores consultaron los índices de página 0, 1 y 900 simultáneamente en ocho rondas. Los tiempos corresponden al endpoint del panel, sin renderizado.

| Versión | Movimientos al iniciar | Escrituras confirmadas | Lecturas inconsistentes | Mediana | p95 | Máximo |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0b04180b | 100.006 | 755 | 24 de 24 | 861 ms | 1.485 ms | 1.527 ms |
| eff9fee4 | 100.761 | 764 | 0 de 24 | 947,5 ms | 1.274 ms | 1.306 ms |

Antes de la corrección, las consultas separadas mostraban diferencias transitorias de hasta 4 MXN en una misma respuesta. La regresión en `tests/db/stripe-finance.test.ts` reprodujo el caso. Ahora una sola sentencia de PostgreSQL obtiene los perfiles, las suscripciones, el resumen y la página. Las ocho pruebas de base de datos de finanzas, pagos Stripe y permisos pasaron. Sin cambios de esquema.

Se verificaron 50 movimientos distintos por respuesta, ventas acreditadas por 3.499,50 MXN, tres cobros sin fecha y 101.525 movimientos al terminar. La igualdad entre el saldo agregado de los perfiles y los depósitos solo corresponde a estos datos sin aplicaciones de saldo. Cada respuesta refleja un instante. Las páginas solicitadas después pueden incluir abonos nuevos. Estas muestras locales no establecen la capacidad de producción.

### Permisos y aislamiento

En la instancia aislada sin conexión configurada a Stripe, dos organizaciones ficticias con Pagos habilitado rechazaron delegaciones cruzadas en ambos sentidos (404). Se rechazó conceder administración a un asesor (422) y guardar una revisión obsoleta (409). La lectura del panel pasó de 200 a 403 al revocar el permiso sin cerrar sesión. Los permisos de la segunda organización quedaron intactos. Falta la validación con eventos y datos de la cuenta de pruebas de Stripe.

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

Se consultó la [documentación de Stripe para transferencias bancarias en México](https://docs.stripe.com/payments/bank-transfers/accept-a-payment?payment-ui=direct-api&bank-transfer-type=mx_bank_transfer) sobre el saldo del cliente y los datos SPEI de la CLABE. La instancia aislada no dispone de una credencial de pruebas vinculada. Sigue pendiente comprobar con la API oficial en la cuenta mexicana de pruebas la generación y reutilización de CLABE, transferencias sin importe fijo, depósitos de 1, 10, 100 y 1.000 MXN cuando sean compatibles, parciales, excedentes, conciliación automática y manual, webhooks firmados, tarjetas, OXXO, suscripciones, reembolsos y aislamiento. Los resultados con simulación local se documentan por separado.

Revisar #347 contra main y autorizar únicamente esa integración si supera la validación. Sustituiría #337, #344 y #346. #342 ya se fusionó por separado. No se cerraron PR ni se desplegó.

1. Antes del despliegue, registrar la imagen y el esquema previos y verificar la restauración aislada de una copia vigente con su clave de cifrado separada.
2. Ante un incidente, detener operaciones de pago e importación, conservar la cola y las evidencias. Antes de volver a `0569f53d`, desactivar Pagos para las organizaciones afectadas, invalidar la caché en todas las réplicas y verificar el bloqueo de las rutas. Mantener el módulo desactivado durante la reversión.
3. Conservar el esquema aditivo y la bitácora. Si se necesita recuperar datos, restaurar en una base separada y conciliar movimientos y eventos posteriores a la copia antes del corte. Evitar duplicar cargos.
4. Reactivar Pagos únicamente con una imagen que respete las revocaciones, tras verificar permisos, aislamiento y conciliación.
