DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM connector_credential) THEN
    RAISE EXCEPTION 'Refusing to drop connector_credential while configured or revoked credentials exist';
  END IF;
END $$;
DROP TABLE IF EXISTS connector_credential;
