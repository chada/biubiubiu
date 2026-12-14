---
title: 平台说明
description: 了解各平台如何启用 Web Push，以及通知、提问和通行密钥的支持情况。
---

## iOS 和 iPadOS 16.4 及以上

1. 在 Safari 中打开应用，点按「分享」，然后选择**添加到主屏幕**。
2. 从主屏幕启动应用，点按**启用通知**。通知支持数字角标。

## Android 和桌面端

Chrome、Edge、Firefox 和 macOS 上的 Safari 都直接支持 Web Push。可选择安装 PWA，图标和图片取决于浏览器的支持情况。

## Web Push 限制

iOS 上的 Web Push 无法自定义声音、图标、图片或通知操作按钮，也无法启用 iOS 的关键或时效性提醒模式。系统会忽略 `sound`、`call` 和 `volume`，并将 `level` 映射为 Web Push 的 `Urgency`。将 `level: "critical"` 与 `retry` 搭配使用可启用[重复提醒](/zh/docs/api/#重复提醒)，直到消息被打开或读过。

## 回答提问

所有平台都可以在应用内的消息页面回答提问。支持通知操作按钮的浏览器还会在通知上直接显示最多两个选项。受通行密钥保护的选项始终在应用内确认。关闭通知或等待超时均不会批准请求。
