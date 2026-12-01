import type Database from 'better-sqlite3';
import seeds from '../../../data/explanations.json' with { type: 'json' };
import review from '../../../data/explanations-review.json' with { type: 'json' };

export const explanationReview = review;

/** 启动时补已有题，首次导入题库时补新题。两条路径都保留已有解析。 */
export function importExplanationSeeds(db: Database.Database): void {
  const update = db.prepare(`
    UPDATE questions SET explanation = ?, ai_generated = 1
    WHERE id = ? AND NULLIF(TRIM(explanation), '') IS NULL
  `);
  const reviewIds = new Set(review.map((item) => item.id));
  db.transaction(() => {
    for (const [id, explanation] of Object.entries(seeds)) {
      if (!reviewIds.has(id) && explanation.trim()) update.run(explanation, id);
    }
  })();
}
