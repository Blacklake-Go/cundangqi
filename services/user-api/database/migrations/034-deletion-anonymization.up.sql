CREATE OR REPLACE FUNCTION public.protect_credential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('cdq.anonymizing_user', true) = OLD.user_id::text
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = OLD.user_id AND u.status = 'deleted') THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF NEW.revoked_at IS NOT NULL
       AND NEW.phone_masked IS NULL
       AND ROW(OLD.id, OLD.user_id, OLD.provider, OLD.verified_at)
           IS NOT DISTINCT FROM ROW(NEW.id, NEW.user_id, NEW.provider, NEW.verified_at) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP='DELETE' OR OLD.revoked_at IS NOT NULL OR
     ROW(OLD.id,OLD.user_id,OLD.provider,OLD.subject_hash,OLD.verified_at)
     IS DISTINCT FROM ROW(NEW.id,NEW.user_id,NEW.provider,NEW.subject_hash,NEW.verified_at) THEN
    RAISE EXCEPTION 'immutable credential' USING ERRCODE='23514';
  END IF;
  IF NEW.revoked_at IS NOT NULL THEN
    UPDATE public.users SET credential_version=credential_version+1 WHERE id=OLD.user_id;
    IF NOT EXISTS (SELECT 1 FROM public.user_identity_credentials WHERE user_id=OLD.user_id AND revoked_at IS NULL AND id<>OLD.id) THEN
      RAISE EXCEPTION 'last login credential' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE INDEX IF NOT EXISTS privacy_requests_due_deletion_idx
  ON public.privacy_requests (cooling_until, id)
  WHERE kind = 'deletion' AND status = 'approved' AND cooling_until IS NOT NULL;
