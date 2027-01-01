ALTER TABLE public.categories
  ADD COLUMN planning_behavior text
  CHECK (planning_behavior IN ('recurring', 'savings', 'tracking', 'income'));

UPDATE public.categories
SET planning_behavior = CASE
  WHEN is_income OR lower(coalesce(group_key, '')) = 'income' OR lower(name) LIKE '%income%' THEN 'income'
  WHEN lower(coalesce(group_key, '')) = 'savings' OR lower(name) LIKE '%savings%' THEN 'savings'
  WHEN lower(coalesce(group_key, '')) = 'bigwants' OR (lower(name) LIKE '%big%' AND lower(name) LIKE '%want%') THEN 'tracking'
  ELSE 'recurring'
END
WHERE is_group;

ALTER TABLE public.households
  ADD COLUMN reserve_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN reserve_months integer NOT NULL DEFAULT 12
    CHECK (reserve_months BETWEEN 1 AND 120),
  ADD COLUMN reserve_group_ids uuid[] NOT NULL DEFAULT '{}';

GRANT UPDATE (reserve_enabled, reserve_months, reserve_group_ids) ON public.households TO authenticated;

UPDATE public.households h
SET reserve_enabled = true,
    reserve_group_ids = ARRAY(
      SELECT c.id FROM public.categories c
      WHERE c.household_id = h.id AND c.is_group AND lower(c.group_key) = 'needs'
    )
WHERE EXISTS (
  SELECT 1 FROM public.categories c
  WHERE c.household_id = h.id AND c.is_group AND lower(c.group_key) = 'needs'
)
AND EXISTS (
  SELECT 1 FROM public.categories c
  WHERE c.household_id = h.id AND c.is_group AND lower(c.group_key) = 'bigwants'
);
