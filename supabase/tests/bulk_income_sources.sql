BEGIN;

INSERT INTO public.users (id, email) VALUES
  ('b1000000-0000-0000-0000-000000000001', 'owner@example.test'),
  ('b1000000-0000-0000-0000-000000000002', 'other@example.test');
INSERT INTO public.households (id, name) VALUES
  ('b2000000-0000-0000-0000-000000000001', 'Household'),
  ('b2000000-0000-0000-0000-000000000002', 'Other');
INSERT INTO public.household_members (household_id, user_id, role) VALUES
  ('b2000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'owner'),
  ('b2000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'owner');
INSERT INTO public.accounts (id, user_id, household_id, name, type, source) VALUES
  ('b3000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'Account', 'depository', 'manual');
INSERT INTO public.transactions (id, user_id, household_id, account_id, date, amount_cents, description, pending, source) VALUES
  ('b4000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001', '2027-01-01', -1000, 'Deposit one', false, 'manual'),
  ('b4000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001', '2027-01-02', -2000, 'Deposit two', false, 'manual'),
  ('b4000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001', '2027-01-03', 1000, 'Expense', false, 'manual');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', true);
SELECT public.set_bulk_transaction_income_sources(
  'b2000000-0000-0000-0000-000000000001', 'Example',
  '[{"transaction_id":"b4000000-0000-0000-0000-000000000001","match_keys":["d:deposit one"]},{"transaction_id":"b4000000-0000-0000-0000-000000000002","match_keys":["d:deposit two"]}]'::jsonb
);
DO $$
DECLARE payer uuid;
BEGIN
  SELECT id INTO payer FROM public.income_sources WHERE name = 'Example';
  ASSERT (SELECT count(*) FROM public.transactions_with_payer WHERE income_source_id = payer) = 2, 'payer view filters both deposits';
  ASSERT (SELECT count(*) FROM public.income_source_matches WHERE income_source_id = payer) = 2, 'suggestion matches updated';
  BEGIN
    PERFORM public.set_bulk_transaction_income_sources(
      'b2000000-0000-0000-0000-000000000001', 'New',
      '[{"transaction_id":"b4000000-0000-0000-0000-000000000001","match_keys":[]},{"transaction_id":"b4000000-0000-0000-0000-000000000003","match_keys":[]}]'::jsonb
    );
    RAISE EXCEPTION 'Mixed selection unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Mixed selection unexpectedly accepted' THEN RAISE; END IF;
  END;
  ASSERT NOT EXISTS (SELECT 1 FROM public.income_sources WHERE name = 'New'), 'failed batch rolled back';
  ASSERT (SELECT count(*) FROM public.transaction_income_sources WHERE income_source_id = payer) = 2, 'old assignments retained';
END;
$$;
SELECT public.set_bulk_transaction_income_sources(
  'b2000000-0000-0000-0000-000000000001', NULL,
  '[{"transaction_id":"b4000000-0000-0000-0000-000000000001","match_keys":[]}]'::jsonb
);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM public.transaction_income_sources) = 1, 'only selected payer removed';
  ASSERT (SELECT count(*) FROM public.income_source_matches) = 1, 'only selected suggestions removed';
END;
$$;
SELECT set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000002', true);
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.transactions_with_payer), 'other household cannot read deposits';
  BEGIN
    PERFORM public.set_bulk_transaction_income_sources(
      'b2000000-0000-0000-0000-000000000001', 'Intruder',
      '[{"transaction_id":"b4000000-0000-0000-0000-000000000002","match_keys":[]}]'::jsonb
    );
    RAISE EXCEPTION 'Cross-household update unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Cross-household update unexpectedly accepted' THEN RAISE; END IF;
  END;
END;
$$;
ROLLBACK;
