-- Sin reconstrucción histórica: una etiqueta se reutiliza y NO prueba el origen.
CREATE TABLE IF NOT EXISTS contact_import_batch (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  member_count integer NOT NULL,
  created_count integer NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT contact_import_batch_org_id_uq UNIQUE (organization_id, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contact_import_batch_org_date_idx ON contact_import_batch(organization_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS contact_import_member (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  batch_id text NOT NULL,
  contact_id text NOT NULL,
  was_created boolean NOT NULL,
  CONSTRAINT contact_import_member_pk PRIMARY KEY (organization_id, batch_id, contact_id),
  CONSTRAINT contact_import_member_batch_fk FOREIGN KEY (organization_id, batch_id)
    REFERENCES contact_import_batch(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT contact_import_member_contact_fk FOREIGN KEY (organization_id, contact_id)
    REFERENCES contact(organization_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contact_import_member_org_contact_idx ON contact_import_member(organization_id, contact_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS contact_bulk_action (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  actor_user_id text REFERENCES "user"(id) ON DELETE SET NULL,
  action text NOT NULL,
  scope_label text NOT NULL,
  affected integer NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT contact_bulk_action_org_id_uq UNIQUE (organization_id, id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contact_bulk_action_org_date_idx ON contact_bulk_action(organization_id, created_at);
--> statement-breakpoint
ALTER TABLE contact ADD COLUMN IF NOT EXISTS trashed_by_action text,
  ADD COLUMN IF NOT EXISTS prospect_trashed_by_action text,
  ADD COLUMN IF NOT EXISTS prospect_paused_by_action text;
--> statement-breakpoint
DO $$
DECLARE t text; col text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contact_import_batch', 'contact_import_member', 'contact_bulk_action'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS aislamiento_por_organizacion ON %I', t);
    EXECUTE format('CREATE POLICY aislamiento_por_organizacion ON %I
      USING (organization_id = current_setting(''app.org_id'', true))
      WITH CHECK (organization_id = current_setting(''app.org_id'', true))', t);
  END LOOP;
  FOREACH col IN ARRAY ARRAY['trashed_by_action','prospect_trashed_by_action','prospect_paused_by_action'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'contact'::regclass AND conname = 'contact_' || col || '_fk') THEN
      EXECUTE format('ALTER TABLE contact ADD CONSTRAINT %I FOREIGN KEY (organization_id, %I)
        REFERENCES contact_bulk_action(organization_id, id) NOT VALID', 'contact_' || col || '_fk', col);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE contact VALIDATE CONSTRAINT contact_trashed_by_action_fk,
  VALIDATE CONSTRAINT contact_prospect_trashed_by_action_fk,
  VALIDATE CONSTRAINT contact_prospect_paused_by_action_fk;
