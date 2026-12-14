import type { EntityManager } from 'typeorm'
import { schemas } from '@cundangqi/contracts'
import { CoreError } from './core'
import type { ReleaseAudience } from './products'
export const agentRules = {
  platform: ['agent_hub:edit', ''],
  mcp: ['agent_hub:edit', ''],
  'mcp.disable': ['agent_hub:disable', 'agent_hub:approve'],
  tool: ['agent_hub:edit', ''],
  sandbox: ['agent_hub:edit', ''],
  'tool.publish': ['agent_hub:edit', 'agent_hub:approve'],
  'tool.offline': ['agent_hub:edit', 'agent_hub:approve'],
  skill: ['agent_hub:edit', 'agent_hub:approve'],
  cli: ['agent_hub:edit', ''],
  'cli.revoke': ['agent_hub:disable', ''],
  oauth: ['agent_hub:edit', 'agent_hub:approve'],
  scopes: ['agent_hub:edit', 'agent_hub:approve'],
  disconnect: ['agent_hub:disable', ''],
  'agent.config': ['agent_hub:edit', 'agent_hub:approve'],
} as const
export const productionCallWindow = `l.environment='PROD' AND l.created_at <= now() AND l.created_at>=
  CASE $1::text WHEN 'today' THEN date_trunc('day',now(),'Asia/Shanghai')
    WHEN '30d' THEN now()-interval '30 days' ELSE now()-interval '7 days' END`

export const agentViews: Record<string, string> = {
  'AG-001': `SELECT p.id,p.name "平台",p.status "状态",count(DISTINCT m.id) "MCP 服务",count(DISTINCT t.id) "工具数",count(DISTINCT l.id) "生产调用"
 FROM ai_platforms p LEFT JOIN mcp_servers m ON m.platform_id=p.id LEFT JOIN agent_tools t ON t.server_id=m.id LEFT JOIN agent_call_logs l ON l.tool_id=t.id AND l.environment='PROD' GROUP BY p.id`,
  'AG-002': `SELECT p.id,p.name "平台",p.status "状态",p.verified_at "核验时间",(SELECT count(*) FROM mcp_servers s WHERE s.platform_id=p.id) "已登记服务",(SELECT count(*) FROM oauth_clients c WHERE c.platform_id=p.id) "授权客户端" FROM ai_platforms p`,
  'AG-003': `SELECT s.id,s.name "服务名称",s.transport "传输协议",s.endpoint "端点",p.name "平台",s.enabled "启用",
 (SELECT healthy FROM mcp_server_health_checks h WHERE h.server_id=s.id ORDER BY created_at DESC LIMIT 1) "最近探活",
 (SELECT count(*) FROM agent_tools WHERE server_id=s.id) "影响工具数", (SELECT count(DISTINCT b.version_id) FROM agent_skill_tool_bindings b JOIN agent_tools t ON b.tool_id=t.id WHERE t.server_id=s.id) "关联技能版本",
 (SELECT count(*) FROM user_agent_connections a JOIN oauth_clients c ON a.client_id=c.id WHERE c.platform_id=s.platform_id AND a.status='active') "平台活跃连接"
 FROM mcp_servers s JOIN ai_platforms p ON s.platform_id=p.id`,
  'AG-004': `SELECT t.id,t.name "工具名",m.name "所属服务",scope "Scope",schema "参数约束",policy "确认策略",t.status "状态",tested_at "沙箱校验时间" FROM agent_tools t JOIN mcp_servers m ON t.server_id=m.id`,
  'AG-005': `SELECT v.id,s.name "技能",v.version "版本",v.created_at "登记时间",v.created_at _order,array_agg(t.name ORDER BY b.position) "工具链" FROM agent_skills s JOIN agent_skill_versions v ON v.skill_id=s.id JOIN agent_skill_tool_bindings b ON b.version_id=v.id JOIN agent_tools t ON t.id=b.tool_id GROUP BY v.id,s.name`,
  'AG-006': `SELECT c.id,name "客户端",min_version "最低版本",ttl "令牌期限（秒）",(SELECT array_agg(id) FROM device_authorizations d WHERE d.client_id=c.id AND expires_at>now() AND revoked_at IS NULL) "设备授权" FROM cli_clients c`,
  'AG-007': `SELECT c.id,c.name "客户端",p.name "平台",pkce "强制 PKCE",secret_ref "密钥引用",
 (SELECT array_agg(uri) FROM oauth_redirect_uris WHERE client_id=c.id) "重定向白名单",
 (SELECT array_agg(scope) FROM oauth_scopes WHERE client_id=c.id) "Scopes",
 (SELECT count(*) FROM user_agent_connections a WHERE a.client_id=c.id AND a.status='active') "变更需重新授权人数" FROM oauth_clients c JOIN ai_platforms p ON p.id=c.platform_id`,
  'AG-008': `SELECT a.id,coalesce(a.external_root_code,u.root_code) "Root ID",c.name "客户端",p.name "平台",a.status "状态",a.created_at "连接时间",a.created_at _order FROM user_agent_connections a LEFT JOIN users u ON a.user_id=u.id JOIN oauth_clients c ON a.client_id=c.id JOIN ai_platforms p ON p.id=c.platform_id WHERE a.audience=$1`,
  'AG-009': `SELECT l.id,coalesce(a.external_root_code,u.root_code) "Root ID",t.name "工具",p.name "平台",l.environment "环境",l.outcome "状态",l.latency_ms "耗时毫秒",l.created_at "时间",l.created_at _order FROM agent_call_logs l JOIN agent_tools t ON l.tool_id=t.id JOIN mcp_servers m ON t.server_id=m.id JOIN ai_platforms p ON p.id=m.platform_id LEFT JOIN user_agent_connections a ON l.connection_id=a.id LEFT JOIN users u ON u.id=a.user_id WHERE l.audience=$1`,
  'AG-010': `SELECT t.id,t.name "工具",p.name "平台",count(*)::int "调用次数",
    percentile_disc(0.95) WITHIN GROUP (ORDER BY l.latency_ms) "P95 毫秒",count(*)::int _order
    FROM agent_call_logs l JOIN agent_tools t ON t.id=l.tool_id
    JOIN mcp_servers s ON s.id=t.server_id JOIN ai_platforms p ON p.id=s.platform_id
    WHERE l.audience=$2 AND ${productionCallWindow}
    GROUP BY t.id,t.name,p.name ORDER BY count(*) DESC,t.id LIMIT 5`,
  'AG-011': `SELECT DISTINCT ON(env) id,env "环境",qps "每秒上限",enabled "启用",read_only "只读",created_at _order FROM agent_config_versions ORDER BY env,created_at DESC`,
}
export async function agentSnapshot(tx: EntityManager, action: keyof typeof agentRules, input: unknown) {
  if (action === 'agent.config') {
    const { env } = schemas[action].parse(input)
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['agent.config:' + env])
    const [current] = await tx.query(
      'SELECT id FROM agent_config_versions WHERE env=$1 ORDER BY created_at DESC LIMIT 1',
      [env],
    )
    return { current: current?.id ?? null }
  }
  if (action === 'scopes') {
    const { id } = schemas.scopes.parse(input)
    const [client] = await tx.query('SELECT id FROM oauth_clients WHERE id=$1 FOR UPDATE', [id])
    if (!client) throw new CoreError(404, '客户端不存在')
    const [current] = await tx.query(
      'SELECT array_agg(scope ORDER BY scope) AS scopes FROM oauth_scopes WHERE client_id=$1',
      [id],
    )
    const [impact] = await tx.query(
      `SELECT count(*)::int AS affected,md5(string_agg(id::text,',' ORDER BY id)) AS revision
   FROM (SELECT id FROM user_agent_connections WHERE client_id=$1 AND status='active' FOR UPDATE) active`,
      [id],
    )
    return { ...current, ...impact }
  }
  if (action === 'mcp.disable') {
    const { id } = schemas[action].parse(input)
    const [server] = await tx.query(
      'SELECT platform_id FROM mcp_servers WHERE id=$1 AND enabled FOR UPDATE',
      [id],
    )
    if (!server) throw new CoreError(409, '服务未启用')
    const [impact] = await tx.query(
      `SELECT
    (SELECT count(*) FROM agent_tools WHERE server_id=$1) AS tools,
    (SELECT count(DISTINCT b.version_id) FROM agent_skill_tool_bindings b JOIN agent_tools t ON b.tool_id=t.id WHERE t.server_id=$1) AS skills,
    (SELECT count(*) FROM user_agent_connections a JOIN oauth_clients c ON a.client_id=c.id
       WHERE c.platform_id=$2 AND a.status='active') AS connections`,
      [id, server.platform_id],
    )
    return impact
  }
}

export async function agentChange(
  tx: EntityManager,
  action: keyof typeof agentRules,
  input: unknown,
  approval?: string,
  audience?: ReleaseAudience,
) {
  if (agentRules[action][1] && !approval) throw new CoreError(403, '需要审批')
  switch (action) {
    case 'platform': {
      const x = schemas.platform.parse(input)
      return (await tx.query('INSERT INTO ai_platforms(name) VALUES($1) RETURNING id,status', [x.name]))[0]
    }
    case 'mcp': {
      const x = schemas.mcp.parse(input)
      return (
        await tx.query(
          'INSERT INTO mcp_servers(platform_id,name,endpoint,transport) VALUES($1,$2,$3,$4) RETURNING id,enabled',
          [x.platformId, x.name, x.endpoint, x.transport],
        )
      )[0]
    }
    case 'tool': {
      const x = schemas.tool.parse(input)
      if (x.scope.endsWith(':write') && x.policy === 'read')
        throw new CoreError(400, '写入工具必须二次确认或禁用')
      const schema = {
        type: 'object',
        required: x.fields,
        properties: Object.fromEntries(x.fields.map((k) => [k, { type: 'string' }])),
        additionalProperties: false,
      }
      return (
        await tx.query(
          'INSERT INTO agent_tools(name,server_id,scope,policy,schema) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [x.name, x.serverId, x.scope, x.policy, schema],
        )
      )[0]
    }
    case 'sandbox': {
      const x = schemas.sandbox.parse(input)
      const [tool] = await tx.query("SELECT * FROM agent_tools WHERE id=$1 AND status='draft' FOR UPDATE", [
        x.id,
      ])
      if (
        !tool ||
        tool.scope !== x.scope ||
        tool.policy === 'deny' ||
        (tool.policy === 'confirm' && !x.confirmed)
      )
        throw new CoreError(403, '工具、Scope 或确认策略不允许')
      if (JSON.stringify(Object.keys(x.input).sort()) !== JSON.stringify(tool.schema.required.sort()))
        throw new CoreError(422, '测试参数与工具定义不匹配')
      await tx.query(
        "INSERT INTO agent_call_logs(tool_id,environment,success,outcome) VALUES ($1,'SANDBOX',true,'schema_validated')",
        [x.id],
      )
      await tx.query('UPDATE agent_tools SET tested_at=now() WHERE id=$1', [x.id])
      return { status: 'schema_validated', externalCall: false }
    }
    case 'tool.publish':
    case 'tool.offline':
    case 'mcp.disable':
    case 'cli.revoke':
    case 'disconnect': {
      const { id } = schemas[action].parse(input)
      const sql = {
        'tool.publish':
          "UPDATE agent_tools SET status='published' WHERE id=$1 AND status='draft' AND tested_at IS NOT NULL",
        'tool.offline': "UPDATE agent_tools SET status='offline' WHERE id=$1 AND status='published'",
        'mcp.disable': 'UPDATE mcp_servers SET enabled=false WHERE id=$1 AND enabled',
        'cli.revoke': 'UPDATE device_authorizations SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL',
        disconnect:
          "UPDATE user_agent_connections SET status='revoked' WHERE id=$1 AND status<>'revoked' AND audience=$2",
      }[action]
      const params = action === 'disconnect' ? [id, audience?.key ?? 'legacy'] : [id]
      const [row] = await tx.query('WITH changed AS (' + sql + ' RETURNING id) SELECT * FROM changed', params)
      if (!row) throw new CoreError(409, '对象状态不允许操作或缺少测试记录')
      if (action === 'disconnect')
        await tx.query(
          'UPDATE agent_tokens SET revoked_at=now() WHERE connection_id=$1 AND revoked_at IS NULL',
          [id],
        )
      return row
    }
    case 'skill': {
      const x = schemas.skill.parse(input)
      const tools = await tx.query(
        "SELECT id FROM agent_tools WHERE id=ANY($1::uuid[]) AND status='published' FOR SHARE",
        [x.tools],
      )
      if (tools.length !== x.tools.length) throw new CoreError(409, '工具尚未发布')
      const [skill] = await tx.query(
        'INSERT INTO agent_skills(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name=excluded.name RETURNING id',
        [x.name],
      )
      const [v] = await tx.query(
        'INSERT INTO agent_skill_versions(skill_id,version,approval_id) VALUES($1,$2,$3) RETURNING id',
        [skill.id, x.version, approval],
      )
      await tx.query(
        'INSERT INTO agent_skill_tool_bindings SELECT $1,tool,pos FROM unnest($2::uuid[]) WITH ORDINALITY AS list(tool,pos)',
        [v.id, x.tools],
      )
      return v
    }
    case 'cli': {
      const x = schemas.cli.parse(input)
      return (
        await tx.query('INSERT INTO cli_clients(name,min_version,ttl) VALUES($1,$2,$3) RETURNING id', [
          x.name,
          x.version,
          x.ttl,
        ])
      )[0]
    }
    case 'oauth': {
      const x = schemas.oauth.parse(input)
      const [c] = await tx.query(
        'INSERT INTO oauth_clients(name,platform_id,secret_ref) VALUES($1,$2,$3) RETURNING id',
        [x.name, x.platformId, x.secretRef],
      )
      await tx.query('INSERT INTO oauth_redirect_uris VALUES($1,$2)', [c.id, x.uri])
      return c
    }
    case 'scopes': {
      const x = schemas.scopes.parse(input)
      const [client] = await tx.query('SELECT id FROM oauth_clients WHERE id=$1 FOR UPDATE', [x.id])
      if (!client) throw new CoreError(404, '客户端不存在')
      await tx.query('DELETE FROM oauth_scopes WHERE client_id=$1', [x.id])
      await tx.query('INSERT INTO oauth_scopes SELECT $1,unnest($2::text[])', [x.id, x.scopes])
      await tx.query(
        "UPDATE user_agent_connections SET status='reauthorize' WHERE client_id=$1 AND status='active'",
        [x.id],
      )
      await tx.query(
        'UPDATE agent_tokens SET revoked_at=now() WHERE revoked_at IS NULL AND connection_id IN (SELECT id FROM user_agent_connections WHERE client_id=$1)',
        [x.id],
      )
      return client
    }
    case 'agent.config': {
      const x = schemas[action].parse(input)
      return (
        await tx.query(
          'INSERT INTO agent_config_versions(env,qps,enabled,read_only,approval_id) VALUES($1,$2,$3,$4,$5) RETURNING id',
          [x.env, x.qps, x.enabled, x.readonly, approval],
        )
      )[0]
    }
  }
}
