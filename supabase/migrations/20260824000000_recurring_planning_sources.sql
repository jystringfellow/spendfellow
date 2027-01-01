ALTER TABLE public.recurring_values
  DROP CONSTRAINT recurring_values_billing_frequency_check;

ALTER TABLE public.recurring_values
  ADD CONSTRAINT recurring_values_billing_frequency_check
  CHECK (billing_frequency IN ('weekly', 'biweekly', 'twice_monthly', 'monthly', 'quarterly', 'yearly'));

ALTER TABLE public.recurring_value_periods
  ADD COLUMN billing_frequency text
    CHECK (billing_frequency IN ('weekly', 'biweekly', 'twice_monthly', 'monthly', 'quarterly', 'yearly')),
  ADD COLUMN planning_role text NOT NULL DEFAULT 'none'
    CHECK (planning_role IN ('none', 'regular_income', 'variable_income', 'savings')),
  ADD COLUMN include_in_baseline boolean NOT NULL DEFAULT false,
  ADD COLUMN estimate_specified boolean NOT NULL DEFAULT true,
  ADD CONSTRAINT recurring_period_baseline_check
    CHECK (NOT include_in_baseline OR planning_role = 'regular_income'),
  ADD CONSTRAINT recurring_period_estimate_check
    CHECK (estimate_specified OR planning_role = 'variable_income');

-- Existing periods keep a null frequency so they continue to follow the parent value.
ALTER TABLE public.recurring_value_periods
  ADD CONSTRAINT recurring_period_variable_frequency_check
    CHECK (planning_role <> 'variable_income' OR (billing_frequency IS NOT NULL AND billing_frequency = 'yearly')),
  ADD CONSTRAINT recurring_period_planning_amount_check
    CHECK (planning_role = 'none' OR amount_cents >= 0);
