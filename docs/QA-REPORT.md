# 练题阁 V1 · QA 独立测试报告

| 项 | 内容 |
|---|---|
| 报告人 | 严过关（QA 工程师） |
| 被测提交 | master `595fe7d`（dev server `http://127.0.0.1:4321`） |
| 测试时间 | 2026-11-30 |
| 环境 | Node 22.22.2 / pnpm 11.10.0 / Windows Git Bash / Chrome（playwright-core 1.65） |
| 结论 | **不通过（IS_PASS: NO）** |
| 智能路由 | **Engineer**（1 个源码 Bug 需修，2 个规格偏差待确认） |

---

## 0. 一句话结论

判分、错题状态机、组卷算分、鉴权/限流/改密、对账、答案不泄露、前端核心交互（判分反馈/锁定/多选提交/答题卡抽屉/断点续练/考试草稿/倒计时/交卷确认）**实测全部符合 PRD**；
但发现 **1 个会污染核心数据的功能 Bug**：**考试交卷时把「未作答」的题也写进了错题本**（一次空白交卷 = 40~50 条垃圾错题），而「错题本待复习数字」正是本产品的唯一衡量点（PRD 2.4）。必须修。

---

## 1. 测试方法与隔离策略（保证不动用户数据）

| 事项 | 做法 |
|---|---|
| 备份 | 用 `VACUUM INTO`（SQLite 一致性快照，比 `cp` 安全，WAL 下 `cp` 可能拷到不一致状态）把真实库快照成 `data/qa.db`，脚本落在 `tests/qa-reset-db.mjs` |
| 隔离库 | 从备份重建 `data/qa.db`，独立端口起第二个 dev server：`DB_PATH=data/qa.db PORT=4399 pnpm dev` |
| 用户库 | 全程只读（仅 `VACUUM INTO` 读过一次）。测后复核：users 1 / questions 423 / attempts 410 / wrong_book 224 / groups 16 / exams 8 / sessions 26 —— **与测试前完全一致** |
| 会改状态的用例 | 统一用独立 IP（`x-forwarded-for`）跑限流、改密码后复原、`login_attempts` 清理；密码测完全部还原为 `liantiange2026`（已用原密码登录验证成功） |
| 期望值来源 | PRD §4/§8/附录 A/B、ARCHITECTURE §4/§6/§11.4、题库真源 `data/banks/*.json`、`data/source/*.docx` 原文。**不复用开发自写用例的断言** |

### 运行方式

```bash
# 纯函数 + 数据完整性（无需服务，安全，已并入 pnpm test）
pnpm test:qa

# 接口回归（跑在隔离库上；不设 LT_ALLOW_MUTATION 时只跑只读用例）
node tests/qa-reset-db.mjs                 # 从真实库快照出隔离库 data/qa.db
DB_PATH=data/qa.db PORT=4399 pnpm dev &    # 独立端口
LT_BASE=http://127.0.0.1:4399 LT_DB=data/qa.db LT_ALLOW_MUTATION=1 pnpm test:qa:api

# 前端真浏览器实测
LT_BASE=http://127.0.0.1:4399 pnpm test:qa:e2e
```

新增的测试文件（全部由我独立编写）：

| 文件 | 类型 | 用例数 | 说明 |
|---|---|---|---|
| `tests/qa-grading.test.mjs` | 纯函数单测 | 9 | 判分真值表 + 反例（多选顺序/少选/错选、空答案、T/F 归一） |
| `tests/qa-data.test.mjs` | 数据完整性 | 10 | 题库 JSON 不变量、待补充 140 构成、卷面分值算式 |
| `tests/qa-api.test.mjs` | 接口集成 | 28 | 鉴权/判分/错题机/考试/对账/泄答案/限流/改密（写库用例需显式开启） |
| `tests/qa-e2e.mjs` | 浏览器 E2E | 9 | 判分反馈、锁定、多选提交、抽屉、断点续练、考试草稿/倒计时/交卷确认、错误态 |
| `tests/qa-reset-db.mjs` | 工具 | — | 从真实库 `VACUUM INTO` 快照出隔离库 `data/qa.db`（避免污染用户库） |

`package.json` 新增：`test:qa` / `test:qa:api` / `test:qa:e2e`；`test` 追加了两个「安全可重复跑」的 QA 文件（`pnpm test` 现为 36 个用例，全绿）。

---

## 2. 汇总：模块 × 用例数 × 结果

| # | 模块 | 用例数 | 通过 | 失败 | 备注 |
|---|---|---|---|---|---|
| 1 | 判分（纯函数 9 + 接口层 3） | 12 | 12 | 0 | 六种题型全覆盖，含多选顺序无关/少选/错选/空答 |
| 2 | 错题本状态机 + 收藏 | 6 | 6 | 0 | 连对 2 次销号、中途答错清零、已掌握再错回归 |
| 3 | 模拟考试（组卷/算分/409/幂等/超时/未作答） | 8 | 7 | **1** | 唯一失败项：未作答题进错题本 |
| 4 | 鉴权 / 会话 / 限流 / 改密码 | 7 | 7 | 0 | 含 23 个端点 401 全量扫描、伪造/过期 token |
| 5 | 数据完整性 & 泄答案红线 | 13 | 13 | 0 | 对账 6 行、423 题、待补充 140、响应体不含 answer |
| 6 | 通用错误码（400/404/409） | 1 | 1 | 0 |  |
| 7 | 前端功能（真浏览器） | 9 | 9 | 0 | 另有 1 个规格偏差记为观察项 |
| **合计** | | **56** | **55** | **1** | 另有 3 个观察项（P2/P3） |

既有开发自写用例（17 个）在隔离库上复跑：**36/36 全绿**（`LT_BASE=http://127.0.0.1:4399 pnpm test`）。

---

## 3. 失败项详情（需工程师修）

### ❌ BUG-1【P1·数据污染】考试交卷把「未作答」的题写进错题本

- **用例**：`tests/qa-api.test.mjs` → `QA-12 未作答的题不得计入错题本（只有答错的才进）`（文件 `tests/qa-api.test.mjs:697`）
- **责任归属**：**源码 Bug（Engineer）**
- **违反规格**：PRD §8.2「答错入 `wrong_book`」、PRD 附录 B「错题收集：答错自动 upsert」、ARCHITECTURE §6.2「`POST /api/exams/:id/submit` 事务内**只做「答错 upsert」**」
- **源码定位**：`src/server/routes/exams.ts:95-112`

```ts
for (const questionId of questionIds) {
  const question = questionsDb.getWithAnswer(questionId);
  const userAnswer = normalizeAnswer(answers[questionId], question.type);
  const isCorrect = grade(question, userAnswer);      // 空答案 → false（判分本身正确）
  attemptsDb.insert({ ... });                          // 写 attempts 合理
  if (!isCorrect) {
    wrongBookDb.upsertWrong(userId, questionId, at);   // ← 问题在这：未作答也被当成「答错」
  }
  ...
}
```

**复现步骤（干净库，3 步）**

```bash
# 1. 隔离库 + 独立端口
node tests/qa-reset-db.mjs && DB_PATH=data/qa.db PORT=4399 pnpm dev
# 2. 登录
curl -c c.txt -H 'content-type: application/json' \
  -d '{"email":"admin@liantiange.local","password":"liantiange2026"}' \
  http://127.0.0.1:4399/api/auth/login
# 3. 组一套英语卷（40 题），一题不答直接交卷
EXAM=$(curl -s -b c.txt -H 'content-type: application/json' -d '{"subjectId":"english4"}' \
  http://127.0.0.1:4399/api/exams | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).data.exam.id))")
curl -s -b c.txt -H 'content-type: application/json' -d '{"answers":{}}' \
  http://127.0.0.1:4399/api/exams/$EXAM/submit
# 4. 看错题本待复习数
curl -s -b c.txt 'http://127.0.0.1:4399/api/wrong?status=pending&limit=1' | head -c 120
```

**实际 vs 期望**

| 观测点 | 期望（PRD/ARCH） | 实际 |
|---|---|---|
| 待复习数变化（英语 40 题全空交卷） | +0 | **+40**（实测 225 → 265；裸库为 224 → 264） |
| 39 道未作答题的 `wrong_book` 行 | 不存在 | **39 行被写入，`wrong_count` 各 +1** |
| 那 1 道答错的题 | 入本、`wrong_count` +1 | 入本、+1（正确） |

失败用例的原始日志（干净库，抽取 39 个被污染题号）：

```
not ok 22 - QA-12 未作答的题不得计入错题本（只有答错的才进）
  error: |-
    交卷把 39 道「未作答」的题写进了 wrong_book（PRD 8.2 只允许「答错」入本）：
    en-cloze-03-q02, en-cloze-03-q03, en-cloze-03-q04, en-cloze-03-q05, en-cloze-03-q06,
    en-cloze-03-q07, en-cloze-03-q08, en-cloze-03-q09, en-cloze-03-q10,
    en-rjudge-06-q01 … en-rchoice-05-q05
```

**为什么这是真问题、不是「口径问题」**

1. 同一份代码在**结果页聚合**里已经把「未作答」和「答错」区分开了：`src/server/routes/exams.ts:289` 里 `attempt && attempt.userAnswer.length > 0 ? attempt : null`，`src/server/lib/result.ts:64` 的 `collectWrongItems` 只收 `attempt !== null && !isCorrect` 的题。也就是说：**结果页的错题列表不含未作答题，但错题本却把它们收进去了**——两处口径自相矛盾。
2. `grade()` 的注释本身写明「空数组 → 未作答 → false」，判分语义是对的；错的是**把「未作答」当「答错」去做错题机副作用**。
3. 业务影响：用户偷懒交白卷（或考试超时自动交卷、只做了一半），错题本会一次性灌入 20~50 条「假错题」，此后「错题重练」抽到的都是没做过的题，`待复习 N 题` 这个唯一衡量指标失真。

**建议修法（一行）**

```ts
// src/server/routes/exams.ts
if (!isCorrect && userAnswer.length > 0) {
  wrongBookDb.upsertWrong(userId, questionId, at);
}
```

修完用 `LT_ALLOW_MUTATION=1 pnpm test:qa:api` 复跑，`QA-12` 应变绿且其余 27 条不受影响。

---

## 4. 观察项 / 规格偏差（未拦发布，但建议产品与工程对齐）

### OBS-1【P2·规格偏差】首页「统计失败」错误态未实现（PRD 5.2）

- **用例**：`tests/qa-e2e.mjs` → `E24`（结论 WARN，不计失败）
- **实测**：用 Playwright 拦截 `**/api/stats**` 返回 500 后打开首页——浏览器端**根本没有发起** `/api/stats` 请求（拦截计数 0）。因为首页今日进度是 SSR 直接查库渲染的（`src/pages/index.astro:22` `today(user.userId, -480)` → 传给 `HomeDashboard` 的 props）。
- **结果**：页面既不显示「—」也没有「统计暂时不可用，重试」，而是照常显示真实数字；科目卡仍可点开专项抽屉（**不阻塞开刷这一条通过**）。
- **影响**：正常路径更省一个请求（其实是好事），但 PRD 5.2 明确写了「统计接口失败：数字区显示「—」+ 一行「统计暂时不可用，重试」，科目卡仍可点（不阻塞开刷）」。当前实现里，若数据库读失败，`index.astro` 会整页 500，**科目卡也没了**——降级能力比 PRD 要求弱。
- **责任**：Engineer（或 Alice 把 PRD 5.2 改成「SSR 渲染，无独立错误态」并接受整页失败）。**不影响刷题主链路**。

### OBS-2【P2】练习接口收到空答案（`answer: []`）也会写错题本（与 BUG-1 同源）

- `src/server/routes/attempts.ts:62` `if (!correct) wrongBookDb.upsertWrong(...)`：`correct=false` 包含了「根本没作答」。
- 实测：`POST /api/attempts {questionId, answer: []}` → 200、`correct=false`、`wrong_count +1`。
- 前端「下一题」跳过**不会**调这个接口（`E22b` 实测跳过不写 attempts），所以目前只是 API 层的边界不一致；但 ARCHITECTURE §6.1 写的是「空数组 = 未作答（跳过语义）」，建议与 BUG-1 一并加 `userAnswer.length > 0` 判断。

### OBS-3【P3】交卷结果里 `wrongCount` 与 `wrongItems` 口径不一致

- `POST /api/exams/:id/submit` 返回 `wrongCount = 题数 - 答对`（把未作答也算错）；而结果页 `wrongItems` 不含未作答。
- 实测：40 题交白卷时 `wrongCount=40 / unanswered=40 / wrongItems=0`。结果页会出现「错 40 题」但错题列表为空（另有「未答 40」）。
- 建议：`wrongCount` 改为「答错」口径，或页面显式写成「错 1 题 · 未答 39 题」。

### OBS-4【P3】填空/选择接口对「字符串形式答案」的处理不对称

- 单值题型会把 `"答案C"` 里的 `C` 抽出来（宽松），多选题型收到 `"CD"` 只取 `C`（判错）。
- 契约要求 `string[]`，前端也一直传数组，因此**不是线上问题**；但如果以后有第三方/脚本调用，会踩坑。建议多选也支持逗号分隔字符串，或明确在契约里拒绝字符串。

---

## 5. 逐条规则验证结果（对应任务清单 1–24）

| 规则 | 结论 | 证据/用例 |
|---|---|---|
| 1 单选/判断/完型/阅读判断/阅读选择：完全一致才对 | ✅ | `qa-grading` QA-1/1b/4、`qa-api` QA-4c（真实接口） |
| 2 多选：C,D 提交 D,C 判对；提交 C 判错；多选/错选判错 | ✅ | `QA-2`（纯函数 4 种排列 + 每种缺项）、`QA-2d`（接口层） |
| 3 空答案 `[]` 必须判错 | ✅ | `QA-3`（含「答案本身为空数组」的反例）、`QA-3b`（落库 `user_answer=[]`、`is_correct=0`） |
| 4 判断题 T/F 映射，不出现「对/错」混入 | ✅ | `QA-4`（9 种「对」写法 → T，10 种「错」写法 → F）、`QA-4c`（接口返回 `answer` 只有 T/F）、`qa-data`（423 题判断题答案域 ⊆ {T,F}） |
| 5 答错：`wrong_count+1`、`consecutive_correct=0`、进待复习 | ✅ | `QA-5`（对库直查 + 接口返回双校验） |
| 6 连对 2 次写 `mastered_at` 并移出待复习 | ✅ | `QA-6`（连对 1 → 不销号；连对 2 → `mastered_at` 落库、待复习 -1） |
| 6b 中途答错必须清零（1 → 0，不是保持 1） | ✅ | `QA-6b`（1 → 答错 → 0 → 1 → 2 才销号） |
| 7 已掌握再答错回到待复习 | ✅ | `QA-7`（`mastered_at` 清空、连对归零、待复习 +1）；另 `QA-7b` 覆盖手动标记后的回归 |
| 8 组卷题数与总分（英语 40/100、自控 50/100） | ✅ | `QA-8a/8b/8c`（算式）+ `QA-8d/8e`（真实卷面段配比 + 篇章数 1/2/4）+ `QA-8f`（全对 100 分；只对 10 道多选 = 40 分） |
| 9 已有未交卷考试再组卷 → 409 + `details.examId` | ✅ | `QA-9`（含续考接口可用、`remainingSec>0`） |
| 10 交卷幂等，不重复写 attempts | ✅ | `QA-10`（二次交卷分数/正确数一致；stats.attempted 不变） |
| 11 超时：`/active` 自动交卷、`/submit` 409 `EXAM_EXPIRED` + `resultUrl` | ✅ | `QA-11a`（409 + details + `auto_submitted=1`）、`QA-11b`（`submitted_at == expires_at`、按草稿判分 4 题全对） |
| 12 未作答题不计入错题本 | ❌ | **`QA-12` 失败 → BUG-1** |
| 13 所有 `/api/*` 无 cookie 401；伪造/过期 token 401 | ✅ | `QA-13a`（23 个端点全量扫描）、`QA-13b/c/d`（构造过期 session 行） |
| 14 失败 5 次锁 15 分钟，第 6 次 429；文案不区分邮箱/密码 | ✅ | `QA-14a`（两种失败同一文案）、`QA-14b`（前 5 次 401 → 第 6 次 429、锁定期内正确密码也 429） |
| 15 改密码：旧 session 失效、新密码可登录、旧密码不可登录 | ✅ | `QA-15`（双 session：其他失效、当前保留、新旧密码互换；**已复原密码**） |
| 16 `/api/banks` 6 行全 ok、合计 423、待补充 140=75+60+5 | ✅ | `QA-16h`（逐行 expected==imported）+ `QA-16*/16a-16g`（数据源不变量） |
| 17 从 docx 原文独立抽查 10 题（每题型 ≥1） | ✅ | 见 §6，10/10 全部一致 |
| 18 取题/组卷响应体不含 `answer`/`explanation` | ✅ | `QA-18`（8 种查询 + 别名 `correctAnswer` 等）、`QA-18b`（组卷 + 续考响应） |
| 19 单选点选即判 + 绿/红 + 高亮正确项 + 解析区 + 锁定 | ✅ | `E19a`（实测 `#16A34A`/`#DC2626` 与「暂无解析 · 来源：」）、`E19b`（判分后全部 `disabled`，再点不变） |
| 20 多选：点选不判分 → 出现「提交」→ 提交才判 | ✅ | `E20` |
| 21 答题卡抽屉：跳题/遮罩关闭/背景不滚动 | ✅ | `E21`（`body.overflow=hidden`；点第 3 题跳题并关闭；点遮罩关闭后恢复滚动） |
| 22 断点续练 | ✅ | `E22`（练 3 题 → 首页细条「第 4/5 题」→ 点进回到原组原位置） |
| 23 考试中：草稿刷新仍在、倒计时在走、交卷确认写明未答数 | ✅ | `E23`（`lt:exam:answers:<id>` 草稿、`aria-pressed` 回填、`00:00` 递减、确认框「还有 49 题未答 / 已答 1/50」） |
| 24 错误态：阻断 `/api/stats` → 「—」+ 重试，科目卡仍可点 | ⚠️ | 科目卡可点 ✅；「—+重试」未实现 → **OBS-1** |

额外补充（不在任务清单但同属 P0）：`E22b` 跳过不写 attempts ✅、`QA-FAV` 收藏增删查 ✅、`QA-11.4` 400/404/409 错误码 ✅。

---

## 6. 独立抽查：题库 JSON/DB ↔ docx 原文（10 题，6 种题型全覆盖）

方法：`python tools/docx-dump.py data/source/<docx> <out.txt>` 导出原文纯文本，逐题人工比对**题干、选项文本、答案**。抽样固定可复现（`judge[0],judge[138] / single[0],single[99] / multiple[0],multiple[43] / cloze[0],cloze[69] / reading_judge[0] / reading_choice[34]`）。

| # | 题型 | 题号 | docx 原文位置 | 原文（节选） | 原文答案 | 题库答案 | 结论 |
|---|---|---|---|---|---|---|---|
| 1 | 判断 | `ac-judge-001` | autocontrol L7 | `1．反馈通常是指对系统稳定性、快速性和准确性提出的综合要求。` | 错 | `["F"]` | ✅ 一致 |
| 2 | 判断 | `ac-judge-139` | autocontrol L145 | `139．MATLAB控制分析的基本含义是输出与输入成比例关系且无动态滞后的典型环节。` | 错 | `["F"]` | ✅ 一致（并核对 L144 的 138 题=对，未串行） |
| 3 | 单选 | `ac-single-001` | autocontrol L148 | `1．“反馈”通常表示什么含义？ A．把系统输出或输出的函数送回输入端并参与控制的过程 … D．对系统动态响应起主要影响作用的闭环极点` | A | `["A"]` | ✅ 题干+4 个选项+答案一致 |
| 4 | 单选 | `ac-single-100` | autocontrol L247 | `100．下列哪一项最能说明“MATLAB控制分析”的作用或含义？ … D．利用软件函数进行传递函数建模、响应分析和稳定性分析的方法` | D | `["D"]` | ✅ 一致 |
| 5 | 多选 | `ac-multiple-001` | autocontrol L250 | `1．关于前馈、反馈与复合控制，下列表述正确的有？ A…E` | C、D | `["C","D"]` | ✅ 5 个选项文本逐条一致 |
| 6 | 多选 | `ac-multiple-044` | autocontrol L293 | `44．关于零阶保持器，下列理解正确的有？ A…E` | C、D、E | `["C","D","E"]` | ✅ 一致 |
| 7 | 完型 | `en-cloze-01-q01` | english4 L182/L194 | 原文 `It was… I was very sceptical about meeting people ____1____ the Internet.`；选项 `1 A on B in C through` | `Key: ACBAC…` → 1=A | `["A"]` | ✅ 题干与 3 选项一致 |
| 8 | 完型 | `en-cloze-07-q10` | english4 L291/L301/L302 | 原文 `One of the ____10____ of the Caribbean community is in Brixton…`；选项 `10 A tents B cents C centres` | `Key: CBAAC BCABC` → 10=C | `["C"]` | ✅ 一致（**注意**：同页上方另一篇 2050 完型的 Key 是 `AACAC ABBCA`、第 10 题选项是 `A for B to C with`，抽查时已确认未错篇/错位） |
| 9 | 阅读判断 | `en-rjudge-01-q01` | english4 L314/L326 | `1 Everybody's parents have different nationalities.` | `Key: FFTFF` → 1=F | `["F"]` | ✅ 一致 |
| 10 | 阅读选择 | `en-rchoice-07-q05` | english4 L594-L598 | `5. How serious is the road accident in Britain?` / `A Someone dies every 2 hours. B …2.5 hours. C …0.5 hours.` | B | `["B"]` | ✅ 一致（原文 `every two and a half hours` 亦印证 A/B/C 设计） |

**结论：10/10 一致，未发现任何题干/选项/答案与原文不符**（0 题不一致，满足「发现 1 题不一致即失败」的验收线）。
另核对：json 的 `explanation` 423 条全为 `null`（不与「禁止编造解析」红线冲突）；判断题答案域只有 `T/F`；所有选择题答案都落在选项域内。

---

## 7. 我自己修掉的「测试代码问题」（不算产品 Bug，透明记录）

| 现象 | 根因 | 处理 |
|---|---|---|
| E2E 前两轮：`提交` / `确认交卷` 按钮点击 30s 超时 | **Astro dev toolbar** 浮在页面底部（`display:contents` 宿主），在 390×844 下正好压住底部操作条，`document.elementFromPoint` 命中的是 `<astro-dev-toolbar>` | 测试内屏蔽该悬浮层（`addStyleTag` + 路由 abort `**/dev-toolbar/**`）；**production 构建没有这个层**，不是产品 Bug |
| `QA-12` 首版断言依赖「历史上是否已在错题本」 | 用例不可重复（第一次跑脏数据后第二次就「变绿」） | 改成「前后快照对比 + 未作答题 `wrong_count` 不得变化」，与库状态无关，任何库上都能稳复现 |
| `assert.equal is not a function`（E2E 内） | 自定义 `assert(cond, msg)` 与 node:assert 混用 | 统一用自定义断言 |
| 首轮 `QA-15` 若中途失败可能把密码改坏 | 无复原保护 | `try/finally` 强制复原，并在 finally 里重新登录验证 |

顺带记录一个**开发体验**问题（非产品 Bug）：`pnpm dev` 在手机/窄屏实测时，Astro dev toolbar 会盖住底部主操作条（「提交」「交卷」「开始考试」）。如果用户习惯在手机上用 dev server 验收，建议 `astro.config.mjs` 加 `devToolbar: { enabled: false }`。

---

## 8. 覆盖不到 / 风险提示（未验证，不计入结论）

| 项 | 说明 |
|---|---|
| 真机 320px / iPhone SE | 只在 Playwright 390×844（移动仿真）与桌面默认视口跑了功能，**未做真机像素级走查**（S6：44px 触控目标、安全区、横屏 M6） |
| `prefers-reduced-motion` 降级 | 未逐条验证 14 个动效的降级实现（S9 / PRD 第 7 章） |
| 键盘可达性 / axe 扫描 | 未做（桌面 `A–E`、`Enter` 快捷键只在代码中确认存在） |
| 性能（LCP/JS 体积） | 未测（S7） |
| 清缓存 / 换设备一致性 | 未做双浏览器对数（S4 后半） |
| 考试首页「放弃并重新组卷」交互 | 未覆盖（PRD 8.2 中途退出分支） |
| 结果页 UI（分数/题型小结/错题列表） | 仅通过 API 校验数据，未做视觉走查 |

---

## 9. 路由判定

| 项 | 判定 |
|---|---|
| 路由 | **Engineer** |
| 阻塞项 | BUG-1（未作答题进错题本，`src/server/routes/exams.ts:110`）——1 行修复 + 复跑 `pnpm test:qa:api`（QA-12 转绿即可） |
| 建议同批修 | OBS-2（`src/server/routes/attempts.ts:62` 同源判断）、OBS-3（`wrongCount` 口径）、OBS-1（首页统计错误态，需产品确认口径） |
| 不需要我改动 | 判分/错题机/组卷/鉴权/限流/对账/前端交互均无需改动，我的 4 个测试文件可直接纳入回归 |

修完后建议跑：

```bash
pnpm test:qa                                                   # 19 个纯函数/数据用例
LT_BASE=http://127.0.0.1:4399 LT_DB=data/qa.db LT_ALLOW_MUTATION=1 pnpm test:qa:api   # 28 个接口用例
LT_BASE=http://127.0.0.1:4399 pnpm test:qa:e2e                  # 9 个浏览器用例
```

---

## 10. 附：本次运行的原始日志位置

| 内容 | 路径 |
|---|---|
| 接口回归完整输出（含失败用例堆栈） | `.tmp/qa-api-run.log` |
| E2E 完整输出 | `.tmp/qa-e2e-run.log` |
| 抽检 10 题的结构化快照 | `.tmp/qa-sample.json` |
| docx 原文导出（自控/英语） | `.tmp/qa-ac-dump.txt`、`.tmp/qa-en-dump.txt` |
| 失败截图 | `.tmp/qa-shots/` |
| 隔离测试库 | `data/qa.db`（可随时用 `node tests/qa-reset-db.mjs` 重建；已被 .gitignore 忽略） |

> 用户真实库 `data/liantiange.db` 全程未被写入（已在 §1 复核计数一致），密码仍为 `liantiange2026`。

---

## 11. 过程中发生的一件事（环境事故，需知会）

测试收尾时发现 **4321 上的 dev server 已不在监听**（`netstat` 无 4321 端口，`curl http://127.0.0.1:4321/api/health` 连接被拒）。我的后台任务只有 4399（`DB_PATH=data/qa.db`），从未对 4321 发起停止操作；最可能的原因是**同一项目目录下并行跑了第二个 `astro dev`**（共享 `.astro/` 与 `node_modules/.vite` 缓存，vite 会「Re-optimizing dependencies」并可能让先起的那个进程退出）。

**恢复方法**：在项目根目录重跑 `pnpm dev`（库无需任何修复，见下）。

**已复核：真实库与代码都没受损**

```
integrity_check = ok
users=1 / questions=423 / passages=21 / attempts=410 / wrong_book=224 /
practice_groups=16 / exams=8 / favorites=0 / sessions=26 / login_attempts=8 / import_logs=6
```

（与本次测试开始前的计数逐项一致；同一套源码我在 4399 上完整跑通了 56 个用例。）

**给后续 QA 的建议**：隔离测试**不要**在同一目录并行起第二个 `astro dev`；用 `git worktree` 拉一份副本（或复制 `src/` + 软链 `node_modules`）再起服务，或干脆「备份库 → 直接在 4321 上跑 → 用备份还原」。
