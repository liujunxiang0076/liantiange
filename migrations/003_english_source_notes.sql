-- Add provenance to the two newly recovered entries only. On fresh databases
-- the bank importer reads the same annotations from the generated JSON.
UPDATE questions SET stem = '原件示例：找出不同类别的词语'
WHERE id = 'en-category-001' AND stem = '找出不同类别的词语';

UPDATE questions SET explanation = '原文标注 B（would bought），该选项疑似词形错误，待复核。'
WHERE id = 'en-grammar-039' AND explanation IS NULL AND answer = '["B"]';
