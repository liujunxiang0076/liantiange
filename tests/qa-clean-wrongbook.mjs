/**
 * 真实库修复脚本：清掉「被未作答（空答案）写进错题本」的脏数据。
 *
 * 背景（QA 第二轮复验发现）：修复前 `POST /api/exams/:id/submit` 会把「未作答」的题
 * 也 upsert 进 `wrong_book`，而开发自测的空白交卷（`tests/api.smoke.mjs` 的
 * `answers: {}`）是对着**真实库**跑的，因此 `data/liantiange.db` 里留下了
 * 224 条错题、其中 222 条并不存在任何一次「真的答错」。
 *
 * 判定口径（可复核）：
 *   real_wrong = 该题「非空作答且答错」的 attempts 条数（user_answer <> '[]' AND is_correct = 0）
 *   · real_wrong = 0 → 这一行是空作答造出来的，删除
 *   · real_wrong > 0 → 保留，并把 wrong_count / last_wrong_at 重算成真实值
 * （`wrong_book` 只由 attempts 写入，`scripts/*` 不写它，因此该口径是完整因果）
 *
 * 用法：
 *   node tests/qa-clean-wrongbook.mjs            # 干跑，只打印将要发生什么
 *   node tests/qa-clean-wrongbook.mjs --apply    # 先自动备份再执行
 *   node tests/qa-clean-wrongbook.mjs --analyze-dev-exams   # 额外列出「开发自测空白考试」残留
 *
 * 安全：`--apply` 会先 `VACUUM INTO .tmp/backups/liantiange.db.bak-<时间戳>-before-wb-clean`，
 *       想回滚直接把它拷回 data/liantiange.db 即可（.tmp/ 已 gitignore，避免把含密码哈希的库提交进仓库）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const DB_FILE = process.env.DB_PATH ?? 'data/liantiange.db';
const APPLY = process.argv.includes('--apply');
const ANALYZE_EXAMS = process.argv.includes('--analyze-dev-exams');

const REAL_WRONG_SQL = `
  SELECT COUNT(*) FROM attempts a
   WHERE a.question_id = w.question_id AND a.user_id = w.user_id
     AND a.user_answer <> '[]' AND a.is_correct = 0`;
const REAL_LAST_SQL = `
  SELECT MAX(a.created_at) FROM attempts a
   WHERE a.question_id = w.question_id AND a.user_id = w.user_id
     AND a.user_answer <> '[]' AND a.is_correct = 0`;

if (!fs.existsSync(DB_FILE)) {
  console.error(`[clean-wrongbook] 找不到数据库：${DB_FILE}`);
  process.exit(1);
}

const db = new Database(DB_FILE);
db.pragma('busy_timeout = 5000');

const rows = db
  .prepare(
    `SELECT w.user_id, w.question_id, w.wrong_count, w.last_wrong_at, w.mastered_at,
            (${REAL_WRONG_SQL}) AS real_wrong,
            (${REAL_LAST_SQL}) AS real_last
       FROM wrong_book w
      ORDER BY w.question_id`,
  )
  .all();

const bogus = rows.filter((row) => row.real_wrong === 0);
const keep = rows.filter((row) => row.real_wrong > 0);
const recount = keep.filter((row) => row.wrong_count !== row.real_wrong);

console.log(`[clean-wrongbook] 库：${DB_FILE}`);
console.log(`  wrong_book 总数            : ${rows.length}`);
console.log(`  纯空作答造成（将删除）      : ${bogus.length}`);
console.log(`  有真实答错（将保留）        : ${keep.length}`);
console.log(`  其中 wrong_count 需重算     : ${recount.length}`);
if (keep.length > 0) {
  for (const row of keep) {
    console.log(
      `    · ${row.question_id}  wrong_count ${row.wrong_count} → ${row.real_wrong}` +
        `  last_wrong_at ${row.last_wrong_at} → ${row.real_last}`,
    );
  }
}

if (ANALYZE_EXAMS) {
  const exams = db
    .prepare(
      `SELECT e.id, e.subject_id, e.score, e.submitted_at,
              (SELECT COUNT(*) FROM attempts a WHERE a.exam_id = e.id) AS attempts,
              (SELECT COUNT(*) FROM attempts a
                WHERE a.exam_id = e.id AND a.user_answer <> '[]') AS answered
         FROM exams e ORDER BY e.created_at`,
    )
    .all();
  const blank = exams.filter((exam) => exam.answered === 0);
  console.log(
    `\n[clean-wrongbook] 考试残留：共 ${exams.length} 场，其中「一题未答」的空白考试 ${blank.length} 场` +
      `（合计 ${blank.reduce((sum, exam) => sum + exam.attempts, 0)} 条空 attempts，会把首页「已练」和正确率稀释成假数据）`,
  );
  for (const exam of blank) console.log(`    · ${exam.id} ${exam.subject_id} score=${exam.score} attempts=${exam.attempts}`);
  console.log('  → 这些是开发自测痕迹，删不删属于产品决策，本脚本不动它们（要清可另行执行 SQL）。');
}

if (!APPLY) {
  console.log('\n[clean-wrongbook] 干跑结束，未写入。确认无误后加 --apply 执行（会自动备份）。');
  db.close();
  process.exit(0);
}

// 备份放到 .tmp/backups/（.tmp/ 已 gitignore）：库里含密码哈希，绝不能顺手提交进版本库
const backupDir = path.resolve('.tmp/backups');
fs.mkdirSync(backupDir, { recursive: true });
const backup = path.join(
  backupDir,
  `${path.basename(DB_FILE)}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}-before-wb-clean`,
);
db.exec(`VACUUM INTO '${backup}'`);
console.log(`\n[clean-wrongbook] 已备份 → ${backup}`);

const apply = db.transaction(() => {
  const del = db.prepare('DELETE FROM wrong_book WHERE user_id = ? AND question_id = ?');
  const upd = db.prepare(
    'UPDATE wrong_book SET wrong_count = ?, last_wrong_at = ?, updated_at = ? WHERE user_id = ? AND question_id = ?',
  );
  const now = new Date().toISOString();
  let deleted = 0;
  for (const row of bogus) {
    del.run(row.user_id, row.question_id);
    deleted += 1;
  }
  let updated = 0;
  for (const row of recount) {
    upd.run(row.real_wrong, row.real_last, now, row.user_id, row.question_id);
    updated += 1;
  }
  return { deleted, updated };
});

const { deleted, updated } = apply();
console.log(`[clean-wrongbook] 删除 ${deleted} 行，重算 ${updated} 行`);

const after = db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN mastered_at IS NULL THEN 1 ELSE 0 END) AS pending FROM wrong_book').get();
console.log(`[clean-wrongbook] 复核：wrong_book=${after.total}，待复习=${after.pending ?? 0}`);
console.log(`[clean-wrongbook] integrity_check = ${db.pragma('integrity_check', { simple: true })}`);
console.log(`[clean-wrongbook] 回滚：把 ${backup} 拷回 ${DB_FILE}（并删除同名 -wal/-shm）`);
db.close();
