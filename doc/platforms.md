# Platform notes

[← Back to README](../README.md)

biubiubiu delivers notifications with the standard Web Push protocol, so it
works anywhere a modern browser supports push.

## iOS / iPadOS

- iOS 16.4 or later.
- Add the web app to the Home Screen first (Share → Add to Home Screen); Safari
  only allows push for home screen web apps.
- Open the app from the Home Screen and tap "Enable notifications" on the
  Inbox tab.
- Badge numbers work on home screen web apps.

## Android and desktop

Chrome, Edge, Firefox and Safari (macOS) support push directly in the browser;
installing the web app is optional. Icons and images are shown where the
platform supports them.

## Web Push limitations

Web Push on iOS cannot:

- change the notification sound;
- show custom icons, images or action buttons;
- use time-sensitive or critical alert levels.

Accordingly, `sound`, `call` and `volume` are accepted but ignored, `level` is
mapped to the Web Push `Urgency` header (delivery priority only), and
`icon`/`image` are best-effort.

What Web Push can do is send again: a `critical` message with `retry` is
[re-alerted](api.md#re-alerts) until it is opened or marked read.

## Answering questions

Every supported platform can answer questions in the message page. On iOS,
tap the notification to open the app and choose or type an answer. Other
browsers may also show notification action buttons; their number varies by
platform. Do not rely on lock-screen answering on iOS.

Passkey-protected answers still require confirmation in the app. Dismissing
a notification or leaving a question unanswered never counts as approval.
