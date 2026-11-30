-- 练题阁 V1 初始化
-- 约束：仅标准 SQLite DDL/DML；无 PRAGMA、无 RETURNING、无触发器（兼容 Cloudflare D1）
-- 时间列统一 TEXT，存 UTC ISO-8601（例：2026-11-30T04:12:33.512Z）
-- JSON 列统一 TEXT，存 JSON 字符串；应用层负责序列化/反序列化

CREATE TABLE IF NOT EXISTS subjects (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO subjects (id, name, slug, sort_order) VALUES
  ('english4',    '大学英语（4）',  'english4',    1),
  ('autocontrol', '自动控制原理',  'autocontrol', 2);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2$sha256$<iter>$<saltB64>$<hashB64>
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,          -- sha256(token + SESSION_SECRET) 的 hex；原始 token 只在 cookie
  user_id    TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user    ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip         TEXT NOT NULL,
  email      TEXT,
  succeeded  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at);

CREATE TABLE IF NOT EXISTS passages (
  id          TEXT PRIMARY KEY,         -- en-cloze-01 / en-rjudge-03 / en-rchoice-07
  subject_id  TEXT NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('cloze','reading_judge','reading_choice')),
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,            -- 原文全文（段落用 \n\n 连接）
  source_note TEXT,                     -- 原文来源标记，如 'From: U2L2 P23'
  source      TEXT,                     -- 源文件名
  sort_order  INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_passages_subject ON passages(subject_id, type, sort_order);

CREATE TABLE IF NOT EXISTS questions (
  id          TEXT PRIMARY KEY,         -- ac-judge-001 / en-cloze-01-q03
  subject_id  TEXT NOT NULL,
  passage_id  TEXT,                     -- 非篇章题为 NULL
  type        TEXT NOT NULL CHECK (type IN
                ('single','multiple','judge','cloze','reading_judge','reading_choice')),
  stem        TEXT NOT NULL,
  options     TEXT NOT NULL DEFAULT '[]',  -- JSON: [{"key":"A","text":"..."}]
  answer      TEXT NOT NULL,               -- JSON: ["B"] / ["A","C"] / ["T"] / ["F"]
  explanation TEXT,                        -- V1 全为 NULL（原件无解析，禁止编造）
  source      TEXT,                        -- 源文件名，用于「暂无解析」旁展示
  sort_order  INTEGER NOT NULL DEFAULT 0,  -- 科目内全局序号（1..423）
  created_at  TEXT NOT NULL,
  FOREIGN KEY (subject_id) REFERENCES subjects(id),
  FOREIGN KEY (passage_id) REFERENCES passages(id)
);
CREATE INDEX IF NOT EXISTS idx_questions_filter  ON questions(subject_id, type, sort_order);
CREATE INDEX IF NOT EXISTS idx_questions_passage ON questions(passage_id, sort_order);

CREATE TABLE IF NOT EXISTS practice_groups (
  id           TEXT PRIMARY KEY,        -- g_<base36>
  user_id      TEXT NOT NULL,
  subject_id   TEXT NOT NULL,
  type         TEXT,                    -- NULL = 混题型；否则为 questions.type 之一
  mode         TEXT NOT NULL CHECK (mode IN
                 ('sequential','random','special','wrong','favorite')),
  passage_id   TEXT,                    -- 单篇章专项时有值
  origin       TEXT NOT NULL DEFAULT 'practice', -- 'practice' | 'wrong' | 'favorite'
  question_ids TEXT NOT NULL,           -- JSON string[]
  total        INTEGER NOT NULL,
  cursor       INTEGER NOT NULL DEFAULT 0,
  answered     INTEGER NOT NULL DEFAULT 0,
  correct      INTEGER NOT NULL DEFAULT 0,
  finished_at  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_groups_resume ON practice_groups(user_id, finished_at, updated_at);

CREATE TABLE IF NOT EXISTS attempts (
  id          TEXT PRIMARY KEY,         -- a_<base36>
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL,
  group_id    TEXT,                     -- 练习组 id；考试作答为 NULL
  exam_id     TEXT,                     -- 考试 id；练习作答为 NULL
  user_answer TEXT NOT NULL,            -- JSON string[]；空数组表示未作答
  is_correct  INTEGER NOT NULL,         -- 0 / 1
  mode        TEXT NOT NULL CHECK (mode IN ('practice','wrong','exam')),
  created_at  TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_attempts_user_time ON attempts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_group     ON attempts(group_id);
CREATE INDEX IF NOT EXISTS idx_attempts_exam      ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_q         ON attempts(user_id, question_id);

CREATE TABLE IF NOT EXISTS wrong_book (
  user_id             TEXT NOT NULL,
  question_id         TEXT NOT NULL,
  wrong_count         INTEGER NOT NULL DEFAULT 1,
  consecutive_correct INTEGER NOT NULL DEFAULT 0,
  last_wrong_at       TEXT NOT NULL,
  mastered_at         TEXT,
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_wrong_pending ON wrong_book(user_id, mastered_at, last_wrong_at);

CREATE TABLE IF NOT EXISTS favorites (
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, created_at);

CREATE TABLE IF NOT EXISTS exams (
  id             TEXT PRIMARY KEY,      -- e_<base36>
  user_id        TEXT NOT NULL,
  subject_id     TEXT NOT NULL,
  paper          TEXT NOT NULL,         -- JSON {sections:[...], points:{qid:number}}
  question_ids   TEXT NOT NULL,         -- JSON string[]
  answers        TEXT NOT NULL DEFAULT '{}',
  score          INTEGER,
  total          INTEGER NOT NULL,
  passed         INTEGER,
  pass_line      INTEGER NOT NULL DEFAULT 60,
  duration_sec   INTEGER NOT NULL,
  started_at     TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  submitted_at   TEXT,
  auto_submitted INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id, submitted_at, created_at);

CREATE TABLE IF NOT EXISTS import_logs (
  id             TEXT PRIMARY KEY,
  subject_id     TEXT,
  file           TEXT NOT NULL,
  question_count INTEGER NOT NULL,
  passage_count  INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL CHECK (status IN ('ok','failed')),
  detail         TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_import_logs_time ON import_logs(created_at);
