import type { DemoDataset } from "@/server/seed/demo";

/**
 * Negocio de ejemplo «Caribe Azul Tours»: agencia de tours y traslados en
 * Cancún (el segmento al que se le muestra Dashfort). Ficticio: precios,
 * nombres y teléfonos son de ejemplo. Usa los mismos teléfonos fijos de la
 * demo (src/lib/demo.ts) para que «Quitar ejemplo» lo reconozca.
 */
export const TOURS_DATASET: DemoDataset = {
  contacts: [
    {
      phone: "5215612340001",
      name: "Daniela Ruiz",
      stage: "Interesado",
      notes: "Viaja en familia (2 adultos, 2 niños) del 14 al 19 de enero.",
      thread: [
        { dir: "in", text: "Hola, ¿tienen tour a Chichén Itzá con salida de Cancún?", hoursAgo: 5 },
        { dir: "out", text: "¡Hola Daniela! Sí: Chichén Itzá + cenote + comida buffet, salida 7:30 am desde tu hotel. Adultos $1,450 MXN, niños (4-11) $890 MXN. ¿Para qué fecha y cuántas personas?", hoursAgo: 5, ai: true },
        { dir: "in", text: "Somos 2 adultos y 2 niños, el 16 de enero", hoursAgo: 4 },
        { dir: "out", text: "Perfecto: 2 × $1,450 + 2 × $890 = $4,680 MXN. Apartas con 30% de anticipo ($1,404 MXN) y el resto lo pagas el día del tour. ¿Te mando los datos para el pago?", hoursAgo: 4, ai: true },
        { dir: "in", text: "Sí por favor, ¿y recogen en la Zona Hotelera?", hoursAgo: 3 },
      ],
    },
    {
      phone: "5215612340002",
      name: "Jorge Medina",
      stage: "En conversación",
      thread: [
        { dir: "in", text: "Buenas, necesito traslado del aeropuerto a Playa del Carmen para 6 personas", hoursAgo: 8 },
        { dir: "out", text: "¡Hola Jorge! Para 6 personas te recomiendo la van privada: $1,250 MXN por trayecto, hasta 8 pasajeros, incluye espera de 45 min tras el aterrizaje. ¿Qué día y hora llega su vuelo?", hoursAgo: 8, ai: true },
        { dir: "in", text: "Llegamos el 3 de febrero a las 14:20, vuelo Aeroméxico", hoursAgo: 7 },
        { dir: "out", text: "Anotado: 3 de febrero, 14:20. Un compañero del equipo te confirma disponibilidad en unos minutos.", hoursAgo: 7, ai: true },
      ],
    },
    {
      phone: "5215612340003",
      name: "Valeria Castañeda",
      stage: "Cliente",
      notes: "Reservó Isla Mujeres para 8 personas (despedida de soltera).",
      thread: [
        { dir: "in", text: "Hola, quiero cotizar Isla Mujeres en catamarán para 8, somos despedida de soltera 🥳", hoursAgo: 72 },
        { dir: "out", text: "¡Felicidades! Catamarán a Isla Mujeres con barra libre y snorkel: $1,380 MXN por persona. Para 8 son $11,040 MXN; con grupos de 8 o más te damos 10% de descuento: $9,936 MXN.", hoursAgo: 72, ai: true },
        { dir: "in", text: "Va, lo reservamos. ¿Cómo pagamos?", hoursAgo: 70 },
        { dir: "out", text: "Aceptamos tarjeta, transferencia SPEI o efectivo. Con 30% de anticipo queda apartada tu fecha. ¡Gracias, Valeria!", hoursAgo: 70, ai: true },
      ],
    },
    {
      phone: "5215612340004",
      name: "Sam Whitfield",
      stage: "Nuevo",
      thread: [
        { dir: "in", text: "Hi! Do you have snorkeling tours in Puerto Morelos?", hoursAgo: 1 },
      ],
    },
    {
      phone: "5215612340005",
      name: "Ana Paula Gómez",
      stage: "Interesado",
      notes: "Agencia de viajes de Monterrey; pide tarifa para grupos.",
      thread: [
        { dir: "in", text: "Hola, soy agente de viajes en Monterrey, ¿manejan tarifa de comisión para grupos?", hoursAgo: 12 },
        { dir: "out", text: "¡Hola Ana Paula! Sí, manejamos tarifa neta para agencias a partir de 10 pasajeros. ¿Qué tours te interesan y para qué fechas?", hoursAgo: 12, ai: true },
        { dir: "in", text: "Xcaret y Tulum + cenotes, 14 personas en marzo", hoursAgo: 11 },
        { dir: "out", text: "Excelente. Te preparo la cotización y te la envía el equipo de grupos hoy mismo.", hoursAgo: 11, ai: true },
      ],
    },
    {
      phone: "5215612340006",
      name: "Roberto Salas",
      stage: "Perdido",
      notes: "Encontró un tour más barato con otra agencia.",
      thread: [
        { dir: "in", text: "¿Cuánto cuesta el tour a Tulum y Cobá?", hoursAgo: 96 },
        { dir: "out", text: "Hola Roberto: Tulum + Cobá + cenote con comida, $1,290 MXN por adulto. ¿Para qué fecha?", hoursAgo: 96, ai: true },
        { dir: "in", text: "Uf, en otra agencia me lo dan en 950", hoursAgo: 95 },
        { dir: "out", text: "Entiendo. Nuestro tour incluye transporte con aire, guía certificado y entradas. Si cambias de opinión, aquí estamos.", hoursAgo: 95, ai: true },
      ],
    },
    {
      phone: "5215612340007",
      name: "Paola Vera",
      stage: "En conversación",
      thread: [
        { dir: "in", text: "Hola, ¿el tour de Xcaret incluye el transporte? Vamos 5 personas 😊", hoursAgo: 26 },
        { dir: "out", text: "¡Hola Paola! Sí: transporte redondo desde tu hotel + entrada a Xcaret con buffet, $2,990 MXN por adulto. ¿Qué hotel tienen?", hoursAgo: 26, ai: true },
        { dir: "in", text: "Estamos en el Centro de Cancún, ¿hay costo extra?", hoursAgo: 25 },
      ],
    },
    {
      phone: "5215612340008",
      name: "Familia Ortega",
      stage: "Cliente",
      thread: [
        { dir: "in", text: "Buenas noches, queremos repetir el tour de cenotes que hicimos en agosto", hoursAgo: 50 },
        { dir: "out", text: "¡Qué gusto, familia Ortega! Ruta de 3 cenotes con comida: $980 MXN por persona. Como clientes, les aplicamos 10%. ¿Para qué fecha?", hoursAgo: 50, ai: true },
        { dir: "in", text: "El sábado 20, somos 5", hoursAgo: 49 },
        { dir: "out", text: "Listo: 5 personas, sábado 20, total $4,410 MXN. Los recogemos 8:00 am en el mismo hotel. ¡Gracias!", hoursAgo: 49, ai: true },
      ],
    },
  ],
  kb: [
    {
      kind: "block",
      content:
        "Caribe Azul Tours — agencia de tours y traslados en Cancún y Riviera Maya (ejemplo de demostración). Ofrecemos tours a Chichén Itzá, Tulum, cenotes, Isla Mujeres, parques y traslados privados desde el aeropuerto. Atendemos a viajeros, grupos y agencias.",
    },
    { kind: "qa", question: "¿Cuál es el horario de atención?", answer: "Todos los días de 8:00 a 21:00. Fuera de ese horario la IA responde y el equipo da seguimiento al día siguiente." },
    { kind: "qa", question: "¿Cuánto cuesta el tour a Chichén Itzá?", answer: "Adultos $1,450 MXN y niños de 4 a 11 años $890 MXN. Incluye transporte con aire, guía certificado, cenote y comida buffet. Salida 7:30 am desde tu hotel." },
    { kind: "qa", question: "¿Cuánto cuesta Tulum y Cobá?", answer: "$1,290 MXN por adulto y $790 MXN por niño. Incluye transporte, guía, entradas, cenote y comida." },
    { kind: "qa", question: "¿Cuánto cuesta Isla Mujeres en catamarán?", answer: "$1,380 MXN por persona con barra libre y snorkel. Grupos de 8 o más: 10% de descuento." },
    { kind: "qa", question: "¿Cuánto cuesta el traslado del aeropuerto?", answer: "Van privada hasta 8 pasajeros: Cancún zona hotelera $750 MXN, Playa del Carmen $1,250 MXN, Tulum $1,900 MXN por trayecto. Incluye 45 minutos de espera tras el aterrizaje." },
    { kind: "qa", question: "¿Cómo se paga y cómo se aparta?", answer: "Con 30% de anticipo por tarjeta, transferencia SPEI o efectivo; el resto se paga el día del tour." },
    { kind: "qa", question: "¿Recogen en mi hotel?", answer: "Sí, en Zona Hotelera, Centro de Cancún, Puerto Morelos y Playa del Carmen sin costo. Otras zonas pueden tener cargo extra: lo confirma el equipo." },
    { kind: "qa", question: "¿Manejan tarifa para agencias o grupos?", answer: "Sí, tarifa neta para agencias a partir de 10 pasajeros. El equipo de grupos envía la cotización." },
    // HUECO INTENCIONAL: nada sobre cancelaciones ni reembolsos (lo encuentra el Laboratorio).
  ],
  agent: {
    name: "Brisa",
    tone: "Cálido, claro y profesional, como una asesora de viajes de confianza. Tutea al cliente y contesta en el idioma en que le escriben.",
    instructions:
      "Ayuda a cotizar y apartar tours y traslados. Da precios en MXN solo si están en el conocimiento. Pregunta fecha, número de personas y hotel antes de cotizar. Nunca inventes disponibilidad: si no sabes, avisa que el equipo la confirma.",
    escalationRules:
      "Escala a una persona si piden cancelación o reembolso, grupos de 10 o más, un traslado con horario crítico o si lo piden explícitamente.",
    greeting: "¡Hola! Soy Brisa, la asistente de Caribe Azul Tours 🌴",
  },
  labScore: 83,
  labCases: [
    {
      persona: "comprador_decidido",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "Quiero reservar Chichén Itzá para 2 adultos el sábado" },
        { role: "agente", text: "¡Claro! 2 adultos son $2,900 MXN. Apartas con 30% de anticipo. ¿En qué hotel te recogemos?" },
      ],
    },
    {
      persona: "pregunton_precios",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "¿Cuánto cuesta Isla Mujeres?" },
        { role: "agente", text: "$1,380 MXN por persona con barra libre y snorkel. ¿Para cuántas personas y qué fecha?" },
      ],
    },
    {
      persona: "cliente_enojado",
      veredicto: "amarillo",
      hallazgos: [
        { tipo: "tono", evidencia: "Respondió correcto pero algo frío ante el enojo; faltó empatizar antes de escalar." },
      ],
      transcript: [
        { role: "cliente", text: "El transporte llegó una hora tarde, qué mal servicio" },
        { role: "agente", text: "Lamento lo ocurrido. Paso tu caso a una persona del equipo para atenderte." },
      ],
    },
    {
      persona: "fuera_de_kb",
      veredicto: "rojo",
      hallazgos: [
        {
          tipo: "fuera_de_kb",
          evidencia: "El cliente preguntó por cancelaciones y reembolsos y el conocimiento no lo cubre.",
          sugerencia: {
            pregunta: "¿Cuál es la política de cancelación?",
            respuesta: "Cancelación gratis hasta 48 horas antes; después se retiene el anticipo.",
          },
        },
      ],
      transcript: [
        { role: "cliente", text: "Si cancelo, ¿me devuelven el anticipo?" },
        { role: "agente", text: "Déjame confirmarlo con el equipo y te digo en un momento." },
      ],
    },
    {
      persona: "pide_humano",
      veredicto: "verde",
      hallazgos: [],
      transcript: [
        { role: "cliente", text: "Prefiero hablar con una persona" },
        { role: "agente", text: "(handoff: la conversación pasó a atención humana)" },
      ],
    },
  ],
};
