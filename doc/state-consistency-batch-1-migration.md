# 第一批状态一致性修复：新版 main 迁移记录

目标目录：`/Users/chada/Desktop/biubiubiu-main-migration`。
分支：`codex/state-consistency-three-batches`。
新版基线：`e0f598086fdb30b0bb5a21c58c902d271ac0688e`（开始时 HEAD = origin/main，工作区干净）。
旧版已验收基线：`3e2ddbb965f2bdbdfc73dc20db480b1ec6ffb83f`；两者无共同祖先，不合并历史、不覆盖新版应用树。

**最新状态：原审查会话已独立签收新版第一批，范围限本地代码与自动化验证。** 新版签收基于下文独立执行结果，而不是沿用旧版签收。后续由审查会话创建三批次共用草稿 PR，再启动第二批；未进行生产部署。以下实施方交付时的“待验收”描述保留为历史记录。

## 映射与保留范围

| 范围 | 旧修复意图 | 新版实施入口及保留行为 |
| --- | --- | --- |
| SM-01 / R2 | 共享读取版本、权威身份与写操作边界分离 | ClientLayout + ClientRequests；Inbox 的主列表和独立 openQuestions 一起保护；保留 grouped、occurrences、swipe、pull refresh |
| SM-01 删除 | 同身份写操作可靠收尾，旧身份不得污染新界面 | 使用新版 deferred-deletes / Undo，不改回旧详情页立即 DELETE；删除与隐藏记录按访问身份隔离 |
| SM-01 回答 | 路由/身份变化后旧操作不得提交或改 UI | 新版 Message + AnswerBar，保留 typed replies、reply 参数、风险选择、passkey、answer_verified、toolbar/action sheet |
| SM-02 / R1 | 区分设备失效和账号失效；认领身份须核实 | Layout / AccountPrompt；保留 --top-edge、iOS 布局、当前设备 API 和安装重绑定 |
| SM-02 / R3 | 真实补注册失败可重试、完整凭证可离线回退 | 只调整 push.ensureRegistration 的失败契约，不改变安装 cookie 或设备活动服务端逻辑 |
| SM-02 / R4 | 退出成功与失败后均权威核实 | 真实 me-account / AccountCard，并检查新版 Me 和 passkey 设置的退出入口 |
| SM-03 | 仅 sending 可完成，统计真实转换 | 只改 completeScheduled / runDueScheduled，不改变 re-alerts、清理策略或队列 |
| SM-04 | unused 与 expiresAt > now 原子领取 | claimInvite 和两条账户 API 错误反馈，不做完整重置事务 |

新版包版本、锁文件、buildDefines、Worker 测试运行时和 `BIUBIUBIU_CONFIG` 前缀以新 main 为准。不会带入旧版未提交的 Vite 选择器。silences、event metadata、re-alerts、答案唤醒 DO、webhook/ntfy、版本检查等非本批功能不重写。

## 原始基线

- `npm ci`：成功，仅安装到新目录。
- 原始 `npm test`：27 文件、359 测试；355 通过，4 个 15000ms 超时（auth 路由 scope 1 条、passkeys enrolling 3 条）。未修改代码/依赖或跳过失败用例。
- 原始 `npm run typecheck`：通过。
- 原始 `npm run build`：客户端与 SSR 通过，仅本地构建，未部署。
- 原目录 25 个保护文件的 SHA-256 与交接清单一致。

基线日志：`/tmp/biubiubiu-main-migration-check/` 下的 `npm-ci.log`、`baseline-tests.log`、`baseline-typecheck.log`、`baseline-build.log`。

进一步的原始基线复跑（仍未修改生产代码或依赖）：

- `npm test -- --maxWorkers=2`：357 通过，2 个同名 15 秒超时。
- `npm test -- --maxWorkers=2 --testTimeout=60000`：**原有 359 条全部通过**，27 文件，无跳过。日志 `baseline-60s.log`。
- 以上只调整运行参数，没有删除断言、跳过测试、改版本或降级。不能据此断言已经定位了超时的底层原因；本机默认时限存在波动。提交中的 Worker 测试时限仍保持 main 的 15 秒。

## 实施结果与新版差异

### SM-01：共享读取与写操作

- `app/lib/client-requests.ts` 是布局实例内的协调器，不是服务端全局请求状态。读取版本、访问核实请求世代、已确认身份世代分开；读操作同时检查数据版本、身份、设备 secret，以及共享 unread 的读取顺序。
- 写操作开始和结束都使旧读取失效。普通同身份刷新不废弃成功写操作；真实身份变化废弃旧结果。进行中的写操作按身份分桶，旧账号未完成的网络请求不能阻塞新账号的列表/openQuestions。
- Inbox 保留主列表与 openQuestions 的独立 API 查询和现有 Promise.all 行为；本地 latest 保护所有分页、group、grouped、occurrences 查询。筛选切换立即清除旧游标/列表，旧分页不得追加到新查询。
- 保留快速滑动操作：不同消息可以并行已读/未读写入；同一行的旧写响应不能回改较新的状态，较早 read-all 响应也不能覆盖后续行操作。最后通过权威读取校准共享计数。
- `pushed` 使布局 unread 与当前页面的所有读取共同失效，详情页收到 push 也会刷新共享计数，不只刷新消息正文。
- 详情路由与访问身份以独立视图 key 隔离，迟到 HTTP、原生确认、局部解密结果不会改写新的页面或账号。

### 新版删除、Undo 与 R2 的适配

没有恢复旧详情页“立即 DELETE，等待后返回”的交互。新版仍然是：

1. 详情 Delete 返回 Inbox，并带当前访问范围的删除意图。
2. 行先隐藏，保留 **5000ms Undo**；Undo 取消等待，不发送 DELETE。
3. 窗口结束才在原身份仍有效时发出 DELETE，并进入共享写屏障。
4. 同身份刷新期间成功删除仍关闭对应通知并更新 unread；在其他路由完成不把该路由带回 Inbox。

`app/lib/deferred-deletes.ts` 保留模块级队列以跨 Inbox 卸载/重挂载，但隐藏记录、Undo 和提交结果按不含凭证的访问范围隔离。布局实例有独立随机 namespace，避免保留的浏览器 history state 在重新加载或新账号中重放旧删除。账号/secret 变化后未发送的旧意图不会使用新凭证；已经在途的旧结果不隐藏新账号同 ID 的消息或更新新账号计数。

### 新版 typed/passkey 回答

- 保留 QuestionCard、AnswerReceipt、typed replies、`?reply=1` 自动聚焦、风险选项、`answer_verified`、action sheet、toolbar、底部高度和 iOS 样式。
- passkey 等待是“操作意图”，不是提前开始的数据写入，不会把新路由或新账号的读取一直锁住。
- 使用真实 `confirmAnswer` 发起 challenge；等待身份核实完成且视图仍有效后，才调用原生认证。原生结果返回后再核实视图/身份，真正发出 answer POST 时才启动写屏障。
- typed text/choice 和 assertion 原样进入现有 API；取消不发送 answer、不显示错误 toast，typed 草稿保留可重试。路由/账号改变后的旧原生结果不发送答案、不关闭通知、不显示成功反馈。
- 真正 POST 成功在同身份刷新期间可以安全收尾；已不可用的详情清空旧正文。

### SM-02 / R1 / R3 / R4

- Layout 只有在设备专用 `/api/me` 确认无效 secret 时才回到 unsubscribed；inbox `401/sign_in_required` 进入登录流程，`403/claim_required` 重新核实实际账号与归属。
- AccountPrompt 不用缓存邮箱合成转移目标。核实中/失败时隐藏旧目标并提供重试；点击前及原生转移确认结束后再次核实，变化时要求重新操作。
- 真实 ensureRegistration 只有无浏览器订阅才返回 null；补注册失败仅在 key 与 secret 都完整时保留离线回退，否则保留错误并重新注册，不提前标记 initialized。
- R4 挂载新版 `/me/account` 验证，而不是旧 Me 结构。普通退出/退出所有会话，无论成功或失败均重新核实，核实失败的错误与重试跨路由可见；不会盲目恢复 verified。
- 新版 Settings 根页的退出、passkey 设置的重新登录入口也接入失效/核实规则。名称、静音组及其消息组发现读取按身份保护；账号设置和 passkey 卡片以访问范围隔离局部状态。
- `--top-edge`、FULL_HEIGHT、现有安装引导/审批轮询、theme/language 及新布局保持当前 main。没有复制旧 Vite 选择器或旧 Me 页面。

### SM-03 / SM-04

- `workers/store.ts` 的 completeScheduled 只执行 `sending -> sent/failed`，返回受影响行结果；`workers/scheduled.ts` 仅统计本轮实际赢得的完成转换。stale cleanup 后的迟到成功/失败不改写终态。re-alerts、失活设备清理、challenge 清理等同文件新版逻辑未替换。
- `workers/account-store.ts` 的 claimInvite 在同一个 UPDATE 检查 id、unused 和 `expires_at > now`。精确截止时刻拒绝；邀请兑换与密码重置 API 提示已使用或已过期。
- 未增重领、自动重发、队列、数据库迁移、完整密码重置事务，也没有服务端 expected-account 改造。

## 回归与失败复现

正式用例都在新仓库内，所有组件、API 和辅助方法导入指向新目录。未运行指向旧目录的临时独立复现套件来证明新版通过。

| 覆盖 | 正式位置 | 内容 |
| --- | --- | --- |
| 定时任务 | `test/api.test.ts` 的 scheduled claims 分组 | 新增 8 条：合法完成、重复/非 sending 拒绝、stale 后迟到 201/400 不复活且不误计数；保留原重叠 cron 与 pending-only cancel |
| 邀请/重置 | `test/invite-claims.test.ts` | 12 条：两种 purpose 的正常/精确过期/查询后过期/重复/并发，以及两个实际 API 的 lookup-claim 交错 |
| 列表/查询/共享计数 | `test/client/state.test.tsx` | A→B、旧分页、grouped/occurrences 切换、openQuestions 身份隔离、read-all、已读/未读、同一行与批量写响应乱序、快速连续滑动、前台恢复、pushed、拉刷新错误收尾 |
| Undo/删除 | 同上 | 原生详情→Inbox→Undo、五秒后实际提交、同身份刷新、跨路由保留意图、失败恢复、账号/secret 变化、同 ID 不跨身份隐藏、历史删除意图不跨布局重放 |
| 回答/详情 | 同上 | 新版真实 AnswerBar、typed body、reply 聚焦、风险 choice/text 的 challenge/assertion、取消与草稿、核实前不弹原生确认、账号/路由切换、答案收尾、有效 404 清正文、本地解密的跨视图隔离 |
| SM-02/R1/R3 | 同上 | 设备 401 与账号 gate 分类、当前 Bob 转移确认、核实失败、真实注册 helper 的失败/重试/离线回退/无订阅、旧 device 检查、普通网络重试 |
| R4/设置子页 | 同上 | 真实 MeAccount/AccountCard 两退出入口、成功/失败/实际撤销/核实再次失败、跨路由重试；新 Me 根页、muted 页面及过期元数据/账号列表响应 |

客户端挂载真实 Layout、Inbox、Message、MeAccount、Me、MeMuted、ToastProvider、SwipeRow、AnswerBar/action sheet，不 mock useClient 或协调器。网络与浏览器能力受控；R3 用 vi.importActual 调用真实注册 helper；passkey 只替换原生 WebAuthn 设备接口，真实 challenge 和 answer API 解析仍参与。

先失败再修复的证据保存在 `/tmp/biubiubiu-main-migration-check/`：

- `worker-red.log`：新增服务端回归在新 main 修复前 **16 失败 / 91 通过**。
- `client-red.log`：首批新版组件回归修复前 **9 失败 / 4 通过**；已有正确的交互保留为正向对照，不把全部 13 条都宣称原先失败。
- `client-preprompt-red.log`：等待身份核实时不应提前弹原生 passkey，扩展后 **2 失败 / 66 通过**，随后修复。
- `decryption-red.log`、`push-count-red.log`、`mutation-order-red.log`：分别定向复现跨视图本地解密、详情 push 对共享 unread 的失效、行/批量写响应乱序。定向命令未运行的其他测试不计为通过；最终必须全跑。
- 中间发生的测试编译错误、DOM/Worker 类型交叉、旧用例的 `/api/me` 与 open feed 路径歧义、按钮文案与 GET/POST fixture 区分问题，均修复后全量重跑；没有用这些测试夹具失败冒充产品缺陷。

## 变更清单

已有文件（24 个）：

```text
app/components/account-card.tsx
app/components/account-prompt.tsx
app/components/inbox-list.tsx
app/components/message-detail.tsx
app/lib/client.ts
app/lib/deferred-deletes.ts
app/lib/passkeys.ts
app/lib/push.ts
app/routes/client/inbox.tsx
app/routes/client/layout.tsx
app/routes/client/me-account.tsx
app/routes/client/me-muted.tsx
app/routes/client/me-passkeys.tsx
app/routes/client/me.tsx
app/routes/client/message.tsx
package.json
package-lock.json
test/api.test.ts
tsconfig.node.json
vitest.config.ts
workers/account-api.ts
workers/account-store.ts
workers/scheduled.ts
workers/store.ts
```

新增文件（5 个）：

```text
app/lib/client-requests.ts
doc/state-consistency-batch-1-migration.md
test/client/state.test.tsx
test/invite-claims.test.ts
vitest.client.config.ts
```

只新增 jsdom 开发依赖。与 `git show HEAD:package-lock.json` 对比，原锁定包没有删除或版本变更。Worker 测试配置只排除新增的 browser 测试目录，保留当前 main 的 Cloudflare 配置、DO/数据库 bindings、buildDefines、超时及原错误过滤规则。`npm test` 串联 Worker 与客户端，两个测试入口也可分别运行。

## 未验证项与边界

- 旧版签收不自动迁移到新 main。本次仍须原审查会话独立验收，尚未创建三批次共用 PR，未启动第二批。
- 没有生产部署、真实 Web Push/生产 D1/线上 cron 或硬件 Face ID/Touch ID、真实多标签页 Cookie 端到端验证。jsdom 验证组件行为与状态，不代替真实 iOS 视觉/手势测试。
- 未提供外部 Web Push exactly-once；stale sending 仍失败且不盲目重发。未做完整密码重置事务或服务端 expected-account 原子约束，认领最后检查到 POST 的 TOCTOU 仍是已知后续加固项。
- Undo 仍为内存窗口，不是持久化 outbox；身份改变会放弃未发送旧意图，旧页面 history 不能重新授权删除。已经发送的 HTTP 操作无法由客户端撤回；客户端只隔离旧响应/副作用。
- 未新增通用 HTTP 超时或取消所有旧请求；共享失效可能增加读取，优先正确性，未在本批做请求合并优化。
- 基线与中间默认运行存在 15 秒超时波动。Vite 的 __dirname/configLoader、envFile 弃用提示，以及上游 MCP sourcemap 提示保留，未顺手修改构建环境或依赖。

## 最终冻结代码验证

环境为本机 Node `v26.7.0`、npm `11.19.0`。每条命令均显式在 `/Users/chada/Desktop/biubiubiu-main-migration` 执行。

| 命令 / 核查 | 实际结果 |
| --- | --- |
| `npm test` | **退出码 0；Worker 28 文件 / 379 通过，客户端 1 文件 / 81 通过；合计 460，无失败、无跳过** |
| `npm run typecheck` | **退出码 0** |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | **退出码 0；客户端及 SSR 构建通过，仅本地构建** |
| `git diff --check` | **退出码 0** |
| 原目录保护清单 | **25 个文件的 SHA-256 全部匹配交接记录** |
| 原目录 Git 状态 | **与 original-status.txt 完全一致；原 HEAD 仍为 3e2ddbb965f2bdbdfc73dc20db480b1ec6ffb83f** |
| 新目录 Git 起点 | **HEAD 与 origin/main 仍为 e0f598086fdb30b0bb5a21c58c902d271ac0688e；分支未变** |
| 依赖保护 | **原锁文件中所有已有包无删除/版本变化；仅新增测试用 jsdom 及其依赖** |
| 验证代码一致性 | **最终验证前后 28 个代码/配置/测试文件哈希一致；只允许交付文档随后更新** |

计数关系：保留新 main 原有 **359** 条，加 **20** 条 Worker 回归及 **81** 条客户端回归，得到 **460**。不是用旧版的 298 条结果代替新版验证，也没有把指向旧目录的临时套件回放计入。

最终证据统一位于 `/tmp/biubiubiu-main-migration-check/`：

- `verified-tests.log`：本次最终默认命令全量通过。
- `verified-typecheck.log`、`verified-build.log`、`verified-diff-check.log`、`verified-exits.txt`。
- `verified-protection.log`：原目录哈希/状态/HEAD、新目录 HEAD/分支、锁文件版本保护。
- `validation-source.json`：本次最终验证使用的代码/配置/测试哈希清单。

不隐藏时限波动：初始默认基线有 4 条 15 秒超时，中间迁移复跑也曾再次出现基线同名两条超时（权限遍历、passkey 注册），日志 `final-default-timeouts.log` 保留。其后完整受控复跑通过；**最后一次冻结代码的默认 npm test 也全部通过**。原有测试时限未被改写，新增测试没有 skip/only。若独立验收机器再现这些超时，可完整运行下面的受控命令核对所有断言，而不是删用例或改依赖。

## 独立验收入口

请只在新目录执行，不要使用旧会话的默认 cwd：

```bash
cd /Users/chada/Desktop/biubiubiu-main-migration
npm test
npm run typecheck
BIUBIUBIU_CONFIG=wrangler.jsonc npm run build
git diff --check
```

如需单独或受控并发核查，使用新仓库的正式入口：

```bash
cd /Users/chada/Desktop/biubiubiu-main-migration
npm run test:workers -- --maxWorkers=2 --testTimeout=60000
npm run test:client
```

这里两个入口完整执行相应测试集，不依赖 `/tmp` 文件。所有原始测试都保留；`test/client/state.test.tsx` 的真实组件入口使用本目录布局、Inbox、详情和新版设置子页。

## 原目录与协作约束核实

原目录 `/Users/chada/Desktop/biubiubiu` 仅用于按交接 manifest 读取哈希及 `git --no-optional-locks` 只读核实；没有在那里安装、编辑、提交、stash、checkout、reset 或恢复文件，也没有修改其 `.claude/`、`hackathon/`。本次没有复制任何个人秘密或个人部署配置。

新目录的 `.gitignore`、`vite.config.ts`、`scripts/wrangler.mjs`、`workers/api.ts`、schema 和 migrations 均未修改；安装 cookie 重绑定、活动记录及审批 API 保持 main 实现。既有 re-alerts、silences、event metadata、DO 答案唤醒、webhook/ntfy、版本检查逻辑没有被旧版文件替换，其现有测试包含在完整回归中。

没有新建会话、派生子代理、创建 worktree、合并无关历史、提交、推送、创建 PR 或部署。所有修改仅在指定的新普通克隆中。**完成迁移工作不代表原审查会话已签收新 main；请独立验收后再进入共用 PR 与第二批。**

## 新版第一批独立验收签收

验收日期：2026-11-09（America/New_York）。验收方：原审查会话。

**结论：新版第一批在约定范围内签收；未发现新的阻塞问题。** 审查核对了共享协调器、主列表/openQuestions、延迟删除/Undo、文字及通行密钥回答、账号设置的失败恢复，以及服务端定时完成和过期领取条件。新版已有交互没有被旧版页面覆盖。

| 独立执行项 | 结果 |
| --- | --- |
| 默认 `npm test` | 379 Worker + 81 客户端，共 460 条通过，无失败或跳过；本轮未调整时限或并发 |
| `npm run typecheck` | 退出码 0 |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | 客户端与 SSR 构建通过，退出码 0 |
| `npm run site:build` | 通过，退出码 0；补充核对仓库 CI 的官网构建步骤 |
| `git diff --check` | 退出码 0 |
| 独立补充组件用例 | 83 条通过，其中 81 条复用仓库用例、2 条新交叉场景；不将重叠用例重复计入覆盖 |
| 原工作区保护 | 25 个哈希、原 Git 状态和旧 HEAD 全部未变 |
| 锁文件版本核对 | 新 main 已有锁定包均保留且版本不变 |
| 远端起点核对 | 验收时远端 main 仍为 `e0f598086fdb30b0bb5a21c58c902d271ac0688e` |

两个独立补充场景分别是：旧筛选的迟到账号拒绝响应不得锁住新筛选；回答写操作等待期间发生两次重叠身份核实，较早账号结果不得重新打开较新账号已锁定的视图，也不得关闭旧通知或污染未读数。临时组件套件导入新迁移目录中的真实实现，未使用旧目录组件冒充验证。

独立日志位于 `/tmp/biubiubiu-migration-independent/`：`tests.log`、`test-exit.txt`、`typecheck.log`、`build.log`、`site-build.log`、`diff-check.log`、`validation-exits.txt`、`extra-tests.log`。额外用例为该目录内 `state-migration-review.test.tsx`，只作为补充审查证据；仓库正式回归不依赖它。

本次签收不包括生产浏览器/硬件通行密钥、Web Push、D1、cron 的端到端验证。前述基线超时波动仍如实保留。服务端认领账号前置条件、设备批准状态语义和密码重置一致性进入第二批；持久化关闭通知重试及进一步公共机制整理留待第三批。第一批签收不代表整个三批次 PR 已可合并。
