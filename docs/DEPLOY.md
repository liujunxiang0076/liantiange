# 练题阁 Railway 部署手册

生产服务是 Railway 项目 `magnificent-success` 下的 `liantiange`，域名为 `liantiange-production.up.railway.app`。

## 发布 main

1. 将待发布的提交推到 `main`，记下提交 SHA。进入 Railway 的生产服务，在 **Deployments** 核对是否已有对应 SHA 的新部署。
2. 本服务多次显示 **Auto deploy unavailable**。目前每次推送后都要检查，若没有对应的新部署，立即进入 **Settings → Source → Check for updates → Update** 手动触发。
3. 打开该 SHA 的构建日志，核对 Node 和 pnpm 版本，等待这条部署变为 **ACTIVE**。上一条部署可能仍显示 ACTIVE，核对提交可以区分两者。
4. 查看新部署的运行日志，确认进程已开始监听，启动期间没有密钥、SQLite 或迁移错误。随后在仓库根目录运行下方冒烟命令。五项全部通过才算本次发布通过。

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
| `GET /api/health` | HTTP 200，`error` 为 `null`，`data.ok` 为 `true`，`data.db` 为 `up` |
| `POST /api/auth/login` | HTTP 200，返回用户与输入账号一致，并签发 `lt_session` |
| `GET /` | 携带会话后，首页直接返回 HTTP 200 和已登录页面的 HTML |
| `GET /wrong` | 用同一会话打开错题本，直接返回 HTTP 200 和已登录页面的 HTML |
| `GET /admin/banks` | 普通账号收到指向同源首页 `/` 的重定向，响应中没有题库管理页正文 |

首页和错题本都需要登录。脚本保留原始 HTTP 状态，每项打印结果和原因，全部通过时退出码为 0，任一项失败时退出码为非零。登录时服务端会记录登录尝试、创建会话并更新最后登录时间。其余四个请求都是 GET，练习、答题和错题数据只读。

## 生产配置与仓库核查

| 项目 | 生产设置 |
| --- | --- |
| 会话 | 保留 Railway 现有的 `SESSION_SECRET`。更换密钥会使已有会话失效。 |
| 数据库 | 将现有持久卷挂载到 `/data`，保留 `DB_PATH=/data/liantiange.db`，让新部署接着使用同一个 SQLite 文件。 |
| 网络 | 保留域名 `liantiange-production.up.railway.app`，服务监听 Railway 分配的 `PORT`。 |
| 构建环境 | 保留 Node 22 和 pnpm 9。核对日志中的 Node 22 小版本是否达到 22.19.0。仓库的 workspace 配置注释记录了 Railway 使用的 pnpm 9.15.9。 |

仓库根目录没有 `railway.json`、`railway.toml` 或 `railpack.json`。现有构建入口是 `pnpm build`（`astro build`），启动入口是 `pnpm start`（`node ./dist/server/entry.mjs`）。`astro.config.mjs` 使用 Node standalone SSR，生成的入口与启动命令一致。Railpack 可从根目录的 `package.json`、`pnpm-lock.yaml` 和这些脚本识别项目。[Railpack 的 Node.js 构建规则](https://railpack.com/languages/node/)

### 版本范围

- `package.json` 的 `engines.node` 为 `>=22.18.0`，也允许后续大版本。但锁文件中 Astro 经 `unifont` 引入的 `undici@8.14.0` 要求 `>=22.19.0`。22.18.x 满足项目声明，却低于该依赖的最低版本。
- `packageManager` 和 `engines.pnpm` 均未指定。`pnpm-workspace.yaml` 已声明根包 `packages: ['.']`，`pnpm-lock.yaml` 的格式 `9.0` 也供多个 pnpm 大版本使用。README 写的 pnpm ≥ 10 是本地说明，生产用的 pnpm 9 以服务设置和构建日志为准。

## 数据库迁移

服务启动并首次打开数据库时，会从工作目录读取 `migrations/*.sql`，按文件名顺序逐个执行。每个文件与对应的 `schema_migrations` 记录在同一事务中提交，重启时跳过已记录的文件，因此重复部署是幂等的。保持仓库根目录为工作目录，确保运行镜像带有 `migrations/`。

上线后在服务运行日志中检查 `[migrate]` 执行失败、SQLite 打开失败或 `better-sqlite3` 加载错误。自动迁移成功时可以没有逐文件日志，结合冒烟脚本的数据库健康检查确认服务已能读库。

## 回滚

1. 在 **liantiange → Deployments** 找到上一个曾为 **ACTIVE** 且通过冒烟的部署，核对其 SHA。重新部署会保留持久卷上的数据库，如果本次发布已执行新迁移，先确认旧版代码能读取当前库结构。
2. 打开该条部署的 **⋯ → Redeploy** 并确认。Railway 会按该条记录的代码和构建配置重新部署。[Railway 部署操作说明](https://docs.railway.com/deployments/deployment-actions)
3. 等回滚部署变为 **ACTIVE**，复查运行日志，再用同一生产域名重跑五项冒烟。
