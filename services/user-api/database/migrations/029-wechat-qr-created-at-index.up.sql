CREATE INDEX IF NOT EXISTS wechat_qr_sessions_created_at_idx
  ON public.wechat_qr_login_sessions(created_at DESC);
