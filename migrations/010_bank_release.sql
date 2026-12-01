-- 下架只影响当前题库。历史题组、试卷、作答与收藏仍按原题号读取。
ALTER TABLE questions ADD COLUMN retired_at TEXT;
ALTER TABLE passages ADD COLUMN retired_at TEXT;
ALTER TABLE questions ADD COLUMN ai_review_required INTEGER NOT NULL DEFAULT 0
  CHECK (ai_review_required IN (0, 1));
CREATE VIEW active_questions AS SELECT * FROM questions WHERE retired_at IS NULL;
CREATE VIEW active_passages AS SELECT * FROM passages WHERE retired_at IS NULL;
