/**
 * QA 接口回归。默认在临时 SQLite 库中导入题库、创建临时账号，通过应用的
 * Hono 请求入口运行全部检查。也可用 LT_BASE 指定已启动的 QA 服务，
 * 此时写库用例需要 LT_ALLOW_MUTATION=1、LT_DB 以及对应的登录凭据。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import test from 'node:test';

import { qaApiTarget } from './qa-fixture.mjs';

const target = await qaApiTarget();
const { base: BASE, email: EMAIL, password: PASSWORD, dbPath: DB_FILE, mutate: MUTATE, request } = target;
if (MUTATE && !DB_FILE) throw new Error('HTTP 写库回归需要 LT_DB 指向隔离库');
const SESSION_SECRET =
  process.env.SESSION_SECRET ??
  (/^SESSION_SECRET=(.+)$/m.exec(fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '')?.[1] ?? '');

// 题库真源（答案只用于「构造正确/错误提交」，断言值不来自这里）
const bank = ['data/banks/autocontrol.json', 'data/banks/english4.json']
  .filter((file) => fs.existsSync(file))
  .flatMap((file) => JSON.parse(fs.readFileSync(file, 'utf8')).questions);
const ANSWER = new Map(bank.map((item) => [item.id, item.answer]));
const TYPE = new Map(bank.map((item) => [item.id, item.type]));
const answerOf = (questionId) => {
  const value = ANSWER.get(questionId);
  assert.ok(value, `题库真源里没有 ${questionId} 的答案`);
  return value;
};
/** 构造一个「一定错」的非空答案 */
const wrongAnswerFor = (questionId) => {
  const answer = answerOf(questionId);
  const type = TYPE.get(questionId);
  if (type === 'judge' || type === 'reading_judge') return [answer[0] === 'T' ? 'F' : 'T'];
  const keys = ['A', 'B', 'C', 'D', 'E'].filter((key) => !answer.includes(key));
  return [keys[0] ?? 'A']; // 多选只给一个不相交项 → 必然错
};

/** 每次运行换一个 IP，避免限流用例在「连跑同一个库」时互相影响 */
const randomIp = (prefix) => `${prefix}.${Math.floor(Math.random() * 250) + 1}`;

let cookie = '';
let userId = '';
let db = null;

const skipIfNoMutation = (t) => {
  if (!MUTATE) {
    t.skip('写库用例默认关闭：设 LT_ALLOW_MUTATION=1 并指向隔离库');
    return true;
  }
  return false;
};

async function call(path, options = {}) {
  const headers = { accept: 'application/json', ...(options.headers ?? {}) };
  const sessionCookie = options.cookie === undefined ? cookie : options.cookie;
  if (sessionCookie) headers.cookie = sessionCookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await request(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  return { status: response.status, payload, text, headers: response.headers };
}

async function login(password = PASSWORD, options = {}) {
  const response = await request(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options.ip ? { 'x-forwarded-for': options.ip } : {}),
    },
    body: JSON.stringify({ email: options.email ?? EMAIL, password }),
  });
  const cookieHeader = response.headers.get('set-cookie') ?? '';
  return { status: response.status, cookie: cookieHeader.split(';')[0] ?? '', payload: await response.json() };
}

function openDb() {
  if (db) return db;
  if (!MUTATE || !DB_FILE || !fs.existsSync(DB_FILE)) return null;
  // 同步 require，避免顶层 await 影响 node:test 结构
  const require = createRequire(import.meta.url);
  const Database = require('better-sqlite3');
  db = new Database(DB_FILE);
  db.pragma('busy_timeout = 5000');
  return db;
}

const wrongRow = (questionId) => {
  const conn = openDb();
  if (!conn) return null;
  return (
    conn
      .prepare('SELECT * FROM wrong_book WHERE user_id = ? AND question_id = ?')
      .get(userId, questionId) ?? null
  );
};
const pendingCount = async () => (await call('/api/wrong?status=pending&limit=1')).payload.data.pendingCount;
/** 答错一道题后「待复习数」的预期变化：
 *   不在本 → +1；在本但已掌握 → +1（重新入待复习）；在本且待复习 → 0
 *  （只判断「行是否存在」会漏掉 mastered_at 非空的情况，脏库重跑会误报） */
const pendingDeltaForWrong = (masteredAt) => (masteredAt === null || masteredAt === undefined ? 0 : 1);

const activeExam = async () => (await call('/api/exams/active')).payload.data.exam;
const finishActiveExam = async () => {
  const exam = await activeExam();
  if (exam) await call(`/api/exams/${exam.id}/submit`, { method: 'POST', body: { answers: {} } });
};

test.before(async () => {
  const health = await request(`${BASE}/api/health`, { signal: AbortSignal.timeout(2500) });
  assert.equal(health.status, 200, 'QA 接口应可用');
  const session = await login();
  if (session.status !== 200) throw new Error(`登录失败（${session.status}），请检查账号密码/限流`);
  cookie = session.cookie;
  userId = session.payload.data.user.id;
});

// ============================================================================
// 一、鉴权（PRD P0-1 / ARCHITECTURE 4.1 / 11.4）
// ============================================================================

const PROTECTED_ENDPOINTS = [
  ['GET', '/api/auth/me'],
  ['POST', '/api/auth/logout'],
  ['POST', '/api/auth/change-password'],
  ['GET', '/api/subjects'],
  ['GET', '/api/questions?subject=autocontrol&limit=1'],
  ['POST', '/api/practice/groups'],
  ['GET', '/api/practice/resume'],
  ['GET', '/api/practice/groups/g_qa_missing'],
  ['POST', '/api/practice/groups/g_qa_missing/finish'],
  ['GET', '/api/practice/groups/g_qa_missing/result'],
  ['POST', '/api/attempts'],
  ['GET', '/api/wrong'],
  ['POST', '/api/wrong/master'],
  ['GET', '/api/favorites'],
  ['POST', '/api/favorites'],
  ['DELETE', '/api/favorites/ac-judge-001'],
  ['POST', '/api/exams'],
  ['GET', '/api/exams/active'],
  ['GET', '/api/exams/e_qa_missing'],
  ['POST', '/api/exams/e_qa_missing/submit'],
  ['GET', '/api/exams/e_qa_missing/result'],
  ['GET', '/api/stats'],
  ['GET', '/api/banks'],
];

test('QA-13a 未登录访问 23 个受保护端点全部 401 UNAUTHORIZED', async (t) => {
  const failures = [];
  for (const [method, path] of PROTECTED_ENDPOINTS) {
    const result = await call(path, { method, cookie: '' });
    if (result.status !== 401 || result.payload?.error?.code !== 'UNAUTHORIZED') {
      failures.push(`${method} ${path} → ${result.status} ${JSON.stringify(result.payload?.error ?? result.text.slice(0, 80))}`);
    }
  }
  assert.deepEqual(failures, [], `以下端点未按 401 拒绝：\n${failures.join('\n')}`);
});

test('QA-13b 公开端点：health 无需登录、login 无需登录', async (t) => {
  const health = await call('/api/health', { cookie: '' });
  assert.equal(health.status, 200);
  assert.equal(health.payload.data.ok, true);
  const badLogin = await login('definitely-wrong-password', { ip: randomIp('10.90.0') });
  assert.equal(badLogin.status, 401, 'login 不应因未登录而 401 之外的行为');
});

test('QA-13c 伪造 token → 401，且不泄露账号信息', async (t) => {
  const forged = await call('/api/auth/me', { cookie: 'lt_session=deadbeefdeadbeefdeadbeefdeadbeef' });
  assert.equal(forged.status, 401);
  assert.equal(forged.payload.error.code, 'UNAUTHORIZED');
  assert.equal(forged.text.includes(EMAIL), false, '错误响应不应回显邮箱');
});

test('QA-13d 过期 session → 401（构造一条 expires_at 已过的会话）', async (t) => {
  if (skipIfNoMutation(t)) return;
  const conn = openDb();
  assert.ok(conn, '需要直连数据库才能构造过期会话');
  const token = `qaexpired${Date.now()}`;
  const sessionId = createHash('sha256').update(token + SESSION_SECRET).digest('hex');
  conn
    .prepare(
      `INSERT OR REPLACE INTO sessions (id, user_id, expires_at, created_at, user_agent)
       VALUES (?, ?, ?, ?, 'qa-expired')`,
    )
    .run(sessionId, userId, new Date(Date.now() - 60_000).toISOString(), new Date().toISOString());
  const result = await call('/api/auth/me', { cookie: `lt_session=${token}` });
  assert.equal(result.status, 401);
  assert.equal(result.payload.error.code, 'UNAUTHORIZED');
});

// ============================================================================
// 二、判分（PRD 附录 B / ARCHITECTURE 6.1）—— 走真实接口
// ============================================================================

test('QA-2d 多选接口层：D,C 判对；C 少选判错；多选/错选判错', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-multiple-001';
  const answer = answerOf(target); // ['C','D']
  assert.equal(answer.length, 2, '用例前置：该题答案为两项');

  const reversed = [...answer].reverse();
  const okResult = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: reversed } });
  assert.equal(okResult.status, 200);
  assert.equal(okResult.payload.data.correct, true, `提交 ${reversed} 应与答案 ${answer} 集合相等 → 判对`);
  assert.deepEqual(okResult.payload.data.answer, answer, '判分后必须下发正确答案');

  for (const [label, submitted] of [
    ['少选', [answer[0]]],
    ['多选', [...answer, ['A', 'B', 'C', 'D', 'E'].find((key) => !answer.includes(key))]],
    ['错选', [answer[0], ['A', 'B', 'C', 'D', 'E'].find((key) => !answer.includes(key))]],
    ['空答', []],
  ]) {
    const result = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: submitted } });
    assert.equal(result.status, 200);
    assert.equal(result.payload.data.correct, false, `${label}（${JSON.stringify(submitted)}）必须判错`);
  }
});

test('QA-3b 空答案提交（[]）判错，attempts 里 is_correct=0 且 user_answer 为空', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-001';
  const result = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: [] } });
  assert.equal(result.status, 200);
  assert.equal(result.payload.data.correct, false, '空答案必须判错（不能因长度相等误判）');

  const conn = openDb();
  if (conn) {
    const row = conn
      .prepare('SELECT user_answer, is_correct FROM attempts WHERE user_id = ? AND question_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(userId, target);
    assert.equal(row.is_correct, 0);
    assert.deepEqual(JSON.parse(row.user_answer), [], '空答案应以 [] 落库，而不是 null/[""]');
  }
});

test('QA-4c 判断题接口层：T/F 一一对应，返回的 answer 只能是 T/F', async (t) => {
  if (skipIfNoMutation(t)) return;
  const candidates = ['ac-judge-001', 'ac-judge-002', 'ac-judge-003'];
  for (const target of candidates) {
    const answer = answerOf(target);
    assert.deepEqual(answer.filter((key) => !['T', 'F'].includes(key)), [], '题库判断题答案必须是 T/F');

    const right = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer } });
    assert.equal(right.payload.data.correct, true, `${target} 提交正确答案应判对`);
    assert.deepEqual(right.payload.data.answer, answer, '返回答案必须是 T/F 数组');

    const flipped = [answer[0] === 'T' ? 'F' : 'T'];
    const wrong = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: flipped } });
    assert.equal(wrong.payload.data.correct, false, `${target} 提交相反判断应判错`);
    assert.equal(
      JSON.stringify(wrong.payload.data.answer).includes('对'),
      false,
      '返回答案不得出现「对/错」字面量',
    );
  }
});

test('QA-11.4 错误码：题组不存在 404、题组已结组 409、非法题型 400、非法 subject 400', async (t) => {
  if (skipIfNoMutation(t)) return;

  const missingGroup = await call('/api/attempts', {
    method: 'POST',
    body: { questionId: 'ac-judge-001', answer: ['T'], groupId: 'g_qa_missing' },
  });
  assert.equal(missingGroup.status, 404);
  assert.equal(missingGroup.payload.error.code, 'NOT_FOUND');

  const badType = await call('/api/questions?subject=autocontrol&type=essay');
  assert.equal(badType.status, 400);
  assert.equal(badType.payload.error.code, 'INVALID_INPUT');

  const badSubject = await call('/api/questions');
  assert.equal(badSubject.status, 400);

  // 正常建组 → 结组 → 再提交应 409
  const created = await call('/api/practice/groups', {
    method: 'POST',
    body: { subjectId: 'autocontrol', type: 'judge', mode: 'special', limit: 2 },
  });
  assert.equal(created.status, 201);
  const groupId = created.payload.data.group.id;
  const finished = await call(`/api/practice/groups/${groupId}/finish`, { method: 'POST' });
  assert.equal(finished.status, 200);
  const afterFinish = await call('/api/attempts', {
    method: 'POST',
    body: { questionId: created.payload.data.questions[0].id, answer: ['T'], groupId },
  });
  assert.equal(afterFinish.status, 409);
  assert.equal(afterFinish.payload.error.code, 'CONFLICT');
});

// ============================================================================
// 三、错题本状态机（ARCHITECTURE 6.2）
// ============================================================================

test('QA-5 答错：wrong_count+1、consecutive_correct=0、重新进待复习', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-010';
  const before = wrongRow(target);
  const pendingBefore = await pendingCount();

  const judged = await call('/api/attempts', {
    method: 'POST',
    body: { questionId: target, answer: wrongAnswerFor(target) },
  });
  assert.equal(judged.status, 200);
  assert.equal(judged.payload.data.correct, false);

  const after = wrongRow(target);
  assert.ok(after, '答错必须落 wrong_book');
  assert.equal(after.wrong_count, (before?.wrong_count ?? 0) + 1, 'wrong_count 必须 +1');
  assert.equal(after.consecutive_correct, 0, '答错必须清零连对计数');
  assert.equal(after.mastered_at, null, '答错必须回到待复习（mastered_at = NULL）');
  assert.deepEqual(
    {
      wrongCount: judged.payload.data.wrongBook.wrongCount,
      consecutiveCorrect: judged.payload.data.wrongBook.consecutiveCorrect,
      masteredAt: judged.payload.data.wrongBook.masteredAt,
    },
    { wrongCount: after.wrong_count, consecutiveCorrect: 0, masteredAt: null },
    '接口返回的错题状态必须与库一致',
  );

  const pendingAfter = await pendingCount();
  const expectedDelta = before === null ? 1 : pendingDeltaForWrong(before.mastered_at);
  assert.equal(
    pendingAfter,
    pendingBefore + expectedDelta,
    before === null
      ? '首次答错，待复习数 +1'
      : before.mastered_at === null
        ? '已在待复习里的题再错，待复习数不变'
        : '已掌握的题再错，应重新入待复习（+1）',
  );
});

async function submitAnswer(questionId, answer, groupId) {
  const result = await call('/api/attempts', { method: 'POST', body: { questionId, answer, groupId } });
  assert.equal(result.status, 200, JSON.stringify(result.payload?.error));
  return result.payload.data;
}

async function reviewOnce(questionId, answer) {
  const group = await call('/api/practice/groups', {
    method: 'POST', body: { subjectId: 'autocontrol', mode: 'wrong', questionId },
  });
  assert.equal(group.status, 201, JSON.stringify(group.payload?.error));
  assert.deepEqual(group.payload.data.questions.map(q => q.id), [questionId]);
  return submitAnswer(questionId, answer, group.payload.data.group.id);
}

test('QA-6 跨两次错题重练连对 2 次 → 已掌握并移出待复习', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-101';
  const answer = answerOf(target);
  await submitAnswer(target, wrongAnswerFor(target));
  const pendingBefore = await pendingCount();

  const first = await reviewOnce(target, answer);
  assert.equal(first.correct, true);
  assert.equal(first.wrongBook.consecutiveCorrect, 1);
  assert.equal(first.wrongBook.masteredAt, null);

  const second = await reviewOnce(target, answer);
  assert.equal(second.wrongBook.consecutiveCorrect, 2);
  assert.ok(second.wrongBook.masteredAt);
  const row = wrongRow(target);
  assert.equal(row.mastered_at, second.wrongBook.masteredAt);
  assert.ok(row.wrong_count >= 1, '历史 wrong_count 不清零');
  assert.equal(await pendingCount(), pendingBefore - 1);
});

test('QA-6b 各次重练的连对计数依次为 1 → 答错清零 → 1 → 2 才掌握', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-102';
  const right = answerOf(target);
  const wrong = wrongAnswerFor(target);
  await submitAnswer(target, wrong);

  for (const [answer, correct, streak] of [
    [right, true, 1], [wrong, false, 0], [right, true, 1], [right, true, 2],
  ]) {
    const result = await reviewOnce(target, answer);
    assert.equal(result.correct, correct);
    assert.equal(result.wrongBook.consecutiveCorrect, streak);
    if (streak === 2) assert.ok(result.wrongBook.masteredAt);
    else assert.equal(result.wrongBook.masteredAt, null);
  }
});

test('QA-7 已掌握的题再答错 → 重新进待复习（清空掌握时间和连对数）', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-103';
  const answer = answerOf(target);
  await submitAnswer(target, wrongAnswerFor(target));
  await reviewOnce(target, answer);
  const mastered = await reviewOnce(target, answer);
  assert.ok(mastered.wrongBook.masteredAt, '前置：应已掌握');
  const pendingAfterMaster = await pendingCount();

  const relapsed = await reviewOnce(target, wrongAnswerFor(target));
  assert.equal(relapsed.correct, false);
  assert.equal(relapsed.wrongBook.masteredAt, null);
  assert.equal(relapsed.wrongBook.consecutiveCorrect, 0);
  assert.equal(await pendingCount(), pendingAfterMaster + 1);
});

test('QA-7b 手动标记已掌握 → 立刻移出待复习；再答错又回到待复习', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-judge-020';
  // 先确保它在错题本里
  await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: wrongAnswerFor(target) } });
  const pendingBefore = await pendingCount();

  const mastered = await call('/api/wrong/master', { method: 'POST', body: { questionId: target } });
  assert.equal(mastered.status, 200);
  assert.ok(mastered.payload.data.masteredAt, '手动标记应写 masteredAt');
  assert.equal(await pendingCount(), pendingBefore - 1, '标记已掌握后待复习数 -1');

  const relapse = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: wrongAnswerFor(target) } });
  assert.equal(relapse.payload.data.wrongBook.masteredAt, null, '再答错应回到待复习');
  assert.equal(await pendingCount(), pendingBefore, '回到待复习后待复习数复原');
});

test('QA-FAV 收藏：加收藏 → 列表可见 → 取消收藏 → 列表消失', async (t) => {
  if (skipIfNoMutation(t)) return;
  const target = 'ac-single-007';

  const added = await call('/api/favorites', { method: 'POST', body: { questionId: target } });
  assert.ok([200, 201].includes(added.status), `加收藏失败：${added.status}`);
  assert.equal(added.payload.data.favorited, true);

  const listed = await call('/api/favorites?limit=100');
  assert.equal(listed.status, 200);
  const item = listed.payload.data.items.find((row) => row.questionId === target);
  assert.ok(item, '收藏后列表应包含该题');
  assert.equal(listed.text.includes('"answer"'), false, '收藏列表不得含答案');

  const removed = await call(`/api/favorites/${target}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal(removed.payload.data.favorited, false);
  const afterRemove = await call('/api/favorites?limit=100');
  assert.equal(
    afterRemove.payload.data.items.some((row) => row.questionId === target),
    false,
    '取消收藏后列表不应再出现该题',
  );
});

test('断点续做只恢复已交题的原答案和反馈，同组重复提交返回 409 且不改记录', async (t) => {
  if (skipIfNoMutation(t)) return;
  const created = await call('/api/practice/groups', {
    method: 'POST', body: { subjectId: 'autocontrol', type: 'single', mode: 'special', limit: 2 },
  });
  assert.equal(created.status, 201);
  const { group, questions: [first, next] } = created.payload.data;
  const wrong = wrongAnswerFor(first.id);
  const judged = await submitAnswer(first.id, wrong, group.id);
  const resume = await call('/api/practice/resume');
  assert.equal(resume.payload.data.group.id, group.id);
  assert.equal(resume.payload.data.group.cursor, 1);

  const detailUrl = `/api/practice/groups/${group.id}`;
  const saved = (await call(detailUrl)).payload.data;
  assert.deepEqual(saved.answeredQuestionIds, [first.id]);
  assert.deepEqual(saved.results, {
    [first.id]: { userAnswer: wrong, answer: answerOf(first.id), correct: false,
      explanation: judged.explanation, aiGenerated: judged.aiGenerated, source: judged.source },
  });
  assert.equal(saved.questions[1].id, next.id);
  assert.equal(Object.hasOwn(saved.questions[1], 'answer'), false);
  assert.equal(Object.hasOwn(saved.questions[1], 'explanation'), false);
  const before = (await call('/api/stats')).payload.data.totals.attempted;
  const duplicate = await call('/api/attempts', {
    method: 'POST', body: { groupId: group.id, questionId: first.id, answer: answerOf(first.id) },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.payload.error.code, 'CONFLICT');
  assert.deepEqual((await call(detailUrl)).payload.data, saved);
  assert.equal((await call('/api/stats')).payload.data.totals.attempted, before);
  assert.equal(wrongRow(first.id).wrong_count, judged.wrongBook.wrongCount);
});

test('结果中的某道错题只生成该题的独立重练组，重练答对后原成绩和错题不变', async (t) => {
  if (skipIfNoMutation(t)) return;
  const created = await call('/api/practice/groups', {
    method: 'POST', body: { subjectId: 'autocontrol', type: 'single', mode: 'special', limit: 3 },
  });
  assert.equal(created.status, 201);
  const { group, questions: [right, firstWrong, secondWrong] } = created.payload.data;
  await submitAnswer(right.id, answerOf(right.id), group.id);
  await submitAnswer(firstWrong.id, wrongAnswerFor(firstWrong.id), group.id);
  await submitAnswer(secondWrong.id, wrongAnswerFor(secondWrong.id), group.id);
  const finish = await call(`/api/practice/groups/${group.id}/finish`, { method: 'POST' });
  assert.equal(finish.payload.data.resultUrl, `/result?group=${group.id}`);
  const resultUrl = `/api/practice/groups/${group.id}/result`;
  const original = (await call(resultUrl)).payload.data;
  assert.equal(original.correct, 1);
  assert.equal(original.total, 3);
  assert.deepEqual(original.wrongItems.map(q => q.questionId).sort(), [firstWrong.id, secondWrong.id].sort());

  const retry = await reviewOnce(secondWrong.id, answerOf(secondWrong.id));
  assert.equal(retry.correct, true);
  assert.notEqual(retry.group.id, group.id);
  assert.equal(retry.group.total, 1);
  assert.deepEqual((await call(resultUrl)).payload.data, original);
});

test('错题本按科目、题型和状态筛选，重练后仍能查到上次错答、正确答案与解析', async (t) => {
  if (skipIfNoMutation(t)) return;
  const id = 'ac-single-081';
  const source = bank.find(q => q.id === id);
  const wrong = wrongAnswerFor(id);
  const judged = await submitAnswer(id, wrong);
  await reviewOnce(id, answerOf(id));

  async function list(filter) {
    const result = await call(`/api/wrong?limit=100&${filter}`);
    assert.equal(result.status, 200);
    return result.payload.data.items;
  }
  const filter = 'subjectId=autocontrol&type=single';
  const pending = await list(`${filter}&status=pending`);
  assert.ok(pending.every(row => row.subjectId === 'autocontrol' && row.type === 'single' && row.masteredAt === null));
  const detail = pending.find(row => row.questionId === id);
  assert.ok(detail);
  assert.deepEqual(detail.userAnswer, wrong);
  assert.deepEqual(detail.answer, source.answer);
  assert.deepEqual(detail.options, source.options);
  assert.equal(detail.explanation, judged.explanation);
  assert.equal(detail.consecutiveCorrect, 1);
  for (const other of ['subjectId=english4', 'type=judge', 'status=mastered']) {
    assert.ok((await list(other)).every(row => row.questionId !== id));
  }
  await reviewOnce(id, source.answer);
  assert.ok((await list(`${filter}&status=pending`)).every(row => row.questionId !== id));
  const mastered = (await list(`${filter}&status=mastered`)).find(row => row.questionId === id);
  assert.ok(mastered?.masteredAt);
  assert.equal(mastered.consecutiveCorrect, 2);
});

test('首页科目与我的按作答次数统计，同一道题答两次两边都增加 2', async (t) => {
  if (skipIfNoMutation(t)) return;
  async function counts() {
    const subjects = (await call('/api/subjects')).payload.data.items;
    const stats = (await call('/api/stats')).payload.data;
    return [
      subjects.find(subject => subject.id === 'autocontrol').attemptTotal,
      stats.bySubject.find(subject => subject.subjectId === 'autocontrol').attempted,
    ];
  }
  const before = await counts();
  assert.equal(before[0], before[1]);
  const id = 'ac-single-082';
  await submitAnswer(id, wrongAnswerFor(id));
  await submitAnswer(id, answerOf(id));
  assert.deepEqual(await counts(), [before[0] + 2, before[1] + 2]);
});

// ============================================================================
// 四、模拟考试（PRD 8 / ARCHITECTURE 4.3.6）
// ============================================================================

test('QA-8d 组卷：英语 40 题/100 分，段内配比 10×2 + 10×2 + 20×3', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  assert.equal(created.status, 201);
  const data = created.payload.data;
  assert.equal(data.exam.questionCount, 40);
  assert.equal(data.exam.total, 100);
  assert.equal(data.exam.passLine, 60);
  assert.equal(data.exam.durationSec, 60 * 60, '英语默认 60 分钟');

  const structure = data.structure.map((section) => [section.type, section.count, section.points, section.subtotal]);
  assert.deepEqual(structure, [
    ['cloze', 10, 2, 20],
    ['reading_judge', 10, 2, 20],
    ['reading_choice', 20, 3, 60],
  ]);
  assert.equal(
    data.structure.reduce((sum, section) => sum + section.subtotal, 0),
    100,
    '段小计之和必须等于 100',
  );
  assert.equal(data.questions.length, 40);
  // 题面题型分布必须与结构一致
  for (const section of data.structure) {
    assert.equal(
      data.questions.filter((question) => question.type === section.type).length,
      section.count,
      `${section.type} 实际题数应等于段内题数`,
    );
  }
  // 英语按篇章整篇抽：完型 1 篇、阅读判断 2 篇、阅读选择 4 篇
  const passageTypeCount = {};
  for (const passage of data.passages) passageTypeCount[passage.type] = (passageTypeCount[passage.type] ?? 0) + 1;
  assert.deepEqual(passageTypeCount, { cloze: 1, reading_judge: 2, reading_choice: 4 });

  await call(`/api/exams/${data.exam.id}/submit`, { method: 'POST', body: { answers: {} } });
});

test('QA-8e 组卷：自控 50 题/100 分，段内配比 20×1 + 20×2 + 10×4', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  assert.equal(created.status, 201);
  const data = created.payload.data;
  assert.equal(data.exam.questionCount, 50);
  assert.equal(data.exam.total, 100);
  assert.equal(data.exam.durationSec, 90 * 60, '自控默认 90 分钟');
  assert.deepEqual(
    data.structure.map((section) => [section.type, section.count, section.points, section.subtotal]),
    [
      ['judge', 20, 1, 20],
      ['single', 20, 2, 40],
      ['multiple', 10, 4, 40],
    ],
  );
  // 同场不重复
  const ids = data.questions.map((question) => question.id);
  assert.equal(new Set(ids).size, 50, '同一份卷子不得出现重复题');
  await call(`/api/exams/${data.exam.id}/submit`, { method: 'POST', body: { answers: {} } });
});

test('QA-8f 分数算式：全对 = 100 分 / 40 题；只对 10 道多选 = 40 分', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();

  // ① 英语整卷全对
  const exam = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  const English = exam.payload.data;
  const allAnswers = Object.fromEntries(English.questions.map((question) => [question.id, answerOf(question.id)]));
  const perfect = await call(`/api/exams/${English.exam.id}/submit`, { method: 'POST', body: { answers: allAnswers } });
  assert.equal(perfect.status, 200);
  assert.equal(perfect.payload.data.correct, 40, '全对应判对 40 题');
  assert.equal(perfect.payload.data.score, 100, '40 题全对必须 100 分');
  assert.equal(perfect.payload.data.passed, true);
  assert.equal(perfect.payload.data.unanswered, 0);

  // ② 自控只答对全部多选（10 题 × 4 分 = 40 分），其余留空
  const acExam = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  const Auto = acExam.payload.data;
  const multiple = Auto.questions.filter((question) => question.type === 'multiple');
  assert.equal(multiple.length, 10);
  const partialAnswers = Object.fromEntries(multiple.map((question) => [question.id, answerOf(question.id)]));
  const partial = await call(`/api/exams/${Auto.exam.id}/submit`, { method: 'POST', body: { answers: partialAnswers } });
  assert.equal(partial.payload.data.correct, 10);
  assert.equal(partial.payload.data.score, 40, '10 道多选 × 4 分 = 40 分');
  assert.equal(partial.payload.data.passed, false, '40 < 及格线 60');
  assert.equal(partial.payload.data.unanswered, 40, '其余 40 题未答');
});

test('QA-9 已有未交卷考试时再次组卷 → 409 且 details.examId 可用', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const first = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  assert.equal(first.status, 201);
  const examId = first.payload.data.exam.id;

  const second = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  assert.equal(second.status, 409);
  assert.equal(second.payload.error.code, 'CONFLICT');
  assert.equal(second.payload.error.details?.examId, examId, 'details.examId 必须指向未交卷的那场考试');

  // 续考接口应能按 examId 取出同一张卷
  const detail = await call(`/api/exams/${examId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.payload.data.exam.id, examId);
  assert.ok(detail.payload.data.remainingSec > 0, '未超时应给出剩余秒数');
  await call(`/api/exams/${examId}/submit`, { method: 'POST', body: { answers: {} } });
});

test('QA-10 交卷幂等：重复交卷返回首次结果，不重复写 attempts', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  const exam = created.payload.data;
  const judgeQuestions = exam.questions.filter((question) => question.type === 'judge').slice(0, 5);
  const firstAnswers = Object.fromEntries(judgeQuestions.map((question) => [question.id, answerOf(question.id)]));

  const statsBefore = await call('/api/stats');
  const first = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers: firstAnswers } });
  assert.equal(first.status, 200);
  const statsAfterFirst = await call('/api/stats');
  const attemptsAfterFirst = statsAfterFirst.payload.data.totals.attempted;
  assert.equal(attemptsAfterFirst, statsBefore.payload.data.totals.attempted + 5, '学习统计只计有答案的 5 题');
  const rows = openDb()?.prepare('SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ?');
  if (rows) assert.equal(rows.get(exam.exam.id).n, 50);

  const second = await call(`/api/exams/${exam.exam.id}/submit`, {
    method: 'POST',
    body: { answers: Object.fromEntries(exam.questions.map((question) => [question.id, answerOf(question.id)])) },
  });
  assert.equal(second.status, 200, '重复交卷仍返回 200');
  assert.equal(second.payload.data.score, first.payload.data.score, '分数必须与首次一致');
  assert.equal(second.payload.data.correct, first.payload.data.correct);
  assert.equal(second.payload.data.examId, first.payload.data.examId);

  const statsAfterSecond = await call('/api/stats');
  assert.equal(statsAfterSecond.payload.data.totals.attempted, attemptsAfterFirst);
  if (rows) assert.equal(rows.get(exam.exam.id).n, 50, '重复交卷不得再写 attempts');
});

test('QA-11a 超时交卷（POST /submit）：返回 409 EXAM_EXPIRED + details.resultUrl', async (t) => {
  if (skipIfNoMutation(t)) return;
  const conn = openDb();
  assert.ok(conn, '需要直连数据库构造已过期考试');
  await finishActiveExam();

  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  const examId = created.payload.data.exam.id;
  const startedAt = new Date(Date.now() - 95 * 60 * 1000).toISOString();
  const expiresAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  conn.prepare('UPDATE exams SET started_at = ?, expires_at = ? WHERE id = ?').run(startedAt, expiresAt, examId);

  const submitted = await call(`/api/exams/${examId}/submit`, {
    method: 'POST',
    body: { answers: Object.fromEntries(created.payload.data.questions.slice(0, 3).map((q) => [q.id, answerOf(q.id)])) },
  });
  assert.equal(submitted.status, 409, '超时交卷必须 409');
  assert.equal(submitted.payload.error.code, 'EXAM_EXPIRED');
  assert.equal(submitted.payload.error.details?.autoSubmitted, true);
  assert.equal(submitted.payload.error.details?.resultUrl, `/result?exam=${examId}`, 'details.resultUrl 必须可跳');

  const row = conn.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  assert.ok(row.submitted_at, '超时必须写入 submitted_at');
  assert.equal(row.auto_submitted, 1, 'auto_submitted 必须置 1');
  assert.ok(row.submitted_at <= new Date().toISOString());
});

test('QA-11b 超时续考（GET /active）：自动交卷并返回 autoSubmitted + remainingSec=0', async (t) => {
  if (skipIfNoMutation(t)) return;
  const conn = openDb();
  assert.ok(conn, '需要直连数据库构造已过期考试');
  await finishActiveExam();

  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  const examId = created.payload.data.exam.id;
  const partial = Object.fromEntries(
    created.payload.data.questions.slice(0, 4).map((question) => [question.id, answerOf(question.id)]),
  );
  conn.prepare('UPDATE exams SET answers = ? WHERE id = ?').run(JSON.stringify(partial), examId);
  conn
    .prepare('UPDATE exams SET started_at = ?, expires_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 65 * 60 * 1000).toISOString(), new Date(Date.now() - 60 * 1000).toISOString(), examId);

  const active = await call('/api/exams/active');
  assert.equal(active.status, 200);
  assert.equal(active.payload.data.autoSubmitted, true, '已超时：/active 应标记自动交卷');
  assert.equal(active.payload.data.remainingSec, 0, '已超时：剩余时间必须为 0');
  assert.ok(active.payload.data.exam.submittedAt, '已超时：exam.submittedAt 必须已写入');

  const row = conn.prepare('SELECT * FROM exams WHERE id = ?').get(examId);
  assert.equal(row.auto_submitted, 1);
  assert.equal(row.submitted_at, row.expires_at, '自动交卷时间应取超时时刻（expires_at）');

  const result = await call(`/api/exams/${examId}/result`);
  assert.equal(result.status, 200);
  assert.equal(result.payload.data.kind, 'exam');
  assert.equal(result.payload.data.autoSubmitted, true);
  assert.equal(result.payload.data.correct, 4, '按超时时刻的草稿内容判分：4 题全对');
});

test('QA-12 未作答的题不得计入错题本（只有答错的才进）', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  const exam = created.payload.data;
  assert.equal(exam.questions.length, 40);

  const target = exam.questions[0].id;
  const unansweredIds = exam.questions.slice(1).map((question) => question.id);
  assert.equal(unansweredIds.length, 39);

  const conn = openDb();
  const snapshot = new Map(); // id → { wrongCount, masteredAt } | null
  if (conn) {
    for (const questionId of [target, ...unansweredIds]) {
      const row = wrongRow(questionId);
      snapshot.set(questionId, row ? { wrongCount: row.wrong_count, masteredAt: row.mastered_at } : null);
    }
  }
  const pendingBefore = await pendingCount();

  // 只答 1 题且故意答错，其余 39 题留空
  const submitted = await call(`/api/exams/${exam.exam.id}/submit`, {
    method: 'POST',
    body: { answers: { [target]: wrongAnswerFor(target) } },
  });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.payload.data.unanswered, 39, '未答应为 39');
  assert.equal(submitted.payload.data.correct, 0);
  assert.equal(submitted.payload.data.wrongCount, 1, 'wrongCount 只算「作答了且答错」的 1 题（不含 39 道未答）');

  if (conn) {
    // ① 未作答题的 wrong_count / mastered_at 一律不得被改动
    const polluted = unansweredIds.filter((questionId) => {
      const before = snapshot.get(questionId);
      const after = wrongRow(questionId);
      const beforeCount = before?.wrongCount ?? 0;
      const afterCount = after?.wrong_count ?? 0;
      return afterCount !== beforeCount || after?.mastered_at !== before?.masteredAt;
    });
    assert.deepEqual(
      polluted,
      [],
      `交卷把 ${polluted.length} 道「未作答」的题写进了 wrong_book（PRD 8.2 只允许「答错」入本）：\n${polluted.join(', ')}`,
    );
    // ② 那 1 道答错的题必须入本且计数 +1
    const targetBefore = snapshot.get(target);
    const targetAfter = wrongRow(target);
    assert.ok(targetAfter, '答错的那道题必须进错题本');
    assert.equal(targetAfter.wrong_count, (targetBefore?.wrongCount ?? 0) + 1, '答错题 wrong_count 应 +1');
  }

  const pendingAfter = await pendingCount();
  const targetBeforeRow = snapshot.get(target);
  const expectedDelta = targetBeforeRow === null ? 1 : pendingDeltaForWrong(targetBeforeRow.masteredAt);
  assert.equal(
    pendingAfter - pendingBefore,
    expectedDelta,
    `待复习数只应因「答错的 1 题」变化（期望 ${expectedDelta}），实际变化 ${pendingAfter - pendingBefore}`,
  );
});

// ============================================================================
// 五、第二轮回归：BUG-1 反向场景（确认修复没有「修过头」）
//     —— 未作答不计入；答错的仍要进；答对的不进；空答案/非法选项的边界要明确
// ============================================================================

/** 记录一批题在 wrong_book 的当前状态，便于前后对比 */
function snapshotWrongBook(questionIds) {
  const out = new Map();
  for (const questionId of questionIds) {
    const row = wrongRow(questionId);
    out.set(questionId, row ? { count: row.wrong_count, masteredAt: row.mastered_at } : null);
  }
  return out;
}

test('QA-R2-1 白卷交卷：待复习 +0、unanswered=40、wrongCount=0、wrong_book 一行都不新增', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  const exam = created.payload.data;
  const ids = exam.questions.map((question) => question.id);

  const before = snapshotWrongBook(ids);
  const pendingBefore = await pendingCount();

  const submitted = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers: {} } });
  assert.equal(submitted.status, 200);
  const data = submitted.payload.data;
  assert.equal(data.correct, 0);
  assert.equal(data.unanswered, 40, '一题未答：unanswered 必须是 40');
  assert.equal(data.wrongCount, 0, '一题未答：wrongCount 必须是 0（旧实现会返回 40）');

  const pendingAfter = await pendingCount();
  assert.equal(pendingAfter, pendingBefore, `白卷交卷后待复习数必须不变（${pendingBefore} → ${pendingAfter}）`);

  const changed = ids.filter((questionId) => {
    const beforeRow = before.get(questionId);
    const afterRow = wrongRow(questionId);
    return (afterRow?.wrong_count ?? 0) !== (beforeRow?.count ?? 0) || afterRow?.mastered_at !== beforeRow?.masteredAt;
  });
  assert.deepEqual(changed, [], `白卷交卷改动了 ${changed.length} 道题的错题本状态：${changed.join(', ')}`);

  // 结果页口径：未答 40、错 0、错题列表空
  const result = await call(`/api/exams/${exam.exam.id}/result`);
  assert.equal(result.status, 200);
  assert.equal(result.payload.data.unanswered, 40, '结果页未答题数 = 40');
  assert.equal(result.payload.data.wrongCount, 0, '结果页 wrongCount = 0');
  assert.deepEqual(result.payload.data.wrongItems, [], '结果页错题列表必须为空');
  assert.equal(result.payload.data.score, 0);

  // attempts 仍要落（考场记录不能丢）：40 条、全部 is_correct=0、答案为空
  const conn = openDb();
  if (conn) {
    const rows = conn
      .prepare('SELECT user_answer, is_correct FROM attempts WHERE exam_id = ?')
      .all(exam.exam.id);
    assert.equal(rows.length, 40, '未作答也要落 attempts（考场记录完整）');
    assert.equal(rows.every((row) => row.user_answer === '[]' && row.is_correct === 0), true);
  }
});

test('QA-R2-2 考试中答错：仍然必须进错题本且 wrong_count+1（没修过头）', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  const exam = created.payload.data;
  const targets = exam.questions.slice(0, 2).map((question) => question.id);
  const before = snapshotWrongBook(targets);

  const answers = Object.fromEntries(targets.map((questionId) => [questionId, wrongAnswerFor(questionId)]));
  const submitted = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers } });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.payload.data.correct, 0);
  assert.equal(submitted.payload.data.wrongCount, 2, '答错 2 题：wrongCount = 2');
  assert.equal(submitted.payload.data.unanswered, 48);

  for (const questionId of targets) {
    const beforeRow = before.get(questionId);
    const afterRow = wrongRow(questionId);
    assert.ok(afterRow, `${questionId} 答错必须进错题本`);
    assert.equal(
      afterRow.wrong_count,
      (beforeRow?.count ?? 0) + 1,
      `${questionId} 的 wrong_count 必须 +1（${beforeRow?.count ?? 0} → ${afterRow.wrong_count}）`,
    );
    assert.equal(afterRow.consecutive_correct, 0, '答错必须清零连对');
    assert.equal(afterRow.mastered_at, null, '答错必须回到待复习');
  }
});

test('QA-R2-3 考试中答对：不得进错题本', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  const exam = created.payload.data;
  const conn = openDb();
  assert.ok(conn, '需要直连库挑「还没进过错题本」的题');

  const clean = exam.questions
    .map((question) => question.id)
    .filter((questionId) => wrongRow(questionId) === null)
    .slice(0, 2);
  assert.equal(clean.length, 2, '前置：卷面上至少要有 2 道尚未进错题本的题');

  const answers = Object.fromEntries(clean.map((questionId) => [questionId, answerOf(questionId)]));
  const submitted = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers } });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.payload.data.correct, 2, '答对 2 题');
  assert.equal(submitted.payload.data.wrongCount, 0, '答对不算错题');

  for (const questionId of clean) {
    assert.equal(wrongRow(questionId), null, `${questionId} 答对后不得出现在错题本`);
  }
});

test('QA-R2-4 练习接口边界：answer=[] 不写错题本；answer=["Z"] 的实际行为记录', async (t) => {
  if (skipIfNoMutation(t)) return;
  const conn = openDb();
  assert.ok(conn);
  // 动态取一道「还没进错题本」的单选题（写死题号会在脏库重跑时失效）
  const candidate = conn
    .prepare(
      `SELECT q.id AS id FROM questions q
        WHERE q.type = 'single'
          AND NOT EXISTS (SELECT 1 FROM wrong_book w WHERE w.question_id = q.id AND w.user_id = ?)
        ORDER BY q.sort_order LIMIT 1`,
    )
    .get(userId);
  const target = candidate?.id;
  assert.ok(target, '前置：需要一道还没进错题本的单选题');

  // ① 空答案：判错、落 attempts，但不写错题本
  const empty = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: [] } });
  assert.equal(empty.status, 200);
  assert.equal(empty.payload.data.correct, false, '空答案仍判错');
  assert.equal(empty.payload.data.wrongBook, null, '空答案不写错题本 → wrongBook 应为 null');
  assert.equal(wrongRow(target), null, '空答案不得在 wrong_book 里建行');
  const emptyAttempt = conn
    .prepare('SELECT user_answer, is_correct FROM attempts WHERE question_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(target);
  assert.equal(emptyAttempt.user_answer, '[]', '空答案仍要落 attempts（is_correct=0）');
  assert.equal(emptyAttempt.is_correct, 0);

  // ② 非法选项（不在 A–E 范围内）：记录实际行为
  const illegal = await call('/api/attempts', { method: 'POST', body: { questionId: target, answer: ['Z'] } });
  const illegalRow = wrongRow(target);
  console.log(
    `[QA-R2-4] answer=["Z"] → HTTP ${illegal.status}, correct=${illegal.payload?.data?.correct}, ` +
      `wrongBook=${JSON.stringify(illegal.payload?.data?.wrongBook)}, 落错题本=${illegalRow !== null}`,
  );
  assert.equal(illegal.status, 200, '非法选项当前不报 400（按「非空作答即判错」处理）');
  assert.equal(illegal.payload.data.correct, false, '非法选项必须判错，不能蒙对');
  assert.ok(illegalRow, '非法选项属于「真的作答了」，会进错题本（记录在案，供产品决定是否要 400）');
});

test('QA-R2-5 / OBS-3 口径一致：答错 2 题 + 白卷 38 题 → wrongCount=2 且 wrongItems=2', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'english4' } });
  const exam = created.payload.data;
  assert.equal(exam.questions.length, 40);

  const wrongIds = exam.questions.slice(0, 2).map((question) => question.id);
  const unansweredIds = exam.questions.slice(2).map((question) => question.id);
  assert.equal(unansweredIds.length, 38);

  const before = snapshotWrongBook([...wrongIds, ...unansweredIds]);
  const pendingBefore = await pendingCount();
  const answers = Object.fromEntries(wrongIds.map((questionId) => [questionId, wrongAnswerFor(questionId)]));

  const submitted = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers } });
  assert.equal(submitted.status, 200);
  const data = submitted.payload.data;
  assert.equal(data.correct, 0);
  assert.equal(data.wrongCount, 2, '答错 2 题 → wrongCount=2（未答的 38 题不计）');
  assert.equal(data.unanswered, 38, '未答 38 题');

  const result = await call(`/api/exams/${exam.exam.id}/result`);
  assert.equal(result.payload.data.wrongCount, 2, '结果页 wrongCount 与提交响应同口径');
  assert.equal(result.payload.data.wrongItems.length, 2, 'wrongItems 条数必须等于 wrongCount');
  assert.equal(result.payload.data.unanswered, 38);
  assert.deepEqual(
    result.payload.data.wrongItems.map((item) => item.questionId).sort(),
    [...wrongIds].sort(),
    '错题列表必须正好是那 2 道答错的题',
  );

  const polluted = unansweredIds.filter((questionId) => {
    const beforeRow = before.get(questionId);
    const afterRow = wrongRow(questionId);
    return (afterRow?.wrong_count ?? 0) !== (beforeRow?.count ?? 0);
  });
  assert.deepEqual(polluted, [], `38 道未作答题里被改动错题本的有 ${polluted.length} 道：${polluted.join(', ')}`);
  const expectedDelta = wrongIds.reduce((sum, questionId) => {
    const snapshotRow = before.get(questionId);
    return sum + (snapshotRow === null ? 1 : pendingDeltaForWrong(snapshotRow.masteredAt));
  }, 0);
  assert.equal(await pendingCount(), pendingBefore + expectedDelta, '待复习增量应只来自那 2 道答错的题');

  // 幂等路径也要同口径（storedResult 是另一段代码）
  const again = await call(`/api/exams/${exam.exam.id}/submit`, { method: 'POST', body: { answers: {} } });
  assert.equal(again.status, 200);
  assert.equal(again.payload.data.wrongCount, 2, '重复交卷（storedResult 路径）wrongCount 仍为 2');
  assert.equal(again.payload.data.unanswered, 38);
});

// ============================================================================
// 五、数据完整性 / 泄答案红线
// ============================================================================

test('QA-16h /api/banks：9 行全部 ok=true，合计 563，待补充 0', async (t) => {
  const banks = await call('/api/banks');
  assert.equal(banks.status, 200);
  const data = banks.payload.data;
  assert.equal(data.audit.length, 9, '对账必须逐题型 9 行');
  for (const row of data.audit) {
    assert.equal(row.ok, true, `${row.subjectId}/${row.type} 未对账：expected=${row.expected} imported=${row.imported}`);
    assert.equal(row.expected, row.imported);
  }
  const expectRows = {
    'autocontrol/judge': 139,
    'autocontrol/single': 100,
    'autocontrol/multiple': 44,
    'english4/cloze': 70,
    'english4/reading_judge': 35,
    'english4/reading_choice': 35,
    'english4/grammar': 75,
    'english4/translation': 60,
    'english4/category': 5,
  };
  for (const [key, expected] of Object.entries(expectRows)) {
    const [subjectId, type] = key.split('/');
    const row = data.audit.find((item) => item.subjectId === subjectId && item.type === type);
    assert.ok(row, `缺少对账行 ${key}`);
    assert.equal(row.imported, expected, `${key} 题量不符`);
  }
  assert.equal(data.summary.imported, 563);
  assert.equal(data.summary.ok, true);
  assert.equal(data.pending.count, 0);
  assert.deepEqual(data.pending.items, []);
});

test('QA-18 未作答题面（取题、建组、收藏）不得含答案或解析', async () => {
  const requests = [
    ['GET', '/api/questions?subject=autocontrol&type=judge&limit=20'],
    ['GET', '/api/questions?subject=autocontrol&type=single&limit=20'],
    ['GET', '/api/questions?subject=autocontrol&type=multiple&limit=20'],
    ['GET', '/api/questions?subject=english4&type=cloze&limit=10'],
    ['GET', '/api/questions?subject=english4&type=reading&limit=10'],
    ['GET', '/api/favorites?limit=20'],
  ];
  if (MUTATE) requests.push(['POST', '/api/practice/groups']);
  const bodies = {
    'POST /api/practice/groups': { subjectId: 'english4', type: 'reading', mode: 'special', limit: 10 },
  };
  const leaks = [];
  for (const [method, path] of requests) {
    const result = await call(path, { method, body: bodies[`${method} ${path}`] });
    if (result.status !== 200 && result.status !== 201) {
      leaks.push(`${method} ${path} 意外状态 ${result.status}`);
      continue;
    }
    if (result.text.includes('"answer"')) leaks.push(`${method} ${path} 含 "answer"`);
    if (result.text.includes('"explanation"')) leaks.push(`${method} ${path} 含 "explanation"`);
    // 判断题答案字符 T/F 不应以答案字段出现；额外防「correctAnswer / rightAnswer」等别名
    for (const alias of ['correctAnswer', 'rightAnswer', 'answerKey', 'isCorrect']) {
      if (result.text.includes(alias)) leaks.push(`${method} ${path} 含 ${alias}`);
    }
  }
  assert.deepEqual(leaks, [], `泄答案红线被突破：\n${leaks.join('\n')}`);
});

test('QA-18b 组卷与续考响应体不得含 answer / explanation', async (t) => {
  if (skipIfNoMutation(t)) return;
  await finishActiveExam();
  const created = await call('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  assert.equal(created.status, 201);
  assert.equal(created.text.includes('"answer"'), false, '组卷响应不得含 answer');
  assert.equal(created.text.includes('"explanation"'), false, '组卷响应不得含 explanation');

  const detail = await call(`/api/exams/${created.payload.data.exam.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.text.includes('"answer"'), false, '续考响应不得含 answer');
  assert.equal(detail.text.includes('"explanation"'), false, '续考响应不得含 explanation');
  assert.ok(detail.payload.data.questions.length === 50, '续考应返回完整卷面');

  await call(`/api/exams/${created.payload.data.exam.id}/submit`, { method: 'POST', body: { answers: {} } });
  // 交卷后结果页才允许带答案
  const result = await call(`/api/banks`);
  assert.equal(result.status, 200);
});

// ============================================================================
// 六、登录限流（PRD P0-1 / 11.4）
// ============================================================================

test('QA-14a 登录失败提示不区分「邮箱不存在」与「密码错误」', async (t) => {
  if (skipIfNoMutation(t)) return;
  const ip = `10.90.1.${Math.floor(Math.random() * 200) + 1}`;
  const unknownEmail = await login('whatever-password', { ip, email: 'nobody@liantiange.local' });
  const wrongPassword = await login('wrong-password-1234', { ip });
  assert.equal(unknownEmail.status, 401);
  assert.equal(wrongPassword.status, 401);
  assert.equal(
    unknownEmail.payload.error.message,
    wrongPassword.payload.error.message,
    '两种失败必须返回同一文案（不得泄露邮箱是否存在）',
  );
  assert.equal(wrongPassword.payload.error.message, '账号或密码不正确');
  assert.equal(wrongPassword.payload.error.code, 'UNAUTHORIZED');
  assert.equal(unknownEmail.payload.error.code, 'UNAUTHORIZED');
});

test('QA-14b 同一 IP 失败 5 次后第 6 次 → 429 RATE_LIMITED，且限流后正确密码也进不来', async (t) => {
  if (skipIfNoMutation(t)) return;
  const ip = `10.90.2.${Math.floor(Math.random() * 200) + 1}`;
  const attempts = [];
  for (let index = 0; index < 5; index += 1) {
    const result = await login(`bad-password-${index}`, { ip });
    attempts.push(result.status);
  }
  assert.deepEqual(attempts, [401, 401, 401, 401, 401], '前 5 次应是普通失败 401');

  const sixth = await login(`bad-password-6`, { ip });
  assert.equal(sixth.status, 429, '第 6 次必须 429');
  assert.equal(sixth.payload.error.code, 'RATE_LIMITED');
  assert.match(sixth.payload.error.message, /15 分钟/, '文案需提示 15 分钟');

  const correctButLocked = await login(PASSWORD, { ip });
  assert.equal(correctButLocked.status, 429, '锁定期内即使密码正确也应 429');

  // 清掉这个 IP 的失败记录，避免影响后续用例/真人使用
  const conn = openDb();
  if (conn) conn.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
});

test('QA-15 改为 1 位密码可登录，空密码被拒；其他会话和旧密码失效（测后复原）', async (t) => {
  if (skipIfNoMutation(t)) return;
  const ip = `10.90.3.${Math.floor(Math.random() * 200) + 1}`;
  const sessionA = await login(PASSWORD, { ip });
  const sessionB = await login(PASSWORD, { ip });
  assert.equal(sessionA.status, 200);
  assert.equal(sessionB.status, 200);
  assert.notEqual(sessionA.cookie, sessionB.cookie, '两次登录应是不同 session');

  const newPassword = PASSWORD === 'x' ? 'y' : 'x';
  let passwordChanged = false;
  try {
    const empty = await call('/api/auth/change-password', {
      method: 'POST',
      cookie: sessionA.cookie,
      body: { oldPassword: PASSWORD, newPassword: '' },
    });
    assert.equal(empty.status, 400, '空密码仍须拒绝');
    assert.equal(empty.payload.error.code, 'INVALID_INPUT');

    // 旧密码错 → 400
    const wrongOld = await call('/api/auth/change-password', {
      method: 'POST',
      cookie: sessionA.cookie,
      body: { oldPassword: 'not-my-password', newPassword },
    });
    assert.equal(wrongOld.status, 400);

    const changed = await call('/api/auth/change-password', {
      method: 'POST',
      cookie: sessionA.cookie,
      body: { oldPassword: PASSWORD, newPassword },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.payload?.error ?? null));
    passwordChanged = true;
    assert.ok(changed.payload.data.otherSessionsRevoked >= 1, '应至少踢掉 1 个其他 session');

    // 其他设备（B）立刻失效
    const bAfter = await call('/api/auth/me', { cookie: sessionB.cookie });
    assert.equal(bAfter.status, 401, '改密码后其他 session 必须失效');
    // 当前设备（A）仍可用
    const aAfter = await call('/api/auth/me', { cookie: sessionA.cookie });
    assert.equal(aAfter.status, 200, '发起修改的当前 session 应保留');

    // 旧密码不能登录，新密码可以
    const oldLogin = await login(PASSWORD, { ip });
    assert.equal(oldLogin.status, 401, '旧密码必须失效');
    const newLogin = await login(newPassword, { ip });
    assert.equal(newLogin.status, 200, '新密码必须可登录');
  } finally {
    if (passwordChanged) {
      const restored = await call('/api/auth/change-password', {
        method: 'POST',
        cookie: (await login(newPassword, { ip })).cookie,
        body: { oldPassword: newPassword, newPassword: PASSWORD },
      });
      assert.equal(restored.status, 200, '未能恢复 QA 账号密码');
      const original = await login(PASSWORD, { ip });
      assert.equal(original.status, 200);
      cookie = original.cookie;
    }
    const conn = openDb();
    if (conn) conn.prepare('DELETE FROM login_attempts WHERE ip = ?').run(ip);
  }
});

test.after(() => {
  // 收尾：清掉本套用例产生的登录失败记录，别把隔离库越跑越脏
  const conn = openDb();
  try {
    if (conn) conn.prepare("DELETE FROM login_attempts WHERE ip LIKE '10.90.%'").run();
  } finally {
    db?.close();
    target.close?.();
  }
});
