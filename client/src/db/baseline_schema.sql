-- Campus Agent · SQLite 数据结构 v0.1
-- 原则：所有个人数据带 student_id，所有来源可追溯（source_key / fetched_at / url）

PRAGMA foreign_keys = ON;

-- ---------- 学生（画像：一切相关性的 join 目标） ----------
CREATE TABLE IF NOT EXISTS students (
  id                  INTEGER PRIMARY KEY,
  student_no          TEXT UNIQUE NOT NULL,
  name                TEXT,
  college             TEXT,
  major               TEXT,
  grade               INTEGER,          -- 入学年级，如 2023
  class_name          TEXT,
  campus              TEXT,             -- 渝北 / 沙坪坝
  enroll_year         INTEGER,
  expected_grad_year  INTEGER,
  is_demo             INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------- 数据源与授权状态 ----------
CREATE TABLE IF NOT EXISTS sources (
  id           INTEGER PRIMARY KEY,
  student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  source_key   TEXT NOT NULL,           -- jwc / ehall / lib ...
  display_name TEXT,
  status       TEXT NOT NULL DEFAULT 'unverified',  -- ok|unverified|error|disabled
  auth_mode    TEXT,                    -- cas | browser | manual | demo
  last_sync_at TEXT,
  last_error   TEXT,
  note         TEXT,
  UNIQUE (student_id, source_key)
);

CREATE TABLE IF NOT EXISTS sync_logs (
  id          INTEGER PRIMARY KEY,
  student_id  INTEGER NOT NULL,
  source_key  TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  status      TEXT NOT NULL,            -- ok | failed
  items       INTEGER DEFAULT 0,
  message     TEXT
);

-- ---------- 学期（第1周的周一日期，用于把“第N周”落到具体日期） ----------
CREATE TABLE IF NOT EXISTS terms (
  term       TEXT PRIMARY KEY,
  label      TEXT,
  start_date TEXT NOT NULL,
  weeks      INTEGER NOT NULL DEFAULT 20
);

-- ---------- 课程与课表 ----------
CREATE TABLE IF NOT EXISTS courses (
  id         INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  term       TEXT NOT NULL,             -- 2026-2027-1
  code       TEXT,
  name       TEXT NOT NULL,
  teacher    TEXT,
  credits    REAL,
  category   TEXT,                      -- 必修 / 选修 / 实践
  module     TEXT,                      -- 公共必修 / 专业必修 / 专业选修 / 通识选修 / 实践环节
  UNIQUE (student_id, term, code, name)
);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  weekday      INTEGER NOT NULL,        -- 1=周一 .. 7=周日
  period_start INTEGER NOT NULL,
  period_end   INTEGER NOT NULL,
  weeks        TEXT NOT NULL,           -- 原始写法: "1-16(单)" / "1-8,10-16"
  room         TEXT,
  campus       TEXT
);

-- ---------- 成绩 ----------
CREATE TABLE IF NOT EXISTS grades (
  id         INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  term       TEXT NOT NULL,
  code       TEXT,
  name       TEXT NOT NULL,
  credits    REAL NOT NULL,
  module     TEXT,
  score      REAL,                      -- 百分制分数；等级制为 NULL
  score_text TEXT,                      -- 优秀 / 良好 / 中等 / 及格 / 不及格 / 通过
  gpa        REAL,                      -- 课程绩点
  is_passed  INTEGER NOT NULL DEFAULT 1,
  exam_type  TEXT NOT NULL DEFAULT '初修',
  source     TEXT
);

-- ---------- 培养方案与毕业要求（按年级 + 专业区分版本） ----------
CREATE TABLE IF NOT EXISTS grad_requirements (
  id               INTEGER PRIMARY KEY,
  grade            INTEGER NOT NULL,
  major            TEXT NOT NULL,
  module           TEXT NOT NULL,
  required_credits REAL NOT NULL,
  note             TEXT,
  doc_id           INTEGER,
  is_demo          INTEGER NOT NULL DEFAULT 0,
  UNIQUE (grade, major, module)
);

-- ---------- 培养方案修读明细（每门计划课程的状态） ----------
CREATE TABLE IF NOT EXISTS plan_courses (
  id             INTEGER PRIMARY KEY,
  student_id     INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  module         TEXT NOT NULL,        -- 思想政治理论课 / 通识必修课 / ...
  code           TEXT,
  name           TEXT NOT NULL,
  credits        REAL,
  status         TEXT,                 -- 已修 / 未修 / 在修 / 未过
  score          TEXT,
  gpa            TEXT,
  suggested_year TEXT,                 -- 建议修读学年-学期
  source         TEXT DEFAULT 'jwxt'
);

-- ---------- 学校系统汇总指标（官方口径，只读归档，不参与计算） ----------
CREATE TABLE IF NOT EXISTS student_facts (
  id         INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      TEXT,
  detail     TEXT,
  fetched_at TEXT,
  UNIQUE (student_id, key)
);

-- ---------- 考试 ----------
CREATE TABLE IF NOT EXISTS exams (
  id         INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  course_name TEXT NOT NULL,
  exam_at    TEXT,                      -- ISO datetime
  room       TEXT,
  seat_no    TEXT,
  kind       TEXT DEFAULT '期末',
  note       TEXT,
  is_demo    INTEGER NOT NULL DEFAULT 1
);

-- ---------- DDL 待办 ----------
CREATE TABLE IF NOT EXISTS ddl_items (
  id         INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  due_at     TEXT NOT NULL,
  source     TEXT DEFAULT 'manual',
  course     TEXT,
  status     TEXT NOT NULL DEFAULT 'open',   -- open | done
  is_demo    INTEGER NOT NULL DEFAULT 1
);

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
