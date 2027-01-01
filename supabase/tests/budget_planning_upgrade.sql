-- Run against an isolated database at the immediately preceding migration.
-- The fixture, migration, and assertions are rolled back together.
BEGIN;

INSERT INTO public.users (id, email) VALUES
  ('21000000-0000-0000-0000-000000000001', 'single@example.test'),
  ('21000000-0000-0000-0000-000000000002', 'member-a@example.test'),
  ('21000000-0000-0000-0000-000000000003', 'member-b@example.test'),
  ('21000000-0000-0000-0000-000000000004', 'custom@example.test');
INSERT INTO public.households (id, name) VALUES
  ('22000000-0000-0000-0000-000000000001', 'Single'),
  ('22000000-0000-0000-0000-000000000002', 'Shared'),
  ('22000000-0000-0000-0000-000000000003', 'Flexible');
INSERT INTO public.household_members (household_id, user_id, role) VALUES
  ('22000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', 'owner'),
  ('22000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000002', 'owner'),
  ('22000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000003', 'member'),
  ('22000000-0000-0000-0000-000000000003', '21000000-0000-0000-0000-000000000004', 'owner');
INSERT INTO public.categories (id, user_id, household_id, name, group_key, is_group, default_monthly_budget_cents) VALUES
  ('23000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', 'Essentials', 'needs', true, 0),
  ('23000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', 'Occasional', 'bigWants', true, 0),
  ('23000000-0000-0000-0000-000000000003', '21000000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000002', 'Essentials', 'needs', true, 0),
  ('23000000-0000-0000-0000-000000000004', '21000000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000002', 'Occasional', 'bigWants', true, 0),
  ('23000000-0000-0000-0000-000000000005', '21000000-0000-0000-0000-000000000004', '22000000-0000-0000-0000-000000000003', 'Flexible spending', 'custom', true, 0),
  ('23000000-0000-0000-0000-000000000006', '21000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', 'Example item', 'needs', false, 12000),
  ('23000000-0000-0000-0000-000000000007', '21000000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000002', 'Income', 'income', true, 0);
INSERT INTO public.category_budget_periods (household_id, category_id, year, start_month, amount_cents)
VALUES ('22000000-0000-0000-0000-000000000001', '23000000-0000-0000-0000-000000000006', 2025, 6, 14000);
INSERT INTO public.accounts (id, user_id, household_id, name, type, source, current_balance_cents) VALUES
  ('24000000-0000-0000-0000-000000000001', '21000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', 'Single account', 'depository', 'manual', 20000),
  ('24000000-0000-0000-0000-000000000002', '21000000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000002', 'Shared account', 'depository', 'manual', 25000);
INSERT INTO public.transactions (user_id, household_id, account_id, date, amount_cents, description) VALUES
  ('21000000-0000-0000-0000-000000000001', '22000000-0000-0000-0000-000000000001', '24000000-0000-0000-0000-000000000001', '2025-01-01', -10000, 'Income A'),
  ('21000000-0000-0000-0000-000000000002', '22000000-0000-0000-0000-000000000002', '24000000-0000-0000-0000-000000000002', '2025-01-01', -12000, 'Income A'),
  ('21000000-0000-0000-0000-000000000003', '22000000-0000-0000-0000-000000000002', '24000000-0000-0000-0000-000000000002', '2025-01-02', -8000, 'Income B');

\ir ../migrations/20260823000000_budget_planning_behavior.sql

DO $$
BEGIN
  IF (SELECT planning_behavior FROM public.categories WHERE id = '23000000-0000-0000-0000-000000000002') <> 'tracking'
     OR (SELECT planning_behavior FROM public.categories WHERE id = '23000000-0000-0000-0000-000000000005') <> 'recurring' THEN
    RAISE EXCEPTION 'Legacy group behaviors were not preserved';
  END IF;
  IF NOT (SELECT reserve_enabled FROM public.households WHERE id = '22000000-0000-0000-0000-000000000001')
     OR NOT (SELECT reserve_enabled FROM public.households WHERE id = '22000000-0000-0000-0000-000000000002')
     OR (SELECT reserve_enabled FROM public.households WHERE id = '22000000-0000-0000-0000-000000000003') THEN
    RAISE EXCEPTION 'Reserve defaults do not reflect existing configurations';
  END IF;
  IF (SELECT reserve_group_ids FROM public.households WHERE id = '22000000-0000-0000-0000-000000000001')
       <> ARRAY['23000000-0000-0000-0000-000000000001'::uuid]
     OR (SELECT amount_cents FROM public.category_budget_periods WHERE category_id = '23000000-0000-0000-0000-000000000006') <> 14000 THEN
    RAISE EXCEPTION 'Reserve groups or historical budget changed unexpectedly';
  END IF;
  IF (SELECT sum(amount_cents) FROM public.transactions WHERE household_id = '22000000-0000-0000-0000-000000000002') <> -20000 THEN
    RAISE EXCEPTION 'Historical income changed unexpectedly';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '21000000-0000-0000-0000-000000000001', true);
DO $$
DECLARE updated_count integer;
BEGIN
  UPDATE public.households SET reserve_months = 6 WHERE id = '22000000-0000-0000-0000-000000000001';
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN RAISE EXCEPTION 'Household member could not update reserve settings'; END IF;
  UPDATE public.households SET reserve_months = 6 WHERE id = '22000000-0000-0000-0000-000000000002';
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 0 THEN RAISE EXCEPTION 'Household isolation failed'; END IF;
END $$;
RESET ROLE;

ROLLBACK;
