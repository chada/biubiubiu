# Platform notes

[← Back to README](../README.md)

## iOS / iPadOS (16.4+)
1. Open in Safari → Share → **Add to Home Screen**.
2. Launch from the Home Screen and tap **Enable notifications** (supports badge numbers).

## Android and desktop
Chrome, Edge, Firefox, and Safari (macOS) support Web Push directly (PWA install optional; icons/images supported where available).

## Web Push limitations
Web Push on iOS cannot customize sounds, icons, images, notification action buttons, or iOS critical/time-sensitive alert modes (`sound`/`call`/`volume` are ignored; `level` maps to Web Push `Urgency`). Use `level: "critical"` with `retry` for [re-alerts](api.md#re-alerts) until opened/read.

## Answering questions
All platforms can answer inside the app message page; browsers that support notification action buttons also display up to two choices directly. Passkey-protected choices always confirm in-app; dismissing or timing out never approves.
