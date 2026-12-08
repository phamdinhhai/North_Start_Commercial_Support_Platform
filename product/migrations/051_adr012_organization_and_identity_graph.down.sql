-- Revert 051_adr012_organization_and_identity_graph

DROP TRIGGER IF EXISTS trg_crm_identity_link_no_delete ON crm_identity_link_record;
DROP FUNCTION IF EXISTS enforce_adr012_link_no_delete();

DROP TRIGGER IF EXISTS trg_crm_identity_unlink_append_only ON crm_identity_unlink_record;
DROP TRIGGER IF EXISTS trg_crm_customer_org_link_append_only ON crm_customer_organization_link;
DROP FUNCTION IF EXISTS enforce_adr012_identity_append_only();

DROP TABLE IF EXISTS crm_identity_unlink_record;
DROP TABLE IF EXISTS crm_identity_link_record;
DROP TABLE IF EXISTS crm_identity_candidate;
DROP TABLE IF EXISTS crm_customer_organization_link;
DROP TABLE IF EXISTS crm_organization;

ALTER TABLE crm_contact_point
  DROP COLUMN IF EXISTS is_shared_possible;
