-- Development-only OTP state for the isolated Replit Preview test flow.
-- Production phone authentication continues to use Hostinger MySQL.
CREATE TABLE IF NOT EXISTS preview_otp_codes (
  phone VARCHAR(32) PRIMARY KEY,
  code_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS preview_otp_rate_limits (
  scope VARCHAR(32) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  total_hits INTEGER NOT NULL DEFAULT 0 CHECK (total_hits >= 0),
  reset_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, key_hash)
);

CREATE INDEX IF NOT EXISTS preview_otp_rate_limits_reset_at_idx
  ON preview_otp_rate_limits (reset_at);
