# Dashfort · Auditoría de pagos y transferencia libre SPEI

Rama `feat/pagos-spei-libre` sobre `d8329634226b42170395cb4772a0597a7d4cf25d`. Preparación local para revisión. No se ejecutaron operaciones financieras, envíos a clientes, migraciones remotas ni despliegues.

## Diagnóstico

El módulo previo generaba enlaces de importe fijo, Checkout para pagos únicos con tarjeta, OXXO y SPEI y suscripciones mensuales con tarjeta. Conservaba el aislamiento por organización, el alcance por contacto, las claves cifradas, la firma HMAC de Stripe y la activación de Pagos desde Plataforma. Esos controles siguen vigentes.

- Cada apertura de un pago único podía crear un Customer adicional, incluso para un contacto conocido. Las sesiones históricas carecen de una relación fiable entre contacto y Customer. Intentar unirlas por nombre, correo o teléfono puede mezclar saldos de personas distintas.
- La validación de importe del enlace impedía pedir únicamente los datos bancarios. No existía un registro separado para abonos al saldo del cliente, ventas ni excedentes.
- Los avisos de Checkout actualizaban estados a partir del evento y podían activar una suscripción sin consultar su estado actual. Dos lecturas simultáneas podían sobrescribirse. Tampoco se registraban cuenta y modo en cada nueva operación.
- El listado de 100 registros y los contadores de enlaces eran insuficientes para calcular importes globales. La vista nueva consulta los movimientos visibles, incluidos abonos y aplicaciones. Las pestañas originales conservan su límite.
- Reconectar borraba el endpoint anterior antes de comprobar el nuevo. Ahora la sustitución espera a guardar la conexión y se conserva la anterior si falla el registro de reemplazo.

## Decisiones respaldadas por Stripe

| Pregunta | Resultado |
|---|---|
| ¿Se necesita importe para la CLABE? | [Funding Instructions](https://docs.stripe.com/api/cash_balance_transactions/create_or_retrieve_funding_instructions) admite crear o recuperar las instrucciones del Customer con MXN y `mx_bank_transfer`, sin importe ni PaymentIntent previo. Se toma la dirección `spei` y se comprueban los 18 dígitos. Solo se muestra beneficiario cuando lo entrega Stripe. |
| ¿Una CLABE para cualquier comprador? | [El flujo documentado](https://docs.stripe.com/payments/bank-transfers/accept-a-payment) asigna datos al cliente. No encontré respaldo oficial para una CLABE común con conciliación individual de compradores independientes. Compartir un Customer mezcla fondos, dificulta devoluciones y puede pagar la venta equivocada. No se implementó. Las cuentas de prueba pueden presentar datos no únicos o no operativos. |
| ¿Se puede recibir $1 MXN? | [Transferencias](https://docs.stripe.com/payments/bank-transfers) no documenta un mínimo adicional del método que demuestre la recepción de $1. [Los mínimos por moneda](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) indican $10 MXN de cargo para liquidación en MXN. El libro admite un abono de 100 centavos si Stripe lo informa. La aceptación bancaria de ese depósito y su aplicación como parcial requieren validación independiente. La venta SPEI se limita a 1,000–99,999,999 centavos. |
| ¿Cómo se consume el saldo? | [Conciliación del Customer](https://docs.stripe.com/payments/customer-balance/reconciliation) según la configuración de Stripe. Puede aplicar saldo a PaymentIntents pendientes, incluidos parciales. Para modo manual se ofrece [apply_customer_balance](https://docs.stripe.com/api/payment_intents/apply_customer_balance) sobre una venta ya autorizada. |
| ¿Cuándo llegó al banco? | La fecha de disponibilidad es una previsión. En una venta SPEI cobrada se consulta el movimiento de saldo y opcionalmente se comprueba su inclusión en un [payout automático](https://docs.stripe.com/api/balance_transactions/list) y el estado de este. Un payout pagado según Stripe debe cotejarse con el estado de cuenta bancario. |

**Alternativa propuesta para una sola dirección pública del negocio.** Publicar un portal por organización, verificar la identidad por código de un solo uso y localizar o crear el contacto tras obtener consentimiento. El servidor resolvería su Customer y mostraría únicamente sus instrucciones. Aplicar límites por IP y destinatario, respuestas que no revelen si existe el contacto y enlaces personales rotables. Esta propuesta queda separada del enlace individual ya implementado.

## Uso y conciliación

1. En Pagos → Crear cobro, elegir Pago único, Suscripción mensual o Transferencia libre. Para la última, buscar un contacto. En el panel Cobro de la conversación se usa el contacto del chat.
2. Obtener la CLABE, copiar solo los dígitos, los datos completos o el enlace. La acción WhatsApp abre un borrador editable. Revisar destinatario y texto antes de abrir WhatsApp y confirmar allí. El enlace de WhatsApp contiene los datos del mensaje y puede quedar en el historial del navegador. La página pública omite el contacto y los movimientos. Revocar el enlace invalida esa URL, pero la CLABE ya compartida puede seguir recibiendo depósitos.
3. En Movimientos, filtrar por contacto, método, fecha local y estado. Expandir un movimiento para ver identificadores, referencia, bruto, comisión y neto cuando existan. El aviso del panel de chat muestra el último depósito o cobro cuando el panel está montado. Actualizar saldo vuelve a consultar a Stripe.
4. Un administrador debe comprobar la operación comercial y autorizar su referencia única e importe. Puede hacerlo antes de recibir dinero o después, por el importe acordado ya recibido. Si hay un cobro pendiente de Checkout para esa venta, comprobarlo antes de crear otra orden. La referencia es una declaración del administrador y no se valida contra un ERP. Reintentar siempre con la misma referencia, contacto e importe.
5. Stripe decide la correspondencia automática de los abonos con obligaciones abiertas de ese Customer. Dashfort vuelve a leer el PaymentIntent y comprueba identificador, cliente, referencia interna, modo, MXN, importe y total recibido antes de declarar un pago. En modo manual, seleccionar la venta y confirmar «Aplicar saldo manual». Se limita al menor entre saldo disponible e importe pendiente. El excedente queda visible para otra venta autorizada o devolución desde Stripe. El personal debe revisar diariamente los saldos sin aplicar. No hay un cargo automático indiscriminado ni un plazo garantizado para liberar fondos.
6. En caso de referencia ambigua, investigar en Stripe antes de autorizar. Un depósito de un perfil conocido sin venta se conserva como saldo por conciliar. Los eventos de Customers ajenos al mapeo de la organización se omiten para evitar mezclar negocios. Los pagos históricos sin Customer vinculado, abonos anónimos, devoluciones y disputas requieren revisión en Stripe. No se implementó una bandeja de excepciones externa ni un importador retrospectivo.

**Lectura de importes.** Recibido suma entradas `funded`. Cobrado suma exclusivamente operaciones pagadas y descarta movimientos contables e históricos sin modo. Pendiente usa el remanente de una venta parcial y el importe de sesiones abiertas o pendientes, que pueden incluir varios intentos de una misma compra. El saldo por conciliar es la última lectura de cada Customer, no una resta de métricas. Las suscripciones y saldos son actuales. La consulta de disponibilidad y payout es por venta libre pagada, admite hasta 1,000 movimientos del payout automático y evita exponer importes de terceros. Las renovaciones mensuales posteriores, reembolsos y contracargos no constituyen un estado financiero integral en esta vista.

## Instalación aislada y controles

1. Usar una base PostgreSQL desechable con las migraciones previas, el esquema de variables de `.env.example`, claves de cifrado de laboratorio y `APP_BASE_URL` del entorno aislado. Revisar `drizzle/0093_spei.sql` y ejecutar `pnpm db:migrate` solo allí. La migración añade campos opcionales a enlaces, sesiones y suscripciones, conserva datos previos y crea `spei_profile`, `spei_entry`, `spei_order` y `spei_audit` con RLS forzada y claves compuestas. Verificar permisos del rol de aplicación y restauración de una copia antes de cualquier aprobación posterior. Las claves externas protegen el historial e impiden borrar físicamente contactos vinculados. Usar archivado mientras se define la política de retención.
2. Activar Pagos desde Plataforma. En una futura prueba de integración usar exclusivamente un sandbox mexicano con transferencias en MXN habilitadas y credenciales de prueba administradas por el responsable. Nunca introducir claves en Git o capturas. Una cuenta Stripe dedicada por negocio evita cruces operativos. Comprobar permisos de Customers, instrucciones y saldo, PaymentIntents, Checkout, suscripciones, transacciones de saldo, payouts y webhooks. Revisar el modo de conciliación del Customer. La aplicación conserva el ajuste de Stripe.
3. La API está fijada en `2025-09-30.clover`. Verificar la versión y el endpoint de pruebas `/api/webhooks/stripe/{orgId}` y su secreto en el almacén cifrado. En conexiones existentes añadir en el Dashboard los [eventos oficiales](https://docs.stripe.com/api/events/types) de `WEBHOOK_EVENTS` en `stripe-api.ts`. El cambio de código no modifica un endpoint preexistente. Comprobar `customer_cash_balance_transaction.created`, `cash_balance.funds_available`, los PaymentIntents parcialmente financiados, exitosos, fallidos y cancelados, más Checkout y suscripciones. Los avisos deben llegar con firma, modo y secreto correspondientes a esa organización.
4. Repetir con dos negocios, dos perfiles y cuentas de prueba diferentes. Usar las herramientas de simulación de Stripe para abonos de 100, 900 y 1,500 centavos, consultando el ledger tras cada intento incluso si Stripe rechaza uno. Conservar códigos y respuestas depuradas. Probar manual y automático, reintentos, pagos diferidos, cancelación, enlaces revocados, usuarios sin permisos y módulo deshabilitado. No transferir dinero a los datos del sandbox.

Los permisos existentes controlan lectura y generación para contactos visibles. Se exige administración para autorizar, aplicar saldo, verificar un payout o revocar. Los enlaces usan 160 bits aleatorios, hash y cifrado versionado. Evitar registrar las rutas completas en proxies y analítica. La CLABE se solicita a Stripe y no se guarda en las tablas nuevas. Se usan claves de idempotencia y unicidad por organización, cuenta y modo. Un alta o intento de creación sin respuesta durante 23 horas se bloquea para revisión antes de reutilizar una clave posiblemente vencida. Los eventos disparan consultas del estado vigente y los movimientos se deduplican por identificador. El registro recoge autorizaciones y cambios de estado, no el cuerpo completo de los webhooks.

## Riesgos antes de aprobar

- Las pantallas históricas pueden conservar filas sin modo identificable. No asumir que son de producción ni migrarlas por aproximación. Un Checkout anónimo y una suscripción sin identidad verificable mantienen su flujo propio. La idempotencia por intento no evita dos compras distintas del mismo enlace reutilizable.
- El libro consulta todo el historial visible y la sincronización recorre páginas por Customer. Medir volumen y latencia de los webhooks. Para alto volumen conviene incorporar cola persistente, reconciliación periódica, alertas por antigüedad y filtros paginados en servidor. Revisar concurrencia bajo carga y pérdida de webhooks.
- La revocación del enlace no retira mensajes ya enviados. Validar el tratamiento de datos bancarios y la política de conservación con el negocio. El pagador debe usar sus propios datos de transferencia.
- Exigir prueba del sandbox, migración sobre copia representativa, revisión independiente y aprobación expresa antes de considerar producción.

## Evidencias y reproducción local

Las imágenes son capturas de Chromium de los componentes de la aplicación con datos de prueba. Se montan de forma aislada, sin la sesión de una persona ni endpoints remotos.

[Crear cobro](capturas/pagos-spei/Pagos-crear.png) · [Datos bancarios](capturas/pagos-spei/Pagos-CLABE.png) · [Móvil](capturas/pagos-spei/Pagos-movil.png) · [WhatsApp](capturas/pagos-spei/Pagos-WhatsApp.png) · [Movimientos](capturas/pagos-spei/Pagos-movimientos.png) · [Conciliación](capturas/pagos-spei/Pagos-conciliacion.png)

Para reproducir, instalar las dependencias bloqueadas del proyecto en una copia limpia y disponer de Chromium. PGlite es una dependencia opcional exclusiva de la prueba. El siguiente ejemplo para Linux presupone que el espacio de nombres `node_modules/@electric-sql` está libre.

```bash
pnpm install --frozen-lockfile
LAB=$(mktemp -d)
npm install --prefix "$LAB" @electric-sql/pglite@0.6.3
ln -s "$LAB/node_modules/@electric-sql" node_modules/@electric-sql
export SPEI_PGLITE="$LAB/node_modules/@electric-sql/pglite/dist/index.js"
TZ=UTC pnpm exec vitest run --maxWorkers=3 --testTimeout=30000
unlink node_modules/@electric-sql
pnpm exec tailwindcss -i src/app/globals.css -o /tmp/pagos.css
CHROMIUM_PATH=/usr/bin/chromium SPEI_OUTPUT="$LAB" node scripts/spei-ui.mjs
pnpm typecheck
pnpm lint
NEXT_TELEMETRY_DISABLED=1 pnpm build
```

La prueba opcional usa PostgreSQL embebido con tablas previas mínimas y la migraciones 0093 y 0094 reales. Sustituye la capa de conexión, el proveedor de credenciales y el transporte de Stripe. Prueba RLS con un rol sin privilegios y el procesamiento interno de eventos por separado de las pruebas de firma. La interfaz intercepta todas las solicitudes. No se usaron secretos de Stripe, no se llamó a Stripe Sandbox y no se ejecutó el arnés integral `e2e-pagos.mjs` contra un CRM completo.

## Mapa de archivos para la auditoría

| Área | Rutas |
|---|---|
| Persistencia | `drizzle/0093_spei.sql`, `drizzle/meta/_journal.json`, `src/lib/db/schema.ts`, `src/server/credentials/maintenance.ts` |
| Cobros y verificación | `src/server/payments/{store,spei,stripe-api}.ts`, `src/lib/{payments,spei}.ts` |
| API | `src/app/api/pay/[token]/route.ts`, `src/app/api/payments/spei/route.ts`, `src/app/api/webhooks/stripe/[orgId]/route.ts` |
| Pantallas | `src/app/spei/[token]/page.tsx`, `src/components/payments/{pay-client,payments-client,send-payment-link,spei}.tsx` |
| Pruebas | `tests/unit/{spei,permissions-routes}.test.ts`, `scripts/{spei-ui,e2e-pagos}.mjs`, `src/app/api/dev/stripe-mock/[...path]/route.ts` |
| Entrega | `docs/pagos-spei.md` y seis PNG en `docs/capturas/pagos-spei/` |

## Resultados de esta revisión

- Vitest completo con la prueba de PGlite activada y 30 segundos máximos por prueba. Pasaron 238 archivos y 2,746 pruebas. Una prueba de datos demo quedó omitida por falta de la base externa de integración. La primera ejecución detectó que faltaba registrar la ruta nueva en el inventario de permisos y dos tiempos de espera del asistente. Se registraron GET y POST y se repitió la suite completa.
- Se comprobó localmente la creación sin importe, reutilización y revocación, separación por organización, cuenta y modo, rechazo de importes erróneos, depósito sintético de 100 centavos, parciales, excedente, aviso duplicado y tardío, caída del transporte, estado automático confirmado por relectura, aplicación manual y comprobación de pertenencia a payout. El transporte simulado también cubrió tarjeta, OXXO, SPEI de Checkout y suscripción. La prueba no confirma que Stripe acepte estas operaciones en una cuenta mexicana.
- Chromium a 1152, 390 y 320 píxeles verificó selector, CLABE, contenido exacto del portapapeles, edición sin envío, filtro de estado y bloqueo de autorización por $1 frente a $200. TypeScript y ESLint pasaron. ESLint se ejecutó sobre la copia limpia del proyecto, sin archivos auxiliares de la caché del entorno.
- Next.js 15.5.28 completó la compilación optimizada y generó las cinco páginas estáticas en una copia aislada. El primer intento en el directorio con servidor de desarrollo activo falló al prerenderizar las páginas de error por falta de `/_document`.

## Revisión previa a integrar: ligas, avisos y conciliación

Los cinco cambios están aislados en la rama de SPEI. Las migraciones son aditivas: no asignan una cuenta ni un modo a registros anteriores sin evidencia.

| Cambio | Qué verá el equipo |
| --- | --- |
| Ligas históricas de procedencia incompleta | Quedan en **Links creados → Ligas históricas · Solo consulta**. No se reactivan ni se cobran. Antes de emitir otra liga, verifica que el pago anterior no se haya liquidado. |
| Pago único | La misma liga usa una sesión vigente. Mientras exista un pago por liquidarse, no se abre otro. Solo se reserva una nueva sesión cuando Stripe confirma que la anterior no puede liquidarse. Una compra distinta usa una liga nueva. Los cobros históricos se conservan aunque exista un duplicado, y se señalan en Movimientos. |
| Avisos de Stripe | La recepción guarda una referencia cifrada antes de responder. Los avisos de una sesión que todavía no aparece localmente se vuelven a intentar. Una cuenta distinta no concilia avisos de la anterior. Si queda agotada la cola, revisar la bitácora y confirmar con Stripe antes de reemitir el cobro. |
| Conciliación de SPEI | Si dos actualizaciones se cruzan, se vuelve a consultar Stripe antes de persistir. Un pago confirmado no vuelve a parcial y la revisión deja una única auditoría del cambio. |
| Estado de conexión | **Llave vinculada**, **Avisos configurados** y **Aviso firmado recibido** son datos distintos. Usa **Actualizar** para verificar el endpoint; si no está completo, no se emiten cobros, pero se puede consultar y conciliar el historial. |

### Antes de habilitarlo en una cuenta real

- Probar la rama (no producción) con una cuenta de Stripe en **modo prueba**, negocios aislados y clientes ficticios. Revisar la URL del endpoint, versión, eventos, una entrega firmada y el alcance de la llave.
- Verificar tarjeta, OXXO y transferencia por separado. Si Stripe rechaza los métodos de una venta de importe fijo, no se abre automáticamente una segunda sesión alternativa. Primero corregir la configuración y revisar la operación en Stripe.
- Si no puede recuperarse una reserva iniciada hace más de 23 horas, no generar otro intento a ciegas. Revisar si Stripe creó una sesión, si sigue activa o pendiente, y si procede cancelar o emitir una liga nueva. La CLABE libre no es una segunda liga para la misma venta.
- El abono del cliente, el cobro confirmado y el depósito bancario siguen siendo movimientos distintos. Los retiros manuales no garantizan una conciliación automática por cargo.
