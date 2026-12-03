# 053 — Formularios web (complemento oculto)

**Qué es.** El negocio crea formularios públicos (`/f/<token>`); cada envío entra al CRM como contacto + lead.

**Reglas**
- Complemento OCULTO (`organization_module.formularios`, migración `0087`): solo /platform lo enciende; sin él, pantalla, rutas y link público responden 404/«no disponible».
- Siempre se pide Nombre y WhatsApp (10 dígitos = México; con lada se respeta; misma normalización 521→52). Hasta 12 preguntas extra (texto, correo, texto largo, lista).
- Un envío: contacto por WhatsApp (no duplica; NO pisa el nombre de uno que ya existe), `source` del formulario si no tenía, correo si no tenía, respuestas a la ficha, lead en la etapa elegida (o la primera abierta; si ya tenía lead, no se mueve), aviso en «Avisos».
- Consentimiento: solo si el formulario trae casilla y la persona la marca; `desconocido → opt_in` con fuente «Formulario web: <nombre>». Nunca revierte un «No quiere mensajes».
- Público sin sesión: freno por IP (10 / 10 min) y por formulario (120 / hora), casilla trampa (`website`) contra robots.
- Permisos: `forms.read` / `forms.manage` (Propietario y Coordinador; el Asesor no ve la sección).

**Código**: `src/lib/forms.ts` (reglas puras) · `src/server/forms/store.ts` (única puerta de datos) · `/api/forms*` · `/api/f/[token]` · `src/app/f/[token]` · `src/components/forms/` · E2E `scripts/e2e-formularios.mjs` · reversa `scripts/sql/0087-reversa.sql`.

**Pendiente (no incluido)**: etiquetas automáticas por formulario, avisos por correo, campos de fecha/número, incrustar en una web externa (iframe), mensaje automático de WhatsApp al enviar.
