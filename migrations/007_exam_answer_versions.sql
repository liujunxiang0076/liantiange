-- 旧草稿仍保留在 answers；未带版本的已存选项以版本 0 恢复。
ALTER TABLE exams ADD COLUMN answer_versions TEXT NOT NULL DEFAULT '{}';
