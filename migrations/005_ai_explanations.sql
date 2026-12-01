ALTER TABLE questions ADD COLUMN ai_generated INTEGER NOT NULL DEFAULT 0 CHECK (ai_generated IN (0, 1));

CREATE TABLE ai_explanation_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api_key TEXT NOT NULL
);
INSERT INTO ai_explanation_config (id, base_url, model, api_key)
VALUES (1, 'https://api.qnaigc.com/v1', 'qiniu/conatus-free', '');

CREATE TABLE ai_explanation_daily_calls (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
);
