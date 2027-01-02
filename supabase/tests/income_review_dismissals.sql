BEGIN;
INSERT INTO public.users (id, email) VALUES
  ('c1000000-0000-0000-0000-000000000001', 'owner@example.test'),
  ('c1000000-0000-0000-0000-000000000002', 'other@example.test');
INSERT INTO public.households (id, name) VALUES
  ('c2000000-0000-0000-0000-000000000001', 'Household'),
  ('c2000000-0000-0000-0000-000000000002', 'Other');
INSERT INTO public.household_members (household_id, user_id, role) VALUES
  ('c2000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'owner'),
  ('c2000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000002', 'owner');
INSERT INTO public.accounts (id, user_id, household_id, name, type, source) VALUES
  ('c3000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'Account', 'depository', 'manual');
INSERT INTO public.transactions (id, user_id, household_id, account_id, date, amount_cents, description, pending, source) VALUES
  ('c4000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', '2027-01-01', -1000, 'First deposit', false, 'manual'),
  ('c4000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', '2027-01-02', -2000, 'Second deposit', false, 'manual'),
  ('c4000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', '2027-01-03', 500, 'Expense', false, 'manual'),
  ('c4000000-0000-0000-0000-000000000004', 'c1000000-0000-0000-0000-000000000001', 'c2000000-0000-0000-0000-000000000001', 'c3000000-0000-0000-0000-000000000001', '2027-01-04', -500, 'Pending', true, 'manual');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', true);
SELECT public.set_transaction_income_source('c2000000-0000-0000-0000-000000000001',
  'c4000000-0000-0000-0000-000000000001', 'Example', ARRAY['d:deposit']);
SELECT public.set_income_review_dismissed('c2000000-0000-0000-0000-000000000001',
  ARRAY['c4000000-0000-0000-0000-000000000001'::uuid], true);
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM public.income_review_dismissals) = 1, 'one deposit dismissed';
  ASSERT (SELECT count(*) FROM public.transaction_income_sources) = 1, 'payer unchanged';
  ASSERT (SELECT count(*) FROM public.income_source_matches) = 1, 'suggestions unchanged';
  ASSERT (SELECT amount_cents FROM public.transactions WHERE id = 'c4000000-0000-0000-0000-000000000001') = -1000, 'transaction unchanged';
  BEGIN
    PERFORM public.set_income_review_dismissed('c2000000-0000-0000-0000-000000000001',
      ARRAY['c4000000-0000-0000-0000-000000000002'::uuid, 'c4000000-0000-0000-0000-000000000003'::uuid], true);
    RAISE EXCEPTION 'Mixed selection unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Mixed selection unexpectedly accepted' THEN RAISE; END IF;
  END;
  ASSERT (SELECT count(*) FROM public.income_review_dismissals) = 1, 'invalid batch is atomic';
  BEGIN
    PERFORM public.set_income_review_dismissed('c2000000-0000-0000-0000-000000000001',
      ARRAY['c4000000-0000-0000-0000-000000000004'::uuid], true);
    RAISE EXCEPTION 'Pending deposit unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Pending deposit unexpectedly accepted' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.income_review_dismissals (household_id, transaction_id)
      VALUES ('c2000000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'Direct write unexpectedly accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$$;
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000002', true);
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.income_review_dismissals), 'other household cannot read dismissals';
  BEGIN
    PERFORM public.set_income_review_dismissed('c2000000-0000-0000-0000-000000000001',
      ARRAY['c4000000-0000-0000-0000-000000000001'::uuid], false);
    RAISE EXCEPTION 'Cross-household update unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'Cross-household update unexpectedly accepted' THEN RAISE; END IF;
  END;
END;
$$;
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', true);
SELECT public.set_income_review_dismissed('c2000000-0000-0000-0000-000000000001',
  ARRAY['c4000000-0000-0000-0000-000000000001'::uuid], false);
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.income_review_dismissals), 'restored';
  ASSERT (SELECT count(*) FROM public.transaction_income_sources) = 1, 'payer still unchanged';
END;
$$;
ROLLBACK;
