-- Run against an isolated database after all migrations.
BEGIN;

INSERT INTO public.users (id, email) VALUES
  ('31000000-0000-0000-0000-000000000001', 'fresh@example.test');
INSERT INTO public.households (id, name) VALUES
  ('32000000-0000-0000-0000-000000000001', 'New household');
INSERT INTO public.categories (id, user_id, household_id, name, is_group, planning_behavior) VALUES
  ('33000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'Everyday', true, 'recurring'),
  ('33000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'Optional purchases', true, 'tracking');

DO $$
BEGIN
  IF (SELECT reserve_enabled FROM public.households WHERE id = '32000000-0000-0000-0000-000000000001')
     OR (SELECT reserve_months FROM public.households WHERE id = '32000000-0000-0000-0000-000000000001') <> 12
     OR cardinality((SELECT reserve_group_ids FROM public.households WHERE id = '32000000-0000-0000-0000-000000000001')) <> 0 THEN
    RAISE EXCEPTION 'Fresh household reserve defaults are incorrect';
  END IF;
  BEGIN
    UPDATE public.categories SET planning_behavior = 'invalid' WHERE id = '33000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'Invalid planning behavior was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
