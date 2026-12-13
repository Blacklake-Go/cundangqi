CREATE TABLE todo_categories (
  user_id uuid NOT NULL REFERENCES users,
  code text NOT NULL CHECK (code IN ('notice','work','life')),
  label text NOT NULL CHECK (btrim(label)<>''),
  PRIMARY KEY (user_id,code)
);

CREATE TABLE todos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 240),
  category text NOT NULL,
  priority text NOT NULL CHECK (priority IN ('high','medium','normal')),
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','done')),
  due_at timestamptz,
  reminder text NOT NULL CHECK (reminder IN ('30m','1h','09:00','none')),
  remind_at timestamptz,
  note text NOT NULL DEFAULT '' CHECK (length(note)<=5000),
  schedule_id uuid,
  client_id uuid,
  followup_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  deleted_at timestamptz,
  UNIQUE(id,user_id),
  FOREIGN KEY (user_id,category) REFERENCES todo_categories(user_id,code),
  FOREIGN KEY (schedule_id,user_id) REFERENCES schedules(id,user_id),
  FOREIGN KEY (client_id,user_id) REFERENCES clients(id,user_id),
  FOREIGN KEY (followup_id,user_id) REFERENCES business_followups(id,user_id),
  CHECK ((status='done')=(completed_at IS NOT NULL)),
  CHECK ((reminder='none')=(remind_at IS NULL)),
  CHECK (reminder='none' OR due_at IS NOT NULL)
);
CREATE INDEX todos_due ON todos(user_id,due_at,id) WHERE deleted_at IS NULL;
CREATE INDEX todos_recent ON todos(user_id,created_at DESC,id) WHERE deleted_at IS NULL;
CREATE INDEX todos_reminders ON todos(remind_at,user_id)
  WHERE deleted_at IS NULL AND status='todo' AND remind_at IS NOT NULL;
CREATE INDEX todos_by_schedule ON todos(schedule_id,user_id) WHERE schedule_id IS NOT NULL;
CREATE INDEX todos_by_client ON todos(client_id,user_id) WHERE client_id IS NOT NULL;
CREATE INDEX todos_by_followup ON todos(followup_id,user_id) WHERE followup_id IS NOT NULL;

CREATE TABLE todo_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  todo_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users,
  request_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('created','updated','completed','reopened','deleted')),
  from_status text CHECK(from_status IN ('todo','done')),
  to_status text NOT NULL CHECK(to_status IN ('todo','done')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (todo_id,user_id) REFERENCES todos(id,user_id),
  UNIQUE(todo_id,request_id),
  CHECK (CASE event_type
    WHEN 'created' THEN from_status IS NULL AND to_status='todo'
    WHEN 'completed' THEN from_status IS NOT DISTINCT FROM 'todo' AND to_status='done'
    WHEN 'reopened' THEN from_status IS NOT DISTINCT FROM 'done' AND to_status='todo'
    ELSE from_status IS NOT DISTINCT FROM to_status END)
);
CREATE INDEX todo_event_history ON todo_status_events(user_id,todo_id,created_at);
CREATE TRIGGER todo_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
  ON todo_status_events FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
