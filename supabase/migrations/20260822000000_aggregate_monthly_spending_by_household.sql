-- Aggregate monthly_spending_by_category at the household level instead of
-- splitting totals by user_id. Multi-member households otherwise produce
-- multiple rows per (category_id, month), fragmenting category totals across
-- household members.

DROP VIEW IF EXISTS public.monthly_spending_by_category;

CREATE VIEW public.monthly_spending_by_category AS
SELECT
  bal.household_id,
  (EXTRACT(year FROM bal.date))::integer AS year,
  (EXTRACT(month FROM bal.date))::integer AS month,
  c.id AS category_id,
  c.name AS category_name,
  SUM(bal.amount_cents) AS total_cents,
  COUNT(*) AS transaction_count
FROM public.budget_actual_lines bal
JOIN public.categories c ON bal.category_id = c.id
WHERE NOT bal.pending
GROUP BY
  bal.household_id,
  (EXTRACT(year FROM bal.date))::integer,
  (EXTRACT(month FROM bal.date))::integer,
  c.id,
  c.name;

ALTER VIEW public.monthly_spending_by_category SET (security_invoker = true);

COMMENT ON VIEW public.monthly_spending_by_category IS
  'Household-level monthly budget actual totals by category from budget_actual_lines, excluding pending transactions.';

REVOKE ALL PRIVILEGES ON TABLE public.monthly_spending_by_category FROM anon, authenticated;
GRANT SELECT ON TABLE public.monthly_spending_by_category TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.monthly_spending_by_category TO service_role;
