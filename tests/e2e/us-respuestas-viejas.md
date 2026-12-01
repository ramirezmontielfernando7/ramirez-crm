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

## Un error no es un cero (bloque 3)
Con la lectura de cada pantalla fallando (503 simulado), se ve un aviso con **Reintentar** y no el texto de «vacío»; Reintentar con el servidor bien quita el aviso:
Equipo (no «0 personas»), Agentes (etapas: no «Sin asignar»; estadísticas: no ceros), Pruebas del agente (no «Todavía no pruebas»), Notas recientes en Tareas (no «Aún no tienes notas»), Bajas automáticas, Mensajes automáticos, Agenda (no «Sin huecos»; ajustes sin «Cargando…» eterno), Métricas de campañas (las cifras viejas se rotulan como del periodo anterior y el CSV sigue a las cifras que se ven), Notas archivadas (no se muestran las activas). Citas: «Nada agendado» solo con la lista vacía del rango vigente; el aviso de recorte solo para su rango.

## Iniciar sesión (V-LOGIN-01)
Un 503 dice «No pudimos conectar con el servidor», no «Correo o contraseña incorrectos», y el correo se queda escrito.

## Bloque 4: Ventas, «Más» y recorrido
- Ventas: buscar va al servidor (`/api/pipeline/board?q=`) y encuentra prospectos fuera de la primera página (V-VENT-01). En teléfono, el pie de cada columna queda por encima de la barra flotante (V-VENT-02).
- «Más» del teléfono: si la Bandeja no cabe abajo, aparece en «Más» (V-NAV-03).
- Recorrido a 320×420: la X sigue a la vista al desplazar; Tab y Mayús+Tab no salen de la ventana; Escape lo cierra (V-AYUDA-01/02).
