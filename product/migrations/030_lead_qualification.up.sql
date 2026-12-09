CREATE TABLE pilot_lead_qualification (
  id uuid PRIMARY KEY,
  lead_id uuid NOT NULL,
  workspace_id text NOT NULL,
  actor text NOT NULL,
  native_observation_id text NOT NULL,
  provider_lead_id text NOT NULL,
  source_evidence_ref uuid NOT NULL,
  contact_kind text NOT NULL CHECK (contact_kind IN ('phone','email','unknown')),
  contact_value_digest text,
  requirements_digest text,
  contact_available boolean NOT NULL DEFAULT false,
  contact_validity text NOT NULL CHECK (contact_validity IN ('valid','invalid','unknown')),
  decision text NOT NULL CHECK (decision IN ('qualified','rejected','deferred')),
  expected_lead_version integer NOT NULL CHECK (expected_lead_version > 0),
  idempotency_key text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id),
  FOREIGN KEY (source_evidence_ref, workspace_id) REFERENCES commercial_envelope(id, workspace_id),
  CHECK ((contact_kind = 'unknown' AND contact_available = false AND contact_value_digest IS NULL) OR (contact_kind <> 'unknown' AND contact_available = true AND contact_value_digest IS NOT NULL AND contact_value_digest ~ '^[A-Za-z0-9._-]{1,64}:[a-f0-9]{64}$')),
  CHECK (length(native_observation_id) BETWEEN 1 AND 256),
  CHECK (length(provider_lead_id) BETWEEN 1 AND 256),
  CHECK (length(idempotency_key) BETWEEN 1 AND 256),
  CHECK (requirements_digest IS NULL OR requirements_digest ~ '^[A-Za-z0-9._-]{1,64}:[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX pilot_lead_qualification_intent ON pilot_lead_qualification(workspace_id, lead_id, actor, idempotency_key);
CREATE INDEX pilot_lead_qualification_latest ON pilot_lead_qualification(workspace_id, lead_id, recorded_at DESC, id DESC);
CREATE TRIGGER pilot_lead_qualification_immutable BEFORE UPDATE OR DELETE ON pilot_lead_qualification FOR EACH ROW EXECUTE FUNCTION reject_pilot_closure_rewrite();
CREATE TRIGGER pilot_lead_qualification_no_truncate BEFORE TRUNCATE ON pilot_lead_qualification FOR EACH STATEMENT EXECUTE FUNCTION reject_pilot_closure_rewrite();
