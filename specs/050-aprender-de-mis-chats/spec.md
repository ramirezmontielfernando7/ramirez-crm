# 050 — Aprender de mis chats (autoaprendizaje, como el agente nativo de Meta)

**Pedido por Fer (2026-11-30):** «una función de autoaprendizaje… que el dueño
active para que lea todos sus chats y pueda aprender y configurarse en el
asistente general… quiero que sea como el de Meta nativo».

Referencia: Meta Business Agent (WhatsApp Business app, junio 2026). Aprende
de chats pasados, sitio web, publicaciones y catálogo; se corrige platicando
con él y reescribiendo respuestas; aprende cuando una persona toma el chat;
controles de temas a evitar, horario y audiencia (todos / nuevos / anuncios).

## Alcance por PR (una migración a la vez)

### PR A — Aprender de los chats + «Lo que aprendí» (migración 0083)
- Interruptor del dueño (`agent.manage`) en Agentes IA → **Aprendizaje**
  (módulo `lab`: planes Pro y Ultra). Apagado por defecto.
- Al encenderlo (y con «Aprender ahora») se leen los chats DE LA EMPRESA
  (`companyChat()`: nunca pruebas ni «Mi número»), los más recientes primero,
  máx. 300 por pasada, solo los que tienen texto del cliente y respuesta de
  una PERSONA del equipo (lo que contestó la IA no enseña nada nuevo).
- Transcript enmascarado (`Masker`) y en cuarentena, por lotes de 8, con el
  modelo del asistente (uso `analysis`, esfuerzo bajo) contra el tope de IA.
- Del lote salen: preguntas frecuentes con la respuesta que dio el equipo,
  objeciones con la respuesta que funcionó, y el estilo (trato, emojis,
  saludo, despedida).
- Se juntan las preguntas que significan lo mismo (embeddings e5 si hay
  servicio; si no, texto normalizado) y se cuentan.
- Se escriben como conocimiento compartido del agente (`kb_entry`) con
  `origin = 'learned'`. Las que hablan de **precio, promoción o descuento**
  quedan `status = 'pending'`: el agente NO las usa hasta que el dueño las
  confirma (Meta no lo hace; aquí sí, para no dar un precio viejo).
- El estilo se guarda como un bloque aprendido («Cómo hablamos con los
  clientes»).
- Después, cada día, solo los chats nuevos desde la última pasada.
- Lista «Lo que aprendí» con editar, borrar y confirmar. Editar una
  aprendida la vuelve del dueño (`origin = 'manual'`): no se pisa después.
- Apagar detiene el aprendizaje; lo aprendido se queda (se puede borrar todo).

### PR B — Aprender cuando el equipo toma el chat + corregir platicando (hecho)
- Tras un traspaso, cuando una persona contesta y el chat se calma, ese chat
  se aprende solo (si el interruptor está encendido).
- En la vista previa del Laboratorio, «Mejorar esta respuesta»: el dueño
  escribe cómo debió contestar y queda como conocimiento al instante.
- Sitio web: una dirección, se lee el texto (sin seguir enlaces fuera del
  dominio) y se aprende igual.

### PR C — Controles (HECHO: sin migración, dentro de `config.controls` del agente)
- Temas que la IA no toca (pasa a una persona).
- Horario en que contesta.
- A quién atiende: todos, solo contactos nuevos, solo los que llegan de un
  anuncio.

Decisiones: el horario usa el del negocio («Mensajes automáticos»), con tres
modos (siempre / solo abierto / solo cerrado); no hay un horario propio por
agente. «Nuevo» = ninguna persona del equipo le ha escrito jamás. Fuera de
horario o de audiencia el agente CALLA (el chat queda para el equipo, sin
traspaso). Un tema reservado traspasa a una persona (aviso + handoff). El
Laboratorio ignora horario y audiencia, pero sí aplica los temas.

## Reglas
- Nada sale a un cliente durante el aprendizaje; solo se escribe
  conocimiento.
- Nunca se llama al LLM dentro de `withTenant` ni de una transacción.
- Organización suspendida o IA frenada por la plataforma: no aprende.
- Un fallo del proveedor deja la pasada «con errores» y lo aprendido hasta
  ahí; nunca tumba la app.
- El administrador de plataforma no ve lo aprendido (es contenido).

## Costo
~2,000 chats ≈ < 1 USD con Haiku 5.5. Pasadas diarias: centavos.
