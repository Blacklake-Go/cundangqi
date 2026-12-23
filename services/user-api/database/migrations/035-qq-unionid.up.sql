ALTER TABLE public.user_identity_credentials
  DROP CONSTRAINT user_identity_credentials_provider_check,
  ADD CONSTRAINT user_identity_credentials_provider_check CHECK (
    provider IN (
      'phone',
      'wechat_openid',
      'wechat_unionid',
      'apple_subject',
      'google_subject',
      'qq_subject',
      'qq_unionid',
      'douyin_subject',
      'bilibili_subject',
      'x_subject',
      'tiktok_subject',
      'instagram_subject'
    )
  );
