BEGIN;

INSERT INTO public.users (id, email) VALUES
  ('e697fa13-68a0-4bdb-93a4-000000000001', 'source-a@example.test'),
  ('e697fa13-68a0-4bdb-93a4-000000000002', 'source-b@example.test');
INSERT INTO public.households (id, name) VALUES
  ('e697fa13-68a0-4bdb-93a4-000000000003', 'Household A'),
  ('e697fa13-68a0-4bdb-93a4-000000000004', 'Household B');
INSERT INTO public.household_members (household_id, user_id, role) VALUES
  ('e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000001', 'owner'),
  ('e697fa13-68a0-4bdb-93a4-000000000004', 'e697fa13-68a0-4bdb-93a4-000000000002', 'owner');
INSERT INTO public.accounts (id, user_id, household_id, name, type, source) VALUES
  ('e697fa13-68a0-4bdb-93a4-000000000005', 'e697fa13-68a0-4bdb-93a4-000000000001', 'e697fa13-68a0-4bdb-93a4-000000000003', 'Account', 'depository', 'manual');
INSERT INTO public.transactions (id, user_id, household_id, account_id, date, amount_cents, description, pending, source) VALUES
  ('e697fa13-68a0-4bdb-93a4-000000000006', 'e697fa13-68a0-4bdb-93a4-000000000001', 'e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000005', '2027-01-01', -10000, 'Example payroll', false, 'manual'),
  ('e697fa13-68a0-4bdb-93a4-000000000007', 'e697fa13-68a0-4bdb-93a4-000000000001', 'e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000005', '2027-01-02', -10000, 'Pending', true, 'manual');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'e697fa13-68a0-4bdb-93a4-000000000001', true);
SELECT public.set_transaction_income_source('e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000006', 'Example', ARRAY['d:example payroll']);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.transaction_income_sources WHERE transaction_id = 'e697fa13-68a0-4bdb-93a4-000000000006') THEN
    RAISE EXCEPTION 'Source was not saved';
  END IF;
  BEGIN
    PERFORM public.set_transaction_income_source('e697fa13-68a0-4bdb-93a4-000000000004', 'e697fa13-68a0-4bdb-93a4-000000000006', 'Bad', ARRAY[]::text[]);
    RAISE EXCEPTION 'Cross-household write succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Cross-household write succeeded' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.set_transaction_income_source('e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000007', 'Bad', ARRAY[]::text[]);
    RAISE EXCEPTION 'Pending attribution succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Pending attribution succeeded' THEN RAISE; END IF;
  END;
  IF has_table_privilege('authenticated', 'public.transaction_income_sources', 'INSERT') THEN
    RAISE EXCEPTION 'Direct attribution writes must be restricted';
  END IF;
END $$;

SELECT public.set_transaction_income_source('e697fa13-68a0-4bdb-93a4-000000000003', 'e697fa13-68a0-4bdb-93a4-000000000006', 'Corrected', ARRAY['d:example payroll']);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.income_source_matches WHERE match_key = 'd:example payroll') <> 1
    OR NOT EXISTS (SELECT 1 FROM public.income_source_matches m JOIN public.income_sources s ON s.id = m.income_source_id WHERE m.match_key = 'd:example payroll' AND s.name = 'Corrected') THEN
    RAISE EXCEPTION 'Correcting a source did not correct its learned match';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', 'e697fa13-68a0-4bdb-93a4-000000000002', true);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.income_sources)
    OR EXISTS (SELECT 1 FROM public.transaction_income_sources)
    OR EXISTS (SELECT 1 FROM public.income_source_matches) THEN
    RAISE EXCEPTION 'Income source data leaked across households';
  END IF;
END $$;
ROLLBACK;
