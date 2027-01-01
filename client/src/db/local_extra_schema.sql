-- Campus Agent · 手机本地 10 张新增表 DDL（PRD 05 §2.2 原文，仅写入 campus_local.db）
-- 在 17 张基线表（baseline_schema.sql）建好之后执行，顺序满足外键依赖。
-- 全部 CREATE TABLE IF NOT EXISTS 幂等；绝不 DROP 个人表；不调用 app/seeding.py 演示种子。

CREATE TABLE IF NOT EXISTS meta_kv (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jwxt_module_status (
  id              INTEGER PRIMARY KEY,
  student_id      INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  module_key      TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'idle',
  last_success_at TEXT,
  last_attempt_at TEXT,
  last_error      TEXT,
  note            TEXT,
  cooldown_until  TEXT,
  need_login_at   TEXT,
  fetched_rows    INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, module_key)
);

CREATE TABLE IF NOT EXISTS sync_diff_events (
  diff_id      TEXT PRIMARY KEY,
  student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  module_key   TEXT NOT NULL,
  entity_key   TEXT NOT NULL,
  change_type  TEXT NOT NULL CHECK (change_type IN ('added', 'updated', 'removed', 'status_changed')),
  summary_cn   TEXT NOT NULL,
  entity_json  TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  is_read      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS personal_todo_status (
  id           INTEGER PRIMARY KEY,
  student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  ddl_id       INTEGER NOT NULL REFERENCES ddl_items(id) ON DELETE CASCADE,
  local_status TEXT NOT NULL DEFAULT 'open' CHECK (local_status IN ('open', 'done')),
  note         TEXT,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, ddl_id)
);

CREATE TABLE IF NOT EXISTS local_credentials_optin (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  enabled    INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS biz_status_items (
  student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  item_key     TEXT NOT NULL,
  category     TEXT NOT NULL,
  title        TEXT NOT NULL,
  fields_json  TEXT NOT NULL DEFAULT '{}',
  status_text  TEXT,
  fetched_at   TEXT NOT NULL,
  PRIMARY KEY (student_id, item_key)
);

CREATE TABLE IF NOT EXISTS time_windows (
  window_id   TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL,
  start_at    TEXT,
  end_at      TEXT,
  target_scope TEXT,
  source_url  TEXT NOT NULL,
  source_title TEXT,
  summary     TEXT,
  published   TEXT,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_events (
  event_id    TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  event_date  TEXT NOT NULL,
  end_date    TEXT,
  term        TEXT,
  category    TEXT,
  source_url  TEXT,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_conversations (
  conversation_id TEXT PRIMARY KEY,
  student_id      INTEGER REFERENCES students(id) ON DELETE SET NULL,
  title           TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  message_id      TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES chat_conversations(conversation_id) ON DELETE CASCADE,
  turn_id         TEXT,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system_notice')),
  content         TEXT NOT NULL,
  mode_label      TEXT,
  data_as_of      TEXT,
  citations_json  TEXT,
  created_at      TEXT NOT NULL
);

-- ---------- 预留：空教室只读缓存（planned，仅真实教务只读导入后写入） ----------
CREATE TABLE IF NOT EXISTS empty_room_cache (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  term           TEXT NOT NULL,
  week_no        INTEGER NOT NULL,
  weekday        INTEGER NOT NULL,
  period_start   INTEGER NOT NULL,
  period_end     INTEGER NOT NULL,
  campus         TEXT,
  room_prefix    TEXT NOT NULL,
  canonical_name TEXT NOT NULL,
  room_no        TEXT NOT NULL,
  fetched_at     TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'jwxt_readonly',
  UNIQUE (term, week_no, weekday, period_start, period_end, room_no)
);

CREATE INDEX IF NOT EXISTS idx_empty_room_cache_slice
  ON empty_room_cache (term, week_no, weekday, period_start, period_end, room_prefix);

CREATE INDEX IF NOT EXISTS idx_empty_room_cache_fetched
  ON empty_room_cache (fetched_at);
