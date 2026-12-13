// Native registration creates the root and first channel in the same transaction.
export const v3RegistrationChannel = `(SELECT CASE WHEN count(*)=1 THEN
    min(CASE WHEN c.channel='wechat' THEN 'wechat_miniprogram' ELSE c.channel::text END) END
  FROM public.user_channel_accounts c WHERE c.user_id=u.id AND c.created_at=u.created_at)`
