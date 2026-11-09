# 状态一致性第二批：SM-05 至 SM-08

最新状态：**原审查会话已独立签收第二批，范围限本地代码与自动化验证**（2026-11-09，America/New_York）。签收依据见文末；后续追加到共用 draft PR #39，不部署。以下实施方交付时的未提交/待验收描述保留为历史记录；本批签收不代表第三批完成或整个 PR 可合并。

## 实施前确认与计划

起点为 `61fa96242a6b237a67a4a536c3bb829c16c1f8b7`，父提交为新版 main `e0f598086fdb30b0bb5a21c58c902d271ac0688e`，工作区干净。已读取第一批迁移签收及三批次路线图。项目未发现 AGENTS.md。旧目录只读保护，不读取个人配置。

1. 记录现有行为、兼容与失败恢复契约。
2. 设备批准状态和认领服务端条件转换，补 API 回归。
3. 集中客户端访问转换，接入真实组件并保留第一批并发保护。
4. 密码重置的 D1 原子批处理、独立登录结果及故障注入。
5. 全量测试、类型检查、应用及官网构建、旧目录保护与交付。

## 实施契约

### SM-05 批准状态

- 现有数据库 `disabled=0/1/2` 分别表示 active/pending/admin-disabled。管理 API 已区分 pending，而设备、自有设备及订阅 API 把非零统称 pending。
- 保留数据库编码及原有字段含义，所有新响应增加 `approval: active | pending | disabled`。新客户端优先读取明确字段；缺失时按旧接口的 pending/disabled 字段回退，不能从旧设备接口推断其未提供的原因。
- 管理员仍是停用/恢复的唯一授权来源。ownerless 的 pending 可按原规则认领并批准；admin-disabled 即使 ownerless 也不得由普通认领或重新订阅激活。transfer 保持批准状态，幂等认领不修改批准。
- 收紧两个实际旁路：账号删除不再把 admin-disabled 降为 pending；普通账号不得删除停用设备后重新注册来清除停用（403 device_disabled，设备列表说明联系管理员并禁用移除按钮）。删除也条件核对当前 owner/disabled，避免查验后的管理员改派/停用被覆盖。管理员仍可明确删除或恢复设备；这不是不可绕过的硬件/用户封禁，服务器清理及新设备注册策略不变。
- pending 保留可见时轮询；disabled 显示联系管理员与手动刷新，不假称等待自动批准。保留安装 cookie 重绑定、引导及设置结构。

### SM-06 客户端访问

- 现状 layout 分别写 status/device/error，容易构成不一致组合。引入小型纯 reducer，以订阅/设备快照、访问拒绝和加载错误为事实，推导页面状态；不创建所有 busy flag 的笛卡尔积。
- ready 必须有设备、active 批准及（账号模式）已登录的本人归属。拒绝账号访问不能误删设备；未核实/失败不能把旧账号包装成新确认身份。
- ClientRequests 继续负责读取版本、身份核实世代与真实身份世代、共享 unread、按身份待写、Undo 和原生 passkey 意图。不把同身份元数据刷新当身份变化；新增稳定账号 ID 优先于旧邮箱兼容标识。

### SM-07 密码重置

- 现状 claimInvite 后独立调用 Better Auth updatePassword、删除 sessions、登录，任一步失败都可能留下部分结果。
- 已核实安装的 Better Auth 1.7.14：internalAdapter.updatePassword 匹配 userId、providerId=credential、accountId=userId；当前项目仅使用 D1，无 secondaryStorage/session cookie cache。使用该实际凭证模型。
- 哈希先完成，再执行一个真正的 D1 batch：条件密码更新、仅在上一语句实际更新后消费 reset、仅在成功消费后删除该用户全部旧 sessions。所有写入由同一事务回滚，禁止把独立 adapter 调用称为事务。精确截止时刻拒绝，SQL 同时核对 purpose、user、unused、expires、banned 和实际 credential 存在。
- Cloudflare D1 文档明确 batch 是 SQL transaction，任一句失败会中止并回滚整个序列。实现用真实本地 D1 与触发器故障注入验证，不以 mock 成功函数证明事务。
- 登录在提交之后单独尝试。提交成功但登录失败返回成功的 passwordReset=true、signedIn=false；页面明确密码已更新，请重新登录，不再开放凭证。不扩大邀请创建事务范围，不改变速率限制与账号存在性保护。

### SM-08 已确认身份及设备归属

- 现状 /me 的邮箱仅用于客户端复核，claim POST 使用届时 cookie，且 setDeviceOwner 无条件覆盖归属。
- /me 新增 account.userId 及设备 claimVersion；claim 必须携带 expectedAccountId、expectedDeviceId、expectedClaimVersion。所有改变归属的请求（含 unowned）都必须携带，旧客户端缺失时返回可恢复 409 confirmation_required，而非静默授权。已属于当前账号的无写入幂等路径保留；若提供错误期望账号，仍拒绝。
- 新增一个单调设备 claim_version 列及 SQLite 触发器，只在 owner/disabled/secret 改变时递增，防止同毫秒及 A→B→A 覆盖。元数据/活动刷新不触发重新确认。此迁移服务于并发快照，不是更名批准字段。
- 服务端核对认证主体与期望账号；最终 UPDATE 同时匹配设备 ID、版本、此前 owner/disabled/secret。未赢得转换返回 snapshot_changed，不自动授权新目标。重读并由用户再次确认后才重试。
- 保留 same-origin、device-secret、账号权限、transfer 显式意图及其不自动批准规则。订阅隐式认领也必须条件更新，不能成为绕过此规则的 transfer 或停用解除入口。

## 验证记录

五步计划均已执行：契约先行、服务端条件转换、真实客户端接入、重置原子性与故障恢复、冻结源码后的完整验证。未派生子代理。

### 根因、实现与真实回归映射

| 范围 | 根因和实现位置 | 正式回归 |
| --- | --- | --- |
| SM-05 | `workers/store.ts` 明确批准映射；`workers/api.ts`、`workers/account-api.ts` 和 MCP 返回 approval；upsert 不再覆盖现有批准；认领只批准 ownerless pending；账号删除保留 disabled；普通设备删除条件核对当前 owner/disabled | `test/ownership.test.ts`：0/1/2 的 self/owner/admin API、旧字段保留、管理员批准/停用、claim/subscribe/transfer 保持停用、两条删除旁路、重订阅与管理员并发；全部原测试保留 |
| SM-05 UI | `app/lib/device-approval.ts` 兼容读取；`client-screens`、Inbox、Message、Me、AccountCard、管理设备表使用明确状态；五种语言同步 | `test/client/state.test.tsx`：真实 pending 轮询、disabled 停止轮询与手动恢复、通知详情、账号设备列表、管理表筛选、停用设备不可移除提示；`test/client/access.test.tsx` 兼容表 |
| SM-06 | `app/lib/client-access.ts` 以 registration/device/gate/error/checking 为事实，纯 reducer 推导 status；`ClientLayout` 不再分别写 status/device/error；`ClientRequests` 优先以 userId 隔离身份、批准原因纳入身份，不用同身份邮箱/名称变化作世代切换 | `test/client/access.test.tsx` 14 条转换表、清理身份与错误、5 条批准兼容；`test/client/state.test.tsx` 保留 81 条第一批用例，新增稳定 ID 同邮箱切换、同 ID 元数据变更仍可完成写入，以及 claim/signin/路由恢复 |
| SM-07 | `workers/account-store.ts::completePasswordReset` 的 D1 batch；`account-api.ts` 先哈希、事务后独立登录；`app/lib/api.ts` 与 Reset 页处理 passwordReset/signedIn，完成后清空 token/password 表单状态 | `test/password-reset-atomic.test.ts` 13 条真实账号/D1 用例：哈希故障、密码更新前/消费后/删会话前 SQL 故障与重试、并发唯一赢家、截止时刻、hash 后过期/封禁、缺失 credential、其他 provider 不变、旧密码/新密码真实校验、旧会话失效、自动登录失败；真实 Reset 页面两种登录结果；原 `test/invite-claims.test.ts` 12 条完整保留 |
| SM-08 | `0017_device_claim_version.sql` 的版本列和触发器；`workers/store.ts::claimDeviceOwner` 条件 UPDATE RETURNING；`/me` 的 userId/claimVersion；claim API 核对期待主体与快照；`claimThisDevice` 及 AccountPrompt/join/reset 真实路径提交前置条件 | `test/ownership.test.ts`：查看 A 后实际 Cookie B、缺失/错误期待信息、owner ABA、管理员在校验后改派、并发 claim/transfer、正常/幂等、同源和 secret、实际转换计数；`test/claim-version-migration.test.ts` 旧数据迁移及仅安全相关变更递增；真实组件验证请求 body、原生确认期间版本变化、拒绝后必须再次点击 |

第一批的共享读取失效、unread 顺序、按身份隔离待写、Undo、typed/passkey 回答、原生意图保护与全部现有断言保留。原客户端 fixture 仅补稳定账号 ID / claimVersion，不删除或削弱原断言。现有 silenced event 转移测试仅更新请求体以满足新前置条件，转移前后权限断言不变。

### 原子操作与返回值

- `completePasswordReset` 匹配 Better Auth 1.7.14 实际的 `(user_id, provider_id='credential', account_id=user_id)`。密码更新同时 EXISTS 核对 reset/user/purpose/unused/expiry/banned；随后 `changes()` 把消费与撤销约束在本批赢得的更新上，而不是共享时间戳。D1 batch 不与别的 batch 交错；SQL 异常回滚全部语句。
- 哈希在事务前，无数据库副作用。过期、被消费、被禁用或缺 credential 返回 409，不消费也不删会话。自动登录成功返回 `{ success:true, passwordReset:true, signedIn:true, user }`；自动登录拒绝/异常返回 `{ success:true, passwordReset:true, signedIn:false }`，不重新开放凭证。
- claim 成功返回 `claimed:true, changes:1`；同账号无写入返回 `claimed:false, changes:0`。错误为 409 `account_changed` / `confirmation_required` / `snapshot_changed`（或原有 `owned_by_other`）；均不执行归属转换。已是本人时可接受缺失/过期版本的无写入幂等请求，但显式错误账号/设备 ID 仍被拒绝。
- 设备版本触发器会计入 D1 `meta.changes`，因此 bootstrap 分配计数及 claim 转换计数使用 `RETURNING` 的实际设备行，不能把一次版本递增当第二台设备。原有 bulk 代码本来已使用 RETURNING，保持不变。
- 新版本号只暴露非秘密的并发版本，不暴露别人的账号 ID、device secret 或哈希。心跳和名称/静音元数据不会让确认失效；owner、approval 或 secret 改变会失效，含同毫秒及 A→B→A。

### 先失败与中间问题记录

所有日志位于 `/tmp/biubiubiu-batch-2/`，正式回归不依赖该目录。

- `device-red.log`：API 新增首轮 **7 失败 / 14 通过**，修复后 `device-green.log` **21 通过**。
- `reset-red.log`：初始 **4 失败 / 2 通过，另 1 个未处理异常报告**。真实 SQL 自动登录插入故障的 HTTP 断言修复后已通过，但测试池仍将 Better Auth adapter 的 Promise 拒绝报告为未处理异常（`reset-green.log`，18 条断言通过但该运行不算通过）。没有放宽全局过滤；最终以真实 D1 删旧会话时的账号封禁触发实际 Better Auth 登录拒绝，并额外注入仅 post-commit 登录调用异常。核心密码/消费/撤销故障仍全部使用真实 D1 SQL trigger，不 mock 成功事务。最终套件无未处理异常。
- `disable-bypass-red.log`：新增删除旁路 **2 失败**。其余 27 条被定向筛选排除，不计为通过；最终完整执行该文件的 30 条。
- `client-baseline-replay.log`：用最终新增真实页面用例定向回放 HEAD 的 9 个客户端实现文件，得到 **12 失败**。这是基线敏感性回放，不宣称全部都是独立旧缺陷（包括新增协议契约及兼容检查）。101 条未选中，不计通过。回放后实现文件逐字节恢复，随后执行所有 113 条客户端测试。
- `expanded-workers.log`：生成 Drizzle snapshot 时工具覆盖了自定义 SQL trigger，迁移/ABA 两条用例立即失败；恢复 migration 的 trigger 和 statement breakpoint 后，`expanded-workers-green.log` **41 通过**。最终 SQL 与生成的 schema snapshot/journal 一起交付。
- `full-first.log`：第一次全量 **404 通过 / 2 失败**，分别是触发器导致 bootstrap 计数重复、已有事件转移 fixture 未提供新协议字段；按上文修正，未削弱断言。随后 `full-second.log` **406 Worker + 113 客户端**通过；这是补充删除旁路之前的中间结果，不代替最终计数。

### 最终冻结代码验证

环境：Node `v26.7.0`，npm `11.19.0`。全部命令显式在 `/Users/chada/Desktop/biubiubiu-main-migration` 执行。验证前后 **38 个代码/测试/迁移文件哈希不变**，随后只更新本交付文档和路线图。

| 命令/核查 | 实际结果 | 日志 |
| --- | --- | --- |
| `npm test` | **退出码 0；30 个 Worker 文件 / 409 通过，2 个客户端文件 / 113 通过，共 522；无失败、无跳过** | `verified-tests.log` |
| `npm run typecheck` | **退出码 0** | `verified-typecheck.log` |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | **退出码 0；客户端、SSR 均通过** | `verified-build.log` |
| `npm run site:build` | **退出码 0；5 种语言官网生成通过** | `verified-site-build.log` |
| `git diff --check` | **退出码 0** | `verified-diff-check.log` |
| 原目录保护 | **交接清单 25 个 SHA-256、Git 状态、旧 HEAD 全部未变** | `verified-protection.log` |
| 依赖保护 | **package.json 与 package-lock.json 对 HEAD 逐字节不变** | `verified-protection.log` |
| PR/分支 | **PR #39 仍 OPEN + draft；base main；head 分支和 SHA 均未变** | `pr-verification.json` |

最终计数：第一批 **460** + 本批 **30 Worker / 32 客户端** = **522**。Worker 新增来自 ownership 的 16 条、reset 的 13 条、migration 的 1 条；客户端新增 20 条纯转换/兼容与 12 条真实路由组件测试。原测试不删不 skip，不修改默认时限、并发或依赖。本轮最终默认全量未重现 15 秒 auth/passkey 超时，故没有以 60 秒受控运行代替默认通过。

构建保留基线已有 Vite configLoader/__dirname、envFile 和 MCP sourcemap 提示；Worker 测试还有上游 form-urlencoded `.text()` 警告，无失败。未为消除警告更改配置或依赖。匿名 GitHub API 的 PR 核对返回 404，随后用已有授权的 `gh pr view` 只读成功核对，不读取/打印凭证。

### 改动清单

- 新增：`app/lib/client-access.ts`、`app/lib/device-approval.ts`、`migrations/0017_device_claim_version.sql`、`migrations/meta/0017_snapshot.json`、`test/client/access.test.tsx`、`test/password-reset-atomic.test.ts`、`test/claim-version-migration.test.ts`、本交付文档。
- 服务端：`workers/api.ts`、`workers/account-api.ts`、`workers/account-store.ts`、`workers/store.ts`、`workers/types.ts`、`workers/db/schema.ts`、`workers/mcp.ts`（只给 list_devices 增加 approval）。
- 客户端：`app/lib/api.ts`、`app/lib/client.ts`、`app/lib/client-requests.ts`、`app/lib/types.ts`、`app/lib/push.ts`（只澄清旧 pending 注释）；三个账号/审批组件，client 的 layout/inbox/me/message、admin/devices、join/reset 路由，五个 locale。
- 测试/文档：扩展 `test/client/state.test.tsx`、`test/ownership.test.ts`，更新 `test/event-account-access.test.ts` 请求契约、migration journal 与 `doc/state-consistency-rollout.md`。

## 兼容、迁移及剩余边界

1. **合并/部署前必须先应用 0017 migration**，再使用新增列的 Worker；本会话只对测试本地 D1 应用迁移，没有远端迁移或部署。旧设备数据原样保留，版本从 0 开始；批准仍用原 0/1/2。Drizzle 只管理列的 snapshot，自定义 trigger 必须随 SQL 保留。
2. 旧客户端仍能读取原字段，但对 admin-disabled 可能仍显示旧“待审批”文案；新客户端优先 approval，缺失时兼容旧读取。敏感转移与非幂等认领缺少期待信息会安全拒绝，用户需刷新/更新客户端；不为兼容暗中授权另一个账号。新客户端连旧服务端时不降级发送未经绑定的 transfer。
3. 新建/重订阅的 ownerless 设备按原有策略可自动认领，但不覆盖已有 owner/disabled 决定。普通账号删除停用设备现在需要管理员处理，这是明确的权限收紧。管理端显式恢复/删除及正常新设备注册、安装 cookie 重绑定仍保留；不提供硬件层永久封禁。
4. 老 Worker 与新 trigger 混用时旧版 bootstrap 的 meta.changes 计数可能包含 trigger；旧版应用也没有新安全契约。迁移与新版应用应作为同一批发布，不声称混合版本期已具备新保证。未执行发布或回滚操作。
5. 密码重置没有新增表或 token 字段迁移，兼容现有 invites/credential/session 数据。今后升级 Better Auth 或启用缓存/secondary storage 时，必须重新验证 credential 条件、session 撤销与缓存失效；当前未启用这些存储。
6. D1 SQL 异常的事务回滚和提交后登录失败已验证。网络在提交后丢失整份响应仍可能让浏览器不知道最终结果；不会重开凭证，用户可用新密码登录或重新发起恢复。本批不增加持久化结果查询、重置 outbox 或幂等回执协议。
7. 未进行真实浏览器多标签 Cookie、iOS 安装/视觉、硬件 Face ID/Touch ID、真实 Web Push、生产 D1/cron 的端到端验收。jsdom/本地 D1 是自动化行为证据，不是线上保证。已在途 HTTP 操作不能由客户端撤回；保留第一批按身份隔离迟到副作用的边界。
8. 未改第三批 question-closed outbox/重试、队列、广泛表单库或可观测性；re-alerts、silences、event metadata/grouped occurrences、DO 唤醒、ntfy/webhook、版本检查、typed/passkey、Undo、安装重绑定及 `--top-edge` 均保留并纳入全量回归。

## 独立验收交付

代码尚未提交/推送，HEAD 仍为 `61fa96242a6b237a67a4a536c3bb829c16c1f8b7`。原目录只做要求的只读哈希/Git 核对；没有安装、编辑、stash、checkout、reset、提交或清理它，也未复制个人部署配置。PR #39 仍为草稿，没有创建新分支/worktree/克隆/PR，没有合并或强推。

原审查会话请在新目录独立运行上表五个命令，并检查本批协议收紧与迁移，再决定是否将已验收改动提交到共用 PR。**当前状态只能是“第二批实施完成、待独立验收”；第三批未开始，整个 PR 仍不可标记完成。**

## 原审查会话独立验收

验收日期：2026-11-09（America/New_York）。**SM-05～SM-08 在约定范围内通过；未发现剩余的阻塞代码问题。** 此结论来自原审查会话自行检查与运行验证，不是沿用实施会话的通过结果。

重点核对了：审批编码与新旧字段兼容、停用设备的认领/删除权限、访问 reducer 与第一批协调器的边界、真实 D1 batch 的条件写入和故障回滚、提交后自动登录的独立结果，以及稳定账号 ID/设备版本的服务端条件更新。0017 的 schema snapshot 相比 0016 仅新增 claim_version 列，SQL trigger 保留；版本更新不覆盖原有审批编码或设备数据。

审查发现公共 `doc/api.md` 仍描述旧的 claim 请求与“重置必定自动登录”，并缺少新版禁用/删除规则。审查方已补齐公共 API 文档和 `doc/deployment.md` 的 0017 升级说明，明确这是需要更新客户端的破坏性协议变化。没有为修正文档修改生产代码、测试、依赖或默认测试时限。

| 独立执行项 | 结果 |
| --- | --- |
| 默认 `npm test` | 409 Worker + 113 客户端，共 522 条通过，无失败/跳过 |
| `npm run typecheck` | 退出码 0 |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | 客户端及 SSR 构建通过，退出码 0 |
| `npm run site:build` | 退出码 0 |
| `git diff --check` | 退出码 0；补齐验收文档后再次检查 |
| 补充组件交叉验收 | 95 条通过：93 条复用当前真实路由用例、2 条独立新增交叉场景；不重复累加覆盖数 |
| 原目录保护 | 25 个文件哈希、Git 状态及旧 HEAD 均未变 |
| 依赖保护 | package.json 与 package-lock.json 对第一批提交逐字节未变 |

两个补充场景：管理员停用同一设备后，先前在途的 read-all 回执不能恢复旧未读数；设备在 Undo 窗口内被停用再恢复，旧删除意图不得重新发送。两者均使用新目录真实组件和协调器，补充验收通过。正式仓库测试不依赖临时套件。

独立证据位于 `/tmp/biubiubiu-batch2-independent/`：`tests.log`、`test-exit.txt`、`extra-tests.log`、`typecheck.log`、`build.log`、`site-build.log`、`check-exits.txt`。新增临时场景在该目录的 `state-review.test.tsx`。

签收仍不包含生产 D1/线上 cron、真实浏览器 Cookie/多标签页及硬件 WebAuthn 的端到端验证。必须在未来发布前应用 0017 并同步更新客户端；不将混合旧 Worker/客户端描述为具备新协议保证。第三批未开始，PR #39 保持草稿、不合并、不部署。
