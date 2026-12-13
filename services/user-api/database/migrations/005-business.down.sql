DO $$ DECLARE item text; occupied boolean;
BEGIN
  FOREACH item IN ARRAY ARRAY['business_events','vacations','availabilities','schedule_status_history','schedule_pricing_items','schedules','schedule_drafts','followup_logs','business_followups','client_contacts','clients','client_commands'] LOOP
    EXECUTE format('LOCK TABLE %I IN ACCESS EXCLUSIVE MODE',item);
    EXECUTE format('SELECT EXISTS(SELECT FROM %I)',item) INTO occupied;
    IF occupied THEN RAISE EXCEPTION 'rollback refused: nonempty %',item; END IF;
  END LOOP;
END $$;
DROP TABLE business_events,vacations,availabilities,schedule_status_history,schedule_pricing_items,schedules,schedule_drafts,followup_logs,business_followups,client_contacts,clients,client_commands;
