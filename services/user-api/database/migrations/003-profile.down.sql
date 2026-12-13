LOCK TABLE user_legal_consents, legal_documents, user_profiles IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT FROM user_profiles) OR EXISTS(SELECT FROM legal_documents) OR EXISTS(SELECT FROM user_legal_consents) THEN
  RAISE EXCEPTION 'rollback refused: nonempty profiles or consent documents';
 END IF;
END $$;
DROP TABLE user_legal_consents, legal_documents, user_profiles;
