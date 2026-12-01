# 练题阁 Railway 部署手册

生产服务是 Railway 项目 `magnificent-success` 下的 `liantiange`，域名为 `liantiange-production.up.railway.app`。

## 发布 main

1. 若本次包含迁移，推送前先按下方备份步骤保存当前数据。将待发布的提交推到 `main`，记下提交 SHA。进入 Railway 的生产服务，在 **Deployments** 核对是否已有对应 SHA 的新部署。
2. 本服务多次显示 **Auto deploy unavailable**。目前每次推送后都要检查，若没有对应的新部署，立即进入 **Settings → Source → Check for updates → Update** 手动触发。
3. 打开该 SHA 的构建日志，核对 Node 和 pnpm 版本，等待这条部署变为 **ACTIVE**。上一条部署可能仍显示 ACTIVE，核对提交可以区分两者。
4. 在运行日志确认进程已监听并使用原卷。完成下面的卷内题库核对，再从持有该次发布清单的工作目录做六项冒烟。保存 SHA、卷路径、内容摘要与冒烟结果。

## 发布必查的构建清单与挂载卷

1. 在构建日志确认 `pnpm build` 已运行 `verify-banks`，核对选项和答案、九类题数及篇内完整性。镜像中的 `dist/bank-release.json` 记录应用版本、SHA-256、分型题数、总数和英语篇数。应用版本优先取构建时的 `RAILWAY_GIT_COMMIT_SHA`，其他发布环境可在构建时提供 `APP_RELEASE`。本地默认用源码指纹。验收机和恢复机使用对应 SHA 的构建产物。
2. 迁移、导入前先取得可恢复的副本。旧版首次升级时可以先在 Railway 的卷 **Backups** 创建快照。备份接口上线后，从 Muse 的 VM 额外运行一次下方卷外拉取命令。
3. 进入**实际挂载卷的运行中服务容器**，在项目根目录确认卷挂载位置和 `DB_PATH`。先运行只读核对。Railway 的 pre-deploy 在独立容器执行，该阶段没有生产卷。[Railway pre-deploy 说明](https://docs.railway.com/deployments/pre-deploy-command)

   ```bash
   DB_PATH=/data/liantiange.db pnpm release:banks
   ```

4. 摘要和计数一致时跳过导入。出现 `BANK_MISMATCH` 时先核对实际卷、镜像版本、两套摘要和最近备份，再在同一容器执行下列命令。缺文件、库结构异常或镜像 JSON 与构建清单不符时先排查，保留现场卷。已有用户库的发布使用这个入口。

   ```bash
   DB_PATH=/data/liantiange.db pnpm release:banks --apply
   DB_PATH=/data/liantiange.db pnpm release:banks
   ```

5. 核对输出中的九类题数。自控判断 139、单选 100、多选 44。英语完型 70、阅读判断 35、阅读选择 35、语法 75、翻译 60、找不同 5。合计 **563 题、英语 21 篇**。SHA-256 覆盖题号、题型、题序、题干、选项、标准答案、篇章归属和篇章正文等字段。两科导入、复算与导入记录在同一事务内提交。失败会回滚。
6. 查看 `/admin/banks` 的导入记录。下架题在库内归档，日志逐题列出作答、错题、收藏、未结组、历史组和试卷的引用数。历史结果和续练仍保留原题与篇章。同题号改答案时，到 `/admin/ai-explanations` 查看标出的旧 AI 解析。答题反馈也会显示复核提示，按新答案重新生成成功后清除该标记。

## 上线后冒烟

使用已有的**普通账号**。若终端或 CI 已注入 `LIANTIANGE_SMOKE_USER` 和 `LIANTIANGE_SMOKE_PASSWORD`，直接运行 `pnpm smoke:live <部署地址>`。在 Bash 中手工验收生产站时，可用下列命令临时输入凭据。

```bash
(
  IFS= read -r -p '普通账号：' LIANTIANGE_SMOKE_USER
  IFS= read -r -s -p '密码：' LIANTIANGE_SMOKE_PASSWORD
  printf '\n'
  export LIANTIANGE_SMOKE_USER LIANTIANGE_SMOKE_PASSWORD
  pnpm smoke:live https://liantiange-production.up.railway.app
)
```

| 请求 | 通过条件 |
| --- | --- |
| `GET /api/health` | HTTP 200，`error` 为 `null`，`data.ok` 为 `true`，`data.requestId` 与 `X-Request-ID` 一致 |
| `POST /api/auth/login` | HTTP 200，返回用户与输入账号一致，并签发 `lt_session` |
| `GET /` | 携带会话后，首页直接返回 HTTP 200 和已登录页面的 HTML |
| `GET /wrong` | 用同一会话打开错题本，直接返回 HTTP 200 和已登录页面的 HTML |
| `GET /admin/banks` | 普通账号收到指向同源首页 `/` 的重定向，响应中没有题库管理页正文 |
| `GET /api/banks/version` | 普通会话读取实库的有效题数和 SHA-256，两者均须与本次构建清单一致 |

在保有本次 `dist/bank-release.json` 的构建目录运行冒烟。首页和错题本都需要登录。脚本保留原始 HTTP 状态，每项打印结果和原因，全部通过时退出码为 0，任一项失败时退出码为非零。登录时服务端会记录登录尝试、创建会话并更新最后登录时间。其余五个请求都是 GET，练习、答题和错题数据只读。

## 生产配置与仓库核查

| 项目 | 生产设置 |
| --- | --- |
| 会话 | 保留 Railway 现有的 `SESSION_SECRET`。更换密钥会使已有会话失效。 |
| 数据库 | 将现有持久卷挂载到 `/data`，保留 `DB_PATH=/data/liantiange.db`，让新部署接着使用同一个 SQLite 文件。 |
| 网络 | 保留域名 `liantiange-production.up.railway.app`，服务监听 Railway 分配的 `PORT`。 |
| 构建环境 | 保留 Node 22 和 pnpm 9。核对日志中的 Node 22 小版本是否达到 22.19.0。仓库的 workspace 配置注释记录了 Railway 使用的 pnpm 9.15.9。 |

仓库根目录没有 `railway.json`、`railway.toml` 或 `railpack.json`。现有构建入口是 `pnpm build`（Astro SSR 构建及题库校验），启动入口是 `pnpm start`（`node ./dist/server/entry.mjs`）。`astro.config.mjs` 使用 Node standalone SSR，生成的入口与启动命令一致。Railpack 可从根目录的 `package.json`、`pnpm-lock.yaml` 和这些脚本识别项目。[Railpack 的 Node.js 构建规则](https://railpack.com/languages/node/)

### 版本范围

- `package.json` 的 `engines.node` 为 `>=22.18.0`，也允许后续大版本。但锁文件中 Astro 经 `unifont` 引入的 `undici@8.14.0` 要求 `>=22.19.0`。22.18.x 满足项目声明，却低于该依赖的最低版本。
- `packageManager` 和 `engines.pnpm` 均未指定。`pnpm-workspace.yaml` 已声明根包 `packages: ['.']`，`pnpm-lock.yaml` 的格式 `9.0` 也供多个 pnpm 大版本使用。README 写的 pnpm ≥ 10 是本地说明，生产用的 pnpm 9 以服务设置和构建日志为准。

## 数据库迁移

服务首次访问数据库时，会从工作目录读取 `migrations/*.sql`，按文件名顺序逐个执行。每个文件与对应的 `schema_migrations` 记录在同一事务中提交，重启时跳过已记录的文件，因此重复部署是幂等的。保持仓库根目录为工作目录，确保运行镜像带有 `migrations/`。

上线后在服务运行日志中检查 `[migrate]` 执行失败、SQLite 打开失败或 `better-sqlite3` 加载错误。自动迁移成功时可以没有逐文件日志，结合冒烟脚本的数据库健康检查确认服务已能读库。

## 回滚

1. 在 **liantiange → Deployments** 找到上一个曾为 **ACTIVE** 且通过冒烟的部署，核对其 SHA。重新部署会保留持久卷上的数据库，如果本次发布已执行新迁移，先确认旧版代码能读取当前库结构。
2. 打开该条部署的 **⋯ → Redeploy** 并确认。Railway 会按该条记录的代码和构建配置重新部署。[Railway 部署操作说明](https://docs.railway.com/deployments/deployment-actions)
3. 等回滚部署变为 **ACTIVE**，复查运行日志，再用同一生产域名重跑卷内核对及六项冒烟。

## 卷外备份

管理员使用现有登录会话访问 `GET /api/admin/backup`。服务通过 SQLite 在线备份读取已提交的 WAL 数据，在私有临时目录生成一致快照。HTTPS 响应体为原始 SQLite 文件，`X-Backup-Metadata` 为 Base64URL 编码的 JSON，含 UTC 时间、字节数、SHA-256、应用版本、实际题库摘要、题数、作答数、最近作答、错题、收藏、练习组和试卷数。反向代理负责 TLS 终止并覆盖转发协议头。备份加密密钥仅在拉取端和授权恢复机使用。

正式部署后，Muse 按以下两步启用备份。

1. **配置密钥与凭据。** 站长在 Secure Vault 保管独立的 32 字节随机对称密钥和轮换前仍用于保留副本的旧钥。Muse 在 VM 的受限环境注入 `LT_BACKUP_KEY`（64 个十六进制字符），或将 `LT_BACKUP_KEY_FILE` 指向仓库外、权限为 0600 的同格式密钥文件。另注入 `LT_BACKUP_URL`（正式 HTTPS 根地址）、`LT_BACKUP_USER` 和 `LT_BACKUP_PASSWORD`。可由服务管理器提供，或使用仓库外的 0600 环境文件。密钥、账号口令和会话值均避免进入命令行、日志和仓库。VM 使用已有的 `~/.ssh/id_ed25519` 登录站长的腾讯云服务器 `111.229.153.186`，在本地 SSH 配置指定既有登录用户名并确认主机指纹已在 `known_hosts`。传输使用公钥批处理模式。
2. **启用定时拉取。** 在 VM 的项目根目录先运行一次 `node scripts/pull-backup.mjs` 并核对成功日志，再设为每 12 小时执行一次。每小时单独执行一次 `node scripts/pull-backup.mjs --check-age`。使用同一 SSH 身份。目标为最多丢 24 小时进度，12 小时频率为故障重试留出余量。定时器需在正式部署后由 Muse 启用。

下表给出 VM 上的命令与日志落点。若使用独立环境文件，在 `node` 后加 `--env-file=/etc/liantiange/backup.env`。用 systemd 时可将两个任务分别命名为 `liantiange-backup` 和 `liantiange-backup-age`，stdout/stderr 进 journal，监控检查定时器执行状态及非零退出码。

| 命令 | 结果 |
| --- | --- |
| `node scripts/pull-backup.mjs` | 校验字节数与 SHA-256，下载时同时用 AES-256-GCM 加密数据库与元数据。密文经 SFTP 传至腾讯云 SSH 用户主目录下的 `liantiange-backups/`。上传成功才发布最终文件、按快照时间清理 7 天前的副本。下载或上传失败保留已有副本。 |
| `node scripts/pull-backup.mjs --check-age` | 独立查看目的端最后一个完成的副本。无副本、读取失败、超 24 小时均非零退出，VM 定时任务日志含 `BACKUP_OVERDUE`。 |
| `node scripts/pull-backup.mjs --local-dir "$QA_ARCHIVES"` | 将 `LT_BACKUP_URL` 指向受信任的本地 HTTPS 演练服务时，把密文写入指定本地目录。加上 `--check-age` 可单独检查该目录。 |

## 隔离恢复演练

每月以及重要迁移后做一次。记录开始取回密文的时间、快照 UTC 时间、目标恢复点与业务核对结果。恢复可刷目标为 1 小时，实际耗时包含取回密文、准备匹配构建、校验和普通账号验收。

1. 在隔离机准备与备份时相同的发布构建、Node 小版本、pnpm 版本及依赖。由 Secure Vault 提供相应备份密钥，注入已有普通账号的 `LIANTIANGE_SMOKE_USER`、`LIANTIANGE_SMOKE_PASSWORD`。可通过仓库外的 0600 环境文件 `DRILL_ENV` 提供这些变量和 `LT_BACKUP_KEY_FILE`。
2. 设置 `DRILL_ROOT` 为隔离机上的私有工作目录，从腾讯云取回候选密文。也可直接在已有密文的隔离环境执行下一步。

   ```bash
   umask 077
   mkdir -p "$DRILL_ROOT/ciphertexts"
   (
     cd "$DRILL_ROOT/ciphertexts" || exit 1
     printf '%s\n' 'cd liantiange-backups' 'mget lt-*.ltb' |
       sftp -b - -i ~/.ssh/id_ed25519 -oBatchMode=yes -oIdentitiesOnly=yes -oStrictHostKeyChecking=yes 111.229.153.186
   )
   ```

3. 从匹配的项目根目录运行下列命令。目标目录须是新的，脚本独占创建。选择目录时按快照时间由新到旧尝试，损坏或认证失败的文件会在 stderr 中列出。也可指定一个已确认的 `.ltb` 文件。若提示应用版本不符，取对应构建后重试。

   ```bash
   node --env-file="$DRILL_ENV" scripts/restore-backup.mjs "$DRILL_ROOT/ciphertexts" "$DRILL_ROOT/restored"
   ```

4. `snapshot.db` 保留通过 GCM 认证、长度和 SHA-256 核对的原始快照。脚本要求 `integrity_check` 得到 `ok`、`foreign_key_check` 返回零行，并复算题库摘要、题数、作答记录总数、实际答题次数、最近一次非空作答的 ID/题号/时间、错题及待掌握数、收藏、练习组和试卷数。
5. 脚本只在 `drill.db` 副本上暂停模型任务、清除上游凭据、使用临时会话密钥，通过同一发布构建的 Astro 页面和 API 验证普通账号登录、续练的组号/游标/原题序、结果数据与页面。优先续上快照中的练习。账号没有未完成组时，只在工作副本新建一组并答一题，报告以 `createdForDrill` 区分。演练请求在本机进程内处理。检查 `drill-report.json` 中的副本名、恢复点、业务计数、组号及实际毫秒数。补记从取回密文到验收结束的总耗时。验收失败会非零退出。隔离目录含个人历史，验收后按站长约定清理。
6. 实际故障时，先暂停写入、保留原卷，确认恢复点之后可能损失的进度，另行决定切换。Railway 的卷 **Backups → Restore** 适用于同一项目及环境，核对新卷和暂存变更后部署。跨项目恢复或迁出 Railway 时使用卷外加密副本。[Railway 卷备份说明](https://docs.railway.com/volumes/backups)

2026-12-01 的本地隔离演练从已取回的密文和已备好的构建开始，737 毫秒后普通账号通过登录、续练和结果页检查。恢复库含 563 道在架题、2 次实际作答、2 条待掌握错题、2 个收藏、3 个练习组和 1 份带草稿的试卷。正式环境从腾讯云取回密文到恢复可刷的总耗时，留待部署后的演练记录。

## 告警去哪看

| 事件 | 检查位置及含义 |
| --- | --- |
| 健康探针 | 外部监控请求 `/api/health`。连续两次返回 503 或无法连接即提醒站长。用响应中的请求 ID 在 Railway 服务日志定位 `DATABASE_UNAVAILABLE`。API 错误日志包括类别、请求 ID、发布版本、HTTP 状态与毫秒耗时。 |
| 卷外备份超期 | VM 上 `journalctl -u liantiange-backup-age` 查看 `BACKUP_OVERDUE`，再用 `journalctl -u liantiange-backup` 查上次传输和校验结果。cron 部署将两个任务的 stdout/stderr 各自留存并接入现有提醒。 |
| 题库不一致 | 卷内 `release:banks` 和发布机 `smoke:live` 的输出含 `BANK_MISMATCH` 和期望/实际摘要。任一失败都阻止通过发布验收。 |
| 补解析限流 | Railway 服务日志筛选 `MODEL_RATE_LIMIT`。按请求 ID 汇总 `count` 和 `waitMs`。达到重试上限的最后一次等待为 0。此事件单独统计，刷题可用性由健康探针及普通账号冒烟判断。 |
