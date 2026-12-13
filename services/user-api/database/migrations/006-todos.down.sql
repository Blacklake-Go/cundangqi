LOCK TABLE todos, todo_status_events, todo_categories IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS(SELECT FROM todos) OR EXISTS(SELECT FROM todo_status_events)
     OR EXISTS(SELECT FROM todo_categories) THEN
    RAISE EXCEPTION 'rollback refused: nonempty todos or history';
  END IF;
END $$;
DROP TABLE todo_status_events, todos, todo_categories;
