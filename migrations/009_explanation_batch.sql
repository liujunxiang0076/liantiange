ALTER TABLE ai_explanation_config ADD COLUMN daily_limit INTEGER NOT NULL DEFAULT 300 CHECK (daily_limit > 0);
ALTER TABLE ai_explanation_config ADD COLUMN batch_state TEXT NOT NULL DEFAULT 'idle'
  CHECK (batch_state IN ('idle', 'running', 'paused', 'completed'));

-- 登记本次任务已领取的题。解析本身仍以 questions 为准，进程中断后可直接续跑。
CREATE TABLE ai_explanation_batch_items (
  question_id TEXT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  error TEXT,
  retry_at TEXT,
  CHECK ((error IS NULL) = (retry_at IS NULL))
);

ALTER TABLE questions ADD COLUMN manual_note TEXT;
UPDATE questions SET manual_note = explanation
WHERE ai_generated = 0 AND NULLIF(TRIM(explanation), '') IS NOT NULL;

-- 旧版重新生成可能已经覆盖 003 号迁移中的原件说明。
UPDATE questions SET manual_note = '原文标注 B（would bought），该选项疑似词形错误，待复核。'
WHERE id = 'en-grammar-039' AND manual_note IS NULL;
