CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users,
  schedule boolean NOT NULL DEFAULT true,
  todo boolean NOT NULL DEFAULT true,
  collection boolean NOT NULL DEFAULT true,
  settlement boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Keep read markers separate from live titles, amounts and contact details.
CREATE TABLE reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  kind text NOT NULL CHECK(kind IN ('schedule','todo','followup','collection','settlement')),
  source_id uuid NOT NULL,
  trigger_at timestamptz NOT NULL,
  read_at timestamptz,
  UNIQUE(user_id,kind,source_id,trigger_at)
);

CREATE FUNCTION active_reminders(owner_id uuid)
RETURNS TABLE(kind text,source_id uuid,title text,trigger_at timestamptz,due_at timestamptz,
              location text,amount text,currency text)
LANGUAGE sql STABLE AS $$
 WITH pref AS (
  SELECT p.timezone,coalesce(n.schedule,true) AS schedule,coalesce(n.todo,true) AS todo,
    coalesce(n.collection,true) AS collection,coalesce(n.settlement,false) AS settlement
  FROM user_profiles p LEFT JOIN notification_preferences n USING(user_id) WHERE p.user_id=owner_id
 ), candidates AS (
  SELECT 'schedule' AS kind,s.id,s.title,
    s.start_at-CASE s.reminder WHEN '1d' THEN interval '24 hours' ELSE interval '2 hours' END AS trigger_at,
    s.start_at,s.location,NULL::text,NULL::text
  FROM schedules s CROSS JOIN pref p
  WHERE s.user_id=owner_id AND p.schedule AND s.status IN ('confirmed','pending')
    AND s.deleted_at IS NULL AND s.reminder IS DISTINCT FROM 'none' AND s.end_at>now()
  UNION ALL
  SELECT 'todo',t.id,t.title,t.remind_at,t.due_at,NULL,NULL,NULL
  FROM todos t CROSS JOIN pref p
  WHERE t.user_id=owner_id AND p.todo AND t.status='todo' AND t.deleted_at IS NULL AND t.remind_at IS NOT NULL
  UNION ALL
  SELECT 'followup',f.id,f.client_name,f.next_followup_at-interval '30 minutes',f.next_followup_at,NULL,NULL,NULL
  FROM business_followups f CROSS JOIN pref p
  WHERE f.user_id=owner_id AND p.todo AND f.stage<>'converted' AND f.deleted_at IS NULL AND f.next_followup_at IS NOT NULL
  UNION ALL
  SELECT v.kind,s.schedule_id,s.title,v.at,v.at,NULL,s.outstanding::text,s.currency
  FROM settlement_records s CROSS JOIN pref p CROSS JOIN LATERAL (
   VALUES ('collection',p.collection,(s.settlement_due+time '10:00') AT TIME ZONE p.timezone),
          ('settlement',p.settlement,(((s.end_at AT TIME ZONE p.timezone)::date+1)::timestamp AT TIME ZONE p.timezone))
  ) v(kind,enabled,at)
  WHERE s.user_id=owner_id AND s.schedule_status<>'cancelled' AND s.outstanding>0 AND v.enabled
 )
 SELECT * FROM candidates c WHERE c.trigger_at<=now()
$$;
