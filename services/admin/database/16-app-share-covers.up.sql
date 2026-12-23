CREATE TABLE admin_app_share_covers (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  friend_image_url text CHECK (friend_image_url IS NULL OR friend_image_url ~ '^https://'),
  timeline_image_url text CHECK (timeline_image_url IS NULL OR timeline_image_url ~ '^https://'),
  updated_at timestamptz,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_by uuid REFERENCES admin_users(id)
);
INSERT INTO admin_app_share_covers(id) VALUES (1);
