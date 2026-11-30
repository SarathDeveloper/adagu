-- Day Book: every rupee that moves is posted to a named money account (a cash
-- wallet or a bank account). Balances are the account's opening balance plus
-- the postings dated on or after the Day Book start date.

CREATE TABLE IF NOT EXISTS money_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank')),
  bank_name TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  ifsc TEXT NOT NULL DEFAULT '',
  opening_balance REAL NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The counter drawer exists from the start so cash collections always have a
-- home, even before an admin sets the Day Book up.
INSERT INTO money_accounts (name, kind, is_default, sort_order)
SELECT 'Counter Cash', 'cash', 1, 0
WHERE NOT EXISTS (SELECT 1 FROM money_accounts);

-- One row per money movement on one account. A transfer between accounts is
-- two rows that share transfer_group.
CREATE TABLE IF NOT EXISTS money_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  account_id INTEGER NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount REAL NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_id INTEGER,
  transfer_group TEXT,
  mode TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  head TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  cleared_date TEXT,
  created_by INTEGER,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_money_entries_date ON money_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_money_entries_account_date ON money_entries(account_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_money_entries_source ON money_entries(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_money_entries_transfer ON money_entries(transfer_group);

-- A closed day is locked: no posting may land on it until an admin reopens it.
CREATE TABLE IF NOT EXISTS day_book_days (
  business_date TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('closed', 'reopened')),
  note TEXT NOT NULL DEFAULT '',
  closed_by_name TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  reopened_by_name TEXT NOT NULL DEFAULT '',
  reopened_at TEXT,
  reopen_reason TEXT NOT NULL DEFAULT ''
);

-- The cash counted in each wallet when the day was closed.
CREATE TABLE IF NOT EXISTS day_book_counts (
  business_date TEXT NOT NULL,
  account_id INTEGER NOT NULL REFERENCES money_accounts(id) ON DELETE RESTRICT,
  expected REAL NOT NULL DEFAULT 0,
  counted REAL NOT NULL DEFAULT 0,
  difference REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (business_date, account_id)
);

-- Who closed and reopened which day, and why.
CREATE TABLE IF NOT EXISTS day_book_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('close', 'reopen')),
  user_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_day_book_events_date ON day_book_events(business_date);

-- Balances typed from a bank statement, compared with the book balance.
CREATE TABLE IF NOT EXISTS bank_statement_balances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES money_accounts(id) ON DELETE CASCADE,
  statement_date TEXT NOT NULL,
  balance REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bank_statement_balances_account
  ON bank_statement_balances(account_id, statement_date);

-- Empty start date = not set up yet. Postings are still written, so a start
-- date on or after the install date sees every movement since then.
INSERT OR IGNORE INTO shop_settings (key, value) VALUES ('day_book_start_date', '');
INSERT OR IGNORE INTO shop_settings (key, value) VALUES ('day_book_installed_on', date('now', 'localtime'));

-- Admins get every feature implicitly; staff get Day Book only when granted.
