CREATE TABLE public.income_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (household_id, id)
);

CREATE UNIQUE INDEX income_sources_household_name_idx ON public.income_sources (household_id, lower(name));

CREATE TABLE public.transaction_income_sources (
  transaction_id uuid PRIMARY KEY REFERENCES public.transactions(id) ON DELETE CASCADE,
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  income_source_id uuid NOT NULL,
  FOREIGN KEY (household_id, income_source_id) REFERENCES public.income_sources(household_id, id) ON DELETE CASCADE
);

CREATE TABLE public.income_source_matches (
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  match_key text NOT NULL CHECK (length(match_key) BETWEEN 3 AND 300),
  income_source_id uuid NOT NULL,
  PRIMARY KEY (transaction_id, match_key),
  FOREIGN KEY (household_id, income_source_id) REFERENCES public.income_sources(household_id, id) ON DELETE CASCADE
);

CREATE INDEX income_source_matches_lookup_idx ON public.income_source_matches (household_id, match_key);

ALTER TABLE public.income_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_income_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.income_source_matches ENABLE ROW LEVEL SECURITY;

CREATE POLICY income_sources_household_access ON public.income_sources
  USING (public.is_household_member(household_id)) WITH CHECK (public.is_household_member(household_id));
CREATE POLICY income_source_matches_household_access ON public.income_source_matches
  USING (public.is_household_member(household_id)) WITH CHECK (public.is_household_member(household_id));
CREATE POLICY transaction_income_sources_household_access ON public.transaction_income_sources
  USING (public.is_household_member(household_id))
  WITH CHECK (
    public.is_household_member(household_id) AND EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_id AND t.household_id = transaction_income_sources.household_id
    )
  );

REVOKE ALL ON public.income_sources, public.transaction_income_sources, public.income_source_matches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.income_sources, public.transaction_income_sources, public.income_source_matches TO authenticated;

CREATE FUNCTION public.set_transaction_income_source(
  target_household_id uuid,
  target_transaction_id uuid,
  source_name text,
  match_keys text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  selected_source_id uuid;
  selected_name text := btrim(source_name);
BEGIN
  IF NOT public.is_household_member(target_household_id) THEN
    RAISE EXCEPTION 'Household not found';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.transactions
    WHERE id = target_transaction_id AND household_id = target_household_id AND amount_cents < 0 AND NOT pending
  ) THEN
    RAISE EXCEPTION 'Only posted deposits can be attributed';
  END IF;
  IF source_name IS NULL OR selected_name = '' THEN
    DELETE FROM public.income_source_matches
      WHERE transaction_id = target_transaction_id AND household_id = target_household_id;
    DELETE FROM public.transaction_income_sources
      WHERE transaction_id = target_transaction_id AND household_id = target_household_id;
    RETURN;
  END IF;
  IF match_keys IS NULL OR length(selected_name) > 80 OR cardinality(match_keys) > 2 OR EXISTS (
    SELECT 1 FROM unnest(match_keys) AS key WHERE key IS NULL OR length(key) NOT BETWEEN 3 AND 300
  ) THEN
    RAISE EXCEPTION 'Invalid income source';
  END IF;
  INSERT INTO public.income_sources (household_id, name) VALUES (target_household_id, selected_name)
    ON CONFLICT (household_id, lower(name)) DO UPDATE SET name = income_sources.name
    RETURNING id INTO selected_source_id;
  INSERT INTO public.transaction_income_sources (transaction_id, household_id, income_source_id)
    VALUES (target_transaction_id, target_household_id, selected_source_id)
    ON CONFLICT (transaction_id) DO UPDATE SET income_source_id = EXCLUDED.income_source_id;
  DELETE FROM public.income_source_matches
    WHERE transaction_id = target_transaction_id AND household_id = target_household_id;
  INSERT INTO public.income_source_matches (household_id, transaction_id, match_key, income_source_id)
    SELECT target_household_id, target_transaction_id, key, selected_source_id FROM unnest(match_keys) AS key
    ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.set_transaction_income_source(uuid, uuid, text, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_transaction_income_source(uuid, uuid, text, text[]) TO authenticated;
