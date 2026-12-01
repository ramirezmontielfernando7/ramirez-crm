# Fotos y notas de voz para la IA — guía

Antes, el agente solo leía texto: si el cliente mandaba una nota de voz o una
foto, no la veía y contestaba al mensaje anterior. Ahora:

| El cliente manda | Qué pasa | Qué hay que instalar |
|---|---|---|
| **Foto** (con o sin texto) | El agente la VE y contesta sobre ella (las 3 más recientes del chat). | Nada: la ve el mismo modelo (Claude Haiku en Bedrock ve fotos; costo < 1 centavo MXN por foto, contra el tope del plan). Con un modelo que no ve (p. ej. `gpt-oss`) recibe el aviso «mandó una foto» y pide que se la describan. |
| **Nota de voz** | Se transcribe UNA vez al llegar (aunque el agente esté apagado), el texto aparece debajo del audio en la Bandeja y el agente contesta a lo que dijo. | Un servicio de transcripción (abajo). Sin él, el agente sabe que llegó un audio y pide que lo escriban. |
| Video, documento, sticker, ubicación | El agente sabe QUÉ llegó (y el texto que lo acompaña). | Nada. |

Si la transcripción falla, el agente no se cuelga: pide que lo escriban y no
se reintenta ese audio por una hora.

## El servicio de transcripción

Cualquier servicio que hable la API de OpenAI (`POST /v1/audio/transcriptions`):

1. **Recomendado (gratis): Whisper en tu servidor.** Contenedor
   [speaches](https://github.com/speaches-ai/speaches) (faster-whisper, MIT)
   con el modelo de Hugging Face `deepdml/faster-whisper-large-v3-turbo-ct2`
   (muy bueno en español). En CPU, una nota de 30 s tarda unos segundos;
   mídelo en tu servidor. Si va lento, usa `Systran/faster-whisper-small`.
2. **En la nube:** Groq (`https://api.groq.com/openai`, modelo
   `whisper-large-v3-turbo`) u OpenAI (`whisper-1`), con
   `TRANSCRIBE_API_TOKEN`. Es un tercero: el audio sale de tu servidor.

### Respaldo con Amazon Transcribe (opcional, apagado)

Si el servicio principal falla o no contesta, la nota de voz se manda a
Amazon Transcribe (streaming, sin S3; solo ogg/opus, que es lo que manda
WhatsApp). Si Whisper contesta, Amazon ni se toca y no cuesta nada.

Para encenderlo basta con poner en la app (Coolify → variables) las llaves
de un usuario IAM que SOLO tenga `transcribe:StartStreamTranscription`
(no es la llave de API de Bedrock) y redeploy:

```bash
TRANSCRIBE_AWS_ACCESS_KEY_ID=...
TRANSCRIBE_AWS_SECRET_ACCESS_KEY=...
# opcionales: TRANSCRIBE_AWS_REGION=us-east-1  TRANSCRIBE_AWS_LANGUAGE=es-US
```

Cuesta ~0.024 USD por minuto de audio (créditos de AWS). Sin las llaves todo
sigue igual. Adaptador: `src/lib/ai/transcription-aws.ts`; la decisión
«Whisper primero, Amazon después» es `transcribeVoiceNote` en
`src/server/media-understanding/`.

### Coolify

1. Nuevo recurso → Docker Image `ghcr.io/speaches-ai/speaches:latest-cpu`
   (fija una versión probada), nombre `vocero-voz`, en la misma red que la
   app, SIN dominio público. Volumen persistente en
   `/home/ubuntu/.cache/huggingface/hub` (ahí se guarda el modelo). Límites:
   3 GB de RAM y 2 CPU.
2. Descarga el modelo una vez (desde la terminal del contenedor):
   `curl -X POST http://localhost:8000/v1/models/deepdml/faster-whisper-large-v3-turbo-ct2`
3. En la app: `TRANSCRIBE_BASE_URL=http://vocero-voz:8000` y redeploy.

### docker compose

`docker compose --profile voz up -d`, descarga el modelo (paso 2 de arriba
con `docker compose exec voz …`) y en `.env`:
`TRANSCRIBE_BASE_URL=http://voz:8000`.

## Para desarrolladores

- Adaptador: `src/lib/ai/transcription.ts` (jamás lanza; el token solo en el
  header; nunca registra audio ni texto).
- Única puerta: `src/server/media-understanding/` (`ensureTranscript`, una
  sola transcripción en curso por audio; el texto en
  `media_asset.payload.transcript`; `imageForModel`; `describeInboundMedia`).
- Turno del agente: `buildTurnHistory` en `src/server/ai/pipeline.ts`.
- Fotos al modelo: `ChatMessage.images` (`src/lib/ai/index.ts`, se quitan
  si `supportsVision` dice que el modelo no ve) y bloques `image` en
  `anthropic-messages.ts`.
- Bandeja: `media.transcript` en el DTO y el evento SSE `message.updated`.
- Pruebas: `tests/unit/voz-y-fotos.test.ts` y `scripts/e2e-voz-y-fotos.mjs`
  (mock de transcripción en `/api/dev/ai-mock/v1/audio/transcriptions`).
