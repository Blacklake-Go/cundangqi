CREATE TABLE user_profiles(
  user_id uuid PRIMARY KEY REFERENCES users,
  nickname text CHECK (length(btrim(nickname)) BETWEEN 1 AND 80),
  timezone text NOT NULL DEFAULT 'Asia/Shanghai',
  onboarding_completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE legal_documents(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK(kind IN ('terms','privacy')),
  version text NOT NULL CHECK(length(btrim(version))>0),
  content text NOT NULL CHECK(length(btrim(content))>0),
  effective_at timestamptz NOT NULL,
  UNIQUE(kind,version), UNIQUE(kind,effective_at)
);
CREATE TRIGGER immutable_documents BEFORE UPDATE OR DELETE ON legal_documents FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TABLE user_legal_consents(
  user_id uuid NOT NULL REFERENCES users,
  document_id uuid NOT NULL REFERENCES legal_documents,
  agreed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,document_id)
);
CREATE TRIGGER immutable_consents BEFORE UPDATE OR DELETE ON user_legal_consents FOR EACH ROW EXECUTE FUNCTION reject_change();
