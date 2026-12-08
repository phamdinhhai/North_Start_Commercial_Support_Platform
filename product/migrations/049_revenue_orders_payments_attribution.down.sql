-- Rollback 049_revenue_orders_payments_attribution

DROP TRIGGER IF EXISTS no_truncate_attribution_record ON attribution_record;
DROP TRIGGER IF EXISTS immutable_attribution_record ON attribution_record;
DROP TABLE IF EXISTS attribution_record;

DROP TRIGGER IF EXISTS no_truncate_crm_payment_evidence ON crm_payment_evidence;
DROP TRIGGER IF EXISTS protect_crm_payment_evidence_mutation ON crm_payment_evidence;
DROP TABLE IF EXISTS crm_payment_evidence;
DROP FUNCTION IF EXISTS protect_payment_evidence_history();

DROP TABLE IF EXISTS crm_order;
