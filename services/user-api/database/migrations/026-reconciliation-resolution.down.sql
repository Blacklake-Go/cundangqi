LOCK TABLE public.reconciliation_difference_resolutions IN ACCESS EXCLUSIVE MODE;
DO $safe$
BEGIN
  IF EXISTS (SELECT FROM public.reconciliation_difference_resolutions) THEN
    RAISE EXCEPTION 'rollback refused: persistent reconciliation resolutions';
  END IF;
END
$safe$;
DROP VIEW public.open_reconciliation_differences;
DROP TABLE public.reconciliation_difference_resolutions;
