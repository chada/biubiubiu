/* biubiubiu service worker: notifications, badge, id-replace, delete, decryption. */

const DB_NAME = "biubiubiu";
const STORE = "kv";

// Never creates a database: the page owns creation.
function idbPut(key, value) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
        db.close();
      };
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbGet(key) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME);
      // Database doesn't exist yet: abort instead of creating an empty one.
      request.onupgradeneeded = () => request.transaction.abort();
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction(STORE, "readonly");
          const get = tx.objectStore(STORE).get(key);
          get.onsuccess = () => resolve(get.result);
          get.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
        db.close();
      };
      request.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const array = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) array[i] = rawData.charCodeAt(i);
  return array;
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hexToBytes(value) {
  if (!/^[0-9a-fA-F]+$/.test(value) || value.length % 2 !== 0) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function decryptPayload(ciphertext, ivText) {
  const keyText = await idbGet("encryption-key");
  if (!keyText || typeof keyText !== "string") throw new Error("no key");
  const keyBytes = new TextEncoder().encode(keyText);
  if (keyBytes.length !== 16 && keyBytes.length !== 32) throw new Error("bad key length");
  const ivBytes = hexToBytes(ivText) || new TextEncoder().encode(ivText);
  if (ivBytes.length !== 16) throw new Error("bad iv");
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-CBC", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-CBC", iv: ivBytes },
    key,
    base64ToBytes(ciphertext)
  );
  return new TextDecoder().decode(plain);
}

// The page mirrors its locale into IndexedDB (see app/lib/i18n.tsx).
const TEXTS = {
  en: {
    question: {
      review: "Review…",
      reply: "Reply…",
      answeredOn: "Answered “{answer}” on {device}",
      answered: "Answered “{answer}”",
      expired: "Expired without an answer",
    },
    defaultTitle: "Notification",
    undecryptable: {
      title: "Encrypted message",
      body: "Unable to decrypt: set the correct encryption key on the Me tab",
    },
  },
  zh: {
    question: {
      review: "查看…",
      reply: "回复…",
      answeredOn: "已在 {device} 上回答“{answer}”",
      answered: "已回答“{answer}”",
      expired: "已过期，未回答",
    },
    defaultTitle: "通知",
    undecryptable: { title: "加密消息", body: "无法解密：请在「我的」页配置正确的加密密钥" },
  },
  ja: {
    question: {
      review: "確認…",
      reply: "返信…",
      answeredOn: "{device} で「{answer}」と回答",
      answered: "「{answer}」と回答",
      expired: "回答されないまま期限切れ",
    },
    defaultTitle: "通知",
    undecryptable: {
      title: "暗号化されたメッセージ",
      body: "復号できません：「マイページ」で正しい暗号化キーを登録してください",
    },
  },
  ko: {
    question: {
      review: "검토…",
      reply: "답장…",
      answeredOn: "{device}에서 “{answer}”(으)로 답변",
      answered: "“{answer}”(으)로 답변",
      expired: "답변 없이 만료됨",
    },
    defaultTitle: "알림",
    undecryptable: {
      title: "암호화된 메시지",
      body: "복호화할 수 없습니다: '내 정보' 탭에서 올바른 암호화 키를 등록하세요",
    },
  },
  es: {
    question: {
      review: "Revisar…",
      reply: "Responder…",
      answeredOn: "Respondido «{answer}» en {device}",
      answered: "Respondido «{answer}»",
      expired: "Caducó sin respuesta",
    },
    defaultTitle: "Notificación",
    undecryptable: {
      title: "Mensaje cifrado",
      body: "No se puede descifrar: configura la clave de cifrado correcta en la pestaña Perfil",
    },
  },
};

async function localeText() {
  const locale = await idbGet("locale");
  return TEXTS[locale] || TEXTS.en;
}

async function setBadge(value) {
  try {
    if (typeof value !== "number" || Number.isNaN(value)) return;
    if (!self.navigator || !self.navigator.setAppBadge) return;
    if (value > 0) await self.navigator.setAppBadge(value);
    else await self.navigator.clearAppBadge();
  } catch {
    /* best effort */
  }
}

async function closeNotifications(tag) {
  try {
    const notifications = await self.registration.getNotifications(tag ? { tag } : {});
    for (const notification of notifications) notification.close();
  } catch {
    /* best effort */
  }
}

async function handlePush(event) {
  const texts = await localeText();
  let data = { title: texts.defaultTitle || "Notification", body: "" };
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { title: texts.defaultTitle || "Notification", body: event.data.text() };
    }
  }

  if (data.ciphertext) {
    try {
      const plain = JSON.parse(await decryptPayload(data.ciphertext, data.iv));
      // Question fields travel outside the ciphertext.
      data = {
        ...plain,
        id: data.id,
        messageId: data.messageId,
        choices: data.choices ?? plain.choices,
        allowText: data.allowText ?? plain.allowText,
        passkeyChoices: data.passkeyChoices ?? plain.passkeyChoices,
        ack: data.ack,
      };
    } catch {
      data = texts.undecryptable;
    }
  }

  // A question was answered elsewhere or expired: replace its notification (without
  // buttons) so it can't be tapped. Every push must show something, so it is not just closed.
  if (data.type === "question-closed") {
    const q = texts.question || TEXTS.en.question;
    const body = data.answer
      ? (data.answeredBy ? q.answeredOn : q.answered).replace("{answer}", data.answer).replace("{device}", data.answeredBy || "")
      : q.expired;
    await self.registration.showNotification(data.title || texts.defaultTitle || "Notification", {
      body,
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: "q-" + data.messageId,
      silent: true,
      data: { url: "", group: data.group || "default", copy: "", id: "", messageId: data.messageId || "", choices: [] },
    });
    await notifyClients();
    return;
  }

  // Bark-style delete command: close the matching notification, show nothing.
  if (data.type === "delete") {
    await closeNotifications(data.id ? "msg-" + data.id : undefined);
    return;
  }

  await setBadge(typeof data.badge === "number" ? data.badge : undefined);

  // A question gets a stable tag so its answered / expired update replaces it.
  // A question has choices, or none when it takes only a typed reply.
  const isQuestion = Boolean(data.messageId) && (Array.isArray(data.choices) && data.choices.length > 0 || data.allowText === true);
  const tag = isQuestion ? "q-" + data.messageId : data.id ? "msg-" + data.id : undefined;
  const options = {
    body: data.body || "",
    icon: data.icon || "/icon-192.png",
    badge: "/badge-96.png",
    data: {
      url: data.url || "",
      group: data.group || "default",
      copy: data.copy || "",
      id: data.id || "",
      messageId: data.messageId || "",
      choices: Array.isArray(data.choices) ? data.choices : [],
      question: Boolean(isQuestion),
      ack: data.ack === true,
    },
  };
  // Answers the asker marked high-risk need a passkey, which only the app can ask for.
  const protectedChoices = Array.isArray(data.passkeyChoices) ? data.passkeyChoices : [];
  // A question: answer buttons where supported (not iOS); tapping the body opens the
  // message, which has the buttons too. It stays on screen until answered.
  if (isQuestion) {
    const max = (self.Notification && self.Notification.maxActions) || 2;
    const actions = options.data.choices
      .map((choice, i) => ({ action: "choice-" + i, title: choice }))
      .filter((_, i) => !protectedChoices.includes(options.data.choices[i]));
    // A protected answer or a typed reply needs the app: keep the first one-tap choice and put
    // Review (or Reply) next to it, so it always fits.
    const q = texts.question || TEXTS.en.question;
    const opener = protectedChoices.length > 0
      ? { action: "review", title: q.review || TEXTS.en.question.review }
      : data.allowText === true
        ? { action: "reply", title: q.reply || TEXTS.en.question.reply }
        : null;
    if (opener) actions.splice(Math.min(actions.length, max - 1), 0, opener);
    options.actions = actions.slice(0, max);
    options.requireInteraction = true;
  }
  if (tag) {
    options.tag = tag;
    options.renotify = true;
  }
  if (data.image) options.image = data.image;

  await self.registration.showNotification(data.title || texts.defaultTitle || "Notification", options);

  // An open app reloads its inbox.
  await notifyClients();
}

const HEARTBEAT_INTERVAL_MS = 3600_000;

/**
 * Tells the server this device is alive, at most hourly. Push services accept pushes for
 * apps that are long gone, so "last seen" comes only from the device itself.
 */
async function heartbeat() {
  try {
    const last = await idbGet("heartbeat-at");
    if (typeof last === "number" && Date.now() - last < HEARTBEAT_INTERVAL_MS) return;
    const registrationInfo = (await idbGet("registration")) || {};
    if (!registrationInfo.deviceSecret) return;
    const res = await fetch("/api/me/seen", {
      method: "POST",
      credentials: "same-origin",
      headers: { Authorization: "Device " + registrationInfo.deviceSecret },
    });
    if (res.ok) await idbPut("heartbeat-at", Date.now());
  } catch {
    /* best effort */
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(Promise.all([handlePush(event), heartbeat()]));
});

/** Posts a notification-button answer with the device secret; true when recorded. */
async function answerQuestion(messageId, choice) {
  try {
    const registrationInfo = (await idbGet("registration")) || {};
    if (!registrationInfo.deviceSecret) return false;
    const res = await fetch("/api/me/messages/" + encodeURIComponent(messageId) + "/answer", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Authorization: "Device " + registrationInfo.deviceSecret },
      body: JSON.stringify({ choice }),
    });
    // 409: someone already answered; the message page shows who.
    return res.ok;
  } catch {
    return false;
  }
}

/** Marks a message read, which acknowledges it and stops its re-alerts. Best effort. */
async function acknowledge(messageId) {
  try {
    const registrationInfo = (await idbGet("registration")) || {};
    if (!registrationInfo.deviceSecret) return;
    await fetch("/api/me/messages/" + encodeURIComponent(messageId) + "/read", {
      method: "POST",
      credentials: "same-origin",
      headers: { Authorization: "Device " + registrationInfo.deviceSecret },
    });
  } catch {
    /* opening the message marks it read too */
  }
}

async function notifyClients() {
  const clients = await self.clients.matchAll({ type: "window" });
  for (const client of clients) client.postMessage({ type: "pushed" });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const notificationData = event.notification.data || {};
  if (event.action && event.action.startsWith("choice-") && notificationData.messageId) {
    const choice = (notificationData.choices || [])[Number(event.action.slice("choice-".length))];
    event.waitUntil(
      (async () => {
        if (choice && (await answerQuestion(notificationData.messageId, choice))) {
          await notifyClients();
          return;
        }
        // Not recorded (signed out, offline, already answered): open the message instead.
        await openUrl("/messages/" + encodeURIComponent(notificationData.messageId));
      })()
    );
    return;
  }
  if (event.action === "review" && notificationData.messageId) {
    event.waitUntil(openUrl("/messages/" + encodeURIComponent(notificationData.messageId)));
    return;
  }
  if (event.action === "reply" && notificationData.messageId) {
    event.waitUntil(openUrl("/messages/" + encodeURIComponent(notificationData.messageId) + "?reply=1"));
    return;
  }
  // A question opens its message (where the buttons are); otherwise the explicit url
  // first, then the archived message, then the app root.
  const data = notificationData;
  const isQuestion = data.question === true || (data.choices || []).length > 0;
  const target = data.url && !isQuestion
    ? data.url
    : data.messageId
      ? "/messages/" + encodeURIComponent(data.messageId)
      : "/";
  // A re-alerting message is acknowledged by the tap itself, even when it opens another url.
  event.waitUntil(Promise.all([openUrl(target), data.ack && data.messageId ? acknowledge(data.messageId) : null]));
});

/** Focuses an open app window on `target`, or opens one. */
function openUrl(target) {
  let targetUrl;
  try {
    targetUrl = new URL(target, self.registration.scope).href;
  } catch {
    targetUrl = new URL("/", self.registration.scope).href;
  }
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
    for (const client of clients) {
      if (client.url.includes(self.registration.scope) && "focus" in client) {
        if ("navigate" in client) client.navigate(targetUrl);
        return client.focus();
      }
    }
    return self.clients.openWindow(targetUrl);
  });
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "close-notification" && data.tag) {
    event.waitUntil(closeNotifications(data.tag));
  } else if (data.type === "set-badge") {
    event.waitUntil(setBadge(data.value));
  } else if (data.type === "clear-badge") {
    event.waitUntil(setBadge(0));
  }
});

// Push subscriptions can be rotated by the browser; re-register transparently.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const registrationInfo = (await idbGet("registration")) || {};
        const response = await fetch("/api/vapid-key");
        const { publicKey } = await response.json();
        const subscription = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
        const res = await fetch("/api/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...subscription.toJSON(),
            userId: registrationInfo.userId,
            group: registrationInfo.group,
            // Proves ownership of the old device row so the server rebinds it to the new endpoint.
            deviceSecret: registrationInfo.deviceSecret,
            name: registrationInfo.name,
          }),
        });
        // A wrong or missing secret yields a new (possibly pending) device; remember it
        // so the page picks it up on next open.
        const data = await res.json();
        if (res.ok && data.deviceKey) {
          await idbPut("registration", {
            ...registrationInfo,
            deviceKey: data.deviceKey,
            deviceSecret: data.deviceSecret || registrationInfo.deviceSecret,
          });
        }
      } catch {
        /* the page will re-register on next open */
      }
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// A fetch listener keeps the app installable on Chromium; it does not intercept.
self.addEventListener("fetch", () => {});
