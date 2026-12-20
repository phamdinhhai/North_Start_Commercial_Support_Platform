-- Migration 098 DOWN: Revert rebuildable conversation_head_projection read model
DROP TRIGGER IF EXISTS trg_source_receipt_maintain_conv_head ON source_receipt;
DROP FUNCTION IF EXISTS fn_maintain_conversation_head_projection();
DROP TABLE IF EXISTS conversation_head_projection;
