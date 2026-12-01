-- NULL 表示从“全部科目”建组。沿用原有题序、作答计数和同一时刻的续练顺序。
CREATE TABLE practice_groups_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_id TEXT REFERENCES subjects(id),
  type TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('sequential','random','special','wrong','favorite')),
  passage_id TEXT,
  origin TEXT NOT NULL DEFAULT 'practice',
  question_ids TEXT NOT NULL,
  total INTEGER NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  answered INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (subject_id IS NOT NULL OR mode IN ('wrong','favorite'))
);
INSERT INTO practice_groups_new (rowid, id, user_id, subject_id, type, mode, passage_id, origin,
  question_ids, total, cursor, answered, correct, finished_at, created_at, updated_at)
SELECT rowid, id, user_id, subject_id, type, mode, passage_id, origin,
  question_ids, total, cursor, answered, correct, finished_at, created_at, updated_at FROM practice_groups;
DROP TABLE practice_groups;
ALTER TABLE practice_groups_new RENAME TO practice_groups;
CREATE INDEX idx_groups_resume ON practice_groups(user_id, finished_at, updated_at);
