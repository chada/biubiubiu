-- Scoped API tokens. Only the sha256 hex digest of a token is stored; the plain
-- token ("bb_" + 32 random bytes in base64url) is shown once, at creation.
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);

-- Rate limiting moved to the Workers Rate Limiting binding.
DROP TABLE IF EXISTS rate_limits;
