-- Keep the exact conflicting credential as part of the evidence, not just its owner.
ALTER TABLE mobile_identity_conflicts
 ADD COLUMN conflicting_credential_id uuid REFERENCES user_identity_credentials;
