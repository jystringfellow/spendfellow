ALTER TABLE public.recurring_values
  ADD COLUMN ended_intervals jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(ended_intervals) = 'array');

CREATE FUNCTION public.set_recurring_value_ended(
  target_household_id uuid,
  target_recurring_value_id uuid,
  effective_month date,
  should_end boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  item public.recurring_values%ROWTYPE;
  last_resume date;
BEGIN
  IF NOT coalesce(public.is_household_member(target_household_id), false) THEN
    RAISE EXCEPTION 'Household not found';
  END IF;
  IF effective_month IS NULL OR extract(day FROM effective_month) <> 1 OR should_end IS NULL THEN
    RAISE EXCEPTION 'Select a valid effective month';
  END IF;

  SELECT * INTO item FROM public.recurring_values
    WHERE id = target_recurring_value_id AND household_id = target_household_id AND kind = 'fixed'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recurring item not found';
  END IF;

  IF should_end THEN
    IF item.ended_month IS NOT NULL THEN
      RAISE EXCEPTION 'This item is already ended';
    END IF;
    SELECT max((interval_entry->>'resumed_month')::date) INTO last_resume
      FROM jsonb_array_elements(item.ended_intervals) AS interval_entry;
    IF last_resume IS NOT NULL AND effective_month < last_resume THEN
      RAISE EXCEPTION 'Choose a month on or after the last resume';
    END IF;
    UPDATE public.recurring_values SET ended_month = effective_month WHERE id = item.id;
  ELSE
    IF item.ended_month IS NULL THEN
      RAISE EXCEPTION 'This item is not ended';
    END IF;
    IF effective_month < item.ended_month THEN
      RAISE EXCEPTION 'Choose a month on or after the end';
    END IF;
    UPDATE public.recurring_values
      SET ended_month = NULL,
          ended_intervals = CASE WHEN effective_month = item.ended_month THEN item.ended_intervals
            ELSE item.ended_intervals || jsonb_build_array(jsonb_build_object(
              'ended_month', item.ended_month, 'resumed_month', effective_month
            )) END
      WHERE id = item.id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_recurring_value_ended(uuid, uuid, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recurring_value_ended(uuid, uuid, date, boolean) TO authenticated;

ALTER TABLE public.recurring_charge_links
  ADD COLUMN was_split boolean NOT NULL DEFAULT false;

UPDATE public.recurring_charge_links AS link
  SET was_split = true
  WHERE EXISTS (SELECT 1 FROM public.transaction_splits AS split WHERE split.transaction_id = link.transaction_id);

CREATE FUNCTION public.record_recurring_link_split()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.was_split := EXISTS (SELECT 1 FROM public.transaction_splits WHERE transaction_id = NEW.transaction_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER recurring_link_record_split
  BEFORE INSERT ON public.recurring_charge_links
  FOR EACH ROW EXECUTE FUNCTION public.record_recurring_link_split();
