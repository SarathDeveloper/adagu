-- Customer KYC keys (Aadhaar/PAN values and KYC files are encrypted with them)
-- wrapped by the backup data key, so a backup restored on another computer can
-- recover them with the backup password or recovery key. The keys themselves
-- live in the operating system's secure store, never in this database.
CREATE TABLE IF NOT EXISTS kyc_key_wraps (
  kyc_key_id TEXT NOT NULL,
  backup_key_id TEXT NOT NULL,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kyc_key_id, backup_key_id)
);
