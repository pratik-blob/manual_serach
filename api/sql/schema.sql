-- FixManual schema (SQLite locally; same shape for Postgres)
-- Index text chunks + official source URLs. Do not ship manufacturer PDFs to clients.

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  brand TEXT NOT NULL,
  category TEXT NOT NULL,
  model TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  paired_model TEXT,
  country TEXT DEFAULT 'IN',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_brand_model ON products(brand, model);
CREATE INDEX IF NOT EXISTS idx_products_model ON products(model);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);

CREATE TABLE IF NOT EXISTS manuals (
  id TEXT PRIMARY KEY,
  product_id TEXT,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('owner', 'service', 'user_upload')),
  title TEXT NOT NULL,
  source_url TEXT,
  license_status TEXT NOT NULL DEFAULT 'unknown',
  page_count INTEGER DEFAULT 0,
  local_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE INDEX IF NOT EXISTS idx_manuals_product ON manuals(product_id);

CREATE TABLE IF NOT EXISTS manual_products (
  manual_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  PRIMARY KEY (manual_id, product_id),
  FOREIGN KEY (manual_id) REFERENCES manuals(id),
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manual_id TEXT NOT NULL,
  page INTEGER NOT NULL,
  text TEXT NOT NULL,
  embedding TEXT,
  FOREIGN KEY (manual_id) REFERENCES manuals(id)
);

CREATE INDEX IF NOT EXISTS idx_chunks_manual_page ON chunks(manual_id, page);

CREATE TABLE IF NOT EXISTS appliances (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  product_id TEXT,
  model_raw TEXT,
  problem TEXT,
  when_started TEXT,
  manual_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (product_id) REFERENCES products(id),
  FOREIGN KEY (manual_id) REFERENCES manuals(id)
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  appliance_id TEXT NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (appliance_id) REFERENCES appliances(id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  status TEXT,
  citations TEXT DEFAULT '[]',
  meta TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (chat_id) REFERENCES chats(id)
);

CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_chats_appliance ON chats(appliance_id);
