# 练题阁（liantiange）

个人自用刷题网站 V1：把「自动控制原理 283 题 + 大学英语（4）280 题」变成能在手机浏览器上
**练 → 判 → 懂 → 复盘 → 再练 → 模拟考** 的闭环。

单进程本地全栈：**Astro 5 SSR + React 18 islands + Hono 4 + better-sqlite3（SQLite 单文件）**。
不开放注册、不联网、无第三方依赖账号。

---

## 1. 五分钟跑起来

前置：Node ≥ 22.18（本仓库脚本用到 Node 原生 TS 类型擦除）、pnpm ≥ 10。

```bash
# 1) 装依赖（better-sqlite3 是原生模块，必须在 pnpm-workspace.yaml 里允许构建脚本）
pnpm install

# 2) 生成 .env（SESSION_SECRET 必填，缺失服务会 fail fast 退出）
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
# 把上一步输出的随机串填进 .env 的 SESSION_SECRET=

# 3) 建库 + 解析题库 + 校验对账 + 导入
pnpm setup        # = migrate → parse:banks → verify:banks → import:banks

# 4) 建唯一账号
pnpm create-user  # 默认 admin@liantiange.local / liantiange2026

# 5) 起服务
pnpm dev          # → http://localhost:4321
```

生产模式：`pnpm build && pnpm start`（`node dist/server/entry.mjs`，同样读 `.env`）。

### 默认账号

| 项 | 值 |
|---|---|
| 邮箱 | `admin@liantiange.local` |
| 密码 | `liantiange2026` |

命令行可覆盖：

```bash
node scripts/create-user.mjs --email you@example.com --password 你的密码
node scripts/create-user.mjs --help    # 其实没有 --help，参数就这两个 + --force
```

站点是单用户：已存在其它邮箱时默认拒绝新增，`--force` 可强制；用已存在的邮箱执行会**重置密码**。
忘密码：`node scripts/reset-password.mjs --email <邮箱> --password <新密码>`（PRD X6，不做在线找回）。

---

## 2. 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` | 开发服务器（Astro SSR，端口 4321） |
| `pnpm build` / `pnpm start` | 构建 / 生产启动 |
| `pnpm migrate` | 只跑迁移（`migrations/*.sql`，幂等；服务启动时也会自动跑） |
| `pnpm parse:banks` | docx → `data/banks/*.json` + `data/pending/english4-no-answer.json` + `manifest.json` |
| `pnpm verify:banks` | 校验题量、答案分布和篇内完整性，生成 `dist/bank-release.json` |
| `pnpm import:banks` | JSON → SQLite 幂等导入 + 写 `import_logs` + 打印对账 |
| `pnpm setup` | 上面四个串起来（首次必跑） |
| `pnpm release:banks` | 比对已挂载卷与发布清单，`--apply` 在有差异时导入并复算 |
| `pnpm create-user` / `pnpm reset-password` | 账号 |
| `pnpm test` | 隔离库测试及发布恢复冒烟，本地 HTTPS 验证用 OpenSSL 生成临时证书 |

---

## 3. 目录速览

```
migrations/001_init.sql     12 张表 + 索引 + subjects 种子（D1 兼容语法）
data/source/*.docx          题库原件（只读）
data/banks/*.json           题库真源（脚本生成，提交 Git）
data/pending/*.json         英语待确认答案清单（不进练习/统计）
scripts/                    migrate / parse / verify / import / create-user
src/shared/                 前后端共用类型与常量（无 IO）
src/server/                 Hono app、中间件、db 访问层、lib（判分/组卷/会话/密码）
src/pages/                  8 个页面（SSR 外壳）；src/pages/api/[...path].ts 是唯一 API 入口
src/layouts/                BaseLayout / AppLayout / AuthLayout
src/components/             纯 Astro 零 JS 组件（导航、科目卡、对账表…）
src/islands/                React island（首页/答题/结果/错题/考试/我的）+ ui 原语
src/lib/                    api / store / useAsync / useMedia / storage / format / motion
src/styles/global.css       设计令牌 + 安全区 + 骨架 + 动效关键帧 + reduced-motion 降级
tests/                      grading / parsers / api.smoke
```

## 3.1 八个页面

| 路由 | 形态 | 关键点 |
|---|---|---|
| `/login` | AuthLayout + `LoginForm` island | 已登录 SSR 跳转；回车提交；错误只一行红字 |
| `/` | SSR 科目卡 + `HomeDashboard` island | 今日进度 count-up、继续练习条、专项抽屉（不新增路由） |
| `/practice` | `PracticeApp` island（状态机） | 一屏一题、点选即判、判分锁题、篇章折叠/三栏、答题卡抽屉 |
| `/result` | `ResultView` island | 分数、按题型小结（错得最多在前）、错题对照、重练错题 |
| `/wrong` | `WrongBoard` island | 错题/收藏双 tab + chip 筛选 + 销号规则常驻 |
| `/exam` | `ExamApp` island | 组卷→计时→答题卡→交卷确认；超时自动交卷；草稿本地保存 |
| `/me` | SSR 账号行 + 3 个 island | 统计、近 14 天柱状图、改密码（其他设备失效） |
| `/admin/banks` | **纯 SSR 零 JS** | 对账 9 行 + 待补充清单 + 导入记录，只读 |

题库真源是 JSON。发布时在挂载卷内运行 `pnpm release:banks`，有差异时受控导入并复算。[发布必查项](docs/DEPLOY.md)
没有在线题库编辑器（PRD X7）。

---

## 4. API 速查

除 `POST /api/auth/login`、`GET /api/health` 外都需要 `lt_session` cookie（未登录 401 `UNAUTHORIZED`）。

| 方法 | 路径 |
|---|---|
| GET | `/api/banks/version`（普通会话，题数和内容摘要）· `/api/admin/backup`（管理员 HTTPS，原始 SQLite 快照） |
| POST | `/api/auth/login` · `/api/auth/logout` · `/api/auth/change-password` |
| GET | `/api/auth/me` · `/api/health` · `/api/subjects` · `/api/questions` |
| POST | `/api/practice/groups` · `/api/practice/groups/:id/finish` |
| GET | `/api/practice/resume` · `/api/practice/groups/:id` · `/api/practice/groups/:id/result` |
| POST | `/api/attempts`（唯一判分入口，答案只在这里下发） |
| GET/POST | `/api/wrong` · `/api/wrong/master` |
| GET/POST/DELETE | `/api/favorites` · `/api/favorites/:qid` |
| POST | `/api/exams` · `/api/exams/:id/submit` |
| GET | `/api/exams/active` · `/api/exams/:id` · `/api/exams/:id/result` · `/api/stats` · `/api/banks` |

红线：**取题类接口物理上不含 `answer` / `explanation`**（DTO 白名单），答案只能从
`POST /api/attempts`（练习即时判分）或结果类接口（`/result`）拿到。

---

## 5. 数据与备份

- SQLite 唯一真源：`data/liantiange.db`（WAL 模式，已 gitignore）。
- 管理员通过 HTTPS 导出 SQLite 在线一致性快照，Muse 的 VM 拉取、加密并存入卷外服务器。备份保留 7 天，恢复演练从独立目录核验历史进度。[发布与恢复手册](docs/DEPLOY.md)
- `localStorage` 只存「当前未提交的一组练习进度」，清缓存不丢错题与统计。

## 6. 题库事实（验收基准）

| 科目 | 题型 | 题数 |
|---|---|---|
| 自动控制原理 | 判断 139（对 64 / 错 75）+ 单选 100（A/B/C/D 各 25）+ 多选 44 | **283** |
| 大学英语（4） | 完型 7 篇×10 + 阅读判断 7 篇×5 + 阅读选择 7 篇×5 + 语法 75 + 翻译 60 + 找不同 5（含原件示例 1） | **280** |
| 合计 | | **563** |
| 待补充（缺答案，不导入） | | 0 |

找不同第 2–5 题的分类依据见 [逐题核查记录](data/source/english4-category-review.json)。

`pnpm verify:banks` 的输出就是这三行对账结论；任何一篇答案字母数 ≠ 小题数都会整篇失败并报错。
