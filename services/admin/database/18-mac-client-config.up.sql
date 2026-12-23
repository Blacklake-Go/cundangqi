CREATE TABLE admin_mac_client_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  website_url text DEFAULT 'https://todo.supdance.com'
    CHECK (website_url IS NULL OR website_url ~ '^https://'),
  ios_download_url text
    CHECK (ios_download_url IS NULL OR ios_download_url ~ '^https://'),
  android_download_url text
    CHECK (android_download_url IS NULL OR android_download_url ~ '^https://'),
  wechat_qr_image_url text
    CHECK (
      wechat_qr_image_url IS NULL
      OR wechat_qr_image_url ~ '^https://'
      OR wechat_qr_image_url ~ '^/api/v1/client/mac-client-config/assets/[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'
    ),
  wechat_qr_caption text NOT NULL DEFAULT '微信扫一扫 · 打开「存档期」小程序',
  website_icon_url text
    CHECK (
      website_icon_url IS NULL
      OR website_icon_url ~ '^https://'
      OR website_icon_url ~ '^/api/v1/client/mac-client-config/assets/[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'
    ),
  wechat_icon_url text
    CHECK (
      wechat_icon_url IS NULL
      OR wechat_icon_url ~ '^https://'
      OR wechat_icon_url ~ '^/api/v1/client/mac-client-config/assets/[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'
    ),
  ios_icon_url text
    CHECK (
      ios_icon_url IS NULL
      OR ios_icon_url ~ '^https://'
      OR ios_icon_url ~ '^/api/v1/client/mac-client-config/assets/[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'
    ),
  android_icon_url text
    CHECK (
      android_icon_url IS NULL
      OR android_icon_url ~ '^https://'
      OR android_icon_url ~ '^/api/v1/client/mac-client-config/assets/[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'
    ),
  updated_at timestamptz,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_by uuid REFERENCES admin_users(id)
);

INSERT INTO admin_mac_client_config(id) VALUES (1);

CREATE TABLE admin_mac_client_assets (
  filename text PRIMARY KEY
    CHECK (filename ~ '^[a-f0-9]{24,64}\.(png|webp|jpg|jpeg)$'),
  content_type text NOT NULL
    CHECK (content_type IN ('image/png', 'image/webp', 'image/jpeg')),
  data bytea NOT NULL,
  uploaded_by uuid REFERENCES admin_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
