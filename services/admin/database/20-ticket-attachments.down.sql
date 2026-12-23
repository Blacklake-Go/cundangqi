DROP TABLE IF EXISTS support_ticket_attachments;

ALTER TABLE support_tickets
  DROP COLUMN IF EXISTS attachments;
