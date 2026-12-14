DROP TABLE IF EXISTS public.social_oauth_tickets;
DROP TABLE IF EXISTS public.social_oauth_states;
DROP TABLE IF EXISTS public.wechat_qr_login_sessions;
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
      'douyin_subject',
      'bilibili_subject'
    )
  );
