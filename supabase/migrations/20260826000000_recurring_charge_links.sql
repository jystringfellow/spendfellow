ALTER TABLE public.recurring_values DROP CONSTRAINT recurring_values_billing_frequency_check;
ALTER TABLE public.recurring_values
  ADD CONSTRAINT recurring_values_billing_frequency_check
    CHECK (billing_frequency IN ('weekly', 'biweekly', 'twice_monthly', 'monthly', 'every_two_months', 'quarterly', 'semiannual', 'yearly')),
  -- First month in which the item is no longer expected.
  ADD COLUMN ended_month date CHECK (ended_month IS NULL OR extract(day FROM ended_month) = 1);

ALTER TABLE public.recurring_value_periods DROP CONSTRAINT recurring_value_periods_billing_frequency_check;
ALTER TABLE public.recurring_value_periods
  ADD CONSTRAINT recurring_value_periods_billing_frequency_check
    CHECK (billing_frequency IN ('weekly', 'biweekly', 'twice_monthly', 'monthly', 'every_two_months', 'quarterly', 'semiannual', 'yearly')),
  -- Existing periods stay limited to their year so past and future figures do not move.
  ADD COLUMN carry_forward boolean NOT NULL DEFAULT false;

CREATE TABLE public.recurring_charge_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  -- No cascade: an item with payment history is ended rather than deleted.
  recurring_value_id uuid NOT NULL REFERENCES public.recurring_values(id),
  -- Category of the charge (or split part) when linked; for unsplit charges the transaction's
  -- current category is authoritative.
  category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
  coverage_start date NOT NULL CHECK (extract(day FROM coverage_start) = 1),
  coverage_months integer NOT NULL CHECK (coverage_months BETWEEN 1 AND 24),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transaction_id, recurring_value_id)
);

CREATE INDEX recurring_charge_links_item_idx ON public.recurring_charge_links (household_id, recurring_value_id);

ALTER TABLE public.recurring_charge_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY recurring_charge_links_household_access ON public.recurring_charge_links
  USING (public.is_household_member(household_id)) WITH CHECK (public.is_household_member(household_id));

REVOKE ALL ON public.recurring_charge_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.recurring_charge_links TO authenticated;
GRANT ALL ON public.recurring_charge_links TO service_role;

CREATE FUNCTION public.link_recurring_charge(
  target_household_id uuid,
  target_transaction_id uuid,
  target_recurring_value_id uuid,
  new_item_name text,
  new_item_frequency text,
  new_item_category_id uuid,
  link_amount_cents bigint,
  link_category_id uuid,
  link_coverage_start date,
  link_coverage_months integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  charge public.transactions%ROWTYPE;
  item_id uuid := target_recurring_value_id;
  selected_category_id uuid;
  linked_cents bigint;
  category_cents bigint;
BEGIN
  IF NOT public.is_household_member(target_household_id) THEN
    RAISE EXCEPTION 'Household not found';
  END IF;

  -- Locking the charge serializes concurrent links so the total cannot be exceeded.
  SELECT * INTO charge FROM public.transactions
    WHERE id = target_transaction_id AND household_id = target_household_id FOR UPDATE;
  IF NOT FOUND OR charge.pending OR charge.amount_cents <= 0 THEN
    RAISE EXCEPTION 'Only posted expenses can be linked';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.transactions_with_budget_status
    WHERE id = target_transaction_id AND is_budget_excluded
  ) THEN
    RAISE EXCEPTION 'This transaction is excluded from the budget';
  END IF;
  IF link_amount_cents IS NULL OR link_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Enter an amount greater than zero';
  END IF;

  SELECT coalesce(sum(amount_cents), 0) INTO linked_cents
    FROM public.recurring_charge_links WHERE transaction_id = target_transaction_id;
  IF linked_cents + link_amount_cents > charge.amount_cents THEN
    RAISE EXCEPTION 'Linked amounts cannot exceed the charge';
  END IF;

  IF EXISTS (SELECT 1 FROM public.transaction_splits WHERE transaction_id = target_transaction_id) THEN
    selected_category_id := link_category_id;
    SELECT coalesce(sum(amount_cents), 0) INTO category_cents FROM public.transaction_splits
      WHERE transaction_id = target_transaction_id AND category_id IS NOT DISTINCT FROM link_category_id;
    SELECT coalesce(sum(amount_cents), 0) INTO linked_cents FROM public.recurring_charge_links
      WHERE transaction_id = target_transaction_id AND category_id IS NOT DISTINCT FROM link_category_id;
    IF linked_cents + link_amount_cents > category_cents THEN
      RAISE EXCEPTION 'Linked amounts cannot exceed that part of the split';
    END IF;
  ELSE
    selected_category_id := charge.category_id;
  END IF;

  IF item_id IS NULL THEN
    IF new_item_category_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.categories
      WHERE id = new_item_category_id AND household_id = target_household_id AND NOT is_group
    ) THEN
      RAISE EXCEPTION 'Category not found';
    END IF;
    IF coalesce(length(btrim(new_item_name)), 0) = 0 THEN
      RAISE EXCEPTION 'Enter a name';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.recurring_values
      WHERE household_id = target_household_id AND name = btrim(new_item_name)
    ) THEN
      RAISE EXCEPTION 'A recurring item with that name already exists';
    END IF;
    INSERT INTO public.recurring_values (
      user_id, household_id, category_id, name, amount_cents, kind, billing_frequency
    ) VALUES (
      auth.uid(), target_household_id, new_item_category_id, btrim(new_item_name),
      link_amount_cents, 'fixed', new_item_frequency
    ) RETURNING id INTO item_id;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.recurring_values
    WHERE id = item_id AND household_id = target_household_id AND kind = 'fixed'
  ) OR EXISTS (
    SELECT 1 FROM public.recurring_value_periods
    WHERE recurring_value_id = item_id AND planning_role <> 'none'
  ) THEN
    RAISE EXCEPTION 'Recurring expense not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.recurring_charge_links
    WHERE transaction_id = target_transaction_id AND recurring_value_id = item_id
  ) THEN
    RAISE EXCEPTION 'This item is already linked to the charge';
  END IF;

  INSERT INTO public.recurring_charge_links (
    household_id, transaction_id, recurring_value_id, category_id,
    amount_cents, coverage_start, coverage_months
  ) VALUES (
    target_household_id, target_transaction_id, item_id, selected_category_id,
    link_amount_cents, link_coverage_start, link_coverage_months
  );
END;
$$;

REVOKE ALL ON FUNCTION public.link_recurring_charge(uuid, uuid, uuid, text, text, uuid, bigint, uuid, date, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_recurring_charge(uuid, uuid, uuid, text, text, uuid, bigint, uuid, date, integer) TO authenticated;
