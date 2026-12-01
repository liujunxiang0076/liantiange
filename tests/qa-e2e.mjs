/**
 * QA 前端功能实测（Playwright，真浏览器，不是看 HTML 源码）。
 *
 * 前置：
 *   1) 服务已启动（建议隔离库 + 独立端口）：
 *        DB_PATH=data/qa.db PORT=4399 pnpm dev
 *   2) playwright-core 可用（本机 Chrome）：
 *        默认从 C:\Users\liu\AppData\Local\Temp\pwreview 加载，
 *        可用 LT_PW_DIR 覆盖；chromium channel 用本机 Chrome，无需下载浏览器。
 *
 * 运行：node tests/qa-e2e.mjs
 *      LT_BASE=http://127.0.0.1:4399 node tests/qa-e2e.mjs
 *
 * 覆盖 PRD 5.3 / 5.6 / 5.2 / M1 / M11：
 *   E19 单选点选即判 + 绿/红 + 正确答案高亮 + 解析区 + 判分后锁定
 *   E20 多选：不即时判分 → 出现「提交」→ 提交才判
 *   E21 答题卡抽屉：跳题 / 点遮罩关闭 / 打开时背景不滚动
 *   E22 断点续练：练 3 题 → 首页出现「继续上次练习」→ 回到原组原位
 *   E23 考试中：本地草稿刷新仍在 / 倒计时在走 / 交卷确认写明未答题数
 *   E24 首页与 /api/stats 的关系：阻断该接口不影响首页（SSR 渲染），科目卡仍可开刷
 *   E25 统计查询真失败时降级：数字「—」+ 提示文案 + 科目卡可用 + 不整页 500（PRD 5.2）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import seeds from '../data/explanations.json' with { type: 'json' };

const BASE = process.env.LT_BASE ?? 'http://127.0.0.1:4399';
const EMAIL = process.env.LT_EMAIL ?? 'admin@liantiange.local';
const PASSWORD = process.env.LT_PASSWORD ?? 'liantiange2026';
const PW_DIR = process.env.LT_PW_DIR ?? 'C:/Users/liu/AppData/Local/Temp/pwreview';
const SHOT_DIR = path.resolve('.tmp/qa-shots');
const require = createRequire(path.join(PW_DIR, 'package.json'));
const { chromium } = require('playwright-core');

const bank = ['data/banks/autocontrol.json', 'data/banks/english4.json']
  .filter((file) => fs.existsSync(file))
  .flatMap((file) => JSON.parse(fs.readFileSync(file, 'utf8')).questions);
const answerOf = (id) => bank.find((item) => item.id === id)?.answer ?? null;

const results = [];
const findings = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  try {
    await fn();
    record(name, true);
  } catch (error) {
    const message = String(error?.message ?? error).split('\n')[0];
    record(name, false, message);
    try {
      await page.screenshot({ path: path.join(SHOT_DIR, `${name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.png`) });
    } catch {
      /* 截图失败不影响结论 */
    }
  }
}

function warn(name, detail) {
  findings.push({ name, detail });
  console.log(`WARN ${name} — ${detail}`);
}

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

fs.mkdirSync(SHOT_DIR, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
});
const page = await context.newPage();

await page.addInitScript(() => {
  // 该元素的宿主默认 display:contents，只有带 !important 的样式表能压住它
  const apply = () => {
    const style = document.createElement('style');
    style.textContent = 'astro-dev-toolbar{display:none !important;pointer-events:none !important}';
    (document.head ?? document.documentElement).appendChild(style);
  };
  apply();
  document.addEventListener('DOMContentLoaded', apply);
  document.addEventListener('astro:page-load', apply);
});

/**
 * Astro dev toolbar 会浮在页面底部（dev 模式专属），在 390×844 下正好压住底部操作条，
 * 导致「提交 / 确认交卷 / 开始考试」等主按钮点不到。它不是产品行为（production 构建没有），
 * 因此测试里统一压制，避免把环境干扰误判成产品 Bug。
 */
async function hideDevToolbar() {
  await context.route('**/dev-toolbar/**', (route) => route.abort()).catch(() => undefined);
  await page
    .addStyleTag({ content: 'astro-dev-toolbar{display:none !important;pointer-events:none !important}' })
    .catch(() => undefined);
}
page.on('load', () => {
  void hideDevToolbar();
});

async function goto(url) {
  await page.goto(url, { waitUntil: 'networkidle' });
  await hideDevToolbar();
  await waitForHydration();
}

/**
 * 等 React island 水合完成再交互。
 * Astro 渲染的 <astro-island ssr> 在水合完成后会去掉 ssr 属性；
 * 不等就点按钮，可能命中「原生表单提交」（登录页会变成 GET /login?email=…&password=…）。
 */
async function waitForHydration() {
  await page
    .waitForFunction(
      () => {
        const islands = Array.from(document.querySelectorAll('astro-island'));
        return islands.length > 0 && islands.every((element) => !element.hasAttribute('ssr'));
      },
      null,
      { timeout: 20000 },
    )
    .catch(() => undefined);
}

// ---------- 工具 ----------
async function apiFetch(pathname, options = {}) {
  return page.evaluate(
    async ([url, opts]) => {
      const response = await fetch(url, {
        method: opts.method ?? 'GET',
        headers: { 'content-type': 'application/json', ...(opts.headers ?? {}) },
        ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
      });
      const text = await response.text();
      let payload = null;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
      return { status: response.status, payload, text };
    },
    [pathname, options],
  );
}

async function createGroup(body) {
  const created = await apiFetch('/api/practice/groups', { method: 'POST', body });
  assert(created.status === 201, `建组失败：${created.status} ${JSON.stringify(created.payload?.error)}`);
  return created.payload.data;
}

async function ensureNoActiveExam() {
  const active = await apiFetch('/api/exams/active');
  const exam = active.payload?.data?.exam;
  if (exam && !exam.submittedAt) {
    await apiFetch(`/api/exams/${exam.id}/submit`, { method: 'POST', body: { answers: {} } });
  }
}

const optionLocator = () => page.locator('[aria-label="选项"] button');

async function optionByKey(key) {
  const buttons = optionLocator();
  const count = await buttons.count();
  for (let index = 0; index < count; index += 1) {
    const button = buttons.nth(index);
    const label = ((await button.locator('span').first().textContent()) ?? '').trim();
    if (label === key) return button;
  }
  throw new Error(`找不到选项 ${key}（共 ${count} 个）`);
}

const computedColor = (locator) => locator.evaluate((element) => getComputedStyle(element).color);
const classOf = (locator) => locator.evaluate((element) => element.className);

// ---------- 登录（顺带验证登录表单可用） ----------
await goto(`${BASE}/login`);
await page.fill('input[name="email"]', EMAIL);
await page.fill('input[name="password"]', PASSWORD);
await Promise.all([page.waitForURL(`${BASE}/`), page.click('button[type="submit"]')]);
record('E00 登录表单可用（登录后跳首页）', page.url().startsWith(`${BASE}/`) && !page.url().includes('/login'), page.url());

// ============================================================================
// E19 单选题：点选即判 + 绿/红 + 高亮正确项 + 解析区 + 锁定
// ============================================================================
let singleGroup = null;
await check('E19a 单选题点选即判：整行变色 + 对勾/叉图标 + 高亮正确项 + 解析区', async () => {
  const created = await createGroup({ subjectId: 'autocontrol', type: 'single', mode: 'special', limit: 5 });
  singleGroup = created;
  const question = created.questions[0];
  const answer = answerOf(question.id);
  assert(answer && answer.length === 1, '题库缺该题答案');
  const wrongKey = ['A', 'B', 'C', 'D'].find((key) => key !== answer[0]);

  await goto(`${BASE}/practice?group=${created.group.id}`);
  await page.waitForSelector('[aria-label="选项"]');
  assert((await page.locator('section[aria-label="解析"]').count()) === 0, '未判分前不应出现解析区');

  const wrongOption = await optionByKey(wrongKey);
  await wrongOption.click();
  await page.waitForSelector('section[aria-label="解析"]', { timeout: 3000 });

  // ① 我选的错项：整行红 + 叉图标（#DC2626）
  const wrongClass = await classOf(wrongOption);
  assert(wrongClass.includes('bg-wrong-soft'), `错选整行应变红，实际 class=${wrongClass}`);
  const wrongIcon = wrongOption.locator('[aria-label="你的选择错误"]');
  assert((await wrongIcon.count()) === 1, '错项应出现叉图标');
  assert((await computedColor(wrongIcon)) === 'rgb(220, 38, 38)', `错项图标应为 #DC2626，实际 ${await computedColor(wrongIcon)}`);

  // ② 正确项必须被同时高亮（绿 #16A34A）
  const correctOption = await optionByKey(answer[0]);
  const correctClass = await classOf(correctOption);
  assert(correctClass.includes('bg-correct-soft'), `正确项应高亮为绿底，实际 class=${correctClass}`);
  const correctIcon = correctOption.locator('[aria-label="正确答案"]');
  assert((await correctIcon.count()) === 1, '正确项应出现对勾图标');
  assert((await computedColor(correctIcon)) === 'rgb(22, 163, 74)', `对勾应为 #16A34A，实际 ${await computedColor(correctIcon)}`);

  // ③ 本组第一题已有种子解析，判分后同时显示正文和来源标注。
  const explanation = page.locator('section[aria-label="解析"]');
  const text = ((await explanation.textContent()) ?? '').replace(/\s+/g, ' ');
  assert(text.includes(seeds[question.id]), '解析区应显示本题的种子解析');
  assert(text.includes('AI 生成解析，仅供参考'), '种子解析应有 AI 标注');
});

await check('E19b 判分后本题锁定：点其他选项无反应（不可改答案/不重复提交）', async () => {
  const question = singleGroup.questions[0];
  const answer = answerOf(question.id);
  const wrongKey = ['A', 'B', 'C', 'D'].find((key) => key !== answer[0]);

  const explanationBefore = ((await page.locator('section[aria-label="解析"]').textContent()) ?? '').trim();
  const buttons = optionLocator();
  const total = await buttons.count();
  for (let index = 0; index < total; index += 1) {
    const disabled = await buttons.nth(index).isDisabled();
    assert(disabled, `判分后第 ${index + 1} 个选项应被禁用`);
  }

  // 强行点另一个选项：DOM 状态必须不变
  const other = await optionByKey(answer[0] === 'A' ? 'B' : 'A');
  await other.click({ force: true }).catch(() => undefined);
  await page.waitForTimeout(200);
  const explanationAfter = ((await page.locator('section[aria-label="解析"]').textContent()) ?? '').trim();
  assert(explanationBefore === explanationAfter, '再次点选项后解析/判分结果不应变化');

  const wrongOption = await optionByKey(wrongKey);
  const stillWrong = await classOf(wrongOption);
  assert(stillWrong.includes('bg-wrong-soft'), '再点其他选项不应把已判定的错项变回未选');
});

// ============================================================================
// E20 多选题：不即时判分 → 出现「提交」→ 点了才判
// ============================================================================
await check('E20 多选：点选不判分，出现「提交」按钮，提交后才判分', async () => {
  const created = await createGroup({ subjectId: 'autocontrol', type: 'multiple', mode: 'special', limit: 5 });
  const question = created.questions[0];
  const answer = answerOf(question.id);
  await goto(`${BASE}/practice?group=${created.group.id}`);
  await page.waitForSelector('[aria-label="选项"]');

  // 点两个选项（不判分）
  await (await optionByKey('A')).click();
  await page.waitForTimeout(150);
  assert((await page.locator('section[aria-label="解析"]').count()) === 0, '多选点选不应立即判分');
  await (await optionByKey('B')).click();
  await page.waitForTimeout(150);
  assert((await page.locator('section[aria-label="解析"]').count()) === 0, '多选选第二个也不应判分');

  const buttons = optionLocator();
  for (let index = 0; index < (await buttons.count()); index += 1) {
    assert((await buttons.nth(index).isDisabled()) === false, '判分前选项应可自由改选');
  }
  const submit = page.getByRole('button', { name: '提交' });
  assert((await submit.count()) === 1, '多选应出现「提交」按钮');
  assert(await submit.isEnabled(), '已选答案后「提交」应可点');

  await submit.click();
  await page.waitForSelector('section[aria-label="解析"]', { timeout: 3000 });

  // 提交后：正确项高亮，且锁死
  const correctOption = await optionByKey(answer[0]);
  assert((await classOf(correctOption)).includes('bg-correct-soft'), '提交后应高亮正确答案');
  const after = optionLocator();
  for (let index = 0; index < (await after.count()); index += 1) {
    assert(await after.nth(index).isDisabled(), '提交后选项应锁定');
  }
});

// ============================================================================
// E21 答题卡抽屉：跳题 / 点遮罩关闭 / 打开时背景不滚动
// ============================================================================
await check('E21 答题卡抽屉：跳题生效、遮罩可关、打开时背景不滚动', async () => {
  const created = await createGroup({ subjectId: 'autocontrol', type: 'single', mode: 'special', limit: 8 });
  await goto(`${BASE}/practice?group=${created.group.id}`);
  await page.waitForSelector('[aria-label="选项"]');

  const openButton = page.getByRole('button', { name: '答题卡' }).first();
  await openButton.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 3000 });

  const overflow = await page.evaluate(() => document.body.style.overflow);
  assert(overflow === 'hidden', `抽屉打开时背景应禁止滚动（body.overflow=hidden），实际 "${overflow}"`);

  // 点第 3 题 → 跳题并关闭抽屉
  await dialog.getByRole('button', { name: /^第 3 题/ }).click();
  await page.waitForTimeout(350);
  const header = ((await page.locator('p').first().textContent()) ?? '').replace(/\s+/g, ' ');
  assert(/第\s*3\s*\/\s*8\s*题/.test(header) || /3\s*\/\s*8/.test(await page.textContent('body')), '点题号应跳到第 3 题');
  assert((await page.getByRole('dialog').count()) === 0, '点题号后抽屉应关闭');

  // 再开一次 → 点遮罩关闭
  await page.getByRole('button', { name: '答题卡' }).first().click();
  await page.getByRole('dialog').waitFor({ state: 'visible', timeout: 3000 });
  await page.mouse.click(195, 40); // 顶部空白＝遮罩区
  await page.waitForTimeout(350);
  assert((await page.getByRole('dialog').count()) === 0, '点遮罩应关闭抽屉');
  const overflowAfter = await page.evaluate(() => document.body.style.overflow);
  assert(overflowAfter !== 'hidden', '关闭抽屉后应恢复页面滚动');
});

// ============================================================================
// E22 断点续练：练 3 题 → 首页「继续上次练习」→ 回到原组第 4 题
// ============================================================================
await check('E22 断点续练：练 3 题后首页出现「继续上次练习」，点进去回到原组第 4 题', async () => {
  const created = await createGroup({ subjectId: 'english4', type: 'reading_choice', mode: 'special', limit: 5 });
  await goto(`${BASE}/practice?group=${created.group.id}`);
  await page.waitForSelector('[aria-label="选项"]');

  for (let index = 0; index < 3; index += 1) {
    await (await optionByKey('A')).click();
    await page.waitForSelector('section[aria-label="解析"]', { timeout: 3000 });
    await page.getByRole('button', { name: '下一题' }).click();
    await page.waitForTimeout(250);
  }

  await goto(`${BASE}/`);
  const resume = page.getByRole('link', { name: /继续上次练习.*第/ });
  assert((await resume.count()) === 1, '答了 3 题后首页应出现「继续上次练习」');
  const resumeText = ((await resume.first().textContent()) ?? '').replace(/\s+/g, ' ');
  assert(/第\s*4\s*\/\s*5\s*题/.test(resumeText), `细条应显示当前位置（第 4/5 题），实际：${resumeText}`);

  const cardResume = page.locator('article').filter({ hasText: '大学英语' }).getByRole('link', { name: '继续上次练习' });
  assert((await cardResume.getAttribute('href')) === (await resume.getAttribute('href')), '英语科目卡应续答同一个组');
  await Promise.all([page.waitForURL(/\/practice\?group=/), cardResume.click()]);
  assert(page.url().includes(`group=${created.group.id}`), `应回到原组 ${created.group.id}，实际 ${page.url()}`);
  await page.waitForSelector('[aria-label="选项"]');
  const body = await page.textContent('body');
  assert(/第\s*3\s*\/\s*5\s*篇|第\s*4\s*\/\s*5/.test(body), '应定位到原组第 4 题（未提交进度不丢）');
});

// ============================================================================
// E22b 未作答点「下一题」＝跳过：不得写 attempts
// ============================================================================
await check('E22b 未作答点「下一题」跳过：进度前进但不写 attempts（不计入统计）', async () => {
  const before = await apiFetch('/api/stats');
  const attemptsBefore = before.payload.data.totals.attempted;

  const created = await createGroup({ subjectId: 'autocontrol', type: 'single', mode: 'special', limit: 5 });
  await goto(`${BASE}/practice?group=${created.group.id}`);
  await page.waitForSelector('[aria-label="选项"]');

  await page.getByRole('button', { name: '下一题' }).click();
  await page.waitForTimeout(400);
  const body = await page.textContent('body');
  assert(/第\s*2\s*\/\s*5\s*题/.test(body), '跳过一题后应前进到第 2 题');
  assert((await page.getByRole('progressbar').getAttribute('aria-valuenow')) === '0', '跳过一题后已答进度应为 0%');
  assert((await page.locator('section[aria-label="解析"]').count()) === 0, '跳过不应产生判分反馈');

  const after = await apiFetch('/api/stats');
  assert(
    after.payload.data.totals.attempted === attemptsBefore,
    `跳过不得写 attempts（${attemptsBefore} → ${after.payload.data.totals.attempted}）`,
  );
});

// ============================================================================
// E23 考试中：本地草稿 + 倒计时 + 交卷二次确认写明未答数
// ============================================================================
await check('E23 考试中：刷新后答案仍在、倒计时在走、交卷确认写明未答题数', async () => {
  await ensureNoActiveExam();
  const created = await apiFetch('/api/exams', { method: 'POST', body: { subjectId: 'autocontrol' } });
  assert(created.status === 201, `组卷失败：${created.status}`);
  const examId = created.payload.data.exam.id;
  const firstQuestion = created.payload.data.questions[0];

  await goto(`${BASE}/exam`);
  await page.waitForSelector('[aria-label="选项"]', { timeout: 5000 });

  const timer = page.locator('[role="timer"]');
  assert((await timer.count()) === 1, '考试中应有倒计时');
  const timerBefore = (await timer.textContent())?.trim();
  assert(/^\d{2}:\d{2}$/.test(timerBefore ?? ''), `倒计时应为 mm:ss，实际 ${timerBefore}`);

  // 选一个答案 → 本地草稿（首题可能是判断题，故按「第一个选项」点）
  const firstOption = optionLocator().first();
  await firstOption.click();
  await page.waitForTimeout(250);
  const draft = await page.evaluate(
    (id) => window.localStorage.getItem(`lt:exam:answers:${id}`),
    examId,
  );
  assert(draft && draft.includes(firstQuestion.id), `选答案后应写本地草稿，实际 ${draft}`);

  // 刷新 → 答案仍在
  page.once('dialog', dialog => dialog.accept());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[aria-label="选项"]', { timeout: 5000 });
  const restored = await optionLocator().first().evaluate((element) => element.getAttribute('aria-pressed'));
  assert(restored === 'true', `刷新后答案应回填（aria-pressed=true），实际 ${restored}`);

  // 倒计时在走
  const timerMid = (await page.locator('[role="timer"]').textContent())?.trim();
  await page.waitForTimeout(2200);
  const timerAfter = (await page.locator('[role="timer"]').textContent())?.trim();
  assert(timerMid !== timerAfter, `倒计时应在走（${timerMid} → ${timerAfter}）`);

  // 交卷二次确认：写明未答题数（50 题，已答 1 题 → 还有 49 题未答）
  await page.getByRole('button', { name: '交卷' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 3000 });
  const dialogText = ((await dialog.textContent()) ?? '').replace(/\s+/g, ' ');
  assert(/还有\s*49\s*题未答/.test(dialogText), `交卷确认必须写明未答题数（期望 49），实际：${dialogText}`);
  assert(/已答\s*1\s*\/\s*50/.test(dialogText), `交卷确认应显示已答数，实际：${dialogText}`);

  // 真交卷，跳结果页
  await Promise.all([
    page.waitForURL(/\/result\?exam=/, { timeout: 15000 }),
    dialog.getByRole('button', { name: '确认交卷' }).click(),
  ]);
  assert(page.url().includes(`exam=${examId}`), `交卷后应跳结果页，实际 ${page.url()}`);
});

// ============================================================================
// 科目卡根据该科进度直接续答或打开专项抽屉。
async function checkSubjectCardAction() {
  const cards = page.locator('section[aria-label="科目"] article');
  assert((await cards.count()) === 2, '首页应展示两张科目卡');
  for (const card of await cards.all()) {
    assert((await card.locator('button[data-open-sheet]').count()) === 1, '每科均可选择专项');
  }
  const action = cards.first().locator('button, a').first();
  const href = await action.getAttribute('href');
  if (href) {
    assert(/^\/practice\?group=.+/.test(href), '续练链接应包含原组 ID');
    await Promise.all([page.waitForURL(new URL(href, BASE).href), action.click()]);
    await page.waitForSelector('[aria-label="选项"]');
  } else {
    assert((await action.textContent()).trim() === '开始练习', '无未完成组时应显示开始练习');
    await action.click();
    await page.getByRole('dialog', { name: /选择练什么/ }).waitFor({ state: 'visible' });
  }
}

// E24 首页与 /api/stats 的关系（SSR 渲染，浏览器端不请求该接口）
// ============================================================================
await check('E24 阻断 /api/stats 不影响首页（今日进度走 SSR，科目卡仍可开刷）', async () => {
  const statsCalls = [];
  await context.route('**/api/stats**', async (route) => {
    statsCalls.push(route.request().url());
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ data: null, error: { code: 'INTERNAL', message: '统计暂时不可用' } }),
    });
  });

  await goto(`${BASE}/`);
  const bodyText = (await page.textContent('body')) ?? '';
  assert(!/统计暂时不可用/.test(bodyText), '正常路径不应出现降级文案');
  await checkSubjectCardAction();
  assert(statsCalls.length === 0, `首页不应在浏览器端请求 /api/stats（实际 ${statsCalls.length} 次）`);
  await context.unroute('**/api/stats**');
});

// ============================================================================
// E25 统计查询真失败时降级：数字「—」+ 提示 + 科目卡照常可用（PRD 5.2）
//     手法：把隔离库的 wrong_book 临时改名 → 只有 today() 的 wrongPending 查询会抛错
//          （subjects / resume 走别的表，因此能验证「局部降级」而不是整页 500）
// ============================================================================
await check('E25 统计查询失败降级：数字「—」+ 提示文案 + 科目卡可用 + 不整页 500', async () => {
  const requireProject = createRequire(path.resolve('package.json'));
  const Database = requireProject('better-sqlite3');
  const dbFile = process.env.LT_DB ?? 'data/qa.db';
  const db = new Database(dbFile);
  db.pragma('busy_timeout = 5000');

  let renamed = false;
  try {
    db.exec('ALTER TABLE wrong_book RENAME TO wrong_book_qa_degraded');
    renamed = true;

    const response = await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await hideDevToolbar();
    assert(response && response.status() === 200, `统计失败时首页仍应返回 200，实际 ${response?.status()}`);
    await page.waitForTimeout(600);

    const bodyText = ((await page.textContent('body')) ?? '').replace(/\s+/g, ' ');
    assert(/统计暂时不可用/.test(bodyText), `应出现降级提示文案，实际：${bodyText.slice(0, 200)}`);
    const dashes = (bodyText.match(/—/g) ?? []).length;
    assert(dashes >= 3, `今日进度三个数字都应显示「—」，实际出现 ${dashes} 个`);

    // 科目卡照常渲染且可点（局部降级，不是整页白屏）
    await checkSubjectCardAction();
  } finally {
    if (renamed) db.exec('ALTER TABLE wrong_book_qa_degraded RENAME TO wrong_book');
    db.close();
  }

  // 恢复后首页应回到正常数字
  await goto(`${BASE}/`);
  const afterText = (await page.textContent('body')) ?? '';
  assert(!/统计暂时不可用/.test(afterText), '恢复后不应再显示降级文案');
});

// ---------- 收尾 ----------
await browser.close();
const failed = results.filter((item) => !item.ok);
console.log('\n================ QA E2E 汇总 ================');
console.log(`用例 ${results.length} | 通过 ${results.length - failed.length} | 失败 ${failed.length} | 观察项 ${findings.length}`);
for (const item of failed) console.log(`FAIL ${item.name}\n     ${item.detail}`);
for (const item of findings) console.log(`WARN ${item.name}\n     ${item.detail}`);
process.exit(failed.length > 0 ? 1 : 0);
