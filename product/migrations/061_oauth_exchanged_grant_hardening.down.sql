ALTER TABLE oauth_exchanged_grant
  DROP CONSTRAINT IF EXISTS fk_oauth_exchanged_grant_workspace;

DELETE FROM oauth_exchanged_grant WHERE ciphertext IS NULL;

ALTER TABLE oauth_exchanged_grant
  ALTER COLUMN ciphertext SET NOT NULL,
  ALTER COLUMN status DROP DEFAULT;
