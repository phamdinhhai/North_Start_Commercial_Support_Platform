DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM synthetic_provider_credential) THEN
    RAISE EXCEPTION 'Refusing to remove configured or revoked synthetic credentials';
  END IF;
END $$;
DROP TABLE synthetic_provider_credential;
