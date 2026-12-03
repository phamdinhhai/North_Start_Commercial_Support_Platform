DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pilot_meta_observation_admission) THEN
    RAISE EXCEPTION 'Refusing to remove Meta observation admissions';
  END IF;
END $$;
DROP TABLE pilot_meta_observation_admission;
