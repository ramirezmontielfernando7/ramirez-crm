CREATE UNIQUE INDEX member_org_id_uq ON "member"(organization_id, id);
--> statement-breakpoint
CREATE TABLE payment_permission_event (
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  member_id text NOT NULL,
  revision integer NOT NULL CONSTRAINT payment_permission_event_revision_check CHECK (revision > 0),
  member_role text NOT NULL CONSTRAINT payment_permission_event_member_role_check CHECK (member_role IN ('coordinador','asesor')),
  permissions text[] NOT NULL,
  actor text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, member_id, revision),
  CONSTRAINT payment_permission_member_fk FOREIGN KEY (organization_id, member_id)
    REFERENCES "member"(organization_id, id) ON DELETE CASCADE,
  CONSTRAINT payment_permission_scope_ck CHECK (
    (cardinality(permissions) = 0 OR 'payments.read' = ANY(permissions))
    AND permissions <@ ARRAY['payments.read','payments.create','payments.reconcile','payments.manage','payments.reports']
    AND (member_role <> 'asesor' OR permissions <@ ARRAY['payments.read','payments.create']))
);
--> statement-breakpoint
ALTER TABLE payment_permission_event ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE payment_permission_event FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aislamiento_por_organizacion ON payment_permission_event
  USING (organization_id=current_setting('app.org_id',true))
  WITH CHECK (organization_id=current_setting('app.org_id',true));
