# 051 — Pagos con Stripe

**Estado**: primera versión (complemento OCULTO, apagado por defecto).
**Migración**: `0084` (reversa `scripts/sql/0084-reversa.sql`).

## Qué es

Cada negocio conecta SU cuenta de Stripe y cobra con un link desde el chat. El
Propietario ve en «Pagos» los links creados, los cobros pendientes y pagados y
las suscripciones activas. Por ahora solo lo usa la organización de Fer
(la plataforma enciende `pagos` por organización); después se vende como extra.

## Qué acepta Stripe en México (verificado en docs.stripe.com)

| Forma | Pago único | Suscripción mensual |
|---|---|---|
| Tarjeta | sí | sí |
| OXXO (MXN, $10 a $10,000, ficha de 3 días, sin reembolsos) | sí | no |
| Transferencia SPEI (MXN, mín. $10, exige un Customer, solo Checkout) | sí | no |

Los «Payment Links» de Stripe no aceptan SPEI, por eso el link es de Dashfort
y al tocar «Pagar» se crea una Checkout Session con las tres formas.

## Flujo

1. El operador enciende `pagos` en /platform. El Propietario pega su llave
   secreta de Stripe en Pagos: se comprueba (`GET /v1/account`), se registra el
   webhook (`/api/webhooks/stripe/<org>`) y todo se guarda cifrado.
2. Desde «Detalles» del chat: «Enviar link de pago» (concepto, monto, único o
   mensual) → se crea `payment_link` y sale al chat como mensaje.
3. El cliente abre `/pagar/<token>` (sin sesión), toca «Pagar» y va a Stripe.
4. Stripe avisa por webhook firmado: `awaiting` (ficha OXXO/SPEI), `paid`,
   `failed`, `expired`; suscripciones por `customer.subscription.*`.

## Reglas

- Sin el módulo, todo es 404 (páginas, API, link público, webhook).
- Permisos: `payments.read` (Propietario, Coordinador), `payments.manage`
  (Propietario). Mandar el link desde un chat lo hace quien ve ese chat.
- El token del link lleva la organización (no usa el pool de sistema); lo
  secreto es el azar de 30 caracteres. Freno de 20 aperturas / 10 min por IP.
- Un fallo de Stripe responde 502 en español y no toca la Bandeja.
- Estados monotónicos: un cobro pagado no vuelve atrás.
- La llave de Stripe nunca sale: solo los últimos 4.

## Fuera de esta versión

Mercado Pago, reembolsos desde Dashfort, recordatorios automáticos de cobros
pendientes, facturación (CFDI) y varios productos por link.
