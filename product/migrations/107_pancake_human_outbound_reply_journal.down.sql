-- Rollback Migration 107: Durable Human Outbound Reply Journal

DROP TRIGGER IF EXISTS trg_outbound_dispatch_event_no_truncate ON outbound_message_dispatch_event;
DROP TRIGGER IF EXISTS trg_outbound_dispatch_event_append_only ON outbound_message_dispatch_event;
DROP FUNCTION IF EXISTS outbound_message_dispatch_event_append_only_guard();

DROP INDEX IF EXISTS idx_outbound_dispatch_event_ws;
DROP TABLE IF EXISTS outbound_message_dispatch_event;

DROP INDEX IF EXISTS idx_outbound_dispatch_state;
DROP INDEX IF EXISTS idx_outbound_dispatch_conv;
DROP TABLE IF EXISTS outbound_message_dispatch;
