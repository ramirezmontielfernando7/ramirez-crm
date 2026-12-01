# Guion E2E — respuestas viejas y lecturas fallidas

Automatizado en `scripts/e2e-respuestas-viejas.mjs` (`pnpm test:e2e:respuestas-viejas`).
Origen: auditoría de Codex del 2026-12 (hallazgos V-CAMP-01 y V-MARCA-01).

## Nueva campaña (V-CAMP-01)
1. Con el cálculo del público fallando, el paso 1 muestra «No se pudo calcular…» con **Reintentar**; «Continuar» queda apagado. No se ve un cero.
2. Reintentar con el servidor bien muestra «Le llegará a N».
3. Si el público cambia mientras una consulta lenta sigue en vuelo, su respuesta se descarta: no aparece su conteo y no se puede avanzar ni confirmar con él.

## Marca del CRM (V-MARCA-01)
1. Si la lectura de la marca guardada falla, no se abre el formulario (guardar mandaría moneda y color por defecto) y hay **Reintentar**.
2. Con la lectura bien, cambiar la moneda pide confirmarlo aparte («Sí, cambiar moneda») antes de guardar.
