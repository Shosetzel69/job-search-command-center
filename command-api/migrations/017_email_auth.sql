-- Additive credential schema; no automatic identity linking.
ALTER TABLE user_identity DROP CONSTRAINT user_identity_provider_check;
ALTER TABLE user_identity ADD CONSTRAINT user_identity_provider_check CHECK (provider IN ('GOOGLE', 'EMAIL'));

CREATE TABLE email_password_credential (
  identity_id uuid PRIMARY KEY REFERENCES user_identity(identity_id) ON DELETE CASCADE,
  password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Challenge identifiers and addresses are never authorization for an existing account.
-- The service must consume the challenge under a row lock.
CREATE TABLE email_auth_challenge (
  challenge_id uuid PRIMARY KEY,
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(btrim(email))),
  purpose text NOT NULL CHECK (purpose IN ('REGISTER', 'RESET')),
  code_digest text NOT NULL CHECK (length(code_digest) = 64),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at),
  UNIQUE (email, purpose)
);
CREATE INDEX email_auth_challenge_expiry_idx ON email_auth_challenge(expires_at);

-- Fixed-window counters must be checked atomically before sending or hashing.
CREATE TABLE email_auth_rate_limit (
  bucket_key text NOT NULL,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts >= 0),
  PRIMARY KEY (bucket_key, window_start)
);
CREATE INDEX email_auth_rate_limit_window_idx ON email_auth_rate_limit(window_start);
