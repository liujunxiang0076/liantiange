# 练题阁 V1 · 系统架构设计与任务分解

| 项 | 内容 |
|---|---|
| 文档 | ARCHITECTURE v1.0 |
| 上游 | `docs/PRD.md`（PRD v1.0，最高权威）、开发文档 v1.0（表结构 / API 路径 / 鉴权语义）、`.tmp/bank-format-notes.md`（题库实测结构） |
| 代码根 | `E:\code\Project\liantiange` |
| 交付形态 | 单进程本地全栈：Astro 5 SSR + React 18 islands + Hono 4 + better-sqlite3 12 + SQLite 单文件 |
| 题量基线 | 423 = 自控 283（判断 139 / 单选 100 / 多选 44）+ 英语 140（完型 70 / 阅读判断 35 / 阅读选择 35） |
| 状态 | 待工程师按第 9 章任务列表实现 |

---

## 1. 架构总览

### 1.1 请求路径图

```
                     ┌──────────────────────────── 浏览器（手机优先 375px）────────────────────────────┐
                     │  ① 页面请求 GET /practice?group=g_xxx     ② 数据请求 GET /api/questions?...      │
                     └───────────────┬───────────────────────────────────────┬─────────────────────────┘
                                     │                                       │
                                     ▼                                       ▼
        ┌──────────────────────────────────────────────────────────────────────────────────────────┐
        │ Astro 5  (output: 'server', adapter: @astrojs/node standalone)                             │
        │                                                                                            │
        │  src/pages/*.astro                       src/pages/api/[...path].ts                       │
        │  ── SSR 渲染页面外壳（导航 / 骨架 / 静态表）   ── 把 Astro Request 原样交给 Hono:              │
        │  ── 管理页 / 静态区块直接读 db（零 JS）            export const ALL = ({request}) =>          │
        │  ── 需要交互区挂 island（client:*）                     app.fetch(request, env)              │
        └───────────────┬───────────────────────────────────────┬───────────────────────────────────┘
                        │ Astro 直连（仅 /admin/banks、布局）        │ Web 标准 Request / Response
                        │                                       ▼
                        │                ┌──────────────────────────────────────────────┐
                        │                │ Hono 4  src/server/app.ts                     │
                        │                │  errorHandler → requestId → cookie → auth     │
                        │                │  routes/auth questions practice attempts      │
                        │                │         wrong favorites exams stats banks     │
                        │                └───────────────────┬──────────────────────────┘
                        │                                    │ 同步调用（better-sqlite3 是 sync API）
                        ▼                                    ▼
        ┌──────────────────────────────────────────────────────────────────────────────────────────┐
        │ src/server/db/*.ts  —— 唯一数据访问层（prepare/run/all，全部参数化）                        │
        └───────────────────────────────────────┬──────────────────────────────────────────────────┘
                                                ▼
                             data/liantiange.db  (SQLite, WAL, gitignored)
                                                ▲
                                                │ 幂等 upsert
                       scripts/import-banks.mjs ─┘   ← data/banks/{autocontrol,english4}.json
                                                       ↑ scripts/parse-*.mjs
                                                       └ data/source/*.docx
```

**关键约束（工程红线）**

| # | 约束 | 落地方式 |
|---|---|---|
| A | 只有**一个进程** | `pnpm dev` = `astro dev`（node 适配器），`pnpm build && node ./dist/server/entry.mjs` = 生产。不起第二个服务、不用 express、不配 vite proxy |
| B | API 只有**一个入口** | 全部 `/api/*` 走 `src/pages/api/[...path].ts` → Hono。新增接口只改 `src/server/routes/*`，不新增 `src/pages/api/**` 文件 |
| C | 普通 SQL，D1 兼容 | 无 `PRAGMA` 依赖、无 `RETURNING`、无触发器；`journal_mode=WAL` 只在本地连接参数里设，不写进迁移 SQL |
| D | 答案不下发 | 取题 DTO 由 `db/questions.ts` 显式列白名单构造，**禁止 `SELECT *`**；`answer`/`explanation` 只出现在 `POST /api/attempts` 与结果类接口 |
| E | 移动端基准 | `100dvh`、`env(safe-area-inset-*)`、底部固定条、触控 ≥44px、断点单一 `768px` |
| F | 一条命令起全栈 | 首次 `pnpm setup`（install → migrate → create-user → import-banks），之后 `pnpm dev` |

### 1.2 Island 边界表（对齐开发文档 2.4）

| 页面 | 路由 | 静态（Astro，零 JS） | Island 与注水方式 |
|---|---|---|---|
| 登录 | `/login` | 卡片外壳、站名、服务端重定向（已登录→`/`） | `LoginForm.tsx` **client:load**（进页即输入） |
| 首页 | `/` | AppHeader、科目卡（题量/文案骨架）、区块框架 | `HomeDashboard.tsx` **client:load**（今日进度 + 继续练习 + 专项抽屉 + count-up） |
| 答题页 | `/practice` | 页面壳、进度条骨架、底部操作条占位、篇章区骨架 | `PracticeApp.tsx` **client:load**（答题/判分/解析/答题卡/篇章） |
| 结果页 | `/result` | 标题壳、按钮位置骨架 | `ResultView.tsx` **client:load** |
| 错题本 | `/wrong` | 顶部「待复习」数字壳、tab 壳 | `WrongBoard.tsx` **client:visible**（tab + 筛选 chip + 列表 + 开始重练） |
| 模拟考试 | `/exam` | 页面壳、倒计时占位 | `ExamApp.tsx` **client:load**（组卷/计时/答题卡/交卷） |
| 我的 | `/me` | 账号行（SSR 渲染邮箱）、分区标题 | `MeStats.tsx`、`DailyBars.tsx`、`ChangePasswordForm.tsx` 均 **client:visible** |
| 题库管理 | `/admin/banks` | **全部 SSR**：对账表、待补充清单、导入记录（直接读 db） | 无（零 JS） |

> **与开发文档 2.4 的唯一偏差（已在 PRD 5.5 允许范围内）**：错题列表改为 island 渲染。原因：`/wrong` 有「错题/收藏」双 tab + 三组筛选 + 排序切换，SSR 列表与客户端筛选后列表会形成两条渲染路径，成本高于收益。其余「静态优先、按需注水」原则不变。

### 1.3 运行时与启动

```
pnpm dev
  └─ astro dev (vite) ── src/server/db/index.ts 首次 import 时：
       1) 打开 data/liantiange.db（不存在则创建）
       2) journal_mode=WAL / busy_timeout=5000 / foreign_keys=ON（仅本地，不进 SQL 文件）
       3) 顺序执行 migrations/*.sql（CREATE TABLE IF NOT EXISTS，天然幂等）
       4) Hono app 挂在 globalThis 上（避免 vite HMR 重复建连接）
```

`vite.ssr.external: ['better-sqlite3']` 必须配置（原生模块不可被 esbuild 打包）。

---

## 2. 文件清单

```
liantiange/
├─ package.json                              # 依赖与脚本（dev/build/start/setup/import/verify/user/test）
├─ astro.config.mjs                          # output:'server' + node(standalone) + react + tailwind + ssr.external
├─ tsconfig.json                             # strict, jsx:react-jsx, paths @/* → src/*
├─ tailwind.config.mjs                       # ★ 设计令牌唯一来源（颜色/间距/圆角/字号/动效时长）
├─ postcss.config.mjs                        # tailwind + autoprefixer
├─ .env.example                              # SESSION_SECRET / DB_FILE / INIT_USER_EMAIL 说明
├─ .gitignore                                # data/liantiange.db, .env, node_modules, dist, .astro
├─ README.md                                 # 5 分钟跑起来：setup → dev → 账号 → 对账
│
├─ migrations/
│  └─ 001_init.sql                           # ★ 全量建表 + 索引 + subjects 种子（第 3 章全文）
│
├─ data/
│  ├─ source/autocontrol.docx                 # 题库原件（只读，入库）
│  ├─ source/english4.docx                    # 题库原件（只读，入库）
│  ├─ banks/autocontrol.json                  # ★ 题库真源：283 题（脚本生成，提交 Git）
│  ├─ banks/english4.json                     # ★ 题库真源：7 篇完型 + 7 篇阅读判断 + 7 篇阅读选择 = 140 题
│  ├─ banks/manifest.json                     # 应然题量清单（科目×题型应有数，供对账页读取）
│  └─ pending/english4-no-answer.json         # 140 题缺答案清单（不进导入、不进统计）
│
├─ scripts/
│  ├─ lib/docx.mjs                            # 解 docx（jszip + fast-xml-parser）→ [{kind:'p'|'t', text, red}]
│  ├─ lib/text.mjs                            # 全角归一、NBSP 归一、通用正则（选项行/小题行/Key 行）
│  ├─ parse-autocontrol.mjs                   # docx → data/banks/autocontrol.json
│  ├─ parse-english4.mjs                      # docx → english4.json + pending/english4-no-answer.json
│  ├─ verify-banks.mjs                        # 校验 + 对账报告（题量/答案分布/篇章完整性），不一致即非 0 退出
│  ├─ import-banks.mjs                        # JSON → SQLite 幂等 upsert + 写 import_logs + 打印对账
│  ├─ create-user.mjs                         # 建唯一账号（邮箱/密码来自 argv 或 env，只写哈希）
│  └─ reset-password.mjs                      # 忘密码时本地重置哈希（PRD X6）
│
├─ tools/docx-dump.py                         # 保留：人工核对用的 docx 文本转储（不参与构建）
│
├─ src/
│  ├─ env.d.ts                                # Astro 环境类型 + ImportMetaEnv
│  ├─ styles/
│  │  └─ global.css                           # ★ tailwind 指令 + CSS 变量（动效时长/安全区）+ 骨架 + focus
│  │
│  ├─ shared/                                 # 前后端共用（纯类型与常量，无 IO、无 node 依赖）
│  │  ├─ types.ts                             # ★ 所有 DTO / 枚举 / 记录类型（第 11 章）
│  │  └─ constants.ts                         # ERROR_CODES、TYPE_META、BANK_EXPECTATION、PAGE_SIZE、EXAM_PRESETS
│  │
│  ├─ server/
│  │  ├─ app.ts                               # ★ Hono 装配：中间件链 + 路由挂载 + notFound/onError
│  │  ├─ env.ts                               # 读 SESSION_SECRET / DB_FILE，缺失即启动失败（fail fast）
│  │  ├─ respond.ts                           # ok(data) / fail(c, code, message, details) → {data,error}
│  │  ├─ middleware/error.ts                  # 统一异常→错误码映射（AppError / ZodError / 未知 500）
│  │  ├─ middleware/auth.ts                   # requireSession：校验 cookie → 滑动续期 → c.set('userId')
│  │  ├─ lib/password.ts                      # PBKDF2-SHA256（≥100k 迭代，16B 盐）+ timingSafeEqual
│  │  ├─ lib/session.ts                       # 签发/校验/销毁 token；sha256(token+SECRET)；cookie 读写
│  │  ├─ lib/grading.ts                       # ★ 纯函数判分（单选/判断/完型/阅读 = 全等；多选 = 集合全等）
│  │  ├─ lib/papers.ts                        # ★ 组卷：自控按题型比例抽题、英语按篇章整篇抽
│  │  ├─ lib/time.ts                          # nowIso()、addDays()、本地日切（时区由请求头/UTC+8 固定）
│  │  ├─ routes/auth.ts                       # login / logout / me / change-password
│  │  ├─ routes/subjects.ts                   # 科目列表 + 每科题量与已练
│  │  ├─ routes/questions.ts                  # 无副作用取题（含 passages 成组返回）
│  │  ├─ routes/practice.ts                   # 建组 / 断点续练 / 组详情 / 结组 / 结果
│  │  ├─ routes/attempts.ts                   # 单题判分（判分 + 写 attempts + 错题机 + 组计数）
│  │  ├─ routes/wrong.ts                      # 错题列表（含计数汇总）/ 手动标记已掌握
│  │  ├─ routes/favorites.ts                  # 收藏列表 / 加 / 删
│  │  ├─ routes/exams.ts                      # 组卷 / 进行中 / 详情 / 交卷 / 结果
│  │  ├─ routes/stats.ts                      # 按科目统计 + 近 14 天练习量
│  │  ├─ routes/banks.ts                      # 对账 / 待补充 / 导入记录（只读）
│  │  ├─ routes/health.ts                     # GET /api/health（db 可用性）
│  │  └─ db/
│  │     ├─ index.ts                          # ★ 连接单例 + 迁移执行 + 事务助手 tx()
│  │     ├─ migrate.ts                        # 读 migrations/*.sql 顺序执行，记录 schema_migrations
│  │     ├─ users.ts                          # findByEmail / insert / updatePassword / touchLogin
│  │     ├─ sessions.ts                       # create / getValid / touch / deleteOne / deleteOthers
│  │     ├─ login-attempts.ts                 # record / countRecentFailures（IP 限流）
│  │     ├─ subjects.ts                       # listWithCounts（题目数、已练数）
│  │     ├─ questions.ts                      # 取题（DTO 白名单）/ byIds / passagesByIds / countByType
│  │     ├─ practice-groups.ts                # create / get / touchCursor / finish / latestUnfinished
│  │     ├─ attempts.ts                       # insert / listByGroup / statsByGroup
│  │     ├─ wrong-book.ts                     # upsertWrong / markCorrect（连对计数）/ list / summary
│  │     ├─ favorites.ts                      # add / remove / list / has
│  │     ├─ exams.ts                          # create / get / saveAnswers / submit / active
│  │     ├─ stats.ts                          # perSubject / daily14 / totals
│  │     └─ banks.ts                          # auditCounts（按科目×题型）/ importLogs / lastImport
│  │
│  ├─ pages/
│  │  ├─ api/[...path].ts                     # ★ 唯一 API 入口：Astro → Hono（prerender=false）
│  │  ├─ login.astro                          # 登录页（已登录 SSR 重定向首页）
│  │  ├─ index.astro                          # 首页仪表盘外壳
│  │  ├─ practice.astro                       # 答题页外壳（?group= / ?resume=1 / ?question=）
│  │  ├─ result.astro                         # 结果页外壳（?group= 或 ?exam=）
│  │  ├─ wrong.astro                          # 错题本 / 收藏（双 tab）
│  │  ├─ exam.astro                           # 模拟考试
│  │  ├─ me.astro                             # 我的
│  │  └─ admin/banks.astro                    # 题库管理（纯 SSR 对账页）
│  │
│  ├─ layouts/
│  │  ├─ BaseLayout.astro                     # html/head/meta viewport-fit=cover + global.css + 字体栈
│  │  ├─ AppLayout.astro                      # 登录后布局：AppHeader + <main> + 底部预留 padding
│  │  └─ AuthLayout.astro                     # 登录页布局（无导航）
│  │
│  ├─ components/                             # 纯 Astro 静态组件（零 JS）
│  │  ├─ AppHeader.astro                      # ≤768 精简条 / >768 细导航（同名两套，CSS 控制）
│  │  ├─ SubjectCard.astro                    # 科目卡（题量 + 进度条 + 主按钮），供首页 SSR
│  │  ├─ StatNumber.astro                     # 数字 + 标签（今日进度/统计复用）
│  │  ├─ AuditTable.astro                     # 对账表（桌面表格 / 移动键值堆叠）
│  │  ├─ PendingBanks.astro                   # 待补充题库区块
│  │  ├─ ImportLogList.astro                  # 导入记录列表
│  │  ├─ Skeleton.astro                       # 骨架块（宽高受控，避免跳动）
│  │  └─ EmptyLine.astro                      # 空状态一行灰字
│  │
│  ├─ islands/                                # React 18 island
│  │  ├─ LoginForm.tsx                        # 邮箱/密码/提交/错误行内提示
│  │  ├─ HomeDashboard.tsx                    # 今日进度 + 继续练习条 + 科目卡动作 + 专项抽屉
│  │  ├─ TopicSheet.tsx                       # 专项选择（科目→题型/篇章），BottomSheet 内
│  │  ├─ PracticeApp.tsx                      # ★ 答题页状态机宿主（最大文件）
│  │  ├─ practice/
│  │  │  ├─ ProgressHeader.tsx                # 第 X/N + 进度条 + 篇章名·第 k/10 空
│  │  │  ├─ QuestionCard.tsx                  # 题干 + 选项列表（整行可点，≥48px）
│  │  │  ├─ OptionRow.tsx                     # 单选项行：idle/pressed/selected/correct/wrong 五态
│  │  │  ├─ FeedbackPanel.tsx                 # 判分结论行 + 正确答案 + aria-live
│  │  │  ├─ ExplanationPanel.tsx              # 解析区：有则展开，无则「暂无解析」+ 来源文件名
│  │  │  ├─ PassagePanel.tsx                  # 篇章区：桌面常驻左栏 / 移动折叠「查看原文」70dvh
│  │  │  ├─ AnswerSheet.tsx                   # 答题卡网格（按篇章分组），BottomSheet 内容
│  │  │  └─ PracticeBar.tsx                   # 底部操作条（上一题/收藏/下一题；多选=提交）
│  │  ├─ ResultView.tsx                       # 分数 + 按题型小结 + 错题列表 + 双按钮
│  │  ├─ WrongBoard.tsx                       # tab(错题/收藏) + chip 筛选 + 列表 + 开始重练
│  │  ├─ ExamApp.tsx                          # ★ 考试状态机宿主
│  │  ├─ exam/
│  │  │  ├─ ExamIntroCard.tsx                 # 开考确认卡（结构/总分/时长下拉/及格线）
│  │  │  ├─ ExamTimer.tsx                     # 倒计时（服务端时间基准，最后 5 分钟转红）
│  │  │  ├─ ExamSheet.tsx                     # 答题卡（已答/未答/标记）
│  │  │  └─ SubmitConfirm.tsx                 # 交卷二次确认（写明未答 N 题）
│  │  ├─ MeStats.tsx                          # 按科目统计 2×2 / 两行表
│  │  ├─ DailyBars.tsx                        # 近 14 天柱状图（单色 + tap 显示题数）
│  │  ├─ ChangePasswordForm.tsx               # 旧/新/确认 + 逐字段行内报错
│  │  └─ ui/                                  # island 内共用原语（三处复用 BottomSheet）
│  │     ├─ BottomSheet.tsx                   # ★ 底部抽屉：60/80dvh、抓手、遮罩、滚动锁、Esc
│  │     ├─ SegmentedTabs.tsx                 # 分段控件（44px 高）
│  │     ├─ ChipRow.tsx                       # 可横滚筛选 chip 行
│  │     ├─ ActionBar.tsx                     # 底部固定操作条（安全区 + 通栏主按钮）
│  │     ├─ ProgressBar.tsx                   # 进度条（宽度过渡 240ms）
│  │     ├─ Skeleton.tsx                      # React 版骨架
│  │     └─ ErrorLine.tsx                     # 单行错误 + 重试
│  │
│  └─ lib/                                    # 前端工具（island 共用）
│     ├─ api.ts                               # ★ fetch 封装：{data,error} 解包、ApiError、401 跳登录
│     ├─ store.ts                             # ★ 极轻 store（subscribe/get/set + useStore），替代 redux/zustand
│     ├─ useAsync.ts                          # 一次性请求 hook（loading/data/error/retry）
│     ├─ useMedia.ts                          # matchMedia（768 断点 / prefers-reduced-motion）
│     ├─ storage.ts                           # localStorage 键名与安全读写（未提交进度、答题卡标记）
│     └─ format.ts                            # Intl 日期时间、秒→mm:ss、百分比、相对时间
│
├─ tests/
│  ├─ grading.test.mjs                        # 五种题型判分边界（少选/多选/错选/空答）
│  ├─ parsers.test.mjs                        # 解析规则回归（固定片段 → 断言结构）
│  └─ api.smoke.mjs                           # 端到端冒烟：登录 → 建组 → 判分 → 错题 → 考试交卷
│
└─ .tmp/                                      # 实测中间产物（gitignored）：ac.txt / en.txt / bank-format-notes.md
```

---

## 3. 数据库 Schema

### 3.1 表清单（12 张）

| # | 表 | 职责 | 与开发文档关系 |
|---|---|---|---|
| 1 | `subjects` | 科目（2 行种子数据） | 一致 |
| 2 | `users` | 唯一账号 + 密码哈希 | 一致 |
| 3 | `sessions` | 会话（只存 token 哈希） | 一致 |
| 4 | `login_attempts` | 登录失败计数（IP 限流） | **新增**（P0-1 防爆破需要状态） |
| 5 | `passages` | 篇章（完型 / 阅读判断 / 阅读选择共 21 篇） | 一致（`type` 由 2 值扩展为 3 值，见 3.4） |
| 6 | `questions` | 题目（423 行） | 一致（`type` 由 5 值扩展为 6 值） |
| 7 | `practice_groups` | 练习组（断点续练 / 结果页的载体） | **新增**（PRD P0-3 断点续练、5.4 结果页需要 group 维度） |
| 8 | `attempts` | 作答流水 | 一致 + 3 列（`id`、`group_id`、`exam_id`） |
| 9 | `wrong_book` | 错题本（含连对计数） | 一致 + 1 列（`consecutive_correct`） |
| 10 | `favorites` | 收藏 | 一致 |
| 11 | `exams` | 考试（卷面 + 答案 + 分数） | 一致 + 时间列与卷面列 |
| 12 | `import_logs` | 导入记录（对账页展示） | **新增**（PRD 5.8 要求「导入记录」） |

> **对开发文档的加列原则**：不改名、不删列、不改语义，只做**新增**（`ALTER` 都不需要，因为 V1 从零建库）。所有新增列在 3.3 中逐列标注「新增」及理由，供日后平移 D1 时对照。

### 3.2 `migrations/001_init.sql`（完整内容，可直接落盘）

```sql
-- 练题阁 V1 初始化
-- 约束：仅标准 SQLite DDL/DML；无 PRAGMA、无 RETURNING、无触发器（兼容 Cloudflare D1）
-- 时间列统一 TEXT，存 UTC ISO-8601（例：2026-11-30T04:12:33.512Z）
-- JSON 列统一 TEXT，存 JSON 字符串；应用层负责序列化/反序列化

CREATE TABLE IF NOT EXISTS subjects (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO subjects (id, name, slug, sort_order) VALUES
  ('english4',    '大学英语（4）',  'english4',    1),
  ('autocontrol', '自动控制原理',  'autocontrol', 2);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2$sha256$<iter>$<saltB64>$<hashB64>
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,          -- sha256(token + SESSION_SECRET) 的 hex；原始 token 只在 cookie
  user_id    TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user    ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip         TEXT NOT NULL,
  email      TEXT,
  succeeded  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at);

CREATE TABLE IF NOT EXISTS passages (
  id         TEXT PRIMARY KEY,          -- en-cloze-01 / en-rjudge-03 / en-rchoice-07
  subject_id TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('cloze','reading_judge','reading_choice')),
  title      TEXT NOT NULL,
  content    TEXT NOT NULL,             -- 原文全文（段落用 \n\n 连接）
  source_note TEXT,                     -- 原文来源标记，如 'From: U2L2 P23'
  source     TEXT,                      -- 源文件名
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_passages_subject ON passages(subject_id, type, sort_order);

CREATE TABLE IF NOT EXISTS questions (
  id          TEXT PRIMARY KEY,         -- ac-judge-001 / en-cloze-01-q03
  subject_id  TEXT NOT NULL,
  passage_id  TEXT,                     -- 非篇章题为 NULL
  type        TEXT NOT NULL CHECK (type IN
                ('single','multiple','judge','cloze','reading_judge','reading_choice')),
  stem        TEXT NOT NULL,
  options     TEXT NOT NULL DEFAULT '[]',  -- JSON: [{"key":"A","text":"..."}]；判断/阅读判断为 []
  answer      TEXT NOT NULL,               -- JSON: ["B"] / ["A","C"] / ["T"] / ["F"]
  explanation TEXT,                        -- V1 全为 NULL（原件无解析，禁止编造）
  source      TEXT,                        -- 源文件名，用于「暂无解析」旁展示
  sort_order  INTEGER NOT NULL DEFAULT 0,  -- 科目内全局序号（1..423），保证顺序练习稳定
  created_at  TEXT NOT NULL,
  FOREIGN KEY (subject_id) REFERENCES subjects(id),
  FOREIGN KEY (passage_id) REFERENCES passages(id)
);
CREATE INDEX IF NOT EXISTS idx_questions_filter  ON questions(subject_id, type, sort_order);
CREATE INDEX IF NOT EXISTS idx_questions_passage ON questions(passage_id, sort_order);

CREATE TABLE IF NOT EXISTS practice_groups (
  id           TEXT PRIMARY KEY,        -- g_<uuid>
  user_id      TEXT NOT NULL,
  subject_id   TEXT NOT NULL,
  type         TEXT,                    -- NULL = 混题型；否则为 questions.type 之一
  mode         TEXT NOT NULL CHECK (mode IN
                 ('sequential','random','special','wrong','favorite')),
  passage_id   TEXT,                    -- 单篇章专项时有值
  origin       TEXT NOT NULL DEFAULT 'practice', -- 'practice' | 'wrong' | 'favorite'（决定 attempts.mode）
  question_ids TEXT NOT NULL,           -- JSON string[]，组内固定顺序
  total        INTEGER NOT NULL,
  cursor       INTEGER NOT NULL DEFAULT 0,   -- 当前题目下标（断点续练用）
  answered     INTEGER NOT NULL DEFAULT 0,
  correct      INTEGER NOT NULL DEFAULT 0,
  finished_at  TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_groups_resume ON practice_groups(user_id, finished_at, updated_at);

CREATE TABLE IF NOT EXISTS attempts (
  id          TEXT PRIMARY KEY,         -- a_<uuid>
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL,
  group_id    TEXT,                     -- 练习组 id；考试作答为 NULL
  exam_id     TEXT,                     -- 考试 id；练习作答为 NULL
  user_answer TEXT NOT NULL,            -- JSON string[]；空数组表示未作答（交卷时补记）
  is_correct  INTEGER NOT NULL,         -- 0 / 1
  mode        TEXT NOT NULL CHECK (mode IN ('practice','wrong','exam')),
  created_at  TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_attempts_user_time ON attempts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_group     ON attempts(group_id);
CREATE INDEX IF NOT EXISTS idx_attempts_exam      ON attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_q         ON attempts(user_id, question_id);

CREATE TABLE IF NOT EXISTS wrong_book (
  user_id             TEXT NOT NULL,
  question_id         TEXT NOT NULL,
  wrong_count         INTEGER NOT NULL DEFAULT 1,
  consecutive_correct INTEGER NOT NULL DEFAULT 0,  -- 错题重练连对次数（0/1/2）
  last_wrong_at       TEXT NOT NULL,
  mastered_at         TEXT,                        -- 非 NULL = 已掌握（保留历史）
  updated_at          TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_wrong_pending ON wrong_book(user_id, mastered_at, last_wrong_at);

CREATE TABLE IF NOT EXISTS favorites (
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES questions(id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id, created_at);

CREATE TABLE IF NOT EXISTS exams (
  id            TEXT PRIMARY KEY,       -- e_<uuid>
  user_id       TEXT NOT NULL,
  subject_id    TEXT NOT NULL,
  paper         TEXT NOT NULL,          -- JSON {sections:[{type,count,points,subtotal}], points:{qid:number}}
  question_ids  TEXT NOT NULL,          -- JSON string[]，卷面顺序（按 section 串接）
  answers       TEXT NOT NULL DEFAULT '{}', -- JSON {qid:["A"]}，交卷前的草稿
  score         INTEGER,                -- 交卷后写入
  total         INTEGER NOT NULL,       -- 满分（100）
  passed        INTEGER,                -- 交卷后写入 0/1（score >= pass_line）
  pass_line     INTEGER NOT NULL DEFAULT 60,
  duration_sec  INTEGER NOT NULL,       -- 卷面时长（60/75/90/120 分钟 × 60）
  started_at    TEXT NOT NULL,          -- 点「开始考试」时刻（唯一时间基准）
  expires_at    TEXT NOT NULL,          -- started_at + duration_sec
  submitted_at  TEXT,
  auto_submitted INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (subject_id) REFERENCES subjects(id)
);
CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id, submitted_at, created_at);

CREATE TABLE IF NOT EXISTS import_logs (
  id             TEXT PRIMARY KEY,
  subject_id     TEXT,
  file           TEXT NOT NULL,         -- data/banks/autocontrol.json
  question_count INTEGER NOT NULL,
  passage_count  INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL CHECK (status IN ('ok','failed')),
  detail         TEXT,                  -- 校验结果摘要（JSON 或纯文本）
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_import_logs_time ON import_logs(created_at);
```

### 3.3 逐字段说明（只列需要解释的）

| 表.字段 | 说明 |
|---|---|
| `sessions.id` | **不存原始 token**。存 `sha256(token + SESSION_SECRET)` 的 hex。DB 泄露不可直接冒用 |
| `sessions.expires_at` | 滑动续期：每次通过鉴权中间件时 `expires_at = now + 7d` |
| `login_attempts.ip` | 取 `x-forwarded-for` 首段，本地取 `127.0.0.1`。查询「同一 IP 近 15 分钟失败数 ≥5」 |
| `passages.type` | 开发文档只有 `cloze/reading`。扩展为 `cloze/reading_judge/reading_choice`：**考试组卷必须区分「阅读判断 10 题」与「阅读选择 20 题」**，这两个值等价于原 `reading` 的两个子类 |
| `passages.content` | 完型/阅读原文全文。完型原文含 `____1____` 占位符，前端只做展示（不解析占位） |
| `passages.source_note` | **新增**：`From: U2L2 P23` 这类标记（有重复值，不能作唯一键，故与 `id` 分离） |
| `questions.options` | JSON 文本。判断题与阅读判断题存 `[]`（前端按 `type` 渲染「正确 / 错误」两行，答案 `["T"]`/`["F"]`）；其余为 `[{"key":"A","text":"…"}]`，多选可为 A–E 五项 |
| `questions.answer` | 统一数组。单选/完型/阅读选择 `["B"]`；多选 `["A","C"]`；判断/阅读判断 `["T"]`/`["F"]` |
| `questions.sort_order` | 科目内 1..N 连续序号（自控 1..283；英语 1..140，按 完型→阅读判断→阅读选择 顺序）。顺序练习与「上一题/下一题」完全依赖它 |
| `questions.type` | 6 值：`single/multiple/judge/cloze/reading_judge/reading_choice`。开发文档的 `reading` 作为**聚合别名**出现在 API 入参（匹配后两个值），DB 内不存 `reading` |
| `practice_groups.origin` | `practice`→`attempts.mode='practice'`；`wrong`→`'wrong'`；`favorite`→`'practice'`。用于让「连对销号」只在错题重练中生效 |
| `practice_groups.cursor` | 客户端每次 `POST /api/attempts` 成功后由服务端推进（= 该题下标 +1）。跳过的题不推进光标，只由客户端本地记住 |
| `attempts.group_id` / `exam_id` | 二选一非空。练习→`group_id`；考试→`exam_id`。避免用单列混存导致 join 歧义 |
| `attempts.user_answer` | 交卷时对未作答题写 `'[]'`（便于「未答题数」与统计对账） |
| `wrong_book.consecutive_correct` | **新增**。销号计数（0/1/2）。见第 6 章状态机 |
| `exams.paper` | 卷面结构与每题分值。`{"sections":[{"type":"judge","count":20,"points":1,"subtotal":20},…],"points":{"ac-judge-012":1,…}}`。分数重算、结果页按题型小结都读它 |
| `exams.started_at / expires_at` | 计时唯一基准在服务端（PRD 8.2），前端倒计时仅展示 |
| `exams.answers` | 交卷前的草稿（每次跳题/选答案可选保存），用于「中途退出可续考」。交卷后不再更新 |

### 3.4 索引设计意图

| 索引 | 支撑的查询 |
|---|---|
| `idx_questions_filter(subject_id, type, sort_order)` | 取题（科目+题型，按序分页）、对账 `GROUP BY type` |
| `idx_questions_passage(passage_id, sort_order)` | 篇章成组取题 |
| `idx_groups_resume(user_id, finished_at, updated_at)` | 「继续上次练习」（取最近未完成组） |
| `idx_attempts_user_time(user_id, created_at)` | 今日进度、近 14 天柱状图、按科目正确率 |
| `idx_attempts_group(group_id)` | 结果页按组聚合（题型小结 / 错题列表） |
| `idx_wrong_pending(user_id, mastered_at, last_wrong_at)` | 错题列表（默认最近做错倒序）+ 待复习计数 |
| `idx_login_attempts_ip(ip, created_at)` | 15 分钟内失败次数 |

---

## 4. API 契约

### 4.1 通用约定

```jsonc
// 成功
{ "data": { /* ... */ }, "error": null }
// 失败
{ "data": null, "error": { "code": "INVALID_INPUT", "message": "题组不存在", "details": null } }
```

| 项 | 约定 |
|---|---|
| 鉴权 | 除 `POST /api/auth/login`、`GET /api/health` 外**全部**要求 `lt_session` cookie；失败返回 **401** `{code:"UNAUTHORIZED"}`，前端跳 `/login?next=<当前路径>` |
| 错误码 | `UNAUTHORIZED`(401) / `INVALID_INPUT`(400) / `NOT_FOUND`(404) / `CONFLICT`(409) / `RATE_LIMITED`(429) / `EXAM_EXPIRED`(409) / `INTERNAL`(500) |
| 分页 | 统一 `limit`（默认 20，最大 100）+ `offset`；响应 `{items, total, limit, offset}` |
| 时间 | 请求/响应一律 UTC ISO-8601 字符串；「当天」口径由客户端传 `tzOffset`（分钟，默认 `-480` = UTC+8） |
| 幂等 | `POST /api/practice/groups`、`POST /api/exams` 可重复调用（各自返回新的组/卷）；`POST /api/exams/:id/submit` 幂等（同 exam 返回首次结果） |
| 校验 | 请求体用 `zod` 校验，失败 → `INVALID_INPUT` + `details` 字段路径 |

### 4.2 端点总表（25 个）

| # | 方法 | 路径 | 用途 | 鉴权 |
|---|---|---|---|---|
| 1 | POST | `/api/auth/login` | 登录 | 否 |
| 2 | POST | `/api/auth/logout` | 登出（销毁当前 session） | 是 |
| 3 | GET | `/api/auth/me` | 当前用户 | 是 |
| 4 | POST | `/api/auth/change-password` | 改密码（其他 session 全失效） | 是 |
| 5 | GET | `/api/health` | 健康检查（含 db 探测） | 否 |
| 6 | GET | `/api/subjects` | 科目 + 每科题量/已练/正确率 | 是 |
| 7 | GET | `/api/questions` | 无副作用取题（含篇章成组，**不含答案**） | 是 |
| 8 | POST | `/api/practice/groups` | 建组（顺序/随机/专项/错题/收藏） | 是 |
| 9 | GET | `/api/practice/resume` | 断点续练（最近未完成组） | 是 |
| 10 | GET | `/api/practice/groups/:id` | 组详情（刷新/重回恢复） | 是 |
| 11 | POST | `/api/practice/groups/:id/finish` | 结组 | 是 |
| 12 | GET | `/api/practice/groups/:id/result` | 练习结果页数据 | 是 |
| 13 | POST | `/api/attempts` | 单题判分 + 写作答 + 错题机 | 是 |
| 14 | GET | `/api/wrong` | 错题列表 + 待复习汇总 | 是 |
| 15 | POST | `/api/wrong/master` | 手动标记已掌握 | 是 |
| 16 | GET | `/api/favorites` | 收藏列表 | 是 |
| 17 | POST | `/api/favorites` | 加收藏 | 是 |
| 18 | DELETE | `/api/favorites/:qid` | 取消收藏 | 是 |
| 19 | POST | `/api/exams` | 组卷并开始计时 | 是 |
| 20 | GET | `/api/exams/active` | 进行中/未交卷考试 | 是 |
| 21 | GET | `/api/exams/:id` | 考试详情（续考恢复，**不含答案**） | 是 |
| 22 | POST | `/api/exams/:id/submit` | 交卷判分（幂等） | 是 |
| 23 | GET | `/api/exams/:id/result` | 考试结果页数据 | 是 |
| 24 | GET | `/api/stats` | 按科目统计 + 近 14 天练习量 | 是 |
| 25 | GET | `/api/banks` | 对账 + 待补充清单 + 导入记录 | 是 |

### 4.3 详细契约

#### 4.3.1 认证

```http
POST /api/auth/login
{ "email": "a@b.com", "password": "xxxxxxxxxx" }

200 { "data": { "user": { "id":"u_1", "email":"a@b.com", "lastLoginAt":"…" } }, "error": null }
401 { "data": null, "error": { "code":"UNAUTHORIZED", "message":"邮箱或密码不正确" } }
429 { "data": null, "error": { "code":"RATE_LIMITED", "message":"尝试次数过多，请 15 分钟后再试" } }
```
- 恒时比较（`timingSafeEqual`），邮箱不存在时也跑一次 PBKDF2，避免时序泄露。
- 成功：`Set-Cookie: lt_session=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`（`NODE_ENV=production` 时加 `Secure`）。
- 写 `login_attempts`（成功也写，供排查）；清理 15 分钟前的记录（`DELETE ... WHERE created_at < ?`）。

```http
POST /api/auth/logout        → 200 { "data": { "ok": true } }；删除 session 行 + 清 cookie
GET  /api/auth/me           → 200 { "data": { "user": {…}, "session": { "expiresAt":"…" } } }
POST /api/auth/change-password
{ "oldPassword": "…", "newPassword": "…" }        // 新密码 ≥10 位
200 { "data": { "otherSessionsRevoked": 2 } }
400 { "error": { "code":"INVALID_INPUT", "message":"新密码至少 10 位" } }
```

#### 4.3.2 科目与取题

```http
GET /api/subjects

200 { "data": { "items": [
  { "id":"english4", "name":"大学英语（4）", "slug":"english4",
    "questionCount":140, "attemptedCount":62, "accuracy":0.79,
    "byType": [ {"type":"cloze","total":70,"attempted":20},
                {"type":"reading_judge","total":35,"attempted":22},
                {"type":"reading_choice","total":35,"attempted":20} ],
    "passages": [ {"id":"en-cloze-01","type":"cloze","title":"Close Encounters","questionCount":10} ] },
  { "id":"autocontrol", "name":"自动控制原理", "slug":"autocontrol",
    "questionCount":283, "attemptedCount":120, "accuracy":0.72,
    "byType": [ {"type":"judge","total":139,...}, {"type":"single","total":100,...},
                {"type":"multiple","total":44,...} ], "passages": [] }
] }, "error": null }
```

```http
GET /api/questions?subject=autocontrol&type=judge&mode=sequential&limit=20&offset=0
GET /api/questions?subject=english4&type=cloze&passageId=en-cloze-01
GET /api/questions?subject=english4&type=reading&mode=special          // type=reading 为聚合别名

200 { "data": {
  "total": 20,
  "passages": [ { "id":"en-cloze-01", "type":"cloze", "title":"Close Encounters",
                  "content":"These days, …\n\nTammy\n\nI was very sceptical …", "sourceNote":"From: U2L2 P23" } ],
  "questions": [
    { "id":"en-cloze-01-q03", "type":"cloze", "passageId":"en-cloze-01",
      "stem":"I was very sceptical about meeting people ____1____ the Internet.",
      "options":[{"key":"A","text":"on"},{"key":"B","text":"in"},{"key":"C","text":"through"}],
      "index":1, "sortOrder":71 }
    // 判断/阅读判断题： "options": [], "stem":"Everybody's parents have different nationalities."
    // ★ 绝不包含 answer / explanation
  ] }, "error": null }
```
- `mode=sequential` 支持 `offset`（= 已练数由服务端算，客户端不必传）；
- `mode=random`：`ORDER BY RANDOM() LIMIT ?`，且默认排除该用户最近 120 条作答过的题；
- 篇章题（`cloze|reading_judge|reading_choice`）**必须整篇返回**：若 `passageId` 未指定，则按篇章整体成组（不会出现半篇）。

#### 4.3.3 练习组（断点续练 / 结果页）

```http
POST /api/practice/groups
{ "subjectId":"english4", "type":"cloze", "mode":"special",
  "passageId":"en-cloze-01", "limit":10 }

201 { "data": {
  "group": { "id":"g_7f3a", "subjectId":"english4", "type":"cloze", "mode":"special",
             "origin":"practice", "total":10, "cursor":0, "answered":0, "correct":0,
             "finishedAt":null, "createdAt":"2026-11-30T04:12:33.512Z" },
  "passages": [ … ], "questions": [ … ]           // 与 GET /api/questions 同结构
} }
```
补充参数：`mode=wrong`（错题重练，忽略 `type`，取 `wrong_book` 中 `mastered_at IS NULL` 的题）；
`mode=favorite`（收藏开练）；`mode=random` 可传 `excludeRecent: true|false`（默认 true）。

```http
GET /api/practice/resume
200 { "data": { "group": { …组对象… } | null } }              // 取 updated_at 最新且 finished_at IS NULL

GET /api/practice/groups/:id
200 { "data": { "group": {…}, "passages":[…], "questions":[…],
                "answeredQuestionIds":["en-cloze-01-q01","…"] } }

POST /api/practice/groups/:id/finish
200 { "data": { "group": {…, "finishedAt":"…"}, "resultUrl":"/result?group=g_7f3a" } }
```

```http
GET /api/practice/groups/:id/result

200 { "data": {
  "kind": "group",
  "id": "g_7f3a",
  "total": 20, "answered": 18, "correct": 14, "accuracy": 0.7778,
  "usedSec": 512,
  "subjectId":"autocontrol", "subjectName":"自动控制原理",
  "byType": [ { "type":"multiple", "label":"多选", "total":6, "correct":2, "accuracy":0.333, "wrong":4 },
              { "type":"single",   "label":"单选", "total":8, "correct":6, "accuracy":0.75,  "wrong":2 },
              { "type":"judge",    "label":"判断", "total":6, "correct":6, "accuracy":1,     "wrong":0 } ],
  "wrongItems": [ { "questionId":"ac-multiple-012",
                    "stem":"关于前馈、反馈与复合控制…",
                    "type":"multiple",
                    "userAnswer":["C"], "answer":["C","D"] } ],
  "skippedCount": 2,
  "hint": "这组多选错得最多"                                // 正确率 <80% 时给一句指向性文案
} }
```
`byType` **已按错误数降序**（PRD 5.4：错得最多的题型排第一）。

#### 4.3.4 判分

```http
POST /api/attempts
{ "questionId":"ac-multiple-012",
  "answer":["C","D"],
  "groupId":"g_7f3a",        // 练习必传；考试模式不传（考试走交卷统一判）
  "elapsedMs": 8420 }

200 { "data": {
  "questionId":"ac-multiple-012",
  "correct": true,
  "answer": ["C","D"],              // ★ 判分后才下发
  "explanation": null,              // 原件无解析，恒为 null
  "source": "自动控制原理复习题集（2026.docx）",
  "wrongBook": {                    // 该题在错题本中的最新状态；未入本时为 null
    "inWrongBook": true, "wrongCount": 2, "consecutiveCorrect": 2,
    "masteredAt": "2026-11-30T04:20:00.000Z" },
  "group": { "id":"g_7f3a", "answered":15, "correct":11, "cursor":16, "total":20 }
} }
```
事务内顺序（`db.transaction`）：① 读题（含 answer）→ ② `grade()` → ③ `INSERT attempts` → ④ 错题机 upsert → ⑤ 更新 `practice_groups.answered/correct/cursor`。

#### 4.3.5 错题本 / 收藏

```http
GET /api/wrong?status=pending&subjectId=&type=&limit=20&offset=0
200 { "data": {
  "pendingCount": 47, "masteredCount": 12,
  "items": [ { "questionId":"ac-judge-005", "type":"judge", "subjectId":"autocontrol",
               "stem":"反馈通常是指…", "wrongCount":3,
               "lastWrongAt":"2026-11-29T13:00:00.000Z",
               "masteredAt":null, "consecutiveCorrect":1 } ],
  "total": 47, "limit":20, "offset":0 } }

POST /api/wrong/master  { "questionId":"ac-judge-005" }
200 { "data": { "masteredAt":"2026-11-30T…", "pendingCount":46 } }
```

```http
GET /api/favorites?limit=20&offset=0
200 { "data": { "items":[ { "questionId":"en-cloze-03-q02", "type":"cloze", "subjectId":"english4",
                            "stem":"…", "createdAt":"…" } ], "total":9, "limit":20, "offset":0 } }
POST   /api/favorites  { "questionId":"ac-single-007" }   → 201 { "data": { "favorited": true } }
DELETE /api/favorites/ac-single-007                        → 200 { "data": { "favorited": false } }
```

#### 4.3.6 模拟考试

```http
POST /api/exams
{ "subjectId":"english4", "durationMin":60 }

201 { "data": {
  "exam": { "id":"e_91c2", "subjectId":"english4", "total":100, "passLine":60,
            "durationSec":3600, "startedAt":"…", "expiresAt":"…", "submittedAt":null },
  "structure": [ { "type":"cloze","label":"完型填空","count":10,"points":2,"subtotal":20 },
                 { "type":"reading_judge","label":"阅读判断","count":10,"points":2,"subtotal":20 },
                 { "type":"reading_choice","label":"阅读选择","count":20,"points":3,"subtotal":60 } ],
  "passages": [ … ],                 // 按篇章整篇抽出（不拆散）
  "questions": [ … ],                // 不含答案
  "savedAnswers": {}                 // 上次未交卷的草稿（新卷为空）
} }
409 { "error": { "code":"CONFLICT", "message":"已有未交卷考试", "details": { "examId":"e_88a1" } } }
```

```http
GET /api/exams/active
200 { "data": { "exam": {…} | null, "remainingSec": 1234 } }      // 已超时：exam.submittedAt 已写入，remainingSec=0

GET /api/exams/:id
200 { "data": { "exam":{…}, "structure":[…], "passages":[…], "questions":[…],
                "savedAnswers": { "en-cloze-01-q01":["B"], … }, "remainingSec": 812 } }

POST /api/exams/:id/submit
{ "answers": { "en-cloze-01-q01":["B"], "en-multi…": ["A","C"] }, "clientSubmittedAt":"…" }

200 { "data": { "examId":"e_91c2", "score":72, "total":100, "passed":true, "correct":26,
                "wrongCount":10, "unanswered":4, "usedSec":3410, "autoSubmitted":false,
                "resultUrl":"/result?exam=e_91c2" } }
409 { "error": { "code":"EXAM_EXPIRED", "message":"已按超时时刻判分",
                 "details": { "autoSubmitted": true, "resultUrl":"/result?exam=e_91c2" } } }
```
- 超时判定：`now >= expires_at` 即服务端强制按 `expires_at` 时刻的 `answers` 判分，`auto_submitted=1`。
- 幂等：`submitted_at` 已存在 → 直接返回首次结果（不重复写 attempts）。

```http
GET /api/exams/:id/result
200 { "data": { "kind":"exam", "id":"e_91c2", "score":72, "total":100, "passed":true,
                "passLine":60, "unanswered":4, "usedSec":3410, "autoSubmitted":false,
                "byType":[ { "type":"reading_choice","label":"阅读选择","total":20,"correct":16,
                             "accuracy":0.8,"wrong":4,"score":48,"fullScore":60 } ],
                "wrongItems":[ { "questionId":"…","stem":"…","type":"reading_choice",
                                 "userAnswer":["A"],"answer":["C"] } ] } }
```

#### 4.3.7 统计与对账

```http
GET /api/stats?days=14&tzOffset=-480
200 { "data": {
  "totals": { "attempted":182, "correct":140, "accuracy":0.769, "wrongPending":47 },
  "today":  { "attempted":12, "correct":9, "accuracy":0.75, "wrongPending":47 },  // 首页「今日进度」
  "bySubject": [
    { "subjectId":"autocontrol", "name":"自动控制原理",
      "questionCount":283, "attempted":120, "correct":86, "accuracy":0.717,
      "wrongPending":31, "wrongMastered":8 },
    { "subjectId":"english4", "name":"大学英语（4）",
      "questionCount":140, "attempted":62, "correct":54, "accuracy":0.871,
      "wrongPending":16, "wrongMastered":4 } ],
  "daily": [ { "date":"2026-11-17", "attempted":0, "correct":0 }, … 共 days 条，末尾为今天 ]
} }
```

```http
GET /api/banks
200 { "data": {
  "audit": [
    { "subjectId":"autocontrol", "subjectName":"自动控制原理", "type":"judge", "label":"判断",
      "expected":139, "imported":139, "ok":true, "answerDistribution":{"T":64,"F":75} },
    { "subjectId":"autocontrol", "type":"single",  "expected":100, "imported":100, "ok":true,
      "answerDistribution":{"A":25,"B":25,"C":25,"D":25} },
    { "subjectId":"autocontrol", "type":"multiple","expected":44,  "imported":44,  "ok":true },
    { "subjectId":"english4",    "type":"cloze",        "expected":70, "imported":70,
      "passageCount":7, "ok":true },
    { "subjectId":"english4",    "type":"reading_judge","expected":35, "imported":35,
      "passageCount":7, "ok":true },
    { "subjectId":"english4",    "type":"reading_choice","expected":35,"imported":35,
      "passageCount":7, "ok":true } ],
  "summary": { "expected":423, "imported":423, "ok":true },
  "pending": { "file":"大学英语（4）期末复习指导（-4-.docx）", "count":140,
               "items":[ {"group":"语法","count":75,"reason":"原文件无答案"},
                         {"group":"句子翻译选择","count":60,"reason":"原文件无答案"},
                         {"group":"找出不同类别的词语","count":5,"reason":"原文件无答案"} ] },
  "imports": [ { "id":"imp_1","file":"data/banks/autocontrol.json","questionCount":283,
                 "passageCount":0,"status":"ok","detail":"对账一致","createdAt":"…" } ]
} }
```

---

## 5. 核心时序图

### 5.1 登录

```mermaid
sequenceDiagram
    autonumber
    participant B as 浏览器
    participant A as Astro页面与API入口
    participant H as Hono routes/auth
    participant P as lib/password
    participant D as SQLite数据库

    B->>A: GET /login
    A->>D: 读 cookie → sessions.getValid()
    alt 已登录
        A-->>B: 302 /（prerender=false，SSR 内判断）
    else 未登录
        A-->>B: 200 HTML + LoginForm island(client:load)
        B->>A: POST /api/auth/login {email, password}
        A->>H: app.fetch(request)
        H->>D: login-attempts.countRecentFailures(ip)
        alt 近 15 分钟失败 ≥ 5
            H-->>B: 429 RATE_LIMITED
        else
            H->>D: users.findByEmail(email)
            H->>P: verify(password, user.password_hash)
            Note over P: PBKDF2-SHA256(100k) + timingSafeEqual<br/>邮箱不存在也执行一次，防时序泄露
            alt 校验失败
                H->>D: login-attempts.record(ip, false)
                H-->>B: 401 UNAUTHORIZED「邮箱或密码不正确」
            else 成功
                H->>H: token = randomBytes(32).toString('hex')
                H->>D: sessions.create(sha256(token+SECRET), now+7d)
                H->>D: users.touchLogin(now)
                H-->>B: 200 {data:{user}} + Set-Cookie lt_session
                B->>B: location = next || '/'
            end
        end
    end
```

### 5.2 练习判分（含错题 upsert 与连对销号）

```mermaid
sequenceDiagram
    autonumber
    participant PA as PracticeApp(island)
    participant API as Hono routes/practice
    participant AT as Hono routes/attempts
    participant G as lib/grading
    participant D as db

    PA->>API: POST /api/practice/groups {subjectId,type,mode,limit}
    API->>D: questions.pickSequential/Random/Special → ids[]
    API->>D: practice_groups.create(id, ids, total, origin)
    API-->>PA: 201 {group, passages[], questions[]}（无 answer）
    PA->>PA: state = answering，cursor=group.cursor

    loop 每题
        PA->>PA: 用户点选项（单选/判断即判；多选先勾选）
        PA->>AT: POST /api/attempts {questionId, answer[], groupId}
        AT->>D: questions.getWithAnswer(questionId)
        AT->>G: grade({type, answer}, userAnswer)
        G-->>AT: correct:boolean
        AT->>D: begin tx
        AT->>D: attempts.insert(user_id, question_id, group_id, user_answer, correct, mode)
        alt correct === false
            AT->>D: wrong_book.upsertWrong → wrong_count+1, consecutive_correct=0,<br/>mastered_at=NULL（已掌握再错则重新入待复习）, last_wrong_at=now
        else correct === true 且 group.origin === 'wrong'
            AT->>D: wrong_book.markCorrect → consecutive_correct+1;<br/>若 =2 则 mastered_at=now
        else correct === true 且普通练习
            AT->>D: 不动 wrong_book（普通练习不销号、也不清零）
        end
        AT->>D: practice_groups.touchCursor(cursor+1, answered+1, correct+Δ)
        AT->>D: commit
        AT-->>PA: 200 {correct, answer, explanation, source, wrongBook, group}
        PA->>PA: state = judged（锁题，展开解析区，A3/A4 动效）
        PA->>PA: 下一题 → 若 cursor == total → POST /groups/:id/finish → /result?group=
    end
```

### 5.3 考试交卷

```mermaid
sequenceDiagram
    autonumber
    participant EA as ExamApp(island)
    participant E as Hono routes/exams
    participant P as lib/papers
    participant G as lib/grading
    participant D as db

    EA->>E: POST /api/exams {subjectId, durationMin}
    E->>D: exams.findActive(user) → 有则 409
    E->>P: buildPaper(subjectId)（自控按题型比例抽；英语按篇章整篇抽）
    P->>D: questions.pickByType / passages.pickWhole
    E->>D: exams.create(paper, question_ids, started_at=now, expires_at=now+duration)
    E-->>EA: 201 {exam, structure, passages, questions}（无 answer）

    Note over EA: 倒计时以 expires_at 为准（前端仅展示）<br/>考试中不判分、不显示答案与解析

    EA->>E: POST /api/exams/:id/submit {answers{}}
    E->>D: exams.get(id)
    alt submitted_at 已存在
        E-->>EA: 200 首次结果（幂等，不重复写 attempts）
    else now >= expires_at
        E->>E: 按 expires_at 时刻内容判分，auto_submitted=1
    else 正常
        E->>E: 按 answers 判分
    end
    E->>D: begin tx
    loop 卷面每题
        E->>G: grade(question, answers[qid] ?? [])
        E->>D: attempts.insert(mode='exam', exam_id, user_answer, is_correct)
        alt 答错
            E->>D: wrong_book.upsertWrong（wrong_count+1, consecutive_correct=0）
        end
    end
    E->>D: exams.submit(score, passed, submitted_at, answers)
    E->>D: commit
    E-->>EA: 200 {score, total, passed, correct, wrongCount, unanswered, usedSec, autoSubmitted}
    EA->>EA: location = /result?exam=e_91c2
```

### 5.4 断点续练恢复

```mermaid
sequenceDiagram
    autonumber
    participant B as 浏览器
    participant HD as HomeDashboard(island)
    participant API as Hono routes/practice
    participant D as db

    B->>HD: 首屏渲染（client:load）
    HD->>API: GET /api/practice/resume
    API->>D: practice_groups.latestUnfinished(user_id)
    alt 有未完成组
        API-->>HD: {group:{id:g_7f3a, cursor:7, total:20, …}}
        HD->>B: 显示顶部细条「继续练习 · 第 8/20 题」+ 箭头
        B->>B: 点击 → /practice?resume=1
    else 无
        API-->>HD: {group:null}
        HD->>B: 隐藏「继续上次练习」，科目卡按钮文案「开始练习」
    end

    B->>API: GET /api/practice/groups/g_7f3a（practice 页挂载时）
    API->>D: group + questions(ids) + answeredQuestionIds
    API-->>B: {group, passages, questions, answeredQuestionIds}
    B->>B: 合并 localStorage['lt:progress:g_7f3a']（未提交的选项/标记）<br/>服务端 answeredQuestionIds 优先（已提交以服务端为准）
    B->>B: cursor = group.cursor → 渲染第 cursor+1 题
    Note over B: 若 group.finished_at 非空 → 直接跳 /result?group=g_7f3a
```

---

## 6. 判分与错题状态机

### 6.1 判分（`src/server/lib/grading.ts`，纯函数，可单测）

| 题型 | 规则 | 实现 |
|---|---|---|
| `single` | 所选与 answer 完全一致（单一元素） | `userAnswer.length===1 && userAnswer[0]===answer[0]` |
| `judge` | 同上，`["T"]`/`["F"]` | 同上 |
| `cloze` | 同上 | 同上 |
| `reading_judge` | 同上（T/F） | 同上 |
| `reading_choice` | 同上 | 同上 |
| `multiple` | **集合完全相等**（少选/多选/错选全错） | 去重后排序 + 长度相等 + 逐项相等 |
| 任何题型 | 空数组 = 未作答 → `is_correct=0`，且不计入 `answered`（跳过语义） | `grade()` 前先判空 |

```ts
// 签名（唯一入口，考试/练习共用）
export type GradeInput = { type: QuestionType; answer: string[] };
export function grade(q: GradeInput, userAnswer: string[]): boolean;
export function normalizeAnswer(raw: unknown, type: QuestionType): string[]; // API 层入参归一
```

### 6.2 错题状态机（`wrong_book`）

```
                答错（任意 mode）
   ┌───────────────────────────────────────────────┐
   │                                               ▼
[不在本 → 新建]  wrong_count=1, consecutive_correct=0, last_wrong_at=now, mastered_at=NULL
[待复习]        wrong_count+1, consecutive_correct=0, last_wrong_at=now
[已掌握]        mastered_at=NULL（重新入待复习）, wrong_count+1, consecutive_correct=0

   ┌── 在「错题重练」(origin='wrong') 中答对
   ▼
consecutive_correct += 1
  ├─ 1 → 仍待复习（列表显示「连对 1/2」）
  └─ 2 → mastered_at = now（移出待复习，保留历史；wrong_count 不清零）

普通练习答对 → 不改动 wrong_book（既不销号也不清零）
手动 /api/wrong/master → 直接 mastered_at = now（不校验 consecutive_correct）
```

**设计取舍说明（PRD Q4 的落地口径）**

1. **用独立列 `consecutive_correct` 而不是从 `attempts` 现算**。理由：现算需要「该题最近两条 attempt 是否都正确且都属 wrong 模式」的子查询，随数据增长变慢；且「中途答错清零」在 INSERT-only 的 attempts 上要靠窗口函数，D1 上不保证可用。一列计数器是 O(1) 且与 D1 完全兼容。
2. **只在 `origin='wrong'` 的组里累加**（PRD 附录 B：「在错题重练中连续答对 2 次」）。跨场次累计（不受 `practice_groups` 分组影响），因为计数存在 `wrong_book` 上。
3. **答错清零不区分模式**：任何模式下答错都清零连对计数——用户真实答错就是没掌握，这是最保守也最符合直觉的口径。
4. **已掌握后再错 → 重新入待复习并清零**（PRD Q4 推荐默认）。`wrong_count` 只增不减，作为历史强度指标。
5. 状态转换全部在 `POST /api/attempts` 的**同一事务**内完成；`POST /api/exams/:id/submit` 事务内只做「答错 upsert」，不做连对累加（考试不是错题重练）。

---

## 7. 前端架构

### 7.1 路由与页面职责

| 页面 | 路由 | 参数 | 职责边界 |
|---|---|---|---|
| 登录 | `/login` | `?next=` | 仅表单；不拉数据 |
| 首页 | `/` | — | 今日进度 + 科目卡 + 继续练习 + 专项抽屉（抽屉不新增路由） |
| 答题 | `/practice` | `?group=` / `?resume=1` / `?question=<qid>` | 一屏一题；判分；解析；篇章；答题卡 |
| 结果 | `/result` | `?group=` 或 `?exam=` | 只读汇总；「重练错题」→ `POST /api/practice/groups {mode:'wrong'}` |
| 错题 | `/wrong` | `?tab=wrong\|favorite` | 双 tab + 筛选 + 开始重练 |
| 考试 | `/exam` | `?id=`（可选，续考） | 组卷 → 计时 → 答题卡 → 交卷 |
| 我的 | `/me` | — | 账号操作 + 统计 + 14 天柱状图 |
| 题库管理 | `/admin/banks` | — | 纯 SSR 对账 |

### 7.2 island 间共享数据的方式

**结论：不做跨 island 全局状态。** 每个 island 自包含（自己的 fetch + 自己的 state），页面级共享只通过 URL 与 localStorage。

| 场景 | 手段 |
|---|---|
| 首页 → 答题 | 导航 `location.href = '/practice?resume=1'`；新页面重新拉数据（一次请求，避免跨页 store 复杂度） |
| 答题 ↔ 答题卡 ↔ 操作条 | **同一个 island（PracticeApp）内部的子组件**，通过 props + `useReducer` 共享；不跨 island |
| 考试 ↔ 计时器 ↔ 答题卡 | 同上，全在 `ExamApp` 内部 |
| 未提交进度 | `localStorage['lt:progress:<groupId>']`（`{answers:{qid:string[]}, cursor, marks:[]}`），提交成功后删除该键 |
| 考试草稿 | 服务端 `exams.answers`（每次交卷前不写库；中途退出靠 localStorage + 交卷时以客户端 answers 为准） |
| 当前用户邮箱 | Astro SSR 从 session 读出，直接渲染进 HTML（`/me` 无需再请求） |

`src/lib/store.ts` 是**极轻 store**（<40 行），只在单个 island 内使用，用于「多个子组件订阅同一份答题状态」：

```ts
// src/lib/store.ts
export function createStore<S>(initial: S) {
  let state = initial; const subs = new Set<(s: S) => void>();
  return {
    get: () => state,
    set: (patch: Partial<S> | ((s: S) => Partial<S>)) => { /* merge + notify */ },
    subscribe: (fn: (s: S) => void) => { subs.add(fn); return () => subs.delete(fn); },
  };
}
export function useStore<S>(store: Store<S>): S; // useSyncExternalStore
```
不引入 redux / zustand / jotai。

### 7.3 `practice` 状态机

```mermaid
stateDiagram-v2
    [*] --> boot
    boot --> loading: 读取 ?group / ?resume / ?question
    loading --> answering: 取组成功（cursor 定位）
    loading --> errorFetch: 取题/取组失败
    errorFetch --> loading: 重试
    answering --> submitting: 点选项（单选/判断/完型/阅读）或点「提交」（多选）
    submitting --> judged: 200 {correct, answer, explanation}
    submitting --> errorSubmit: 网络/500（选项保持已选，下一题禁用）
    errorSubmit --> submitting: 重试
    judged --> answering: 下一题（cursor+1）
    judged --> groupDone: 已是最后一题
    groupDone --> [*]: POST finish → /result?group=
    answering --> answering: 上一题 / 答题卡跳题（不丢已选）
    answering --> [*]: 返回首页（写 localStorage 进度）
```

- `judged` 状态**锁题**：选项 `pointer-events:none`、不可重复提交、`aria-disabled`。
- `errorSubmit` 时「下一题」禁用（防漏记 attempts，PRD 5.3 错误态）。
- 跳过（未作答直接「下一题」）不调 `/api/attempts`，只本地推进 cursor。

### 7.4 篇章题（passage group）数据形态与切换

```ts
// 服务端返回（GET /api/practice/groups/:id 或 POST /api/questions）
type PracticePayload = {
  group: PracticeGroup;
  passages: PassageDTO[];          // 只含本组涉及的篇章
  questions: QuestionDTO[];        // 已按 group.question_ids 顺序拍好
};

// 前端派生（useMemo）
type Section = { passageId: string; title: string; questionIndexes: number[] };
// sections = 按 questions 顺序切分「同 passageId 连续段」；passageId=null 的散题各成一段
```

| 行为 | 移动端 | 桌面 |
|---|---|---|
| 篇章区 | `PassagePanel` 折叠为「查看原文 + 前 3 行摘要」按钮；展开后 `height:70dvh` 可滚面板，题目区仍可操作（PRD Q7） | 左侧栏 46% 宽，独立滚动，常驻可见 |
| 进度 | `篇章名 · 第 X / 10 空`（`Section.questionIndexes` 内序号） | 同左 |
| 切换 | 答题卡抽屉内**按篇章分组**（组标题 + 题号网格） | 右栏答题卡按篇章分组 |

### 7.5 移动端抽屉与底部操作条的组件抽象

**三个复用点**：① practice 答题卡 ② exam 答题卡 ③ 首页专项选择。

```tsx
// src/islands/ui/BottomSheet.tsx —— 唯一抽屉实现
type BottomSheetProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  height?: 'auto' | '60dvh' | '70dvh' | '80dvh';  // 默认 60dvh
  footer?: React.ReactNode;      // 抽屉内独立滚动的底部区（如「开始重练」）
  children: React.ReactNode;
};
```
职责（PRD M1）：44px 抓手 + 遮罩点击关闭 + Esc + 打开时 `document.body.style.overflow='hidden'` + `role="dialog" aria-modal` + 焦点移入/归还 + `translateY(100%)→0`（`--dur-slide` 220ms `cubic-bezier(0.32,0.72,0,1)`，reduced-motion 时仅 60ms 透明度）+ 内容区 `overflow-y:auto` + 底部 `padding-bottom: var(--safe-b)`。

```tsx
// src/islands/ui/ActionBar.tsx —— 唯一底部操作条实现
type ActionBarProps = {
  left?: React.ReactNode; center?: React.ReactNode; right?: React.ReactNode;
  primary?: { label: string; onClick: () => void; loading?: boolean; disabled?: boolean };
  variant?: 'practice' | 'exam' | 'single';   // practice: 上一题/收藏/下一题；exam: 标记/答题卡(N/M)/交卷
};
```
规格（PRD M2）：`position:fixed; bottom:0; left:0; right:0; height:56px; padding-bottom:var(--safe-b); border-top:1px solid var(--color-line); background:#fff`；页面正文统一加 `pb-[calc(56px+var(--safe-b)+24px)]`。

`AnswerSheet` 与 `ExamSheet` 都是「网格 + 分组」的薄封装，内部共用 `SheetGrid`（题号单元 ≥44px，6–7 列）。

---

## 8. 设计令牌落地

### 8.1 `tailwind.config.mjs`（唯一令牌来源）

```js
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,ts,tsx}'],
  theme: {
    // 间距系统只保留 4/8/16/24/32 刻度（覆盖默认，防止工程师随手写 12px/20px）
    spacing: { 0: '0px', 1: '4px', 2: '8px', 4: '16px', 6: '24px', 8: '32px', px: '1px' },
    extend: {
      colors: {
        ink:      '#0A0A0C',
        'ink-2':  '#6D6D76',
        line:     '#E4E4E7',
        surface:  { DEFAULT: '#FFFFFF', 2: '#F7F7F8' },
        brand:    { DEFAULT: '#4F46E5', press: '#4338CA', soft: '#EEF2FF' },
        correct:  { DEFAULT: '#16A34A', soft: '#F0FDF4', line: '#BBF7D0' },
        wrong:    { DEFAULT: '#DC2626', soft: '#FEF2F2', line: '#FECACA' },
      },
      borderRadius: { DEFAULT: '6px', control: '6px', card: '8px' },
      fontSize: {
        // [size, { lineHeight, letterSpacing }]
        stem:   ['17px', { lineHeight: '1.7' }],   // 题干
        body:   ['16px', { lineHeight: '1.7' }],   // 正文/选项/解析
        aux:    ['13px', { lineHeight: '1.5' }],   // 辅助说明、chip
        tiny:   ['12px', { lineHeight: '1.4' }],   // 最小字号，不得更小
        num:    ['24px', { lineHeight: '1.15' }],  // 移动端数字
        numlg:  ['34px', { lineHeight: '1.1' }],   // 桌面数字 / 结果页分数
      },
      maxWidth: { content: '720px', page: '1040px' },
      transitionDuration: {          // ★ 全部指向 CSS 变量，reduced-motion 一处开关
        press: 'var(--dur-press)', tap: 'var(--dur-tap)', fade: 'var(--dur-fade)',
        judge: 'var(--dur-judge)', slide: 'var(--dur-slide)', count: 'var(--dur-count)',
        color: 'var(--dur-color)',
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.2,0,0,1)', sheet: 'cubic-bezier(0.32,0.72,0,1)' },
      boxShadow: { soft: '0 1px 2px rgba(10,10,12,0.04)' },
      screens: { md: '769px' },   // 唯一断点：>768 走桌面布局（默认 sm 等不使用）
    },
  },
  plugins: [],
};
```

> 动效对照（PRD 第 7 章 → 变量）：A1 `--dur-press:90ms` / A2 `--dur-tap:120ms` / A3 `--dur-judge:180ms`（颜色过渡用 `--dur-color:180ms`）/ A4 `--dur-fade:150ms` / A5 `--dur-fade:160ms`（用 fade + `translateY(4px)`）/ A6 `--dur-slide:240ms`（进度条专门用 `duration-[240ms]`）/ A7 `--dur-slide:220ms` + `ease-sheet` / A8 `--dur-count:400ms` / A9 `--dur-count:400ms` / A10 骨架 1.2s linear / A11 300ms fade+6px / A12 180ms scale / A13 `--dur-color:150ms` / A14 `--dur-fade:120ms`。

### 8.2 `src/styles/global.css` 要点

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

:root {
  /* 动效（唯一开关） */
  --dur-press: 90ms; --dur-tap: 120ms; --dur-fade: 150ms; --dur-judge: 180ms;
  --dur-slide: 220ms; --dur-count: 400ms; --dur-color: 180ms;
  /* 移动端安全区 */
  --safe-t: env(safe-area-inset-top, 0px);
  --safe-b: env(safe-area-inset-bottom, 0px);
  --bar-h: 56px;
}

/* ② 全局降级：一处开关，全站生效 */
@media (prefers-reduced-motion: reduce) {
  :root {
    --dur-press: 0ms; --dur-tap: 60ms; --dur-fade: 60ms; --dur-judge: 60ms;
    --dur-slide: 0ms; --dur-count: 0ms; --dur-color: 60ms;   /* 颜色切换保留可辨识性 */
  }
  *, *::before, *::after { animation-duration: 1ms !important; animation-iteration-count: 1 !important; }
  .skeleton::after { animation: none !important; }           /* A10 → 静态灰块 */
}

html { -webkit-text-size-adjust: 100%; }
body {
  min-height: 100vh;                 /* ① 老浏览器兜底 */
  min-height: 100dvh;                /* ① 移动端真实视口 */
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
               "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color: #0A0A0C; background: #FFFFFF;
  overflow-x: hidden;                /* 320px 无横向滚动 */
}

/* 底部固定条 + 正文留白 */
.app-main { padding-bottom: calc(var(--bar-h) + var(--safe-b) + 24px); }
.fixed-bar { position: fixed; inset: auto 0 0 0; padding-bottom: var(--safe-b);
             background: #fff; border-top: 1px solid #E4E4E7; }

/* 键盘可达焦点 */
:focus-visible { outline: 2px solid #4F46E5; outline-offset: 2px; border-radius: 4px; }

/* 骨架微光（A10） */
.skeleton { position: relative; overflow: hidden; background: #F7F7F8; border-radius: 6px; }
.skeleton::after { content: ''; position: absolute; inset: 0;
  background: linear-gradient(90deg, transparent, rgba(10,10,12,0.04), transparent);
  animation: shimmer 1.2s linear infinite; }
@keyframes shimmer { from { transform: translateX(-100%); } to { transform: translateX(100%); } }

/* 横屏（M6）：题干/选项左右分栏 */
@media (orientation: landscape) and (max-height: 520px) {
  .q-landscape { display: grid; grid-template-columns: 55fr 45fr; gap: 16px; }
}
```

### 8.3 `prefers-reduced-motion` 全局降级策略

| 动效类别 | 机制 | 实现位置 |
|---|---|---|
| 位移/缩放（抽屉/分数/收藏/切题位移） | 变量归零 → 仅 60ms 透明度 | `--dur-slide/--dur-fade` |
| count-up / 进度条 / 科目卡进度 | 变量归零 → 直接终值 | `--dur-count` + JS 里 `matchMedia('(prefers-reduced-motion: reduce)').matches` 分支（`src/lib/motion.ts` 暴露 `prefersReducedMotion()`） |
| 骨架微光 | 停止循环，静态灰块 | `global.css` `.skeleton::after { animation: none }` |
| 颜色过渡（判分、倒计时转红） | 保留 60ms（状态可辨识性不可取消） | `--dur-color` |
| 判分图标淡入 | 保留但立即显示 | `--dur-judge` |

JS 侧唯一读取点：`src/lib/motion.ts`

```ts
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
```

---

## 9. 任务列表（19 个，按依赖排序）

| ID | 任务 | 改动文件 | 依赖 | 可并行组 | 优先级 |
|---|---|---|---|---|---|
| **T01** | **项目基础设施**：package.json 脚本、astro/node/react/tailwind 配置、tsconfig、.env.example、.gitignore、README 骨架 | `package.json` `astro.config.mjs` `tsconfig.json` `tailwind.config.mjs` `postcss.config.mjs` `.env.example` `.gitignore` `src/env.d.ts` | — | G1 | P0 |
| **T02** | **设计令牌与静态布局**：全局 CSS（变量/安全区/骨架/focus/降级）、三个 layout、AppHeader、Skeleton/EmptyLine/StatNumber/SubjectCard | `src/styles/global.css` `src/layouts/*.astro` `src/components/{AppHeader,Skeleton,EmptyLine,StatNumber,SubjectCard}.astro` | T01 | G1 | P0 |
| **T03** | **数据层**：`001_init.sql`（12 表 + 索引 + subjects 种子）、连接单例（WAL/busy_timeout）、迁移执行器、`tx()` | `migrations/001_init.sql` `src/server/db/index.ts` `src/server/db/migrate.ts` | T01 | G2 | P0 |
| **T04** | **服务端骨架**：Hono 装配、`{data,error}` 封装、错误中间件、zod 校验助手、`src/pages/api/[...path].ts`、health 路由 | `src/server/app.ts` `src/server/env.ts` `src/server/respond.ts` `src/server/middleware/error.ts` `src/server/routes/health.ts` `src/pages/api/[...path].ts` `src/shared/{types,constants}.ts` | T01,T03 | G2 | P0 |
| **T05** | **认证**：PBKDF2、session 签发/校验/滑动续期、login 限流、auth 四接口、`/login` 页 + LoginForm island、`create-user.mjs`、`reset-password.mjs` | `src/server/lib/{password,session,time}.ts` `src/server/middleware/auth.ts` `src/server/routes/auth.ts` `src/server/db/{users,sessions,login-attempts}.ts` `src/pages/login.astro` `src/islands/LoginForm.tsx` `scripts/{create-user,reset-password}.mjs` | T04 | G3 | P0 |
| **T06** | **题库解析**：docx 读写库、文本归一、自控解析、英语解析（完型/阅读判断/阅读选择 + 待补充 140 题）、生成 4 个 JSON | `scripts/lib/{docx,text}.mjs` `scripts/parse-autocontrol.mjs` `scripts/parse-english4.mjs` `data/banks/{autocontrol,english4,manifest}.json` `data/pending/english4-no-answer.json` | T01 | G3 | P0 |
| **T07** | **导入与对账脚本**：`verify-banks.mjs`（硬断言 283/140/答案分布）、`import-banks.mjs`（幂等 upsert + import_logs + 对账报告） | `scripts/verify-banks.mjs` `scripts/import-banks.mjs` `src/server/db/{questions,passages,banks}.ts`（写入部分） | T03,T06 | G4 | P0 |
| **T08** | **取题与练习组 API**：questions.pick（顺序/随机/专项/篇章整篇）、DTO 白名单、practice 五接口 | `src/server/db/{questions,subjects,practice-groups}.ts` `src/server/routes/{questions,subjects,practice}.ts` | T04,T07 | G4 | P0 |
| **T09** | **判分 / attempts / 错题机**：`grading.ts`（纯函数）、`POST /api/attempts` 事务、连对销号、组计数推进 | `src/server/lib/grading.ts` `src/server/db/{attempts,wrong-book}.ts` `src/server/routes/attempts.ts` | T08 | G5 | P0 |
| **T10** | **错题本与收藏 API**：列表/汇总/筛选/标记已掌握、收藏增删查 | `src/server/routes/{wrong,favorites}.ts` `src/server/db/favorites.ts`（extend wrong-book） | T09 | G5 | P0 |
| **T11** | **模拟考试 API**：组卷（`papers.ts`）、开考/续考/草稿/交卷幂等/超时判分/结果 | `src/server/lib/papers.ts` `src/server/db/exams.ts` `src/server/routes/exams.ts` | T09 | G6 | P0 |
| **T12** | **统计与题库管理 API**：`/api/stats`（按科目 + 今日 + 14 天）、`/api/banks`（对账/待补充/导入记录） | `src/server/db/{stats,banks}.ts` `src/server/routes/{stats,banks}.ts` | T08 | G6 | P0 |
| **T13** | **前端基础设施**：api fetch 封装、store、useAsync/useMedia/storage/format、island UI 原语（BottomSheet/ActionBar/SegmentedTabs/ChipRow/ProgressBar/Skeleton/ErrorLine） | `src/lib/*.ts` `src/islands/ui/*.tsx` | T02 | G7 | P0 |
| **T14** | **首页**：index.astro + HomeDashboard（今日进度 count-up、继续练习条、科目卡动作）+ TopicSheet 专项抽屉 | `src/pages/index.astro` `src/islands/{HomeDashboard,TopicSheet}.tsx` | T05,T12,T13 | G7 | P0 |
| **T15** | **答题页（核心）**：practice.astro + PracticeApp 状态机 + 7 个 practice 子组件（含篇章面板与答题卡） | `src/pages/practice.astro` `src/islands/PracticeApp.tsx` `src/islands/practice/*.tsx` | T09,T13 | G8 | P0 |
| **T16** | **结果页 + 错题本/收藏页**：result.astro + ResultView；wrong.astro + WrongBoard（双 tab/chip 筛选/开始重练） | `src/pages/{result,wrong}.astro` `src/islands/{ResultView,WrongBoard}.tsx` | T10,T15 | G8 | P0 |
| **T17** | **模拟考试页**：exam.astro + ExamApp + 4 个 exam 子组件（确认卡/计时/答题卡/交卷确认） | `src/pages/exam.astro` `src/islands/ExamApp.tsx` `src/islands/exam/*.tsx` | T11,T13 | G9 | P0 |
| **T18** | **我的 + 题库管理页**：me.astro（SSR 账号行）+ MeStats/DailyBars/ChangePasswordForm；admin/banks.astro（纯 SSR）+ AuditTable/PendingBanks/ImportLogList | `src/pages/{me,admin/banks}.astro` `src/islands/{MeStats,DailyBars,ChangePasswordForm}.tsx` `src/components/{AuditTable,PendingBanks,ImportLogList}.astro` | T12,T13 | G9 | P0 |
| **T19** | **收尾与验收**：移动端走查修正（320px/安全区/44px/dvh）、14 项动效与 reduced-motion 逐项核对、三个测试文件、冒烟脚本、README 定稿 | `tests/{grading,parsers,api.smoke}.mjs` `src/styles/global.css`（微调）`README.md` `package.json`（test 脚本） | T14,T16,T17,T18 | G10 | P0 |

**并行组说明**：G1(T01,T02) → G2(T03,T04) → G3(T05,T06 可并行) → G4(T07,T08) → G5(T09,T10) / G6(T11,T12) → G7(T13,T14) → G8(T15,T16) → G9(T17,T18) → G10(T19)。同一组内任务无相互依赖，可两人同时开工；T13 是所有页面的前置，务必在 G7 起点先完成。

**关键路径**：T01 → T03 → T04 → T08 → T09 → T15 → T16 → T19（答题页是最大单体，T15 建议给最熟的人）。

---

## 10. 依赖包清单（16 个）

### dependencies（7）

| 包 | 版本 | 用途 |
|---|---|---|
| `astro` | ^5.2.0 | SSR 框架、页面路由、island 注水 |
| `@astrojs/node` | ^9.1.0 | standalone 适配器（本地单进程） |
| `@astrojs/react` | ^4.1.0 | React island 集成 |
| `react` / `react-dom` | ^18.3.1 | island 运行时（Astro 5 官方支持 18） |
| `hono` | ^4.6.0 | API 路由、中间件、Web 标准 Request/Response |
| `better-sqlite3` | ^12.0.0 | 同步 SQLite 驱动（已验证本机可装可跑） |
| `zod` | ^3.23.8 | 请求体校验（服务端专用，不进前端 bundle） |

### devDependencies（9）

| 包 | 版本 | 用途 |
|---|---|---|
| `typescript` | ^5.6.0 | 类型检查 |
| `tailwindcss` | ^3.4.14 | 样式 + 设计令牌（**锁 3.4，不上 v4**） |
| `postcss` | ^8.4.47 | Tailwind 依赖 |
| `autoprefixer` | ^10.4.20 | 前缀 |
| `@types/react` / `@types/react-dom` | ^18.3.11 / ^18.3.1 | React 类型 |
| `@types/better-sqlite3` | ^7.6.11 | 驱动类型 |
| `@types/node` | ^22.7.0 | Node API 类型（`node:crypto`） |
| `jszip` | ^3.10.1 | 解析 docx（zip 容器） |
| `fast-xml-parser` | ^4.5.0 | 解析 `word/document.xml` |

### 一条命令

```bash
pnpm add astro@^5.2.0 @astrojs/node@^9.1.0 @astrojs/react@^4.1.0 react@^18.3.1 react-dom@^18.3.1 hono@^4.6.0 better-sqlite3@^12.0.0 zod@^3.23.8 \
&& pnpm add -D typescript@^5.6.0 tailwindcss@^3.4.14 postcss@^8.4.47 autoprefixer@^10.4.20 @types/react@^18.3.11 @types/react-dom@^18.3.1 @types/better-sqlite3@^7.6.11 @types/node@^22.7.0 jszip@^3.10.1 fast-xml-parser@^4.5.0
```

**明确不引入**：MUI/AntD/shadcn、framer-motion/GSAP、redux/zustand/jotai/nanostores、dayjs/date-fns、bcrypt/argon2、Prisma/Drizzle/kysely、axios、react-router。

`package.json` scripts：

```json
{
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "start": "node ./dist/server/entry.mjs",
    "migrate": "node scripts/migrate.mjs",
    "parse:banks": "node scripts/parse-autocontrol.mjs && node scripts/parse-english4.mjs",
    "verify:banks": "node scripts/verify-banks.mjs",
    "import:banks": "node scripts/import-banks.mjs",
    "create-user": "node scripts/create-user.mjs",
    "setup": "pnpm migrate && pnpm parse:banks && pnpm verify:banks && pnpm import:banks",
    "test": "node --test tests/"
  }
}
```

> `scripts/migrate.mjs` 只是把 `src/server/db/migrate.ts` 的迁移逻辑以 ESM 方式暴露给 CLI（复用一个 SQL 文件）；服务启动时也会自动执行，两者幂等。

---

## 11. 共享约定

### 11.0 类与接口关系图（数据模型 + 服务类）

> 单独文件：`docs/class-diagram.mermaid`

```mermaid
classDiagram
    direction LR

    class Subject {
      +string id
      +string name
      +string slug
      +number sortOrder
    }
    class Passage {
      +string id
      +string subjectId
      +PassageType type
      +string title
      +string content
      +string sourceNote
      +number sortOrder
    }
    class Question {
      +string id
      +string subjectId
      +string passageId
      +QuestionType type
      +string stem
      +Option[] options
      +string[] answer
      +string explanation
      +string source
      +number sortOrder
      +getWithAnswer(id)$ Question
      +toDTO(row)$ QuestionDTO
    }
    class QuestionDTO {
      +string id
      +QuestionType type
      +string stem
      +Option[] options
      +string passageId
      +number index
    }
    class Option {
      +string key
      +string text
    }
    class User {
      +string id
      +string email
      +string passwordHash
      +string createdAt
      +string lastLoginAt
    }
    class Session {
      +string id
      +string userId
      +string expiresAt
      +string userAgent
    }
    class LoginAttempt {
      +number id
      +string ip
      +boolean succeeded
      +string createdAt
    }
    class PracticeGroup {
      +string id
      +string userId
      +string subjectId
      +QuestionType type
      +PracticeMode mode
      +AttemptMode origin
      +string[] questionIds
      +number total
      +number cursor
      +number answered
      +number correct
      +string finishedAt
    }
    class Attempt {
      +string id
      +string userId
      +string questionId
      +string groupId
      +string examId
      +string[] userAnswer
      +boolean isCorrect
      +AttemptMode mode
      +string createdAt
    }
    class WrongBookEntry {
      +string userId
      +string questionId
      +number wrongCount
      +number consecutiveCorrect
      +string lastWrongAt
      +string masteredAt
    }
    class Favorite {
      +string userId
      +string questionId
      +string createdAt
    }
    class Exam {
      +string id
      +string userId
      +string subjectId
      +ExamSection[] sections
      +string[] questionIds
      +map answers
      +number score
      +number total
      +number passLine
      +number durationSec
      +string startedAt
      +string expiresAt
      +string submittedAt
      +boolean autoSubmitted
    }
    class ExamSection {
      +QuestionType type
      +string label
      +number count
      +number points
      +number subtotal
    }
    class ImportLog {
      +string id
      +string file
      +number questionCount
      +string status
      +string createdAt
    }

    class AuthService {
      +login(email, password) Session
      +verifySession(token) User
      +touch(token) void
      +logout(token) void
      +changePassword(userId, old, next) number
    }
    class PasswordLib {
      +hash(plain) string
      +verify(plain, stored) boolean
    }
    class GradingLib {
      +grade(q, userAnswer) boolean
      +normalizeAnswer(raw, type) string[]
    }
    class PaperLib {
      +buildPaper(subjectId) Paper
    }
    class QuestionRepo {
      +pickSequential(filter) string[]
      +pickRandom(filter, excludeRecent) string[]
      +pickWholePassage(passageId) string[]
      +fetchDTOs(ids) QuestionDTO[]
      +passagesByIds(ids) PassageDTO[]
      +countByType(subjectId) TypeCount[]
    }
    class PracticeRepo {
      +create(group) PracticeGroup
      +get(id, userId) PracticeGroup
      +touchCursor(id, cursor, answered, correct) void
      +finish(id) void
      +latestUnfinished(userId) PracticeGroup
    }
    class AttemptService {
      +submit(userId, questionId, answer, groupId) AttemptResult
    }
    class WrongBookRepo {
      +upsertWrong(userId, questionId, at) WrongBookEntry
      +markCorrect(userId, questionId, at) WrongBookEntry
      +master(userId, questionId, at) void
      +list(filter) WrongItem[]
      +summary(userId) WrongSummary
    }
    class ExamService {
      +create(userId, subjectId, durationMin) Exam
      +active(userId) Exam
      +submit(userId, examId, answers) ExamResult
    }
    class StatsRepo {
      +perSubject(userId) SubjectStats[]
      +today(userId, tzOffset) Today
      +daily(userId, days, tzOffset) DailyPoint[]
    }
    class BankAuditRepo {
      +auditCounts() AuditRow[]
      +importLogs(limit) ImportLog[]
    }

    Subject "1" --> "*" Passage : 拥有
    Subject "1" --> "*" Question : 拥有
    Passage "1" --> "0..*" Question : 承载（完型10空/阅读5题）
    Question "1" --> "0..6" Option : options JSON
    Question ..> QuestionDTO : 白名单投影（去掉 answer）
    User "1" --> "*" Session : 登录态
    User "1" --> "*" PracticeGroup : 拥有
    PracticeGroup "1" --> "*" Attempt : 记录
    Question "1" --> "*" Attempt : 被作答
    Question "1" --> "0..1" WrongBookEntry : 错题状态
    Question "1" --> "0..1" Favorite : 收藏
    User "1" --> "*" Exam : 拥有
    Exam "1" --> "*" ExamSection : 卷面结构
    Exam "1" --> "*" Attempt : exam_id 回填
    LoginAttempt ..> User : 限流参考
    ImportLog ..> Subject : 导入记录

    AuthService ..> PasswordLib
    AuthService ..> Session
    QuestionRepo ..> Question
    PracticeRepo ..> PracticeGroup
    AttemptService ..> GradingLib
    AttemptService ..> Attempt
    AttemptService ..> WrongBookRepo
    AttemptService ..> PracticeRepo
    ExamService ..> PaperLib
    ExamService ..> GradingLib
    ExamService ..> Exam
    StatsRepo ..> Attempt
    BankAuditRepo ..> ImportLog
```

### 11.1 TypeScript 类型（`src/shared/types.ts`）

```ts
// ---------- 枚举 ----------
export type QuestionType =
  | 'single' | 'multiple' | 'judge' | 'cloze' | 'reading_judge' | 'reading_choice';
/** API 层聚合别名：'reading' 匹配 reading_judge | reading_choice */
export type QuestionTypeFilter = QuestionType | 'reading';

export type PassageType = 'cloze' | 'reading_judge' | 'reading_choice';
export type PracticeMode = 'sequential' | 'random' | 'special' | 'wrong' | 'favorite';
export type AttemptMode = 'practice' | 'wrong' | 'exam';
export type WrongStatus = 'pending' | 'mastered';
export type SubjectId = 'autocontrol' | 'english4';

export type ErrorCode =
  | 'UNAUTHORIZED' | 'INVALID_INPUT' | 'NOT_FOUND' | 'CONFLICT'
  | 'RATE_LIMITED' | 'EXAM_EXPIRED' | 'INTERNAL';

// ---------- 记录 ----------
export interface User { id: string; email: string; createdAt: string; updatedAt: string; lastLoginAt: string | null }
export interface Subject { id: SubjectId; name: string; slug: string; sortOrder: number }

export interface Option { key: string; text: string }

export interface Passage {
  id: string; subjectId: SubjectId; type: PassageType;
  title: string; content: string; sourceNote: string | null; source: string | null; sortOrder: number;
}

export interface Question {
  id: string; subjectId: SubjectId; passageId: string | null; type: QuestionType;
  stem: string; options: Option[]; answer: string[];   // ← 仅服务端内部使用
  explanation: string | null; source: string | null; sortOrder: number;
}

// ---------- 传输 DTO（★ 前端永远拿不到 answer/explanation） ----------
export type QuestionDTO = Pick<Question,
  'id' | 'type' | 'stem' | 'options' | 'passageId' | 'sortOrder'> & { index: number };
export type PassageDTO = Pick<Passage, 'id' | 'type' | 'title' | 'content' | 'sourceNote'>;

export interface Attempt {
  id: string; userId: string; questionId: string;
  groupId: string | null; examId: string | null;
  userAnswer: string[]; isCorrect: boolean; mode: AttemptMode; createdAt: string;
}

export interface WrongBookEntry {
  userId: string; questionId: string; wrongCount: number;
  consecutiveCorrect: number; lastWrongAt: string; masteredAt: string | null; updatedAt: string;
}

export interface PracticeGroup {
  id: string; userId: string; subjectId: SubjectId;
  type: QuestionType | null; mode: PracticeMode; origin: AttemptMode;
  passageId: string | null; questionIds: string[]; total: number;
  cursor: number; answered: number; correct: number;
  finishedAt: string | null; createdAt: string; updatedAt: string;
}

export interface ExamSection { type: QuestionType; label: string; count: number; points: number; subtotal: number }
export interface Exam {
  id: string; userId: string; subjectId: SubjectId;
  paper: { sections: ExamSection[]; points: Record<string, number> };
  questionIds: string[]; answers: Record<string, string[]>;
  score: number | null; total: number; passed: number | null; passLine: number;
  durationSec: number; startedAt: string; expiresAt: string;
  submittedAt: string | null; autoSubmitted: boolean; createdAt: string;
}

// ---------- 统计 ----------
export interface SubjectStats {
  subjectId: SubjectId; name: string;
  questionCount: number; attempted: number; correct: number; accuracy: number;
  wrongPending: number; wrongMastered: number;
}
export interface Stats {
  totals: { attempted: number; correct: number; accuracy: number; wrongPending: number };
  today:  { attempted: number; correct: number; accuracy: number; wrongPending: number };
  bySubject: SubjectStats[];
  daily: Array<{ date: string; attempted: number; correct: number }>;
}

// ---------- 响应用包 ----------
export type ApiResponse<T> =
  | { data: T; error: null }
  | { data: null; error: { code: ErrorCode; message: string; details?: unknown } };
```

### 11.2 id 命名规则

| 对象 | 前缀 | 格式 | 示例 |
|---|---|---|---|
| 自控 判断 | `ac-judge-` | 3 位序号（1..139） | `ac-judge-001` … `ac-judge-139` |
| 自控 单选 | `ac-single-` | 3 位序号（1..100） | `ac-single-001` … `ac-single-100` |
| 自控 多选 | `ac-multiple-` | 3 位序号（1..44） | `ac-multiple-001` … `ac-multiple-044` |
| 英语 完型 | `en-cloze-<pn>-q<qn>` | 篇 2 位 + 题 2 位 | `en-cloze-01-q01` … `en-cloze-07-q10` |
| 英语 阅读判断 | `en-rjudge-<pn>-q<qn>` | 5 题/篇 | `en-rjudge-03-q05` |
| 英语 阅读选择 | `en-rchoice-<pn>-q<qn>` | 5 题/篇 | `en-rchoice-07-q04` |
| 篇章 | `en-cloze-01` / `en-rjudge-01` / `en-rchoice-01` | 类型 + 2 位篇序 | `en-cloze-03` |
| 科目 | 固定 | slug | `autocontrol` / `english4` |
| 练习组 | `g_` | 8 位 base36 | `g_7f3a9c21` |
| 考试 | `e_` | 8 位 base36 | `e_91c2ab07` |
| 作答 | `a_` | 8 位 base36 | `a_3d81f0ce` |
| 用户 | `u_` | 8 位 base36 | `u_1` |
| 导入记录 | `imp_` | 8 位 base36 | `imp_0b71e2aa` |

> 篇内序号必须来自**解析顺序**，不能用 `From: U8L3 P121`（有重复值）。`sort_order` 与 id 序号解耦：`ac-judge-001..139` → 1..139，`ac-single` → 140..239，`ac-multiple` → 240..283；英语 → 284..423。

### 11.3 时间

- 全部时间列 `TEXT`，存 **UTC ISO-8601 毫秒精度**：`new Date().toISOString()` → `2026-11-30T04:12:33.512Z`。
- 「今天」与「最近 14 天」按**客户端时区**切日：请求带 `tzOffset`（分钟，UTC+8 为 `-480`），服务端用 `created_at` 换算后 `GROUP BY date`。
- 展示一律走 `Intl.DateTimeFormat('zh-CN', …)`（`src/lib/format.ts`），不引 dayjs。
- 倒计时/用时全部由「两个 UTC 时间戳相减」得出，不依赖本地时钟漂移（考试以 `expires_at` 为基准）。

### 11.4 错误码枚举

| code | HTTP | 触发 | 前端行为 |
|---|---|---|---|
| `UNAUTHORIZED` | 401 | 无/过期 session、登录失败 | 跳 `/login?next=`；登录页显示一行红字 |
| `INVALID_INPUT` | 400 | zod 校验失败、答案格式错、新密码 <10 位 | 行内报错 |
| `NOT_FOUND` | 404 | 组/考试/题目不存在 | 一行错误 + 重试 |
| `CONFLICT` | 409 | 已有未交卷考试、组已结组 | 弹确认/提示 |
| `EXAM_EXPIRED` | 409 | 交卷时已超时 | 提示「已按超时时刻判分」并跳结果页 |
| `RATE_LIMITED` | 429 | 登录失败 ≥5 次/15 分钟 | 「尝试次数过多，请 15 分钟后再试」 |
| `INTERNAL` | 500 | 未捕获异常 | 「服务异常，重试」；错误详情只进服务端日志 |

### 11.5 前端 fetch 封装签名（`src/lib/api.ts`）

```ts
export class ApiError extends Error {
  constructor(readonly code: ErrorCode, readonly status: number,
              message: string, readonly details?: unknown) { super(message); }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  json?: unknown;            // 自动 JSON.stringify + content-type
  signal?: AbortSignal;
}

/** 解包 {data,error}；非 2xx 或 error 非空 → throw ApiError。401 自动跳登录。 */
export async function api<T>(path: string, opts?: ApiOptions): Promise<T>;

// 便捷封装
export const apiGet    = <T>(path: string, signal?: AbortSignal) => api<T>(path, { signal });
export const apiPost   = <T>(path: string, json?: unknown)      => api<T>(path, { method: 'POST', json });
export const apiDelete = <T>(path: string)                      => api<T>(path, { method: 'DELETE' });
```

401 处理（唯一位置）：`location.assign('/login?next=' + encodeURIComponent(location.pathname + location.search))`。

### 11.6 其他横切约定

| 项 | 约定 |
|---|---|
| localStorage 键 | `lt:progress:<groupId>`（未提交进度）、`lt:exam:marks:<examId>`（标记题）、`lt:seen:home`（A8 只播一次）。**不存答案、不存统计** |
| 组件命名 | Astro 静态组件 `PascalCase.astro`（`components/`），island `PascalCase.tsx`（`islands/`），页面级子组件放 `islands/<domain>/` |
| 响应断言 | 所有 `db/*.ts` 的读函数返回**已映射的 DTO**，`answer` 只由 `getWithAnswer(id)` 单题取出 |
| 事务 | 多表写必须 `db.transaction()`（attempts + wrong_book + groups；exams + attempts + wrong_book） |
| 日志 | `console.error('[api]', requestId, err)`；不打印密码、token、答案表 |
| 中文文案 | 全部集中在页面/island 常量，不散落在服务端（服务端只返回 `message`） |

---

## 12. 风险与取舍

| # | 风险 | 影响 | 应对 |
|---|---|---|---|
| **R1** | **Astro SSR + Hono catch-all 的接线坑**：`src/pages/api/[...path].ts` 必须 `export const prerender = false`；`ALL` 需把 `request` 原样传入 `app.fetch`；body 只能读一次 | 全部 API 403/空响应 | ① 唯一入口文件、不新增 `pages/api/**`；② `vite.ssr.external: ['better-sqlite3']`；③ Hono app 挂 `globalThis.__lt_app` 防 HMR 重复建连；④ T04 完成后立即用 `GET /api/health` 打通（不要等所有路由写完） |
| **R2** | **题库解析歧义**：阅读选择篇章正文里有 `A  India`、`B  Poland` 这类小标题，与选项行同形；完型两篇 `From:` 与标题重复；全角 `．` / NBSP / 行内答案靠多空格 | 题量对不上、答案错位 | 硬规则：**「第一道小题行之前的全部段落 = 篇章正文」**，选项只归属最近一条小题行；`verify-banks.mjs` 对 283/140/139/100/44/7×10/7×5/7×5 **硬断言**，任何一篇字母数 ≠ 小题数 → 整篇失败、非 0 退出，**绝不静默丢题** |
| **R3** | **better-sqlite3 是同步 API + 单连接**：长查询会阻塞整个 Hono 事件循环 | 并发体验卡顿 | ① WAL + `busy_timeout=5000`；② 每个写操作都是短事务，事务内不做字面量拼装/循环大查询；③ 取题一律 `LIMIT ≤100`；④ 单用户场景下这是可接受取舍（换来零连接池复杂度） |
| **R4** | **SSR 首屏与 island 注水时序**：island 挂载后才 fetch，会出现「SSR 骨架 → 注水后骨架 → 数据」三段式闪烁 | LCP 与观感 | ① island 的 loading 态 HTML **与骨架尺寸逐像素一致**（PRD 通用状态）；② 进度条/操作条在 SSR 阶段就渲染真实结构（不整页白屏）；③ 关键页面只发 1 个请求（`POST /api/practice/groups` 一次返回组+篇章+题），避免请求瀑布；④ `/admin/banks` 与 `/me` 的账号行走 SSR 零请求 |
| **R5** | **移动端 100vh 与安全区**：iOS Safari 地址栏导致 `vh` 抖动、home indicator 压住底部主按钮 | 主按钮点不到（P0-C1 硬验收） | ① 只用 `100dvh`（附 `100vh` 兜底）；② 底部条 `padding-bottom: env(safe-area-inset-bottom)`；③ 正文 `padding-bottom: calc(56px + var(--safe-b) + 24px)`；④ `viewport-fit=cover`；⑤ T19 必须真机走 iPhone SE + 刘海机型 |
| **R6** | **答案泄露**：任一取题接口误带 `answer` 就作废「考试不显示答案」与 S3 判分验收 | 产品红线 | 类型层 DTO 不含该字段 + `db/questions.ts` 显式列白名单 + `tests/api.smoke.mjs` 断言 `GET /api/questions` 响应体不含 `"answer"` 字串（含考试详情接口） |
| **R7** | **平移到 D1 的差异**：`better-sqlite3` 同步接口 → D1 异步 `prepare().bind().all()`；`AUTOINCREMENT`、`CHECK` 在 D1 可用但 `login_attempts.id` 自增会在迁移时需要适配；WAL/PRAGMA 不可用 | 迁移改造成本 | ① db 层全部收敛在 `src/server/db/*.ts`，每个函数体只有 SQL（改 async/await 即可）；② 迁移 SQL 不用触发器/RETURNING/`json_*` 高级函数；③ `GROUP BY date` 用字符串前缀 `substr(created_at,1,10)` 而非 `date()`（D1 行为更可控）；④ 已在 3.2 注释中标注兼容约束 |
| **R8** | **19 个任务的顺序错配**：T13（前端原语）被 4 个页面依赖，若排在后面会阻塞 4 条线 | 工期 | 并行组表已标明：T13 是 G7 的起点，T12 完成即可开工 T14，T09 完成即可开工 T15（不等 T11/T12） |

### 明确的取舍（已决策，不再讨论）

| 取舍 | 选择 | 理由 |
|---|---|---|
| 断点续练存服务端还是 localStorage | **服务端 `practice_groups` 为准，localStorage 只存未提交的选项** | PRD 数据持久化：清缓存不丢进度；换设备能续（`practice_groups` 带 user_id） |
| 结果页数据现算还是落表 | **现算**（`attempts` + `questions` join） | 423 题量级，一次查询 <5ms；落结果表会引入一致性维护成本 |
| 判分放前后端哪边 | **只在服务端** | 答案不下发是红线，前端无法判分 |
| 考试草稿是否逐题落库 | **不落库**（只 `localStorage`），交卷时一次性提交 | 减少写放大；中途退出靠 `GET /api/exams/:id` 恢复题面 + 本地 answers |
| 错题连对计数 | 独立列 `consecutive_correct` | 见 6.2 取舍说明 |
| 阅读判断/选择是否拆成两个 type | **拆**（`reading_judge` / `reading_choice`，`reading` 为 API 别名） | 组卷必须区分 10 题阅读判断与 20 题阅读选择（PRD 8.1） |
| 判断题是否给 options | **不给**（`[]`），答案存 `["T"]`/`["F"]`，前端按 type 渲染「正确/错误」两行 | 与开发文档「answer 统一数组」一致，且避免两套选项文本冗余 |

---

## 13. 待明确事项

| # | 事项 | 现状处理 | 需要谁确认 |
|---|---|---|---|
| 1 | PRD 附录 B 题型枚举 5 值，本设计扩为 6 值（`reading_judge`/`reading_choice` + `reading` 别名） | 已按 6 值实现，API 入参兼容 `type=reading` | 主理人（如需严格 5 值，改为 `passages.type` 判别 + join，代价是组卷 SQL 变复杂） |
| 2 | 英语「完型 7 篇」中有两篇共用 `From: U2L2 P23` 且同名 `Close Encounters` | 篇 id 用解析顺序（`en-cloze-01/02`），`source_note` 保留原文标记，`sort_order` 递增 | 无需确认；若实为同一篇重复录入，需人工删一篇（题量会变 70→60，与 PRD 冲突，**按 PRD 保留 7 篇**） |
| 3 | 模拟考的分值配比与时长（PRD Q1/Q2） | 按 PRD 默认值写入 `constants.ts` 的 `EXAM_PRESETS`，可一处改全站生效 | 主理人接到正式考试信息后替换 |
| 4 | 「今日进度」时区 | 默认 `tzOffset=-480`（UTC+8），前端传 `-new Date().getTimezoneOffset()` | 无需确认（单用户在国内） |
| 5 | 数据备份（PRD Q12） | V1 不实现代码，仅在 README 写明 `cp data/liantiange.db` 手动备份 | 无需确认 |
| 6 | 错题本是否需要「全部重练」上限 | 默认一次最多 20 题（`PAGE_SIZE`），超出按最近做错取前 20 | 无需确认 |

---

## 附录 · 解析规则契约（供 T06 实现直接对照）

| 文件 | 规则 |
|---|---|
| `autocontrol.docx` | 遍历 `[T]` 行，跳过表头（`题　目 \| 答　案`）。`cell[1]` 为 `对/错` → `judge` + `["T"]/["F"]` + `options:[]`；匹配单字母 `A-E` → `single`；含 `、` → `multiple`（按 `、` 拆）。`cell[0]` 以 `/([A-E])[．.]/` 切分：首段去 `^\d+[．.]` 为题干，其余为选项正文。章节标记 `一、判断题（共 139 题）` 用于断言题量 |
| `english4.docx` 完型 | 每篇以 `From:` 段落开始；其后第一条 `[P]` 为标题；**到第一条 `^\d+\s+[A-E]` 选项行之前的段落全部拼为正文**；选项行 `1 A on\tB in\tC through` 用 `\t`/多空格分隔；答案行 `Key:\s*([A-E]{10})`（容忍 `Key :`） |
| `english4.docx` 阅读判断 | 小题行 `^\d+\s+\S`；答案两种：`Key:\s*([TF]{5})` 或行内 `\s{2,}([TF])$`。正文 = 第一道小题行之前的所有段落 |
| `english4.docx` 阅读选择 | 小题行 `^\d+[.\s]`（答案可能行内 `\s{2,}([A-E])$`）；选项行 `^([A-E])[\s．.]\s*(.+)$`，**只归属最近一条小题行**（因此正文里的 `A India` 小标题必须在第一道小题之前，否则报错）。答案两种：`Key:\s*([A-E]{5})` 或行内 |
| 通用 | 归一半角化 + NBSP→空格 + 去零宽字符；`answer` 字母数必须 == 该篇小题数，否则整篇失败；篇 id 用序号，不用 `From:` |

---

**文档结束** · ARCHITECTURE v1.0 · 工程师从 T01 开工，按第 9 章表格逐单实现。
