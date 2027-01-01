-- 红笔学习模式 5 张本地新增表（PRD 05 §2.4，R-29）
-- 仅写入手机本地 campus_local.db，个人学习资料绝不上云。

CREATE TABLE IF NOT EXISTS study_documents (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('paste', 'txt', 'md', 'pdf', 'pptx', 'docx')),
  raw_text    TEXT NOT NULL,
  char_count  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS study_knowledge (
  id         INTEGER PRIMARY KEY,
  doc_id     INTEGER NOT NULL REFERENCES study_documents(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  page_ref   TEXT,
  priority   INTEGER NOT NULL DEFAULT 1 CHECK (priority IN (1, 2, 3)),
  mastery    INTEGER NOT NULL DEFAULT 0 CHECK (mastery BETWEEN 0 AND 100),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS study_plan_tasks (
  id           INTEGER PRIMARY KEY,
  plan_date    TEXT NOT NULL,
  knowledge_id INTEGER NOT NULL REFERENCES study_knowledge(id) ON DELETE CASCADE,
  task_type    TEXT NOT NULL CHECK (task_type IN ('learn', 'review', 'quiz')),
  minutes      INTEGER NOT NULL DEFAULT 20,
  status       TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS study_quiz (
  id           INTEGER PRIMARY KEY,
  knowledge_id INTEGER NOT NULL REFERENCES study_knowledge(id) ON DELETE CASCADE,
  question     TEXT NOT NULL,
  answer       TEXT NOT NULL,
  user_answer  TEXT,
  is_correct   INTEGER CHECK (is_correct IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS study_wrong_book (
  id            INTEGER PRIMARY KEY,
  quiz_id       INTEGER NOT NULL REFERENCES study_quiz(id) ON DELETE CASCADE,
  knowledge_id  INTEGER NOT NULL REFERENCES study_knowledge(id) ON DELETE CASCADE,
  wrong_count   INTEGER NOT NULL DEFAULT 1,
  resolved      INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
  last_wrong_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_study_knowledge_doc ON study_knowledge(doc_id);
CREATE INDEX IF NOT EXISTS idx_study_plan_date ON study_plan_tasks(plan_date);
CREATE INDEX IF NOT EXISTS idx_study_wrong_resolved ON study_wrong_book(resolved);
