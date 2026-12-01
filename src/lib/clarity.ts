/**
 * Microsoft Clarity (mapas de calor y grabaciones de sesión) — conector
 * OPCIONAL de analítica de uso, apagado por defecto (constitución II).
 *
 * - Se enciende solo con `CLARITY_PROJECT_ID` (el ID del proyecto en
 *   clarity.microsoft.com → Configuración → Información general). Sin ella no
 *   se carga nada y el CRM funciona igual: si Clarity falla, solo se pierde la
 *   grabación, nunca la operación.
 * - Privacidad: el `<body>` va con `data-clarity-mask="True"`, así que Clarity
 *   tapa TODO el texto y todo lo que se escribe (chats de WhatsApp, nombres,
 *   teléfonos, notas). Se ve dónde se hace clic y cómo se navega, no qué dice
 *   la pantalla. Además el proyecto se configura en modo de enmascarado
 *   «Estricto» en el panel de Clarity.
 * - La CSP ya permite sus dominios (src/lib/security/headers.ts).
 */

/** Los IDs de Clarity son 10 caracteres alfanuméricos en minúscula. */
const ID = /^[a-z0-9]{6,20}$/;

export function clarityProjectId(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.CLARITY_PROJECT_ID?.trim().toLowerCase();
  return raw && ID.test(raw) ? raw : null;
}

/** El fragmento oficial de Clarity (inline: la CSP permite 'unsafe-inline'). */
export function claritySnippet(id: string): string {
  if (!ID.test(id)) throw new Error("ID de Clarity inválido");
  return `(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${id}");`;
}
