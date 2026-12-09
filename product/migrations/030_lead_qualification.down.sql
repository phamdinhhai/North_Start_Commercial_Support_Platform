DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pilot_lead_qualification) THEN
    RAISE EXCEPTION 'Refusing to remove persisted lead qualification decisions';
  END IF;
END $$;
DROP TABLE pilot_lead_qualification;
