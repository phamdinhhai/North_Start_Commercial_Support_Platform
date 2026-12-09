CREATE TABLE pilot_meta_observation_admission (
  id uuid PRIMARY KEY,
  lead_id uuid NOT NULL,
  workspace_id text NOT NULL,
  commercial_envelope_id uuid NOT NULL,
  native_observation_id text NOT NULL,
  provider_lead_id text NOT NULL,
  receipt_id uuid NOT NULL,
  actor text NOT NULL,
  idempotency_key text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (lead_id, workspace_id) REFERENCES lead(id, workspace_id),
  FOREIGN KEY (commercial_envelope_id, workspace_id) REFERENCES commercial_envelope(id, workspace_id),
  UNIQUE (workspace_id, native_observation_id, lead_id),
  UNIQUE (workspace_id, commercial_envelope_id),
  UNIQUE (workspace_id, lead_id, actor, idempotency_key)
);
CREATE INDEX pilot_meta_observation_admission_lead ON pilot_meta_observation_admission(workspace_id, lead_id, recorded_at DESC);
CREATE TRIGGER pilot_meta_observation_admission_immutable BEFORE UPDATE OR DELETE ON pilot_meta_observation_admission FOR EACH ROW EXECUTE FUNCTION reject_pilot_closure_rewrite();
CREATE TRIGGER pilot_meta_observation_admission_no_truncate BEFORE TRUNCATE ON pilot_meta_observation_admission FOR EACH STATEMENT EXECUTE FUNCTION reject_pilot_closure_rewrite();
