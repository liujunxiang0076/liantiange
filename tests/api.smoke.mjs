/**
 * 端到端冒烟（需要 `pnpm dev` 已启动；未启动则整体 skip）：
 * 登录 → 取题（无 answer）→ 建组 → 判分 → 错题本 → 考试交卷 → 统计。
 *
 * 环境变量：LT_BASE（默认 http://localhost:4321）/ LT_EMAIL / LT_PASSWORD
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import seeds from '../data/explanations.json' with { type: 'json' };

const BASE = process.env.LT_BASE ?? 'http://localhost:4321';
const EMAIL = process.env.LT_EMAIL ?? 'admin@liantiange.local';
const PASSWORD = process.env.LT_PASSWORD ?? 'liantiange2026';

/**
 * 写库开关。默认关闭：本脚本的「判分」与「组卷交卷」会真实写 attempts / exams /
 * wrong_book。若直接打默认的 4321（真实开发库），每跑一次就留下 50 条空作答
 * attempts 和 1 场 0 分考试，污染统计与错题本。
 * 想跑写路径请指向隔离库，例如：
 *   DB_PATH=data/qa.db PORT=4399 pnpm dev
 *   LT_BASE=http://127.0.0.1:4399 LT_ALLOW_MUTATION=1 pnpm test
 */
const ALLOW_MUTATION = process.env.LT_ALLOW_MUTATION === '1';

let cookie = '';
let reachable = false;

async function probe() {
  try {
    const response = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function call(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      accept: 'application/json',
      ...(cookie ? { cookie } : {}),
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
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

test.before(async () => {
  reachable = await probe();
  if (!reachable) return;
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  if (!response.ok) throw new Error('登录失败，请先跑 pnpm create-user');
  const setCookie = response.headers.get('set-cookie') ?? '';
  cookie = setCookie.split(';')[0] ?? '';
});

test('健康检查与未登录 401', async (t) => {
  if (!reachable) return t.skip('服务未启动');
  const health = await call('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.payload.error, null);
  assert.equal(health.payload.data.ok, true);

  const unauthorized = await fetch(`${BASE}/api/wrong`);
  assert.equal(unauthorized.status, 401);
});

test('取题接口物理上不含答案', async (t) => {
  if (!reachable) return t.skip('服务未启动');
  const result = await call('/api/questions?subject=autocontrol&type=judge&limit=5');
  assert.equal(result.status, 200);
  assert.equal(result.text.includes('"answer"'), false, '响应体不能含 answer');
  assert.equal(result.text.includes('"explanation"'), false, '响应体不能含 explanation');
  assert.equal(result.payload.data.questions.length, 5);
});

test('建组 → 判分 → 错题本 → 结果页', async (t) => {
  if (!reachable) return t.skip('服务未启动');
  if (!ALLOW_MUTATION) return t.skip('写库用例需 LT_ALLOW_MUTATION=1（防止污染真实库）');

  const created = await call('/api/practice/groups', {
    method: 'POST',
    body: JSON.stringify({ subjectId: 'autocontrol', type: 'judge', mode: 'special', limit: 3 }),
  });
  assert.equal(created.status, 201);
  const group = created.payload.data.group;
  const questionId = created.payload.data.questions[0].id;
  assert.equal(group.total, 3);

  // 故意答一个与正确答案不同的值
  const judged = await call('/api/attempts', {
    method: 'POST',
    body: JSON.stringify({ questionId, answer: ['T'], groupId: group.id, elapsedMs: 1200 }),
  });
  assert.equal(judged.status, 200);
  const data = judged.payload.data;
  assert.equal(typeof data.correct, 'boolean');
  assert.ok(Array.isArray(data.answer) && data.answer.length > 0, '判分后必须返回正确答案');
  assert.equal(data.explanation, seeds[questionId], '判分后应读到已导入的种子解析');
  assert.equal(data.aiGenerated, true);

  if (data.correct === false) {
    const wrong = await call('/api/wrong?status=pending');
    assert.equal(wrong.status, 200);
    const item = wrong.payload.data.items.find((row) => row.questionId === questionId);
    assert.ok(item, '答错必须进错题本');
    assert.ok(item.wrongCount >= 1);
  }

  for (const question of created.payload.data.questions.slice(1)) {
    const next = await call('/api/attempts', {
      method: 'POST',
      body: JSON.stringify({ questionId: question.id, groupId: group.id, answer: ['T'] }),
    });
    assert.equal(next.status, 200);
  }
  const resume = await call('/api/practice/resume');
  assert.equal(resume.status, 200);
  assert.notEqual(resume.payload.data.group?.id, group.id, '答满后离开也不应再提示续答');

  const finished = await call(`/api/practice/groups/${group.id}/finish`, { method: 'POST', body: '{}' });
  assert.equal(finished.status, 200);
  assert.ok(finished.payload.data.resultUrl.includes('/result?group='));

  const result = await call(`/api/practice/groups/${group.id}/result`);
  assert.equal(result.status, 200);
  assert.equal(result.payload.data.kind, 'group');
  assert.ok(Array.isArray(result.payload.data.byType));
  const { correct, correctItems, wrongItems } = result.payload.data;
  assert.equal(correctItems.length, correct);
  assert.equal(correctItems.length + wrongItems.length, group.total);
  for (const item of correctItems) assert.deepEqual(item.userAnswer, item.answer);
});

test('组卷 → 交卷（幂等）→ 统计', async (t) => {
  if (!reachable) return t.skip('服务未启动');
  if (!ALLOW_MUTATION) return t.skip('写库用例需 LT_ALLOW_MUTATION=1（防止污染真实库）');

  const active = await call('/api/exams/active');
  assert.equal(active.status, 200);
  if (active.payload.data.exam) {
    const submitted = await call(`/api/exams/${active.payload.data.exam.id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers: {} }),
    });
    assert.ok([200, 409].includes(submitted.status));
  }

  const created = await call('/api/exams', {
    method: 'POST',
    body: JSON.stringify({ subjectId: 'autocontrol', durationMin: 60 }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.payload));
  const exam = created.payload.data.exam;
  assert.equal(exam.questionCount, 50);
  assert.equal(exam.total, 100);
  assert.equal(created.text.includes('"answer"'), false, '考试题面不能含答案');

  const first = await call(`/api/exams/${exam.id}/submit`, {
    method: 'POST',
    body: JSON.stringify({ answers: {} }),
  });
  assert.equal(first.status, 200);
  assert.equal(first.payload.data.usedSec, 0, '白卷没有首次作答，用时应为 0');
  const second = await call(`/api/exams/${exam.id}/submit`, {
    method: 'POST',
    body: JSON.stringify({ answers: {} }),
  });
  assert.equal(second.status, 200);
  assert.equal(second.payload.data.score, first.payload.data.score, '重复交卷需幂等');

  const stats = await call('/api/stats?days=14');
  assert.equal(stats.status, 200);
  assert.ok(stats.payload.data.totals.attempted > 0);
  assert.equal(stats.payload.data.daily.length, 14);
});

test('对账接口覆盖全部 9 种题型', async (t) => {
  if (!reachable) return t.skip('服务未启动');
  const banks = await call('/api/banks');
  if (EMAIL !== 'admin@liantiange.local') {
    assert.equal(banks.status, 404);
    return;
  }
  assert.equal(banks.status, 200);
  const data = banks.payload.data;
  assert.equal(data.audit.length, 9);
  assert.ok(data.audit.every((row) => row.ok), '各题型的实际题数应与清单一致');
  assert.equal(data.summary.imported, 559);
  assert.equal(data.pending.count, 4);
});
