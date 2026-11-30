CREATE TABLE questions_expanded (
  id          TEXT PRIMARY KEY,         -- ac-judge-001 / en-cloze-01-q03
  subject_id  TEXT NOT NULL,
  passage_id  TEXT,                     -- 非篇章题为 NULL
  type        TEXT NOT NULL CHECK (type IN
                ('single','multiple','judge','cloze','reading_judge','reading_choice','grammar','translation','category')),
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
INSERT INTO questions_expanded SELECT * FROM questions;
DROP TABLE questions;
ALTER TABLE questions_expanded RENAME TO questions;
CREATE INDEX IF NOT EXISTS idx_questions_filter  ON questions(subject_id, type, sort_order);
CREATE INDEX IF NOT EXISTS idx_questions_passage ON questions(passage_id, sort_order);

