CREATE INDEX transaction_income_sources_payer_idx
  ON public.transaction_income_sources (household_id, income_source_id, transaction_id);

CREATE VIEW public.transactions_with_payer
WITH (security_invoker = true) AS
SELECT t.*, s.income_source_id
FROM public.transactions_with_budget_status t
LEFT JOIN public.transaction_income_sources s
  ON s.transaction_id = t.id AND s.household_id = t.household_id;

GRANT SELECT ON public.transactions_with_payer TO authenticated, service_role;

CREATE FUNCTION public.set_bulk_transaction_income_sources(
  target_household_id uuid,
  source_name text,
  assignments jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assignment jsonb;
  transaction_id uuid;
  keys text[];
  seen_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF NOT public.is_household_member(target_household_id) THEN
    RAISE EXCEPTION 'Household not found';
  END IF;
  IF assignments IS NULL OR jsonb_typeof(assignments) <> 'array'
     OR jsonb_array_length(assignments) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 deposits';
  END IF;

  FOR assignment IN SELECT * FROM jsonb_array_elements(assignments) LOOP
    transaction_id := (assignment->>'transaction_id')::uuid;
    IF transaction_id IS NULL OR transaction_id = ANY(seen_ids)
       OR jsonb_typeof(assignment->'match_keys') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid deposit selection';
    END IF;
    seen_ids := array_append(seen_ids, transaction_id);
    SELECT array_agg(value ORDER BY ordinality) INTO keys
      FROM jsonb_array_elements_text(assignment->'match_keys') WITH ORDINALITY AS k(value, ordinality);
    PERFORM public.set_transaction_income_source(
      target_household_id, transaction_id, source_name, coalesce(keys, ARRAY[]::text[])
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.set_bulk_transaction_income_sources(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_bulk_transaction_income_sources(uuid, text, jsonb) TO authenticated;
