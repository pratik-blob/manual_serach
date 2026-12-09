-- Postgres variant of FixManual schema (for production deploy)
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  brand TEXT NOT NULL,
  category TEXT NOT NULL,
  model TEXT NOT NULL,
  aliases JSONB NOT NULL DEFAULT '[]',
  paired_model TEXT,
  country TEXT DEFAULT 'IN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_brand_model ON products(brand, model);

CREATE TABLE IF NOT EXISTS manuals (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id),
  doc_type TEXT NOT NULL CHECK (doc_type IN ('owner', 'service', 'user_upload')),
  title TEXT NOT NULL,
  source_url TEXT,
  license_status TEXT NOT NULL DEFAULT 'unknown',
  page_count INTEGER DEFAULT 0,
  local_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS manual_products (
  manual_id TEXT NOT NULL REFERENCES manuals(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  PRIMARY KEY (manual_id, product_id)
);

CREATE TABLE IF NOT EXISTS chunks (
  id BIGSERIAL PRIMARY KEY,
  manual_id TEXT NOT NULL REFERENCES manuals(id),
  page INTEGER NOT NULL,
  text TEXT NOT NULL,
  embedding JSONB
);

CREATE TABLE IF NOT EXISTS appliances (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  product_id TEXT REFERENCES products(id),
  model_raw TEXT,
  problem TEXT,
  when_started TEXT,
  manual_id TEXT REFERENCES manuals(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  appliance_id TEXT NOT NULL REFERENCES appliances(id),
  title TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats(id),
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  status TEXT,
  citations JSONB DEFAULT '[]',
  meta JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
