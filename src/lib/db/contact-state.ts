import { and, isNull, sql } from "drizzle-orm";
import { contact, lead } from "./schema";

/** Operación diaria. Los históricos de chat, etapas y pagos NO se filtran. */
export function activeProspectContact() {
  return and(
    isNull(contact.trashedByAction),
    isNull(contact.prospectPausedByAction),
    isNull(contact.prospectTrashedByAction)
  )!;
}

/** Embudo o escritura sobre una ficha sin JOIN con contact. */
export function activeLead() {
  return sql`exists (select 1 from "contact" c_activo
    where c_activo.organization_id = ${lead.organizationId}
      and c_activo.id = ${lead.contactId}
      and c_activo.trashed_by_action is null
      and c_activo.prospect_paused_by_action is null
      and c_activo.prospect_trashed_by_action is null)`;
}
