---
title: 网页安装器
description: 通过网页安装器在 Cloudflare 上安装、更新和恢复 biubiubiu。
---

请在可信设备上[打开安装器](/deploy/?lang=zh)。个人模式可使用 Cloudflare 免费套餐。如果安装器限制访问，或你想自定义代码，可以[从 GitHub 派生仓库部署](/zh/docs/deployment/#手动部署)。

在页面顶部选择 English、简体中文、日本語、한국어 或 Español。切换语言会保留当前步骤和已输入的内容。授权前，可返回已完成的步骤以更改部署目标。授权后，请选择 **重新开始** 以切换账号。

## 选择登录模式

新建实例时，在填写 Cloudflare 账号 ID 的步骤选择**登录模式**。两种模式都要保存安装器生成的 `MASTER_KEY`。

| 模式 | 适用场景 | 首次登录 |
| --- | --- | --- |
| **个人模式**（默认） | 一个人使用一台或多台设备，支持免费套餐。 | 在 `/admin` 使用主密钥登录。 |
| **多用户模式** | 多人共用实例，各自拥有账号、收件箱和个人发送令牌。需要 Workers Paid 套餐。 | 点击**打开管理页**，在 `/admin` 输入主密钥，[创建首位管理员并邀请成员](/zh/docs/accounts/)。 |

选择多用户模式前，请自行确认目标账号已开通 Workers Paid。安装器不会自动检查或购买套餐。多用户模式下，**打开管理页**指向 `/admin`，复制网址得到的是供设备访问的实例根地址。

## 安装

1. 登录 Cloudflare。如有需要，在 **Workers & Pages** 中设置 workers.dev 子域名。复制目标账号的[账号 ID](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)。
2. 选择 **新建实例**，粘贴账号 ID，选择登录模式，并记下生成的 Worker 名称。为同一账号授权。Workers Scripts 和 D1 的写入权限可能影响该账号内的其他资源，请仔细检查授权内容。使用专用账号可以缩小授权影响范围。用量计入该账号的额度。
3. 检查账号、登录模式、Worker 和数据库。确认前，把生成的主密钥保存在密码管理器中。如果丢失密钥，请在 Worker 设置中替换 `MASTER_KEY` 机密变量。切勿将已有密钥或 Cloudflare API 令牌粘贴到安装器中。
4. 保持标签页打开。Cloudflare 确认发布请求后，等待 DNS 生效，再打开 URL。按上表完成首次登录，在一台设备上启用通知，并验证推送是否送达。还需要单独验证 Cron 任务是否运行。每次尝试后，都可以[检查或撤销 OAuth 授权](https://dash.cloudflare.com/?to=/profile/access-management/authorization)。

## 核对实例模式

在实例地址后加上 `/api/account/mode`，例如 `https://push.example.com/api/account/mode`。这个只读接口无需主密钥。

- `"mode": "master"` 表示个人模式。
- `"mode": "accounts"` 表示多用户模式。`hasUsers: false` 表示尚未创建账号，请用原主密钥打开 `/admin` 完成初始化。`emailEnabled: false` 时仍可通过链接或邀请码邀请成员。

如果看不到登录模式选项，请确认选择的是**新建实例**，并核对安装器版本。旧版安装器可能只支持新建个人实例。

## 更新与恢复

升级时自动保留原有登录模式，不能切换模式。通过安装器创建的实例未设置 `AUTH_MODE` 或显式设置为 `master` 时，升级后仍为个人模式。设为 `accounts` 时仍为多用户模式。如果首次部署在上传 Worker 后中断，升级成功后可用原主密钥完成管理员初始化。

如果在 Cloudflare 控制台修改了 `AUTH_MODE`，请等该次部署完成并验证登录方式后，再启动升级。升级过程中修改模式，可能会导致这次修改被覆盖。

每次发布网站时，都会打包对应提交的通用应用。核对安装器显示的版本和短提交哈希，确认它包含所需变更。用户实例需要手动更新。备份 D1，记录 UTC 时间、当前 Worker 版本和定时任务，然后选择 **升级已有实例** 并输入现有 Worker 的名称。授权后，确认已完成备份。每次只运行一个部署，并重新授权。安装器会检查安装标记、机密变量绑定、D1 ID 和名称及迁移历史。它会复用 D1（包括自动生成的 VAPID 密钥）、保留 `MASTER_KEY`、应用待执行的迁移、替换应用和定时任务，并启用 workers.dev。有其他自定义绑定、模式值无效或通过 Git 安装的实例应采用[手动部署](/zh/docs/deployment/)。更新可能覆盖直接对代码和设置所做的修改。

请求失败时，部分资源可能已发生变化。各服务之间没有统一事务，失败后也不会自动删除资源。

- **授权、域名或身份校验错误。** 检查账号、授权、workers.dev 注册状态及实例名称。取消授权、授权码过期或网站构建版本发生变化后，请重新开始。
- **上传、额度或连接错误。** 先检查 Workers & Pages 和 D1。如果只留下一个未使用的新数据库，请核实名称和内容后再手动删除。重新安装会生成新名称。如果 Worker 已存在，请检查其绑定，再选择 **升级已有实例**。
- **迁移失败。** 检查数据库，并在 D1 控制台运行 `SELECT * FROM d1_migrations ORDER BY id`。每个迁移文件与其历史记录的插入操作会一起提交。重试前请验证数据库结构。如果某个文件只应用了一部分，或迁移历史与实际结构不符，请停止重试。根据情况使用导出备份或 [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) 恢复。恢复可能丢失恢复点之后的写入。
- **Worker 已上传，但定时任务配置或发布失败。** 检查两个 Cron 触发器和 workers.dev 设置，然后重试更新。要撤回不兼容的版本，请先查看 [Worker 回滚限制](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)，其中包括 Durable Object 迁移的限制。单独恢复兼容的数据库，并再次验证定时任务和域名。

## 网站维护者启用安装器

缺少配置时，安装器会拒绝安装请求。切勿在网页中放入 Cloudflare API 令牌或 OAuth 客户端密钥。

1. 以管理员或拥有 OAuth Client Write 权限的成员身份，打开 [Manage Account → OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients)。[创建私有客户端](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)，填写名称和徽标，将客户端 URL 设为 `https://biubiubiu.app`，将重定向 URI 精确设为 `https://biubiubiu.app/deploy/callback`，使用带 PKCE 的授权码流程，并将令牌端点认证设为 **none**。网站 Worker 在服务端交换授权码，无需授予 CORS 权限。
2. 仅选择所需的 **Workers Scripts Write**（[上传](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/)、[静态资源](https://developers.cloudflare.com/workers/static-assets/direct-upload/)、[子域名](https://developers.cloudflare.com/api/workers/subdomains/methods/get/)、[Cron](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)）和 **D1 Write**（[创建数据库](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/create/)、[查询](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/)）。从客户端配置或[权限范围目录](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/)复制这两个权限范围的实际 ID。控制台的 Workers → Edit 选项对应 Workers Editor（`workers-scripts.edit`）。如果控制台中没有所需权限，请使用拥有 OAuth Client Write 权限的凭据调用 [Update OAuth Client](https://developers.cloudflare.com/api/iam/oauth-clients/methods/update/)，精确设置下一步给出的两个权限范围。无需账号列表、DNS、区域、Git、用户资料或离线访问权限。
3. 在 **biubiubiu-site** 的 Settings → Variables and Secrets 下，配置名为 `WIZARD_OAUTH` 的文本机密变量，值为 JSON `{"client":"<client ID>","scopes":["workers-scripts.write","d1.write"]}`。这样可将公开配置与仓库分开保存。移除该绑定即可禁止新的请求。将 `/deploy/*` 排除在分析、缓存、请求正文采集和 URL 查询参数日志之外。回调 URL 会短暂包含一次性授权码。
4. 公开启用前先进行私有验证。使用独立账号，并为两个 Cron 触发器和一个 D1 数据库预留配额。为多兆字节的部署包、每次迁移一次查询以及可能每个文件一次的上传预留网站 Worker 的 CPU、内存和子请求配额。测试取消授权、全新安装、实际推送和定时投递、带现有数据的更新、撤销授权及故障恢复。检查上传后的模块依赖关系、D1 触发器和静态内容类型。检查完成后删除测试资源。
5. 使用精确的 DNS TXT 值完成客户端域名验证，其中必须包含 `cloudflare_oauth_client_publisher=`。私有测试和检查通过后，在客户端菜单中将其设为公开。**此可见性变更是永久性的。** 改为公开后，在 `WIZARD_OAUTH` 的 JSON 中加入 `"visibility":"public"`，以移除私有测试提示。使用另一个账号验证授权。

## 本地验证

在仓库根目录依次运行 `npm ci`、`npm ci --prefix docs` 和 `npm run site:prepare`。该流程会使用通用配置构建应用、组装公开部署包，并使用模拟 HTTP 响应和本地 SQLite 中实际执行的迁移来测试请求处理器。运行 `npm run site:dev` 可查看安装器不可用时的界面。安装器只接受来自生产源的安装请求。验证真实 OAuth 流程及 Cloudflare 环境兼容性需要在线测试。

网站构建工作流无需部署凭据。应用部署包包括 Worker 模块、公开静态资源、SQL 和允许打包的运行时设置。更改应用时，请检查新绑定、资源类型及 Durable Object 迁移。安装器目前只支持 `QuestionWaiter` 的 v1 迁移。
