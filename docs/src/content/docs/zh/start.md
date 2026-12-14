---
title: 快速开始
description: 将 biubiubiu 部署到自己的 Cloudflare 账户，并发送第一条推送通知。
---

不想写命令？试试[从管理后台发送第一条通知](/zh/docs/console/)，然后在[收件箱](/zh/docs/inbox/)查看消息。

## 部署实例

打开[网页安装器](/deploy/?lang=zh)，选择**新建实例**。准备好 Cloudflare 账户、账户 ID，以及已配置的 `workers.dev` 子域名。在**登录模式**中，自己使用多台设备也可以保留默认的**个人模式**。需要独立账号和收件箱时，选择**多用户模式**（需要 Workers Paid）。

为目标账户授权，在确认部署前将生成的 `MASTER_KEY` 保存到密码管理器。发布完成后，多用户模式请先点击**打开管理页**，用主密钥[创建首位管理员](/zh/docs/accounts/)。再用实例根地址连接设备。

如果已经有实例网址，可直接设置设备。通过 GitHub 复刻仓库部署或配置自定义域名，请参阅[部署](/zh/docs/deployment/)。安装或更新遇到问题时，请参阅[网页安装器](/zh/docs/web-installer/)。

## 连接设备

在接收通知的设备上打开实例网址。使用 iOS 或 iPadOS 16.4 及以上版本时，先在 Safari 中将应用添加到主屏幕，再通过主屏幕图标打开。点击**启用通知**并允许通知。在**设置 → 开发者**中选择**发送测试通知**，先向自己发送一条。

多用户模式下，请在接收通知的应用内登录自己的账号。管理后台和应用的登录状态相互独立。如果看到关联提示，请先[核对设备归属](/zh/docs/accounts/#关联或转移已有设备)。

首台设备会自动获批。如果之后添加的设备显示待审核，请管理员在 `/admin` 的**设备**中批准。各平台的操作步骤见[设置设备](/zh/docs/devices/)。

## 从脚本发送通知

在接收设备上打开**设置 → 开发者**，点按**设备密钥**复制。将它保存到环境变量 `DEVICE_KEY`，再把命令中的域名替换成自己的实例域名。这个示例只向该设备发送。请勿公开设备密钥。

```bash
curl --fail-with-body https://push.example.com/push \
  --data-urlencode "device_key=${DEVICE_KEY:?}" \
  --data-urlencode 'title=来自 biubiubiu 的问候' \
  --data-urlencode 'body=第一条通知已送达。'
```

检查响应中的 `data.sent` 是否为 `1`，再确认设备上出现通知、收件箱中有对应消息。若没有收到，参阅[故障排查](/zh/docs/troubleshooting/)。

需要向多台设备推送时，参阅 [JSON API](/zh/docs/api/#json-api)。多用户模式下可以创建[个人发送令牌](/zh/docs/accounts/)，将发送范围限制在自己的设备内。
