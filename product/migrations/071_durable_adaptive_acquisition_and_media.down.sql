-- Rollback migration 071: remove durable adaptive acquisition, media asset, and lead form tables.

DROP TABLE IF EXISTS lead_form_submission_receipt;
DROP TABLE IF EXISTS lead_form_schema_revision;
DROP TABLE IF EXISTS media_asset_record;
DROP TABLE IF EXISTS adaptive_reconciled_record;
DROP TRIGGER IF EXISTS adaptive_route_receipt_append_only ON adaptive_route_receipt;
DROP FUNCTION IF EXISTS reject_adaptive_route_receipt_mutation();
DROP TABLE IF EXISTS adaptive_route_receipt;
DROP TABLE IF EXISTS adaptive_acquisition_job;
DROP TABLE IF EXISTS adaptive_acquisition_route;
