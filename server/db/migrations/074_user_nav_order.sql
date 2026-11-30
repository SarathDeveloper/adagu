-- Each person can arrange the sidebar. Their order is kept with their login
-- (a JSON list of menu keys), because the desktop window clears browser
-- storage on every start. Empty means the default order.
ALTER TABLE users ADD COLUMN nav_order TEXT NOT NULL DEFAULT '';
