ALTER TABLE public.mobile_login_challenges
  DROP CONSTRAINT mobile_login_challenges_channel_check,
  ADD CONSTRAINT mobile_login_challenges_channel_check CHECK (channel IN ('ios','android','web','wechat'));
