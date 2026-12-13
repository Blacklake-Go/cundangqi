CREATE TABLE ai_platforms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','developing','unsupported','disabled','verified')),
 verified_at timestamptz, CHECK(status<>'verified' OR verified_at IS NOT NULL)
);
CREATE TABLE mcp_servers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),platform_id uuid REFERENCES ai_platforms NOT NULL,
 name text UNIQUE NOT NULL,endpoint text NOT NULL,transport text NOT NULL,enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE mcp_server_health_checks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),server_id uuid REFERENCES mcp_servers NOT NULL,healthy boolean NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE agent_tools (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE NOT NULL,server_id uuid NOT NULL REFERENCES mcp_servers,
 scope text NOT NULL,schema jsonb NOT NULL,policy text NOT NULL CHECK(policy IN ('confirm','deny','read')),
 status text NOT NULL DEFAULT 'draft',tested_at timestamptz
);
CREATE TABLE agent_skills (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL);
CREATE TABLE agent_skill_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),skill_id uuid NOT NULL REFERENCES agent_skills,version text NOT NULL,
 approval_id uuid UNIQUE NOT NULL REFERENCES admin_approval_requests,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(skill_id,version)
);
CREATE TABLE agent_skill_tool_bindings (
 version_id uuid REFERENCES agent_skill_versions,tool_id uuid REFERENCES agent_tools,position int NOT NULL,PRIMARY KEY(version_id,tool_id)
);
CREATE TABLE cli_clients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL UNIQUE,min_version text NOT NULL,ttl int NOT NULL CHECK(ttl BETWEEN 60 AND 86400));
CREATE TABLE device_authorizations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), client_id uuid NOT NULL REFERENCES cli_clients,user_id uuid NOT NULL REFERENCES users,expires_at timestamptz NOT NULL,revoked_at timestamptz);
CREATE TABLE oauth_clients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE NOT NULL,platform_id uuid NOT NULL REFERENCES ai_platforms,secret_ref text NOT NULL CHECK(secret_ref LIKE 'sec_ref://%'),pkce boolean NOT NULL DEFAULT true CHECK(pkce)
);
CREATE TABLE oauth_redirect_uris (client_id uuid REFERENCES oauth_clients,uri text,PRIMARY KEY(client_id,uri));
CREATE TABLE oauth_scopes (client_id uuid REFERENCES oauth_clients,scope text,PRIMARY KEY(client_id,scope));
CREATE TABLE user_agent_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users,client_id uuid NOT NULL REFERENCES oauth_clients,
 status text NOT NULL CHECK(status IN ('active','revoked','reauthorize')),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE agent_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),connection_id uuid NOT NULL REFERENCES user_agent_connections,token_hash char(64) NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),expires_at timestamptz NOT NULL,revoked_at timestamptz);
CREATE TABLE agent_call_logs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),connection_id uuid REFERENCES user_agent_connections,tool_id uuid NOT NULL REFERENCES agent_tools,
 environment text NOT NULL,success boolean NOT NULL,latency_ms int CHECK(latency_ms>=0),outcome text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable_calls BEFORE UPDATE OR DELETE ON agent_call_logs FOR EACH ROW EXECUTE FUNCTION protect_ledger();
CREATE TABLE agent_config_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),env text NOT NULL CHECK(env IN ('DEV','STAGING','PROD')),qps int NOT NULL CHECK(qps>0),
 enabled boolean NOT NULL, read_only boolean NOT NULL,approval_id uuid NOT NULL UNIQUE REFERENCES admin_approval_requests,created_at timestamptz NOT NULL DEFAULT now()
);
