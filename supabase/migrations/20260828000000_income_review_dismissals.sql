CREATE TABLE public.income_review_dismissals (
  transaction_id uuid PRIMARY KEY REFERENCES public.transactions(id) ON DELETE CASCADE,
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX income_review_dismissals_household_idx
  ON public.income_review_dismissals (household_id, transaction_id);

ALTER TABLE public.income_review_dismissals ENABLE ROW LEVEL SECURITY;
CREATE POLICY income_review_dismissals_household_select ON public.income_review_dismissals
  FOR SELECT USING (public.is_household_member(household_id));
REVOKE ALL ON public.income_review_dismissals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.income_review_dismissals TO authenticated;
GRANT ALL ON public.income_review_dismissals TO service_role;

CREATE FUNCTION public.set_income_review_dismissed(
  target_household_id uuid,
  target_transaction_ids uuid[],
  dismissed boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_count integer;
BEGIN
  IF NOT coalesce(public.is_household_member(target_household_id), false) THEN
    RAISE EXCEPTION 'Household not found';
  END IF;
  IF target_transaction_ids IS NULL OR cardinality(target_transaction_ids) NOT BETWEEN 1 AND 10000
     OR dismissed IS NULL OR array_position(target_transaction_ids, NULL) IS NOT NULL
     OR cardinality(target_transaction_ids) <> (SELECT count(DISTINCT id) FROM unnest(target_transaction_ids) AS id) THEN
    RAISE EXCEPTION 'Invalid transaction selection';
  END IF;

  SELECT count(*) INTO selected_count
  FROM public.transactions
  WHERE household_id = target_household_id AND id = ANY(target_transaction_ids)
    AND (NOT dismissed OR (amount_cents < 0 AND NOT pending));
  IF selected_count <> cardinality(target_transaction_ids) THEN
    RAISE EXCEPTION 'Selected transactions are unavailable or are not posted deposits';
  END IF;

  IF dismissed THEN
    INSERT INTO public.income_review_dismissals (transaction_id, household_id)
      SELECT id, target_household_id FROM unnest(target_transaction_ids) AS id
      ON CONFLICT (transaction_id) DO NOTHING;
  ELSE
    DELETE FROM public.income_review_dismissals
      WHERE household_id = target_household_id AND transaction_id = ANY(target_transaction_ids);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_income_review_dismissed(uuid, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_income_review_dismissed(uuid, uuid[], boolean) TO authenticated;
