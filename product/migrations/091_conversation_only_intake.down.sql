ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_check;
ALTER TABLE source_receipt ADD CONSTRAINT source_receipt_check CHECK (
  (quarantine_reason IS NULL AND lead_id IS NOT NULL AND envelope_id IS NOT NULL) OR
  (quarantine_reason IS NOT NULL AND lead_id IS NULL AND envelope_id IS NULL)
);
ALTER TABLE source_receipt DROP CONSTRAINT IF EXISTS source_receipt_disposition_check;
ALTER TABLE source_receipt ADD CONSTRAINT source_receipt_disposition_check
  CHECK (disposition IN ('stored','object_aligned','distinct_event','unknown'));
