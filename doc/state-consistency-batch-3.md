# 第三批：可靠关闭传播与公共请求机制

**最新独立结论：第三批在约定的本地代码与自动化验证范围内签收（2026-11-10，America/New_York）。** 原审查会话自行复跑默认全量 621 条、两个原始缺陷的三个定向场景及全部构建检查，确认 B3-R1 / B3-R2 关闭，未发现新的阻塞问题。独立证据见文末；审查方将已签收改动追加到共用草稿 PR，但不自动合并、部署或运行远端迁移。下文各轮“待验收/未提交”描述及 601 条结果保留为历史记录，不替代最新独立结论。
起点：`d8005c5cf9fbf6c8adda3f5a1c4dc3f58f84e74b`，共用分支及草稿 PR #39 不变。

## 计划及设计边界（实现前记录）

### 独立验收返修计划（2026-11-10）

1. 轻量核查环境；将独立复现移入正式测试，不复制临时套件重复计数。
2. B3-R1：分离原始 inbox 可见性/身份锚点与当前订阅的成功发送证据；覆盖 closure 创建、发送前重查、晚到 receipt。成功 re-alert 不新增 inbox，也不能在 hide/身份转换后独自重新授权。
3. B3-R2：分离旧查询局部回执与已提交业务写入对当前查询的失效；保留去重、错误释放、卸载/StrictMode、旧错误抑制和读取顺序。
4. 环境可用后重跑正式失败复现及全量测试、类型检查、两项 build、diff 检查，重新冻结与核对目录保护，再交付待独立复验。

审查方的默认验证：419 条通过，4 个 Cloudflare 测试池因缺少 setup-common 启动失败，客户端未运行；受控复跑出现本地 D1 内部错误而未完成。随后系统 `too many open files in system / os error 23`，typecheck/应用 build/site build 退出 134。这些均保留为失败/未完成，不视为签收。

本次初始轻量检查可启动 Node 并读取 package，但 `kern.num_files=243892`、`kern.maxfiles=245760`，系统资源约 99.2% 已用，**尚不能宣称恢复**。暂不启动测试池；不 kill 其他会话/项目进程、不安装/升级依赖、不修改测试扫描/skip/默认时限。初始 18 个实施源码/测试/迁移文件与前次冻结哈希一致；审查临时文件在忽略目录，原证据保留。

独立复现证据 `/tmp/biubiubiu-batch3-independent/outbox-review.log` 为原 55 条通过 + 新增 1 条失败；`admin-review.log` 为原 20 条通过 + 新增 2 条失败。重复覆盖不加算为新增测试。

R1 的设计修正：原 `notification_version` 将身份变化与订阅轮换合并，不能单独承担两种证明。0018 尚未提交/部署，拟在同一迁移增加非秘密 `notification_identity` 与 receipt 的 `device_identity`：设备新建、owner/disabled/secret 变化轮换身份，endpoint/p256dh/auth 单独变化只轮换传输版本。原始 `sent` 且未 hidden、同身份的 receipt 负责 inbox 锚点；当前版本/同身份的 `sent` 或 `realert` 负责成功传输证据。三条路径同时要求两种证明，不能只扩宽 status 过滤。

R2 的设计修正：业务 work 显式返回是否已提交；hook 的查询局部 success/error 仍受原 scope/version 保护，另有组件生命周期内指向**当前已提交视图**的 revalidate 回调。成功写入使当前读取失效并刷新当前筛选；确认取消/失败不发成功失效，卸载或 StrictMode 旧生命周期不向新实例发通知。

1. 核实默认基线，先写真实 D1 缺口测试。
2. SM-09：D1 outbox 与逻辑关闭同一 SQLite statement/trigger 原子边界；即时和 cron 共用领取器。
3. SM-10：管理 messages/scheduled 的首屏、加载更多存在相同版本及 finally 时序，提取小型有类型机制，保留各自查询、搜索及业务提交。
4. SM-11：现有受保护 admin stats 增加不含内容的状态/原因聚合，更新 API/升级/排障文档。
5. 完整测试、构建和保护核对，实施完成后仍待原会话独立验收。

### SM-09 根因与原子边界

`closed_at` 是数据库逻辑终态，不是外部送达。原回答后 waitUntil 和过期 cron 均直接 best-effort 推送，失败/崩溃后没有恢复依据。
拟增加 0018：关闭触发器在 `closed_at: NULL -> time` 时为已实际发送且身份仍匹配的接收者建立 `(message_id, device_id)` 唯一任务；回答设备在同一 UPDATE 记录排除引用。触发器异常必须回滚回答/过期及所有任务，不依赖应用层两个独立写入。关闭同时终止 re-alert。

任务只存引用、非秘密版本、时间、状态、次数及受控原因，不复制正文、答案、endpoint、secret 或凭证。设备新增随机通知版本，在 owner/disabled/secret/订阅变更时轮换；发送日志记录实际发送快照版本，避免在问题发送后、关闭前已转移的设备获得旧答案。历史日志版本为空，不反推历史归属、不回填历史关闭任务；历史开放问题继续可回答，但没有可靠快照的旧接收者不发关闭更新。

| 当前状态 | 条件 | 转换 |
| --- | --- | --- |
| pending / retry | 到期且未超年龄/次数 | leased；随机 lease token，尝试数 +1 |
| leased | lease 到期 | 新 token 重领；旧执行者不能 ack/失败/清订阅 |
| leased | 当前 token + 租约未过期，发送接受 | delivered |
| leased | 网络/5xx/429 | retry；指数退避及 Retry-After |
| leased | 其他 HTTP 永久错误 | permanent_failed |
| active | 年龄或尝试耗尽 | permanent_failed，区分原因 |
| leased | 消息删除/TTL、设备版本变化/失格 | canceled |
| 无合格接收者 | 关闭时 | canceled/no_recipients 的汇总哨兵任务 |

拟定预算：每轮最多 50 个任务、并发 6，租约 120 秒，每次 outbox 尝试仅一个 HTTP 请求（不叠加现有普通推送两次 inline retry）；最多 8 次/24 小时，退避 30 秒起、上限 1 小时，Retry-After 不提前重试，超过剩余有效期则终止。终态留 7 天、每轮清理最多 200 条。处理完成只允许当前且未过期的 lease token；404/410 删除同时核对该 token 和实际发送的设备版本。租约领取不等于发送，发送接受也不等于所有设备已显示。

发送前重新查询消息/接收者版本。检查到网络在途之间仍有不可消除竞态，已经发送的内容无法撤回。成功发送但 ack 丢失可重放，语义是 at-least-once，不承诺 Web Push exactly-once；保留 `question-closed`、`q-<messageId>` 浏览器 tag、typed answer 120 字符截断。传播绝不写入 `sent` 日志，不新增 inbox/unread。DO 唤醒继续及时且 D1 权威，silence/read/hide/re-alert 原行为保持；关闭后新 re-alert 必须重新查终态，但已在途旧提示不可撤回。

### SM-10 值得共用的机制

messages/scheduled 的 `latest`、主请求 busy、加载更多 busy 和旧请求收尾重复。旧分页 finally 无条件清 busy，允许旧查询完成时解锁新查询的加载更多；同步连点也可能重复追加。提取只负责查询世代、按 lane 单次领取及有类型的成功/错误/收尾回调的小型工具，不统一业务数据形状，不触碰 ClientRequests、身份核实、Undo 或 passkey。

### SM-11 诊断与隐私

使用持久 outbox 的状态/固定原因聚合和有界状态转换记录，不记录原始异常、HTTP body、SQL 绑定、问题内容或设备凭证。统计沿用 `/api/admin/stats` 原 read 权限，不增加匿名任务查询。管理员通过 due/leased/oldest、retry/permanent/canceled 原因识别积压、租约恢复与重试耗尽。

## 基线

- 初始工作区干净，分支/HEAD 与交接一致；没有项目或父目录 AGENTS.md。
- 默认 `npm test`：退出码 1，408 Worker 通过，`auth > enforces each route's scope` 15000ms 超时 1 条；客户端因 `&&` 尚未运行。日志 `.wrangler/batch3-evidence/baseline-tests.log`。未改变断言、默认超时或依赖。
- 完整 `npm run test:workers -- --maxWorkers=2 --testTimeout=60000`：退出码 0，409 条全部通过；独立 `npm run test:client`：退出码 0，113 条全部通过。完整保留 522 条基线，不改默认测试配置。日志 `baseline-workers-60s.log` / `baseline-client.log`。

## 首次实施与状态契约（2026-11-09 历史）

五步计划均已完成：基线与契约、原子关闭及持久传播、真实公共机制消费、隐私诊断/运维说明、冻结源码后的完整验证。以下均为本批实际实现，不代表原会话签收。

### SM-09：原子终态与独立传播

- `workers/store.ts::answerQuestion` 使用有条件的 `UPDATE ... RETURNING`，同时核对 question、未关闭、未回答、严格 `deadline > now` 和 TTL；在同一写入中保存排除设备引用。用返回行判断赢家，避免 SQL trigger 增加 `meta.changes` 造成误计数。`claimExpiredQuestions` 保持每轮 50 个、`deadline <= now`、未关闭/未回答的条件领取。
- `0018_question_closure_outbox.sql::messages_enqueue_closure` 通过 SQLite trigger 将关闭、结束 re-alert、每个合格接收者的任务绑定为同一真实原子 statement。真实 SQL 中途故障会全部回滚。`push_logs_enqueue_late_closure` 处理已经在途的原推送后来才写入 sent receipt 的情况，同样按 `(message_id, device_id)` 去重。
- `devices.notification_version` 是随机的非秘密 incarnation：每次 INSERT 及 owner/disabled/secret/endpoint/p256dh/auth 真实变化时轮换。它覆盖删除重建、ABA 和订阅轮换；不包含凭证散列、不复制 owner/email，名称/心跳不触发变化。原 0017 claim_version 契约及触发器不变。
- `push_logs.device_version` 保存实际发送所用版本，而不是发送完成时查询出的新版本。关闭时只选 `sent`、未隐藏、active 且版本仍匹配的实际接收者；版本不明的历史收据不被猜测为当前身份。任务只含 message/device 引用、非秘密版本、状态/受控原因、时间/次数/随机 lease token。
- `workers/question-outbox.ts` 同时供 API waitUntil 和 cron 使用，删掉原 `notifyQuestionClosed` 直发通道和无人使用的 `recipientsOf`。`closed_at` 注释改为逻辑关闭，不宣称全部设备已收到。
- 每次网络发送前再次查询 message 的 closed_at/TTL、匹配的未隐藏 receipt、device 版本/active、accounts 模式下当前 owner 未 banned，以及当前未过期 lease 和任务年龄。不是只在列出 due 时检查。guard 后到外部网络之间仍有不可避免的 TOCTOU，已经在途的旧内容不能撤回。

最终转换表（代码中的状态名）：

| 来源 | 原子守卫/事件 | 目标及结果 |
| --- | --- | --- |
| 未关闭 question | 回答赢得条件 UPDATE，或 cron 到截止点 | 逻辑 closed；原子建立 pending 任务；删除 re-alert |
| 无合格接收者 | 同一关闭 trigger | 空 device 引用的 canceled/no_recipients 哨兵，不发送 |
| pending / retry | due，attempts < 8，age < 24h | leased，随机 token，due/leaseUntil = now+120s，attempts+1 |
| leased | 原 lease 到期且仍在预算内 | 新 leased/token/attempt；旧 token 的完成、失败及删除全部无效 |
| active 且 due | 次数已用尽或 age >=24h | permanent_failed，attempts_exhausted / age_exhausted；不发请求 |
| leased | 当前 token、未过期，资格失效 | canceled/ineligible |
| leased | push service 2xx | delivered/accepted；仅说明服务接受，不证明显示或阅读 |
| leased | 网络、5xx、429、暂时配置错误 | retry + 下次 due；最后一次则 permanent_failed/attempts_exhausted |
| leased | backoff 或 Retry-After 到/超剩余年龄 | permanent_failed/retry_after_expiry；绝不提前绕过 Retry-After |
| leased | 非 429 的永久 HTTP 拒绝 | permanent_failed/provider_4xx 或 subscription_gone |
| delivered / permanent_failed / canceled | finishedAt 已满 7 天 | 每轮最多删除 200；不会重新开放任务 |

404/410 的 snapshot 删除和任务写回使用同一 D1 batch；两条语句都核对当前 token，删除还核对 notification_version。即使没有重领，过期 lease 也不能完成。普通发送的 404/410 清理同样改为匹配实际尝试版本，不让其旁路删除新订阅。

### 重试、容量及兼容边界

- 每次处理最多 50 行、网络并发 6，HTTP 20 秒 abort signal；持久 claim 最多 8 次，最大 24h。claim 后进程中断也消耗一次，避免无限崩溃重试。普通 `sendToDevice` 的两次 inline retry 保留；outbox 模式一次 claim 最多一个 HTTP 请求、不会 inline sleep，再由后续 cron 重试。
- 暂时失败的 backoff = min(30s × 2^(attempt-1), 1h)；有效 Retry-After 可以延长（秒数/HTTP 日期，包括大于原 inline 的 2 秒上限），不能缩短。每分钟 cron 的实际执行时间可能晚于 due。超过剩余任务寿命则终态，不 clamp 到更早的发送时间。
- 稳定 `question-closed` payload、浏览器 `q-<messageId>` tag 和 typed answer 的 120 字符截断保留，另加稳定 Web Push topic。成功后 ack 丢失允许安全重复；**不是 exactly-once，也不保证所有设备最终显示**。重复不会插入 sent log 或增加 inbox/unread。
- 回答提交后仍独立 waitUntil 唤醒 DO。即时传播异常不回滚回答、不会使成功 HTTP 失败；cron 即使没有新过期问题也处理已有任务。D1 是逻辑权威，DO/长轮询仍只是及时唤醒机制。
- re-alert 保留原 silence、mute、read/hide 终止逻辑；在实际网络请求（包括旧 inline retry）前重新检查消息关闭/过期与 re-alert 是否还存在。保留 silence 的实际匹配接收者统计。已在途的初始推送/旧 re-alert 可能晚到，不能声称撤回；服务端不再接受对已关闭问题的回答。
- 关闭更新为原有 passive/silent 替换，不是新提醒。已读设备仍可收到这种替换；已隐藏收据则跳过。原先因 silence/mute 没有实际 sent 的设备不创建关闭推送。
- 终态保留 7 天，独立于 RETENTION_DAYS（包括 0）。每次 cron 最多清理 200；active-only 的 due 有序部分索引避免每次对全部 due backlog 排序，另有 finished 和收据匹配索引，真实 D1 EXPLAIN 已断言无临时排序。持续流量高于处理/清理能力仍会积压，文档明确要求监测计数/年龄、减流和排障，不把有界批次当作无限容量。

### SM-10：只复用真实重复机制

根因：`admin/messages` 和 `admin/scheduled` 重复维护 latest、首屏 loading、分页 loadingMore 和 finally；旧分页一直挂起时阻塞新查询，旧 finally 又可能释放新分页；同步双击尚未触发 React 重渲染时会重复 GET/POST/DELETE。

`app/lib/admin-requests.ts` 的两个小型有类型 hooks 已由这两个实际页面使用：

- `usePagedRequests<T>` 只维护查询作用域、版本与首屏/分页同步锁，以及 guard 后的 success/error/finally。刷新废弃旧分页，查询切换/卸载/StrictMode cleanup 废弃旧回调，旧请求不能释放新查询 busy。
- `useSubmitOnce` 只维护按业务 key 的同步单次提交锁和查询作用域回执；失败可靠释放，旧查询成功/错误不会改写新页面。messages 的 read-all、scheduled 的 cancel 实际接入；提交开始与成功完成都废弃旧读取，再做当前查询的权威刷新。
- 页面仍决定 fetch URL、数据合并、错误文案、确认弹窗和具体业务。messages 保留搜索/来源 300ms 防抖、group/source/severity/silenced/grouped/occurrences 及 cursor；scheduled 保留状态过滤与加载更多；logs 的独立前后页 cursor stack 完全未改，另加真实挂载回归验证。
- 不新增状态机框架、不改 UI 外观、不替换 ClientRequests 或扩大这两个管理页工具为跨身份客户端协调器。第一/二批 client access、同身份核实、待写分桶、unread、Undo、typed/passkey 代码不动。

### SM-11：有界、隐私安全诊断

原来关闭推送的失败被吞掉，无法区分“数据库已关闭”与“传播任务还在重试”。现在保留固定状态/原因，`/api/admin/stats` 增加 `questionClosures` 的状态数、原因数、due、oldestDueAgeSeconds 与预算。

- 沿用原 read/admin 权限；匿名 401、仅 send token 403，没有新增 outbox 行或内容读取入口。
- 计数是当前留存任务，不是 lifetime/last24h；reason 是最后结果，不是逐次历史。no_recipients 哨兵与后来的实际 receipt 可同时存在，表示关闭当时确无匹配对象，不把它计作已送达设备。
- 每个有工作的处理 invocation 最多一条结构化 summary：claimed/delivered/retry/permanent_failed/canceled/stale/errors；idle polling 不输出。顶层存储故障固定分类 `storage_or_processing_failure`；新关闭 API 的事务失败返回安全 503，不转发 SQL 错误。
- 不把 provider response body、raw Error/SQL bindings、secret、token、密钥、邮箱、设备名称、问题/答案写入诊断；日志连 message/device ID 都不输出。持久表与 API 聚合隐私均有正式断言。
- 公共 `doc/api.md`、`doc/deployment.md` 已明确状态含义、自动恢复与终态处理、Retry-After、租约与保留期、积压识别和升级顺序。不新增监控平台或仪表盘。

## 正式测试映射与先失败证据

所有用例均在仓库内，由默认 `npm test` 扫描；没有依赖临时测试文件、削减扫描、skip 或放宽默认超时。

| 范围 | 正式文件 / 覆盖 |
| --- | --- |
| D1 原子性 / 并发 | `test/question-outbox.test.ts`：每接收者原子任务、同 statement 中途故障回滚 answer/expired/前一个任务/re-alert、真实并发 answer/expire 唯一赢家、截止相等拒绝、逻辑关闭不可复活、排除回答设备、重复/晚到 receipt 去重、无接收者 |
| 发送与重试预算 | 同文件：部分成功仅失败者重试；每次持久 claim 恰好至多一个请求、无 inline sleep；429 短/长/日期/超寿命/溢出 Retry-After、5xx、网络、配置修复、400/403/404/410/413、8 次耗尽和 24h 年龄 |
| 租约 / 崩溃 | 同文件：重叠 cron/重复即时调用；claim 后中断、到期重领；未重领时的过期 ack；迟到 201/410/503 不能覆盖新执行者；真实 SQL ack 故障后的接受重放不增加 inbox/unread，topic 稳定 |
| 生命周期 / 运维 | 同文件：删除、notifId 替换、TTL 清理、停用、secret/订阅轮换、设备删除重建、hide、关闭前转移、owner ABA、claim 后失格、banned account、迟到 410 的新订阅保护（含普通发送）、re-alert 已领取/已在途后关闭、read/hide 终止、无新过期的 cron 恢复、50/6 批量并发、7 天/200 条清理、聚合隐私与权限 |
| 迁移兼容 | `test/question-outbox-migration.test.ts`：在真实 MIGRATION_DB 先应用旧 schema 并写旧数据，再应用 0018；历史关闭零 backfill、历史 open 的不明身份不推送、内容保留、非安全元数据不变版、0017 trigger 仍正确 |
| 实际 API / DO / 加密 payload | `test/questions.test.ts` 新增 2 条：真实 answer API 在 outbox ack 故障后仍成功、长轮询/DO 及时返回且 cron 恢复；原子关闭失败安全 503/无内容日志/可重试。`test/api.test.ts` 新增 1 条：实际解密 Web Push，关闭 payload/typed 截断/完整归档/无新增 sent；原有问题、passkey、DO 回归全部保留 |
| 真实管理组件 | `test/client/admin-requests.test.tsx` 20 条：两页查询切换、旧成功/错误、同步重复分页、旧 finally、新分页锁、失败收尾、同步重复提交/失败重试、旧提交结果、写入期间刷新、StrictMode；真实 messages 搜索/分组查询，真实 logs 前后游标/过滤重置 |

### 实际中间运行与修正

日志统一保存在新目录 `.wrangler/batch3-evidence/`（被既有 .gitignore 排除，不作为测试依赖）。

- `outbox-red.log`：生产实现前新增 3 条均失败。两条是缺少持久任务表的契约失败，一条真实复现已过期关闭的问题在 deadline 后改为空时仍能被回答；不将全部三条都称为独立既有产品 bug。
- `outbox-first-green.log`：原问题/re-alert 与首批新增用例共 55 条通过；`typecheck-first.log` 通过。
- `outbox-expanded.log`：42 通过 / 4 失败，其中 3 个失败是 D1.exec 按行执行不接受多行 trigger 的夹具问题，改为真实 prepare(...).run；另一个是测试误写 passive urgency 为 very-low，现有映射实际为 low。修正夹具/期望，没有修改生产 urgency 或削弱事务断言。
- `outbox-expanded-green.log`：143 条通过；`typecheck-expanded.log` 通过。之后补充案例，`outbox-final-targeted.log` 84 条通过；最终计数以后续全量为准，不重复累计定向测试。
- `admin-red.log`：真实原页面 6 失败 / 5 通过，分别复现两页同步重复分页、分页锁跨查询残留、同步重复提交。`admin-first-green.log` 剩余 2 条是测试按钮 `Loading…` 与实际 `Loading...` 文案不符；修正后扩展至 `admin-expanded.log` 20 条全部通过。
- `full-first.log`：默认全量 465 Worker 通过 / 1 失败。新 re-alert 终态提前返回绕过既有 silence 接收者计数；将检查放在原 silence 统计之后、实际发送之前，保留原断言。不是基线超时，也没有隐藏此新增回归。
- `schema-check.log`：生成器核对 snapshot/schema 无差异，退出码 0，未生成额外迁移；0017 SQL 和 snapshot 逐字节与 HEAD 相同。
- `first-verification-tests.log`：修正 silence 统计后，默认 467 Worker + 133 客户端 = 600 全部通过。该轮 typecheck 检出了新权限测试的 Request/CfProperties 类型不匹配（`first-verification-typecheck.log`），按实际 Worker.fetch 入参类型修正测试适配；并非生产 API 类型降级。应用/官网构建及 diff 检查当时均通过。
- `due-index-check.log`：补查有界扫描，54 通过 / 1 失败；真实 D1 查询计划显示原 `(state, due_at)` 索引仍需对 due backlog 使用 TEMP B-TREE。改为 active-only 的 `due_at` 部分索引，schema/snapshot/SQL 同步。`due-index-green.log` 中 55 条 outbox + 11 条原 event-metadata 均通过；保留该查询计划断言。此后重新冻结并全跑，不用前一轮 600 条代替最终证据。

## 升级、恢复及未验证项

1. 将本批与 0018 作为同一未来发布单元：备份 D1、暂停流量、先应用至 0018、切换对应 Worker、恢复流量、检查 cron/stats。保留 0017 自定义 trigger 与 0018 的四个 trigger、snapshot/journal/索引。**本会话只应用测试本地 D1，未运行远端迁移/部署。**
2. 不对历史已关闭问题 backfill；旧 open 的历史 NULL 收据版本继续 NULL，答案/inbox 权威读取正常，但不会向无法证明旧身份的设备推送旧答案。旧 Worker 与新 schema 混合期间仍可能直发、缺排除字段和 receipt 版本，不能宣称具有新保证；回滚需单独兼容评估，不直接删除任务表。
3. 自动恢复仅限 pending/retry/过期 leases；已成功者不会因其他接收者失败重复。终态不自动重开；若过期任务仍有业务价值，管理员先核实当前授权并通过正常 API 发一个新问题，不把旧任务批量重置为 pending。
4. 未执行生产 D1/线上 cron、真实 Web Push 服务、浏览器推送显示/多标签页 Cookie、硬件 Face ID/Touch ID/iOS 端到端验收。真实本地 D1、受控 fetch 和 jsdom 证明代码行为，不是生产容量或外部交付保证。
5. 已接受网络请求无法撤回；崩溃/ack 丢失允许稳定 tag/topic 的重复。租约、预算及资格检查不能把外部推送变成 exactly-once，不能保证新 owner 在换绑瞬间没有收到已经在途的旧推送。文档明确此窗口。
6. 未引入服务账号、Queue、框架、依赖升级、视觉重做或批量重写。未修改第二批 reset/claim 安全保证；未顺手处理基线 Vite/上游 sourcemap 提示。本批新增的普通发送 410 版本守卫属于同一订阅轮换安全边界，而非另行重构发送架构。
7. 未做生产大 fan-out/持续高吞吐压测。关闭 trigger 原子地创建该问题全部合格接收者的任务，极大 fan-out 的事务耗时仍受 D1 限制；异常会回滚并返回可重试失败，不会只提交答案而漏任务。若管理员将送达日志保留期设得很短，必要 receipt 已被清理时会保守跳过（no_recipients/ineligible），不猜测过去归属。现有默认 30 天日志保留大于问题最多 7 天和任务 24h。

## 首次实施的冻结验证与交付（2026-11-09 历史）

环境 Node `v26.7.0`、npm `11.19.0`。全部命令显式设置 workdir 为 `/Users/chada/Desktop/biubiubiu-main-migration`。正式代码/测试/迁移 **18 个变更文件**在最终执行前后逐字节一致；之后只更新交付文档和路线图。

| 实际命令 / 检查 | 最终结果 | 新目录内日志 |
| --- | --- | --- |
| `npm test` | **退出码 0；32 个 Worker 文件 / 468 条通过，3 个客户端文件 / 133 条通过，共 601 条；无失败、无跳过** | `.wrangler/batch3-evidence/verified-tests.log` |
| `npm run typecheck` | **退出码 0** | `verified-typecheck.log` |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | **退出码 0，应用客户端及 SSR 构建通过** | `verified-build.log` |
| `npm run site:build` | **退出码 0，5 种语言官网构建通过** | `verified-site-build.log` |
| `git diff --check` | **退出码 0；交付文档更新后再检查** | `verified-diff-check.log` |
| schema/snapshot 一致性 | **生成器报告 No schema changes，退出码 0** | `schema-check.log` |
| 旧目录只读保护 | **25 个 SHA-256、Git 状态逐字节及旧 HEAD 全部未变** | `protection-check.log` |
| 依赖及 0017 | **package.json / package-lock.json / 0017 SQL / 0017 snapshot 与 HEAD 逐字节相同** | `protection-check.log` |
| 共用 PR | **#39，OPEN + draft，base main，head 分支及 d8005c5 不变** | `pr-status.json` |

计数：完整保留 **522** 条基线，新增 **59 Worker**（outbox 55、migration 1、真实 API/DO 2、真实加密关闭 payload 1）和 **20 客户端**，合计 **601**。没有把定向跑过的同一用例重复计数。最终默认全量通过不依赖 60 秒参数；60 秒仅用于真实记录初始基线超时的完整复核。保留已有 Vite configLoader/__dirname、envFile、上游 MCP sourcemap 与 form-urlencoded `.text()` 提示，未为了清除提示改变配置/依赖。

新增/更新位置：

- 服务端：新增 `workers/question-outbox.ts`；更新 store/deliver/api/scheduled/types 及 db/schema。
- 数据库：新增 `migrations/0018_question_closure_outbox.sql`、`migrations/meta/0018_snapshot.json`，更新 journal；0017 原样保留。
- 管理页：新增 `app/lib/admin-requests.ts`，两个真实消费者为 `app/routes/admin/messages.tsx` 与 `scheduled.tsx`；logs 页面未改。
- 回归：新增 outbox、outbox-migration、client/admin-requests；扩展原 api/questions 测试，保留原断言。
- 文档：本报告、路线图、公共 API、部署/排障说明。

所有改动保持**未提交、未推送**。共用 HEAD 仍为 `d8005c5cf9fbf6c8adda3f5a1c4dc3f58f84e74b`，分支仍为 `codex/state-consistency-three-batches`。没有新建 PR/分支/worktree/克隆，没有改 PR ready、合并、部署或远端 migration；没有在旧目录安装、编辑、stash、checkout/reset、提交或清理，也没有读取/打印个人密钥或复制个人部署配置。

请原审查会话在新目录独立验收上述状态契约、迁移和完整测试，再决定是否将第三批追加到同一草稿 PR #39。实施 goal 完成只代表本会话已实施并验证，不代表第三批已独立签收，更不授权最终合并/发布。

## B3-R1 / B3-R2 返修进展（2026-11-10）

### B3-R1：两种收据证明分离

根因：任务创建、发送前重查和晚到 receipt 的 trigger 均只认 `sent`。真实订阅轮换后旧 sent 的 notification_version 已失效，即使当前订阅成功收到 re-alert，该 `realert` 记录仍被排除。简单改为 IN(sent,realert) 又会允许 hide 后仍在途的 re-alert（hidden=0）独立恢复资格；原 notification_version 还不能区分订阅轮换与身份变更。

实际静态修复：

- 同一尚未提交/部署的 0018 增加 devices.notification_identity 和 push_logs.device_identity，更新 schema/snapshot。设备 INSERT、owner/disabled/secret 变化生成新随机身份；endpoint/p256dh/auth 单独变化只更新原 notification_version，保留身份。0017 与 claimVersion 规则不变，不需要新服务/依赖。
- `deliver.ts::recordOutcome` 记录实际发送快照的两个版本，不在响应到达后猜测当前身份。原有 re-alert 仍写 `realert`，不改成 sent，不更改 inbox/read/hidden 业务规则。
- `messages_enqueue_closure`、`push_logs_enqueue_late_closure` 和 `question-outbox.ts::currentDevice` 都同时要求：原始 sent/未隐藏/同身份 inbox 锚点，以及当前订阅版本/同身份的成功 sent 或 realert 证据。晚到 re-alert 只可补发送证据，不能创造可见性或借用旧身份锚点。
- 回答者排除、消息存在/TTL、device active、accounts owner 未 banned、lease token/年龄、重试预算、稳定 tag/topic 和不新增 inbox/unread 的要求保留。旧设备/旧日志数据不删除；历史日志两个版本为空，不 backfill 推断身份。

正式回归映射：`test/question-outbox.test.ts` 新增 B3-R1 分组 11 个场景，使用实际 deliverMessage/realertMessage/answerQuestion/claimExpiredQuestions/runQuestionClosures 及本地 D1：回答/过期两种完整多设备正向流程、真实回答者排除、当前订阅 re-alert 晚到入队、关闭前/后隐藏和原始 receipt 删除、owner/secret/disabled ABA/同 ID 重建设备的旧身份反例、再次轮换后的旧订阅反例。迁移测试增加身份版本与传输版本分离、历史 NULL、不影响 0017 的断言。原来手工构造真实 sent receipt 的晚到夹具补上新的身份快照字段，原断言保留。

### B3-R2：局部回执与当前查询失效分离

根因：useSubmitOnce 把整个 success 都放在旧 query scope 守卫内，因而全局 read-all 或取消任务已经提交时，新查询仍可能停留在提交前的快照。

实际静态修复：

- work 显式返回 boolean：true 表示服务器写入成功，false 表示用户取消确认。同步按 key 去重、finally 释放和旧错误抑制保留。
- hook 使用 layout effect 保存当前**已提交视图**的 revalidate 回调与 scope；业务成功时向当前视图发送失效，而不是执行旧 query 的 load。旧查询局部 success 仍被丢弃，不能把旧 rows、筛选或乐观 UI 写回新页面。
- 独立组件生命周期世代阻止卸载/StrictMode 旧生命周期向新实例通知；query 切换本身不等于业务写入失效。
- `usePagedRequests::revalidate` 先废弃当前在途主列表/分页及其 busy 所有权，再按当前条件加载。messages/scheduled 两个真实消费者都接入，不改 ClientRequests、身份安全、Undo/passkey 或页面外观。

正式回归映射：`test/client/admin-requests.test.tsx` 新增 9 个真实页面场景：两个独立复现、两个页面的当前首屏/分页仍在途时收到旧写成功、两个 StrictMode 挂载后卸载场景，以及取消确认不被当作已提交/锁释放。messages 按既有 UI 检查 read-all 按钮在权威 unread=0 后 disabled，不为了测试移除按钮；scheduled 检查 canceled 任务不再有 Cancel。原 20 条保留，其中旧查询 success 的“requests 必须为 0”契约改为“只发当前查询校准”，保留旧内容/旧错误不覆盖新页的断言；旧失败仍不触发成功失效。

### 当前验证边界与环境

- 本次未在资源临界状态下启动测试池，因此**三个正式定向红例尚未由本会话重跑**；不将审查方日志冒充本次执行。保存返修前源码 `.before.txt` 快照，环境恢复后可对正式回归做前版回放，再验证返修版，不依赖临时审查套件。
- 轻量 SQLite 内存抽样通过：全部迁移语法、schema snapshot 列集合、订阅/身份分离、晚到 re-alert 入队及 hidden 锚点拒绝。日志 `.wrangler/batch3-repair-evidence/sqlite-smoke.log`。这**不是 Cloudflare/D1 测试通过**。
- 12 个变更 TS/TSX 的语法级 transpile 无错误，日志 `syntax-check.log`。这**不是完整 typecheck**。
- `git diff --check` 已通过；npm test、完整 typecheck、应用 build、site build **本次均未运行**，没有最终通过数量、没有把此前 601 条挪作本次通过。
- 初始文件表约 99.2%，静态修复后仍接近上限。只读 libproc 统计发现 workerd PID 60015 / 59965 分别占约 84,204 / 84,011 个文件句柄，路径属于 geocopilot 的其他临时开发会话，启动时间为 2026-10-31；另有两个高占用 workerd，但未确认可执行路径。统计只记录 PID/父 PID/进程名/数量与可执行路径/启动时间，不读取参数、环境变量或凭证。证据 `process-fd-counts.json` / `high-fd-process-identities.json`。
- 没有停止任何进程、没有使用旧 session 92388 盲目找 PID kill，没有安装/升级依赖、放宽默认时限或减少扫描。若用户批准清理两个已确认的外部实例，操作前仍须重新核对 PID 身份；否则由用户关闭相应开发会话。
- 本次只读保护复核通过：旧目录 25 个哈希/Git 状态/旧 HEAD 不变；Git 可选锁关闭，避免只读状态检查刷新旧目录索引。package.json、package-lock.json、0017 SQL/snapshot 与 HEAD 逐字节一致；共用分支和 d8005c5 不变。`protection-check.log`、`static-code.json` 仅记录本次静态源码快照，不能称为已完成全量验证的冻结证据。

剩余要求：资源释放后重新运行正式定向复现/回归和五项完整验证、记录源码冻结、复核旧目录保护，再将状态改为“返修实施完成、待独立复验”。当前不能 complete 返修 goal，也不能把第三批提交到 PR。

返修阻塞审计：原返修轮及其后两轮续行均确认同一系统资源阻塞，第三轮仍为 244153 / 245760。只读复核确认 60015、59965 仍是相同启动时间的存活进程，分别占 84204、84011 个句柄；未获得跨项目停止授权。静态工作已完成、没有可替代正式验证的安全后续步骤，返修 goal 标记 blocked（不是 complete 或独立签收）。等待用户释放资源或明确授权后再恢复。证据 `environment-blocked-audit.log`。

### 用户要求继续后的有限恢复验证（2026-11-10）

用户的“请继续”没有被解释为停止外部进程的授权。系统总文件表仍高占用，但单进程定向试跑可正常完成，因此依次推进了低并发测试和逐项构建，没有同时启动多项任务，没有放宽默认测试时限，也没有终止外部进程。此节更新先前“全部未运行”的进度，**不宣称全系统资源已恢复，也不把低并发命令冒充默认 npm test**。

日志均在新目录 `.wrangler/batch3-repair-evidence/`：

| 实际命令/检查 | 本次结果 | 日志 |
| --- | --- | --- |
| 返修前源码回放：`vitest run --config vitest.client.config.ts test/client/admin-requests.test.tsx --maxWorkers=1 -t 'reconciles the current .* query after'` | **退出码 1，两个独立组件场景均复现“成功写入后当前查询没有刷新”**；27 个未选中场景不计通过 | `resumed-client-red.log` |
| 返修前源码回放：`vitest run test/question-outbox.test.ts --maxWorkers=1 -t 'propagates answer after a real successful re-alert'` | **退出码 1，真实 D1/发送流程复现预期一次关闭 HTTP、实际零次**；65 个未选中场景不计通过 | `resumed-worker-red.log` |
| `vitest run --config vitest.client.config.ts test/client/admin-requests.test.tsx --maxWorkers=1` 首轮返修版 | 27 通过 / 2 失败：新卸载用例遗漏新 Logs 页面在 StrictMode 下的第二次 GET，并非提交 hook 多发请求；夹具改为先校验/完成这两次 GET，再断言旧写成功后零新增请求，保留卸载断言 | `resumed-client-green.log` |
| `npm run test:client -- --maxWorkers=1` | **退出码 0，3 文件 / 142 条全部通过，无跳过** | `resumed-client-all.log` |
| `npm run test:workers -- test/question-outbox.test.ts test/question-outbox-migration.test.ts --maxWorkers=1` | **退出码 0，67 条通过，无跳过**，包含原 55 条 outbox、11 条返修和迁移用例 | `resumed-worker-green.log` |
| `npm run test:workers -- --maxWorkers=1` | **退出码 0，32 文件 / 479 条全部通过，无跳过，未增加 testTimeout** | `resumed-workers-all.log` |
| `npm run typecheck` | **退出码 0** | `resumed-typecheck.log` |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | **退出码 0** | `resumed-build.log` |
| `npm run site:build` | **退出码 0** | `resumed-site-build.log` |
| `npm run db:generate -- --name verify_batch3_repair_snapshot` | **退出码 0，No schema changes，未生成额外迁移** | `resumed-schema-check.log` |

回放仅临时切换本会话保存的返修前生产文件（客户端 3 个、Worker/schema 8 个），在 finally 中逐字节恢复；正式测试仍使用仓库 test/ 中的实现，不依赖审查临时套件。红例是在资源受限下先完成静态修复后做的前版回放，不能写成此前环境不可用时已经跑过。定向筛选没有改测试源码 skip 或正式扫描；后续两个完整套件全部执行。

本次低并发全量合计 **479 Worker + 142 客户端 = 621**，保留原 522 条签收基线、首次第三批的 79 条，新增返修 11 Worker / 9 客户端共 20 条；不重复累计定向运行。完整 Worker/客户端运行后未改生产代码，唯一夹具修正已包含在后续完整客户端运行中；`resumed-code.json` 记录此版本，类型检查/构建前后哈希不变。

剩余关卡：默认并发 `npm test` 本轮仍未运行。系统文件表仍在约 244,000～244,750 / 245,760，不能用上述 maxWorkers=1 结果推断默认并发具备资源。需要释放资源后完成该命令并更新最终冻结/保护证据，再标记返修 goal 完成、交付独立复验。第三批仍不签收、不提交、不推送、不部署。

### 返修最终冻结验证（用户授权释放资源后）

用户随后明确回复“允许”停止两个已定位的 geocopilot 临时开发实例。操作前逐一核对 PID、父 PID、完整启动时间和可执行路径，均与保存的身份一致；只向 **60015、59965** 发送信号。SIGTERM 后仍未退出，再次核对身份后仅对同两实例使用 SIGKILL。未触碰父进程、其他实例、其他项目文件或系统文件上限。两实例随后为 Z（已结束、等待父进程回收），文件表由 244930 / 245760 降至约 77093 / 245760；验证结束为 77256 / 245760。没有将“继续”当作停止授权，也没有根据旧 session/PID 盲目清理。

进程操作证据：`approved-process-stop.json`、`approved-process-stop-final.json`、`final-environment.log`。这是一次明确授权的资源释放，不是修改依赖、默认测试并发或时限来绕过机器错误。

在此之后对冻结的返修源码**重新执行全部五项命令**，没有用先前单进程或 2026-11-09 的结果替代：

| 最终实际命令 / 检查 | 结果 | `.wrangler/batch3-repair-evidence/` 下证据 |
| --- | --- | --- |
| `npm test` | **退出码 0；32 个 Worker 文件 / 479 条 + 3 个客户端文件 / 142 条 = 621 条全部通过，无失败、无跳过；使用默认并发、默认时限** | `final-tests.log` |
| `npm run typecheck` | **退出码 0** | `final-typecheck.log` |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | **退出码 0；客户端和 SSR 构建通过** | `final-build.log` |
| `npm run site:build` | **退出码 0；5 个 locale 构建通过** | `final-site-build.log` |
| `git diff --check` | **退出码 0；最终文档更新后再查** | `final-diff-check.log` |
| 源码冻结 | **18 个代码/测试/迁移变更文件在默认全量、类型检查及构建前后逐字节一致；之后只更新交付文档** | `final-code.json`、`final-protection.log` |
| 旧目录保护 | **25 个哈希、原 Git 状态及旧 HEAD 全部未变；只读 Git 检查禁用可选锁** | `final-protection.log` |
| 依赖 / 0017 | **package.json、package-lock.json、0017 SQL/snapshot 与 HEAD 逐字节相同** | `final-protection.log` |
| 共用草稿 PR | **#39 OPEN + draft，base main；同分支及 d8005c5 HEAD 不变** | `final-pr-status.json` |

最终计数 **621 = 前两批 522 + 第三批首轮 79 + 本次返修 20（11 Worker / 9 客户端）**。三个独立缺陷已在正式仓库用例中以前版源码回放复现，并在返修版通过；未重复累计审查临时套件中的原 55/20 条。原先错误的“旧查询成功后零刷新”期望已改为当前查询校准，旧内容和旧错误隔离断言保留。全部既有测试继续扫描，没有 skip、默认时限/并发修改或依赖变更。

0018 仍是同一尚未提交/部署的迁移，返修增加两个非秘密身份字段并保持 schema/snapshot/journal 一致；生成器核对无额外迁移，0017 原样保留。生产发布仍须按公共部署文档备份、暂停流量、应用完整迁移后切换匹配 Worker；不能通过覆盖已发布历史 migration 升级一个已部署首版 0018 的数据库。本会话没有部署首版或返修版，也没有远端 migration。

剩余边界未改变：外部 Push 的接受与数据库 ack 之间仍允许安全重复；稳定 tag/topic 不保证 exactly-once 或设备显示，已在途内容无法撤回。历史无版本 inbox 不推断身份；旧身份/隐藏/已删除锚点不由 re-alert 恢复。未进行生产 D1/线上 cron、真实 Web Push/硬件 WebAuthn 或高吞吐压测；这些不计入本地自动化验收。

**交付状态：返修实施完成、待原审查会话独立复验。** 所有第三批改动仍未提交/未推送；共用分支 HEAD 仍为 `d8005c5cf9fbf6c8adda3f5a1c4dc3f58f84e74b`。未新建会话、子代理、分支、worktree、克隆或 PR，未将 PR 改 ready、合并或发布。只有原审查会话复验通过后才能将第三批追加到同一草稿 PR #39；返修 goal 完成不等于独立签收。

## 原审查会话最终独立验收（2026-11-10）

**结论：SM-09、SM-10、SM-11 及 B3-R1/B3-R2 返修全部在约定范围内通过；三批本地验收闭环。** 本次检查与运行由原审查会话独立完成，不沿用实施会话的验证结果。生产端到端、容量、合并和发布仍需单独决策。

审查确认：关闭传播同时使用原始可见 inbox 的身份锚点和当前订阅的成功发送证据；新 re-alert 不能自行恢复隐藏、已删除或旧身份的访问资格。后台提交工具把业务完成后的当前查询失效与旧视图局部回写分开，保留去重、分页锁、卸载和 StrictMode 保护。0018 的 schema/snapshot 仅包含本批预期表、字段和索引，0017 自定义迁移未变。

| 原审查会话实际运行项 | 结果 |
| --- | --- |
| 默认 `npm test` | 32 个 Worker 文件 / 479 条 + 3 个客户端文件 / 142 条，共 621 条通过，无失败/跳过；未改并发或时限 |
| 原独立关闭传播场景定向回放 | 1 条通过；其余 55 条未被选中，不计通过 |
| 原独立管理页跨查询场景定向回放 | 2 条通过；其余 20 条未被选中，不计通过 |
| `npm run typecheck` | 退出码 0 |
| `BIUBIUBIU_CONFIG=wrangler.jsonc npm run build` | 客户端及 SSR 通过，退出码 0 |
| `npm run site:build` | 退出码 0 |
| `git diff --check` | 退出码 0；签收记录更新后再次检查 |
| 旧目录保护 | 25 个哈希、Git 状态和原 HEAD 全部未变 |
| 依赖 / 0017 | package.json、package-lock.json、0017 SQL/snapshot 对 HEAD 逐字节未变 |

管理页临时复现断言按真实现有 UI 校正：消息页的“全部已读”按钮常驻，权威 unread=0 后应禁用，不要求删除按钮；同时明确断言成功写入触发一次当前查询刷新。定时任务已取消后不再提供 Cancel。没有修改产品界面或仓库正式测试来满足临时断言；这三个定向场景与正式回归重叠，不额外累加为三条新覆盖。

独立证据：`/tmp/biubiubiu-batch3-final-review/` 下的 `tests.log`、`test-exit.txt`、`outbox-replay.log`、`admin-replay.log`、`typecheck.log`、`build.log`、`site-build.log`、`diff-check.log`、`exits.txt`。本次完整运行未重现系统文件句柄错误。此前独立运行的 419 条通过/4 个测试池启动错误，以及文件句柄耗尽后的退出码 134，仍属于失败或未完成运行，不能追认为通过。

本次独立审查未修改生产源码、正式测试、依赖或系统进程，只更新签收文档。三批验收完成后仍保持 PR #39 为草稿；未来发布必须依次应用 0017/0018 并切换兼容 Worker/客户端。生产 D1、实际 Web Push、硬件 WebAuthn/iOS、多标签页及高吞吐场景未验证；有界 at-least-once 不等于 exactly-once，已在途外部内容仍不可撤回。
