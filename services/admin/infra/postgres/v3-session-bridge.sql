-- V3 operational SQL. Apply once as the V3 migration DBA, after 004-client-auth.
-- Precreate cdq_v3_session_executor NOLOGIN and a dedicated cdq_v3_session_operator LOGIN.
BEGIN;

DO $validate$
BEGIN
  IF (SELECT count(*) FROM pg_roles r WHERE r.rolname IN ('cdq_v3_session_executor','cdq_v3_session_operator')
    AND r.rolcanlogin=(r.rolname='cdq_v3_session_operator')
    AND NOT (r.rolsuper OR r.rolreplication OR r.rolcreaterole OR r.rolcreatedb OR r.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)) <> 2 THEN
    RAISE EXCEPTION 'Session bridge roles must be dedicated and have no role memberships';
  END IF;
END
$validate$;

CREATE SCHEMA cdq_admin_session;
REVOKE ALL ON SCHEMA cdq_admin_session FROM PUBLIC;
GRANT USAGE ON SCHEMA cdq_admin_session TO cdq_v3_admin_reader, cdq_v3_session_operator;
GRANT USAGE, CREATE ON SCHEMA cdq_admin_session TO cdq_v3_session_executor;
GRANT USAGE ON SCHEMA public TO cdq_v3_session_executor;

CREATE TABLE cdq_admin_session.source (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  source_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
INSERT INTO cdq_admin_session.source DEFAULT VALUES;
GRANT SELECT (source_id) ON cdq_admin_session.source
  TO cdq_v3_session_executor, cdq_v3_session_operator, cdq_v3_admin_reader;

CREATE TABLE cdq_admin_session.revocations (
  actor_id uuid NOT NULL,
  command_key uuid NOT NULL,
  command_digest text NOT NULL CHECK (command_digest ~ '^[a-f0-9]{64}$'),
  action text NOT NULL CHECK (action IN ('revoke','revoke-all')),
  target text NOT NULL,
  user_id uuid NOT NULL,
  request_id uuid NOT NULL,
  revoked_count integer NOT NULL CHECK (revoked_count >= 0),
  revoked_at timestamptz NOT NULL,
  PRIMARY KEY (actor_id, command_key)
);
GRANT SELECT, INSERT ON cdq_admin_session.revocations TO cdq_v3_session_executor;
GRANT SELECT (id,root_code), UPDATE (status) ON public.users TO cdq_v3_session_executor;
GRANT SELECT (id,user_id,revoked_at,expires_at,refresh_expires_at), UPDATE (revoked_at)
  ON public.user_sessions TO cdq_v3_session_executor;
GRANT INSERT (user_id,event_type,request_id) ON public.user_identity_events TO cdq_v3_session_executor;

CREATE FUNCTION cdq_admin_session.revoke_sessions(
  p_source uuid, p_actor uuid, p_key uuid, p_digest text,
  p_action text, p_target text, p_request uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE STRICT SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $command$
DECLARE
  receipt cdq_admin_session.revocations%ROWTYPE;
  selected uuid;
  owner_id uuid;
  affected integer;
  executed_at timestamptz;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Expected read committed' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT FROM cdq_admin_session.source WHERE source_id=p_source) THEN
    RAISE EXCEPTION 'Session source changed' USING ERRCODE='22023';
  END IF;
  IF p_action NOT IN ('revoke','revoke-all') OR p_digest !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid session command' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(10622408,hashtext(p_actor::text || ':' || p_key::text));
  SELECT * INTO receipt FROM cdq_admin_session.revocations WHERE actor_id=p_actor AND command_key=p_key;
  IF FOUND THEN
    IF receipt.command_digest<>p_digest OR receipt.action<>p_action OR receipt.target<>p_target THEN
      RAISE EXCEPTION 'Session command conflict' USING ERRCODE='23505';
    END IF;
  ELSE
    IF p_action='revoke' THEN
      selected := p_target::uuid;
      SELECT s.user_id INTO owner_id FROM public.user_sessions s
      WHERE s.id=selected FOR UPDATE NOWAIT;
    ELSIF p_target ~ '^[A-Z0-9]{8}$' THEN
      SELECT u.id INTO owner_id FROM public.users u WHERE u.root_code=p_target::char(8) FOR UPDATE NOWAIT;
    ELSE
      SELECT u.id INTO owner_id FROM public.users u WHERE u.id=p_target::uuid FOR UPDATE NOWAIT;
    END IF;
    IF owner_id IS NULL THEN
      RAISE EXCEPTION 'Session target not found' USING ERRCODE='P0002';
    END IF;
    executed_at := clock_timestamp();
    WITH locked AS MATERIALIZED (
      SELECT s.id FROM public.user_sessions s
      WHERE s.user_id=owner_id AND (selected IS NULL OR s.id=selected)
        AND s.revoked_at IS NULL AND coalesce(s.refresh_expires_at,s.expires_at)>executed_at
      ORDER BY s.id FOR UPDATE NOWAIT
    )
    UPDATE public.user_sessions s SET revoked_at=executed_at
    FROM locked WHERE s.id=locked.id;
    GET DIAGNOSTICS affected=ROW_COUNT;
    IF p_action='revoke' AND affected=0 THEN
      RAISE EXCEPTION 'Session is no longer active' USING ERRCODE='P0002';
    END IF;

    INSERT INTO cdq_admin_session.revocations(
      actor_id,command_key,command_digest,action,target,user_id,request_id,revoked_count,revoked_at
    ) VALUES(p_actor,p_key,p_digest,p_action,p_target,owner_id,p_request,affected,executed_at)
    RETURNING * INTO receipt;
    IF affected>0 THEN
      INSERT INTO public.user_identity_events (user_id,event_type,request_id)
      VALUES(owner_id,CASE p_action WHEN 'revoke' THEN 'admin_session_revoked' ELSE 'admin_sessions_revoked' END,p_request);
    END IF;
  END IF;

  RETURN jsonb_build_object('id',CASE p_action WHEN 'revoke' THEN p_target::uuid ELSE receipt.user_id END,
    'revoked',receipt.revoked_count,'revoked_at',receipt.revoked_at,'native',true,'v3_request_id',receipt.request_id);
END
$command$;

ALTER FUNCTION cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid)
  OWNER TO cdq_v3_session_executor;
REVOKE CREATE ON SCHEMA cdq_admin_session FROM cdq_v3_session_executor;
REVOKE ALL ON FUNCTION cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cdq_admin_session.revoke_sessions(uuid,uuid,uuid,text,text,text,uuid)
  TO cdq_v3_session_operator;
COMMIT;
