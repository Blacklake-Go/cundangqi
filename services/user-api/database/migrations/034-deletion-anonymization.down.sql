DROP INDEX IF EXISTS public.privacy_requests_due_deletion_idx;

CREATE OR REPLACE FUNCTION public.protect_credential() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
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
