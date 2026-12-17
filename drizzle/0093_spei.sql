CREATE TABLE spei_profile (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  livemode boolean NOT NULL,
  contact_id text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  customer_id text,
  token_hash text,
  token_cipher text,
  token_iv text, token_tag text, key_version integer NOT NULL DEFAULT 1,
  balance bigint,
  synced_at timestamp,
  enabled boolean NOT NULL,
  creator text NOT NULL,
  UNIQUE(organization_id,account_id,livemode,contact_id),
  UNIQUE(token_hash),
  UNIQUE(organization_id,account_id,livemode,customer_id),
  FOREIGN KEY (organization_id,contact_id) REFERENCES contact(organization_id,id) ON DELETE NO ACTION
);
--> statement-breakpoint
ALTER TABLE spei_profile ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE spei_profile FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aislamiento_por_organizacion ON spei_profile USING (organization_id=current_setting('app.org_id',true)) WITH CHECK (organization_id=current_setting('app.org_id',true));
--> statement-breakpoint
CREATE INDEX spei_profile_contact ON spei_profile(organization_id,contact_id,created_at);
--> statement-breakpoint
CREATE TABLE spei_entry (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  livemode boolean NOT NULL,
  contact_id text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  source_id text NOT NULL,
  kind text NOT NULL,
  amount bigint NOT NULL,
  intent_id text,
  transaction_at timestamp NOT NULL,
  UNIQUE(organization_id,account_id,livemode,source_id),
  FOREIGN KEY (organization_id,contact_id) REFERENCES contact(organization_id,id) ON DELETE NO ACTION
);
--> statement-breakpoint
ALTER TABLE spei_entry ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE spei_entry FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aislamiento_por_organizacion ON spei_entry USING (organization_id=current_setting('app.org_id',true)) WITH CHECK (organization_id=current_setting('app.org_id',true));
--> statement-breakpoint
CREATE INDEX spei_entry_contact ON spei_entry(organization_id,contact_id,created_at);
--> statement-breakpoint
CREATE TABLE spei_order (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  livemode boolean NOT NULL,
  contact_id text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  reference text NOT NULL,
  remaining integer,
  amount integer NOT NULL,
  actor text NOT NULL,
  intent_id text,
  status text NOT NULL,
  fee integer,
  net integer,
  available_at timestamp,
  updated_at timestamp NOT NULL DEFAULT now(),
  UNIQUE(organization_id,account_id,livemode,reference),
  CHECK(amount BETWEEN 1000 AND 99999999),
  UNIQUE(organization_id,account_id,livemode,intent_id),
  FOREIGN KEY (organization_id,contact_id) REFERENCES contact(organization_id,id) ON DELETE NO ACTION
);
--> statement-breakpoint
ALTER TABLE spei_order ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE spei_order FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aislamiento_por_organizacion ON spei_order USING (organization_id=current_setting('app.org_id',true)) WITH CHECK (organization_id=current_setting('app.org_id',true));
--> statement-breakpoint
CREATE INDEX spei_order_contact ON spei_order(organization_id,contact_id,created_at);
--> statement-breakpoint
CREATE TABLE spei_audit (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  livemode boolean NOT NULL,
  contact_id text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  resource text NOT NULL,
  FOREIGN KEY (organization_id,contact_id) REFERENCES contact(organization_id,id) ON DELETE NO ACTION
);
--> statement-breakpoint
ALTER TABLE spei_audit ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE spei_audit FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aislamiento_por_organizacion ON spei_audit USING (organization_id=current_setting('app.org_id',true)) WITH CHECK (organization_id=current_setting('app.org_id',true));
--> statement-breakpoint
CREATE INDEX spei_audit_contact ON spei_audit(organization_id,contact_id,created_at);
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN stripe_account text;
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN stripe_live boolean;
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN intent_id text;
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN fee integer;
--> statement-breakpoint
ALTER TABLE payment_checkout ADD COLUMN net integer;

--> statement-breakpoint
ALTER TABLE payment_subscription ADD COLUMN stripe_account text;

--> statement-breakpoint
ALTER TABLE payment_subscription ADD COLUMN stripe_live boolean;

--> statement-breakpoint
ALTER TABLE payment_link ADD COLUMN stripe_account text;

--> statement-breakpoint
ALTER TABLE payment_link ADD COLUMN stripe_live boolean;
