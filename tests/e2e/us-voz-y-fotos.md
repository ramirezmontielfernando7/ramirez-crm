# E2E — La IA entiende notas de voz y fotos

Automatizado en `scripts/e2e-voz-y-fotos.mjs` (app viva con mocks y
`TRANSCRIBE_BASE_URL=http://localhost:3000/api/dev/ai-mock`).

1. Llega una nota de voz real (wa-mock) con el agente encendido → se
   transcribe una sola vez, el texto aparece en la Bandeja debajo del audio y
   el agente contesta a lo que dijo el cliente.
2. La transcripción falla (503) → el agente contesta igual, sabiendo que hubo
   una nota de voz que no pudo escuchar; la Bandeja muestra el audio sin texto.
3. Llega una foto con texto → el agente contesta sabiendo que hubo una foto y
   leyendo su texto (con un modelo que ve, la foto va como imagen: unit tests).
4. Con el agente apagado, la nota de voz igual se transcribe para el equipo y
   nadie le contesta al cliente.
