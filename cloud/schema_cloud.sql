-- Campus Agent · 云端 SQLite 数据结构（5 张公开表 + 9 张 cloud_ 治理表，零个人表上云）

PRAGMA foreign_keys = ON;

-- ---------- 制度文档 ----------
CREATE TABLE IF NOT EXISTS documents (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL,
  doc_no       TEXT,
  issuer       TEXT,
  category     TEXT,                     -- 学籍 / 奖惩 / 教学 / 办事指南 ...
  published    TEXT,
  source_url   TEXT UNIQUE,
  chars        INTEGER,
  file         TEXT,
  fetched_at   TEXT
);

CREATE TABLE IF NOT EXISTS doc_chunks (
  id          INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  article_no  TEXT,                      -- "第十二条"
  chapter     TEXT,                      -- "第三章 学制与学习年限"
  text        TEXT NOT NULL
);

-- 全文检索：tokens 列存预切好的中文二元组，空格分隔
CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(
  tokens,
  chunk_id UNINDEXED,
  tokenize = 'unicode61'
);

-- ---------- 通知 ----------
CREATE TABLE IF NOT EXISTS notices (
  id         INTEGER PRIMARY KEY,
  title      TEXT NOT NULL,
  url        TEXT,
  published  TEXT,
  source     TEXT,
  category   TEXT,
  summary    TEXT,
  is_demo    INTEGER NOT NULL DEFAULT 1
);

-- ---------- 办事入口（校园服务） ----------
CREATE TABLE IF NOT EXISTS campus_services (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  category    TEXT,
  entry_url   TEXT,
  description TEXT,
  is_official INTEGER NOT NULL DEFAULT 1
);

-- ---------- 云端 9 张治理与公开扩展表 ----------
CREATE TABLE IF NOT EXISTS cloud_accounts (
  account_id  TEXT PRIMARY KEY,
  invite_id   TEXT REFERENCES cloud_invites(invite_id) ON DELETE SET NULL,
  auth_state  TEXT NOT NULL DEFAULT 'active' CHECK (auth_state IN ('active', 'revoked')),
  quota_daily INTEGER NOT NULL CHECK (quota_daily > 0),
  last_seen_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS cloud_invites (
  invite_id   TEXT PRIMARY KEY,
  code_sha256 TEXT NOT NULL UNIQUE,
  code_hint   TEXT NOT NULL,
  max_uses    INTEGER NOT NULL CHECK (max_uses > 0),
  used_count  INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_devices (
  device_id        TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES cloud_accounts(account_id) ON DELETE CASCADE,
  token_sha256     TEXT NOT NULL UNIQUE,
  key_hint         TEXT NOT NULL,
  device_name      TEXT NOT NULL,
  platform         TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web_pwa', 'cloud_admin')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  token_expires_at TEXT NOT NULL,
  last_seen_at     TEXT,
  revoked_at       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_quota_usage (
  account_id        TEXT NOT NULL REFERENCES cloud_accounts(account_id) ON DELETE CASCADE,
  usage_date        TEXT NOT NULL,
  chat_turns        INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (account_id, usage_date)
);

CREATE TABLE IF NOT EXISTS cloud_kb_packs (
  version       INTEGER PRIMARY KEY,
  sha256        TEXT NOT NULL,
  doc_count     INTEGER NOT NULL,
  notice_count  INTEGER NOT NULL DEFAULT 0,
  window_count  INTEGER NOT NULL DEFAULT 0,
  pack_json     TEXT NOT NULL,
  published_by  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_time_windows (
  window_id    TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL,
  start_at     TEXT,
  end_at       TEXT,
  target_scope TEXT,
  source_url   TEXT NOT NULL,
  source_title TEXT,
  summary      TEXT,
  published    TEXT,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_calendar_events (
  event_id    TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  event_date  TEXT NOT NULL,
  end_date    TEXT,
  term        TEXT,
  category    TEXT,
  source_url  TEXT,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_adapters (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  version            TEXT NOT NULL UNIQUE,
  sha256             TEXT NOT NULL,
  modules_spec_json  TEXT NOT NULL,
  bundle_js          TEXT,
  signature          TEXT,
  config_overrides   TEXT,
  min_app_version    TEXT,
  is_active          INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  published_by       TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_adapters_active ON cloud_adapters(is_active) WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS cloud_admin_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  target      TEXT,
  detail_json TEXT,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
