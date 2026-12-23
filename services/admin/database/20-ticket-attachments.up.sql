ALTER TABLE support_tickets
  ADD COLUMN attachments jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE support_ticket_attachments (
  filename text PRIMARY KEY
    CHECK (filename ~ '^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'),
  content_type text NOT NULL
    CHECK (content_type IN ('image/png', 'image/webp', 'image/jpeg')),
  size_bytes integer NOT NULL
    CHECK (size_bytes > 0 AND size_bytes <= 2097152),
  data bytea NOT NULL,
  audience text NOT NULL,
  external_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
