# Historia: «Aprender de mis chats» (050, PR A)

Automatizado en `scripts/e2e-aprendizaje.mjs` (CI: fila «agentes, navegación y trabajo»).

1. El Propietario tiene chats donde una persona del equipo contestó a clientes
   (y uno donde solo contestó la IA, que NO debe enseñar).
2. Enciende «Aprender de mis chats» en Laboratorio → Aprendizaje.
3. En unos segundos aparecen preguntas frecuentes con la respuesta del equipo y
   las objeciones. Lo que habla de precios queda «Por confirmar» y el agente
   NO lo usa todavía.
4. Confirma lo de precios: el agente ya lo usa y sale de la lista de aprendido.
5. «Aprender ahora» otra vez no duplica nada.
6. Camino infeliz: el proveedor responde basura → la pasada termina con aviso,
   sin colgarse, y lo demás sigue igual.
7. Apagado, «Aprender ahora» responde que está apagado (409).
8. La pantalla se ve bien en escritorio (1440) y celular (390).
