import type { EntityManager } from 'typeorm'
import type { AdminRequest } from './access'

interface Event {
  action: string
  module: string
  resourceId?: string
  resourceType?: string
  before?: object
  after?: object
  approvalId?: string
  v3RequestId?: string
  reason?: string
  outcome?: 'success' | 'failure' | 'denied'
  actorId?: string
}

function maskText(value: string) {
  return value.replace(/[\w.+-]+@[\w.-]+|\+?\d[\d -]{8,}\d|(?:Bearer|Basic)\s+\S+/gi, '***')
}

function redact(diff?: object, v3RequestId?: string) {
  if (!diff) return null
  return JSON.stringify(diff, (key, value) => {
    // Correlate the trusted gateway receipt even when its UUID resembles a phone number.
    if (v3RequestId && key === 'v3_request_id' && value === v3RequestId) return v3RequestId
    if (
      /password|secret|cookie|credential|token|hash|code|account|phone|email|openid|subject|identity|name|address|contact|encrypted|reason|message|body|signature|private|key/i.test(
        key,
      )
    )
      return '***'
    return typeof value === 'string' ? maskText(value) : value
  })
}

export async function audit(tx: EntityManager, req: AdminRequest, event: Event) {
  await tx.query(
    `INSERT INTO admin_audit_events
      (actor_admin_id,actor_role,module,action,resource_type,resource_id,before_diff,after_diff,
       reason,request_id,approval_id,ip,device,outcome)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      req.admin?.id ?? event.actorId,
      req.admin?.roles.join(','),
      event.module,
      event.action,
      event.resourceType ?? event.module,
      event.resourceId,
      redact(event.before),
      redact(event.after, event.v3RequestId),
      event.reason ? maskText(event.reason) : null,
      req.requestId,
      event.approvalId,
      req.ip,
      maskText(req.get?.('user-agent')?.slice(0, 200) ?? ''),
      event.outcome ?? 'success',
    ],
  )
}
