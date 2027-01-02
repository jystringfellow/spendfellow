-- Run against a disposable database with all migrations applied; everything is rolled back.
BEGIN;

INSERT INTO public.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'owner@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'outsider@example.test');
INSERT INTO public.households (id, name) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'Test household');
INSERT INTO public.household_members (household_id, user_id, role) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'owner');
INSERT INTO public.accounts (id, user_id, household_id, name, type, source) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Account', 'depository', 'manual');
INSERT INTO public.categories (id, user_id, household_id, name) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Memberships'),
  ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'Supplies');
INSERT INTO public.transactions (id, user_id, household_id, account_id, category_id, date, description, amount_cents, pending, source) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '2027-01-05', 'Club', 12000, false, 'manual'),
  ('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', NULL, '2027-01-06', 'Store', 9000, false, 'manual'),
  ('d0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', NULL, '2027-01-07', 'Deposit', -5000, false, 'manual');
INSERT INTO public.transaction_splits (household_id, transaction_id, category_id, amount_cents) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 6000),
  ('b0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 3000);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000001', true);

CREATE FUNCTION pg_temp.link(charge uuid, item uuid, name text, cents bigint, category uuid DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  SELECT public.link_recurring_charge('b0000000-0000-0000-0000-000000000001', charge, item, name, 'yearly',
    'c0000000-0000-0000-0000-000000000001', cents, category, '2027-01-01', 12);
$$;

CREATE FUNCTION pg_temp.rejects(statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    RETURN;
  END;
  RAISE EXCEPTION 'Expected rejection: %', statement;
END;
$$;

DO $$
DECLARE club uuid; supplies uuid;
BEGIN
  PERFORM pg_temp.link('d0000000-0000-0000-0000-000000000001', NULL, 'Club dues', 7000);
  SELECT id INTO club FROM public.recurring_values WHERE name = 'Club dues';
  ASSERT club IS NOT NULL, 'item created with the link';
  ASSERT (SELECT category_id FROM public.recurring_charge_links WHERE recurring_value_id = club)
    = 'c0000000-0000-0000-0000-000000000001', 'category preserved on the link';

  -- A second item may take the rest, but never more than the charge.
  PERFORM pg_temp.rejects(format('SELECT pg_temp.link(%L, NULL, %L, 5001)', 'd0000000-0000-0000-0000-000000000001', 'Extra'));
  ASSERT NOT EXISTS (SELECT 1 FROM public.recurring_values WHERE name = 'Extra'), 'failed link creates no item';
  PERFORM pg_temp.link('d0000000-0000-0000-0000-000000000001', NULL, 'Extra', 5000);
  PERFORM pg_temp.rejects(format('SELECT pg_temp.link(%L, %L, NULL, 1)', 'd0000000-0000-0000-0000-000000000001', club));

  -- Splits are limited per part.
  PERFORM pg_temp.rejects(format('SELECT pg_temp.link(%L, %L, NULL, 3001, %L)',
    'd0000000-0000-0000-0000-000000000002', club, 'c0000000-0000-0000-0000-000000000002'));
  PERFORM pg_temp.link('d0000000-0000-0000-0000-000000000002', club, NULL, 3000, 'c0000000-0000-0000-0000-000000000002');
  ASSERT (SELECT was_split FROM public.recurring_charge_links WHERE transaction_id = 'd0000000-0000-0000-0000-000000000002'),
    'split provenance recorded';
  ASSERT NOT (SELECT was_split FROM public.recurring_charge_links WHERE transaction_id = 'd0000000-0000-0000-0000-000000000001' AND recurring_value_id = club),
    'unsplit link recorded';
  PERFORM pg_temp.rejects(format('SELECT pg_temp.link(%L, %L, NULL, 100)', 'd0000000-0000-0000-0000-000000000003', club));

  PERFORM public.set_recurring_value_ended('b0000000-0000-0000-0000-000000000001', club, '2026-11-01', true);
  PERFORM pg_temp.rejects(format('SELECT public.set_recurring_value_ended(%L, %L, %L, false)',
    'b0000000-0000-0000-0000-000000000001', club, '2026-10-01'));
  PERFORM public.set_recurring_value_ended('b0000000-0000-0000-0000-000000000001', club, '2027-03-01', false);
  ASSERT (SELECT ended_month IS NULL AND ended_intervals =
    '[{"ended_month":"2026-11-01","resumed_month":"2027-03-01"}]'::jsonb
    FROM public.recurring_values WHERE id = club), 'resume preserves the ended interval';
  PERFORM pg_temp.rejects(format('SELECT public.set_recurring_value_ended(%L, %L, %L, true)',
    'b0000000-0000-0000-0000-000000000001', club, '2027-02-01'));
  PERFORM public.set_recurring_value_ended('b0000000-0000-0000-0000-000000000001', club, '2027-04-01', true);
  PERFORM public.set_recurring_value_ended('b0000000-0000-0000-0000-000000000001', club, '2027-04-01', false);
  ASSERT (SELECT jsonb_array_length(ended_intervals) = 1 FROM public.recurring_values WHERE id = club),
    'same-month resume cancels an end without adding a gap';

  PERFORM pg_temp.rejects(format('DELETE FROM public.recurring_values WHERE id = %L', club));
  PERFORM pg_temp.rejects('INSERT INTO public.recurring_charge_links SELECT * FROM public.recurring_charge_links');
END;
$$;

SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', true);
DO $$
BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM public.recurring_charge_links), 'other households see nothing';
  PERFORM pg_temp.rejects(format('SELECT pg_temp.link(%L, NULL, %L, 1)', 'd0000000-0000-0000-0000-000000000001', 'Intruder'));
  PERFORM pg_temp.rejects(format('SELECT public.set_recurring_value_ended(%L, %L, %L, true)',
    'b0000000-0000-0000-0000-000000000001',
    (SELECT recurring_value_id FROM public.recurring_charge_links LIMIT 1), '2027-01-01'));
END;
$$;
RESET ROLE;

-- Removing a transaction removes its links and keeps the items.
DELETE FROM public.transactions WHERE id = 'd0000000-0000-0000-0000-000000000001';
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM public.recurring_charge_links) = 1, 'links follow their transaction';
  ASSERT EXISTS (SELECT 1 FROM public.recurring_values WHERE name = 'Club dues'), 'item kept';
END;
$$;

ROLLBACK;
