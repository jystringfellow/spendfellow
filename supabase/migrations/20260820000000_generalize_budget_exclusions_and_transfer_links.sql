ALTER TABLE public.transaction_budget_exclusions
  DROP CONSTRAINT transaction_budget_exclusions_reason_check;

ALTER TABLE public.transaction_budget_exclusions
  ADD CONSTRAINT transaction_budget_exclusions_reason_check
  CHECK (
    reason IN (
      'credit_card_payment',
      'internal_transfer',
      'payroll_contribution',
      'account_growth',
      'other'
    )
  );

CREATE TABLE public.internal_transfer_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES public.households(id) ON DELETE CASCADE,
  source_transaction_id uuid NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
  destination_transaction_id uuid NOT NULL UNIQUE REFERENCES public.transactions(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT internal_transfer_links_check
    CHECK (source_transaction_id <> destination_transaction_id)
);

CREATE INDEX idx_internal_transfer_links_household
  ON public.internal_transfer_links (household_id, created_at DESC);

ALTER TABLE public.internal_transfer_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY internal_transfer_links_policy
  ON public.internal_transfer_links
  USING (public.is_household_member(household_id))
  WITH CHECK (public.is_household_member(household_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.internal_transfer_links TO authenticated;
GRANT ALL ON TABLE public.internal_transfer_links TO service_role;

CREATE OR REPLACE FUNCTION public.validate_internal_transfer_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  source_household_id uuid;
  source_account_id uuid;
  source_amount_cents bigint;
  source_account_type text;
  source_pending boolean;
  destination_household_id uuid;
  destination_account_id uuid;
  destination_amount_cents bigint;
  destination_account_type text;
  destination_pending boolean;
BEGIN
  SELECT t.household_id, t.account_id, t.amount_cents, a.type, t.pending
  INTO source_household_id, source_account_id, source_amount_cents, source_account_type, source_pending
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = NEW.source_transaction_id;

  SELECT t.household_id, t.account_id, t.amount_cents, a.type, t.pending
  INTO destination_household_id, destination_account_id, destination_amount_cents, destination_account_type, destination_pending
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = NEW.destination_transaction_id;

  IF source_household_id IS NULL OR destination_household_id IS NULL THEN
    RAISE EXCEPTION 'internal transfer transactions were not found';
  END IF;

  IF source_household_id <> NEW.household_id OR destination_household_id <> NEW.household_id THEN
    RAISE EXCEPTION 'internal transfer transactions must belong to the link household';
  END IF;

  IF source_pending OR destination_pending THEN
    RAISE EXCEPTION 'internal transfers can only link posted transactions';
  END IF;

  IF source_account_type <> 'depository' OR destination_account_type <> 'depository' THEN
    RAISE EXCEPTION 'internal transfers must link two depository accounts';
  END IF;

  IF source_account_id = destination_account_id THEN
    RAISE EXCEPTION 'internal transfers must link transactions from different accounts';
  END IF;

  IF source_amount_cents <= 0 OR destination_amount_cents >= 0 OR source_amount_cents + destination_amount_cents <> 0 THEN
    RAISE EXCEPTION 'internal transfer amounts must be equal and opposite';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.credit_card_payment_links link
    WHERE link.checking_transaction_id IN (NEW.source_transaction_id, NEW.destination_transaction_id)
       OR link.credit_transaction_id IN (NEW.source_transaction_id, NEW.destination_transaction_id)
  ) THEN
    RAISE EXCEPTION 'transactions linked as credit card payments cannot also be linked as internal transfers';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER validate_internal_transfer_link_trigger
  BEFORE INSERT OR UPDATE ON public.internal_transfer_links
  FOR EACH ROW EXECUTE FUNCTION public.validate_internal_transfer_link();

REVOKE EXECUTE ON FUNCTION public.validate_internal_transfer_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_internal_transfer_link() TO service_role;

CREATE OR REPLACE FUNCTION public.remove_invalid_internal_transfer_links()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.internal_transfer_links link
  USING public.transactions source_transaction,
        public.accounts source_account,
        public.transactions destination_transaction,
        public.accounts destination_account
  WHERE (link.source_transaction_id = NEW.id OR link.destination_transaction_id = NEW.id)
    AND source_transaction.id = link.source_transaction_id
    AND source_account.id = source_transaction.account_id
    AND destination_transaction.id = link.destination_transaction_id
    AND destination_account.id = destination_transaction.account_id
    AND (
      source_transaction.household_id <> link.household_id
      OR destination_transaction.household_id <> link.household_id
      OR source_transaction.pending
      OR destination_transaction.pending
      OR source_account.type <> 'depository'
      OR destination_account.type <> 'depository'
      OR source_transaction.account_id = destination_transaction.account_id
      OR source_transaction.amount_cents <= 0
      OR destination_transaction.amount_cents >= 0
      OR source_transaction.amount_cents + destination_transaction.amount_cents <> 0
    );

  RETURN NEW;
END;
$$;

CREATE TRIGGER remove_invalid_internal_transfer_links_trigger
  AFTER UPDATE OF account_id, household_id, amount_cents, pending ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.remove_invalid_internal_transfer_links();

REVOKE EXECUTE ON FUNCTION public.remove_invalid_internal_transfer_links() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_invalid_internal_transfer_links() TO service_role;

CREATE OR REPLACE FUNCTION public.remove_linked_internal_transfer_budget_exclusions()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.transaction_budget_exclusions
  WHERE transaction_id IN (NEW.source_transaction_id, NEW.destination_transaction_id);

  RETURN NEW;
END;
$$;

CREATE TRIGGER remove_linked_internal_transfer_budget_exclusions_trigger
  AFTER INSERT ON public.internal_transfer_links
  FOR EACH ROW EXECUTE FUNCTION public.remove_linked_internal_transfer_budget_exclusions();

REVOKE EXECUTE ON FUNCTION public.remove_linked_internal_transfer_budget_exclusions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_linked_internal_transfer_budget_exclusions() TO service_role;

CREATE OR REPLACE FUNCTION public.validate_credit_card_payment_link()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  checking_household_id uuid;
  checking_amount_cents bigint;
  checking_account_type text;
  checking_pending boolean;
  credit_household_id uuid;
  credit_amount_cents bigint;
  credit_account_type text;
  credit_pending boolean;
BEGIN
  SELECT t.household_id, t.amount_cents, a.type, t.pending
  INTO checking_household_id, checking_amount_cents, checking_account_type, checking_pending
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = NEW.checking_transaction_id;

  SELECT t.household_id, t.amount_cents, a.type, t.pending
  INTO credit_household_id, credit_amount_cents, credit_account_type, credit_pending
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  WHERE t.id = NEW.credit_transaction_id;

  IF checking_household_id IS NULL OR credit_household_id IS NULL THEN
    RAISE EXCEPTION 'credit card payment transactions were not found';
  END IF;

  IF checking_household_id <> NEW.household_id OR credit_household_id <> NEW.household_id THEN
    RAISE EXCEPTION 'credit card payment transactions must belong to the link household';
  END IF;

  IF checking_pending OR credit_pending THEN
    RAISE EXCEPTION 'credit card payments can only link posted transactions';
  END IF;

  IF checking_account_type <> 'depository' OR credit_account_type <> 'credit' THEN
    RAISE EXCEPTION 'credit card payments must link a depository account to a credit account';
  END IF;

  IF checking_amount_cents <= 0 OR credit_amount_cents >= 0 OR checking_amount_cents + credit_amount_cents <> 0 THEN
    RAISE EXCEPTION 'credit card payment amounts must be equal and opposite';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.internal_transfer_links link
    WHERE link.source_transaction_id IN (NEW.checking_transaction_id, NEW.credit_transaction_id)
       OR link.destination_transaction_id IN (NEW.checking_transaction_id, NEW.credit_transaction_id)
  ) THEN
    RAISE EXCEPTION 'transactions linked as internal transfers cannot also be linked as credit card payments';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_credit_card_payment_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_credit_card_payment_link() TO service_role;

CREATE OR REPLACE FUNCTION public.validate_transaction_budget_exclusion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  transaction_household_id uuid;
  transaction_pending boolean;
BEGIN
  SELECT t.household_id, t.pending
  INTO transaction_household_id, transaction_pending
  FROM public.transactions t
  WHERE t.id = NEW.transaction_id;

  IF transaction_household_id IS NULL THEN
    RAISE EXCEPTION 'budget exclusion transaction was not found';
  END IF;

  IF transaction_household_id <> NEW.household_id THEN
    RAISE EXCEPTION 'budget exclusion transaction must belong to the exclusion household';
  END IF;

  IF transaction_pending THEN
    RAISE EXCEPTION 'budget exclusions require a posted transaction';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.credit_card_payment_links link
    WHERE link.checking_transaction_id = NEW.transaction_id
       OR link.credit_transaction_id = NEW.transaction_id
  ) THEN
    RAISE EXCEPTION 'linked credit card payments do not need a separate budget exclusion';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.internal_transfer_links link
    WHERE link.source_transaction_id = NEW.transaction_id
       OR link.destination_transaction_id = NEW.transaction_id
  ) THEN
    RAISE EXCEPTION 'linked internal transfers do not need a separate budget exclusion';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_transaction_budget_exclusion() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.validate_transaction_budget_exclusion() TO service_role;

CREATE OR REPLACE FUNCTION public.remove_invalid_transaction_budget_exclusions()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.transaction_budget_exclusions exclusion
  WHERE exclusion.transaction_id = NEW.id
    AND (
      NEW.household_id <> exclusion.household_id
      OR NEW.pending
    );

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_invalid_transaction_budget_exclusions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_invalid_transaction_budget_exclusions() TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_plaid_pending_transaction(
  target_plaid_environment text,
  target_pending_transaction_id text,
  target_posted_transaction_id text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  pending_transaction public.transactions%ROWTYPE;
  posted_transaction public.transactions%ROWTYPE;
  posted_account_type text;
BEGIN
  SELECT *
  INTO posted_transaction
  FROM public.transactions
  WHERE plaid_environment = target_plaid_environment
    AND plaid_transaction_id = target_posted_transaction_id
    AND NOT pending
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT *
  INTO pending_transaction
  FROM public.transactions
  WHERE plaid_environment = target_plaid_environment
    AND plaid_transaction_id = target_pending_transaction_id
    AND pending
  FOR UPDATE;

  IF NOT FOUND OR pending_transaction.id = posted_transaction.id THEN
    RETURN posted_transaction.id;
  END IF;

  IF pending_transaction.source <> 'plaid'
    OR posted_transaction.source <> 'plaid'
    OR pending_transaction.household_id IS DISTINCT FROM posted_transaction.household_id
    OR pending_transaction.account_id <> posted_transaction.account_id
  THEN
    RAISE EXCEPTION 'pending and posted Plaid transactions must belong to the same household and account';
  END IF;

  -- Prefer edits made on the posted row, then fall back to edits made while the
  -- transaction was pending.
  UPDATE public.transactions
  SET
    category_id = COALESCE(posted_transaction.category_id, pending_transaction.category_id),
    notes = COALESCE(posted_transaction.notes, pending_transaction.notes)
  WHERE id = posted_transaction.id;

  UPDATE public.amazon_payment_transactions
  SET plaid_transaction_id = posted_transaction.id
  WHERE plaid_transaction_id = pending_transaction.id;

  INSERT INTO public.transaction_tags (transaction_id, tag_id, created_at)
  SELECT posted_transaction.id, tag_id, created_at
  FROM public.transaction_tags
  WHERE transaction_id = pending_transaction.id
  ON CONFLICT (transaction_id, tag_id) DO NOTHING;

  DELETE FROM public.transaction_tags
  WHERE transaction_id = pending_transaction.id;

  IF EXISTS (
    SELECT 1
    FROM public.budget_transaction_group_members
    WHERE transaction_id = posted_transaction.id
  ) THEN
    DELETE FROM public.budget_transaction_group_members
    WHERE transaction_id = pending_transaction.id;
  ELSE
    UPDATE public.budget_transaction_group_members
    SET transaction_id = posted_transaction.id
    WHERE transaction_id = pending_transaction.id;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.transaction_splits
    WHERE transaction_id = posted_transaction.id
  ) THEN
    DELETE FROM public.transaction_splits
    WHERE transaction_id = pending_transaction.id;
  ELSE
    UPDATE public.transaction_splits
    SET transaction_id = posted_transaction.id
    WHERE transaction_id = pending_transaction.id;
  END IF;

  -- Pending transactions cannot normally own these records. Handle any legacy
  -- rows defensively before deleting the pending transaction.
  DELETE FROM public.category_balance_adjustments pending_adjustment
  WHERE pending_adjustment.source_transaction_id = pending_transaction.id
    AND EXISTS (
      SELECT 1
      FROM public.category_balance_adjustments posted_adjustment
      WHERE posted_adjustment.source_transaction_id = posted_transaction.id
        AND posted_adjustment.category_id = pending_adjustment.category_id
    );

  UPDATE public.category_balance_adjustments
  SET source_transaction_id = posted_transaction.id
  WHERE source_transaction_id = pending_transaction.id;

  DELETE FROM public.transaction_budget_exclusions
  WHERE transaction_id = pending_transaction.id;

  SELECT type
  INTO posted_account_type
  FROM public.accounts
  WHERE id = posted_transaction.account_id;

  IF EXISTS (
    SELECT 1
    FROM public.credit_card_payment_links
    WHERE checking_transaction_id = posted_transaction.id
       OR credit_transaction_id = posted_transaction.id
  ) THEN
    DELETE FROM public.credit_card_payment_links
    WHERE checking_transaction_id = pending_transaction.id
       OR credit_transaction_id = pending_transaction.id;
  ELSE
    DELETE FROM public.credit_card_payment_links link
    WHERE link.checking_transaction_id = pending_transaction.id
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions counterpart
        JOIN public.accounts counterpart_account ON counterpart_account.id = counterpart.account_id
        WHERE counterpart.id = link.credit_transaction_id
          AND posted_account_type = 'depository'
          AND counterpart_account.type = 'credit'
          AND posted_transaction.amount_cents > 0
          AND counterpart.amount_cents < 0
          AND posted_transaction.amount_cents + counterpart.amount_cents = 0
      );

    DELETE FROM public.credit_card_payment_links link
    WHERE link.credit_transaction_id = pending_transaction.id
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions counterpart
        JOIN public.accounts counterpart_account ON counterpart_account.id = counterpart.account_id
        WHERE counterpart.id = link.checking_transaction_id
          AND posted_account_type = 'credit'
          AND counterpart_account.type = 'depository'
          AND posted_transaction.amount_cents < 0
          AND counterpart.amount_cents > 0
          AND posted_transaction.amount_cents + counterpart.amount_cents = 0
      );

    UPDATE public.credit_card_payment_links
    SET checking_transaction_id = posted_transaction.id
    WHERE checking_transaction_id = pending_transaction.id;

    UPDATE public.credit_card_payment_links
    SET credit_transaction_id = posted_transaction.id
    WHERE credit_transaction_id = pending_transaction.id;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.internal_transfer_links
    WHERE source_transaction_id = posted_transaction.id
       OR destination_transaction_id = posted_transaction.id
  ) THEN
    DELETE FROM public.internal_transfer_links
    WHERE source_transaction_id = pending_transaction.id
       OR destination_transaction_id = pending_transaction.id;
  ELSE
    DELETE FROM public.internal_transfer_links link
    WHERE link.source_transaction_id = pending_transaction.id
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions counterpart
        JOIN public.accounts counterpart_account ON counterpart_account.id = counterpart.account_id
        WHERE counterpart.id = link.destination_transaction_id
          AND posted_account_type = 'depository'
          AND counterpart_account.type = 'depository'
          AND posted_transaction.account_id <> counterpart.account_id
          AND posted_transaction.amount_cents > 0
          AND counterpart.amount_cents < 0
          AND posted_transaction.amount_cents + counterpart.amount_cents = 0
      );

    DELETE FROM public.internal_transfer_links link
    WHERE link.destination_transaction_id = pending_transaction.id
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions counterpart
        JOIN public.accounts counterpart_account ON counterpart_account.id = counterpart.account_id
        WHERE counterpart.id = link.source_transaction_id
          AND posted_account_type = 'depository'
          AND counterpart_account.type = 'depository'
          AND posted_transaction.account_id <> counterpart.account_id
          AND posted_transaction.amount_cents < 0
          AND counterpart.amount_cents > 0
          AND posted_transaction.amount_cents + counterpart.amount_cents = 0
      );

    UPDATE public.internal_transfer_links
    SET source_transaction_id = posted_transaction.id
    WHERE source_transaction_id = pending_transaction.id;

    UPDATE public.internal_transfer_links
    SET destination_transaction_id = posted_transaction.id
    WHERE destination_transaction_id = pending_transaction.id;
  END IF;

  DELETE FROM public.transactions
  WHERE id = pending_transaction.id;

  RETURN posted_transaction.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reconcile_plaid_pending_transaction(text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_plaid_pending_transaction(text, text, text)
  TO service_role;

CREATE OR REPLACE VIEW public.budget_actual_lines AS
SELECT
  t.id AS transaction_id,
  NULL::uuid AS transaction_split_id,
  NULL::uuid AS imported_budget_line_id,
  t.user_id,
  t.household_id,
  t.account_id,
  t.category_id,
  t.date,
  t.amount_cents,
  t.pending,
  t.notes,
  t.plaid_environment,
  false AS is_split,
  'transaction'::text AS source_type,
  t.description,
  t.merchant_name
FROM public.transactions t
WHERE NOT EXISTS (
    SELECT 1 FROM public.transaction_splits split WHERE split.transaction_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.credit_card_payment_links link
    WHERE link.checking_transaction_id = t.id OR link.credit_transaction_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.internal_transfer_links link
    WHERE link.source_transaction_id = t.id OR link.destination_transaction_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.transaction_budget_exclusions exclusion
    WHERE exclusion.transaction_id = t.id
  )
UNION ALL
SELECT
  t.id AS transaction_id,
  split.id AS transaction_split_id,
  NULL::uuid AS imported_budget_line_id,
  t.user_id,
  t.household_id,
  t.account_id,
  split.category_id,
  t.date,
  split.amount_cents,
  t.pending,
  split.notes,
  t.plaid_environment,
  true AS is_split,
  'transaction_split'::text AS source_type,
  t.description,
  t.merchant_name
FROM public.transactions t
JOIN public.transaction_splits split ON split.transaction_id = t.id
WHERE NOT EXISTS (
    SELECT 1
    FROM public.credit_card_payment_links link
    WHERE link.checking_transaction_id = t.id OR link.credit_transaction_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.internal_transfer_links link
    WHERE link.source_transaction_id = t.id OR link.destination_transaction_id = t.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.transaction_budget_exclusions exclusion
    WHERE exclusion.transaction_id = t.id
  )
UNION ALL
SELECT
  NULL::uuid AS transaction_id,
  NULL::uuid AS transaction_split_id,
  imported.id AS imported_budget_line_id,
  imported.user_id,
  imported.household_id,
  NULL::uuid AS account_id,
  imported.category_id,
  imported.date,
  -imported.amount_cents AS amount_cents,
  false AS pending,
  imported.notes,
  NULL::text AS plaid_environment,
  false AS is_split,
  'imported_budget_line'::text AS source_type,
  imported.description,
  NULL::text AS merchant_name
FROM public.imported_budget_lines imported;

ALTER VIEW public.budget_actual_lines SET (security_invoker = true);

COMMENT ON VIEW public.budget_actual_lines IS
  'Budget activity with spreadsheet imports normalized to the ledger sign convention; linked credit-card payments, linked internal transfers, and explicitly excluded transactions are omitted.';

CREATE OR REPLACE VIEW public.transactions_with_budget_status AS
SELECT
  t.id,
  t.user_id,
  t.household_id,
  t.account_id,
  t.category_id,
  t.plaid_transaction_id,
  t.plaid_environment,
  t.source,
  t.date,
  t.amount_cents,
  t.merchant_name,
  t.description,
  t.pending,
  t.notes,
  t.created_at,
  t.updated_at,
  a.name AS account_name,
  a.type AS account_type,
  a.source AS account_source,
  (
    EXISTS (
      SELECT 1
      FROM public.credit_card_payment_links link
      WHERE link.checking_transaction_id = t.id OR link.credit_transaction_id = t.id
    )
    OR EXISTS (
      SELECT 1
      FROM public.internal_transfer_links link
      WHERE link.source_transaction_id = t.id OR link.destination_transaction_id = t.id
    )
    OR EXISTS (
      SELECT 1
      FROM public.transaction_budget_exclusions exclusion
      WHERE exclusion.transaction_id = t.id
    )
  ) AS is_budget_excluded,
  EXISTS (
    SELECT 1
    FROM public.transaction_splits split
    WHERE split.transaction_id = t.id
  ) AS has_splits
FROM public.transactions t
LEFT JOIN public.accounts a ON a.id = t.account_id;

ALTER VIEW public.transactions_with_budget_status SET (security_invoker = true);

GRANT SELECT ON TABLE public.transactions_with_budget_status TO authenticated;
GRANT ALL ON TABLE public.transactions_with_budget_status TO service_role;
