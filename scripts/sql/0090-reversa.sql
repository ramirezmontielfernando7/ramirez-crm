-- Solo tras detener los trabajadores y comprobar que no hay importaciones activas.
DO $$
BEGIN
  IF to_regclass('public.contact_import_job') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM contact_import_job WHERE status NOT IN ('done','failed')) THEN
      RAISE EXCEPTION 'Todavía hay importaciones activas';
    END IF;
    DROP TABLE contact_import_job;
  END IF;
END $$;
