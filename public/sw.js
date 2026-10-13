/* biubiubiu service worker: notifications, badge, id-replace, delete, decryption. */

const DB_NAME = "biubiubiu";
// Name used before the rename to biubiubiu; read as a fallback until the page
// has migrated its contents into DB_NAME.
const LEGACY_DB_NAME = "pwa-push";
const STORE = "kv";

// Never creates a database: the page owns creation (and the legacy migration).
async function idbGet(key) {
  const value = await idbGetFrom(DB_NAME, key);
  if (value !== undefined) return value;
  return idbGetFrom(LEGACY_DB_NAME, key);
}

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

function idbGetFrom(name, key) {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(name);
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
    defaultTitle: "Notification",
    undecryptable: {
      title: "Encrypted message",
      body: "Unable to decrypt: set the correct encryption key in Settings",
    },
  },
  zh: {
    defaultTitle: "通知",
    undecryptable: { title: "加密消息", body: "无法解密：请在设置页配置正确的加密密钥" },
  },
  ja: {
    defaultTitle: "通知",
    undecryptable: {
      title: "暗号化されたメッセージ",
      body: "復号できません：設定で正しい暗号化キーを登録してください",
    },
  },
  ko: {
    defaultTitle: "알림",
    undecryptable: {
      title: "암호화된 메시지",
      body: "복호화할 수 없습니다: 설정에서 올바른 암호화 키를 등록하세요",
    },
  },
  es: {
    defaultTitle: "Notificación",
    undecryptable: {
      title: "Mensaje cifrado",
      body: "No se puede descifrar: configura la clave de cifrado correcta en Ajustes",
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
      data = { ...plain, id: data.id, messageId: data.messageId };
    } catch {
      data = texts.undecryptable;
    }
  }

  // Bark-style delete command: close the matching notification, show nothing.
  if (data.type === "delete") {
    await closeNotifications(data.id ? "msg-" + data.id : undefined);
    return;
  }

  await setBadge(typeof data.badge === "number" ? data.badge : undefined);

  const tag = data.id ? "msg-" + data.id : undefined;
  const options = {
    body: data.body || "",
    icon: data.icon || "/icon-192.svg",
    badge: "/icon-192.svg",
    data: {
      url: data.url || "",
      group: data.group || "default",
      copy: data.copy || "",
      id: data.id || "",
      messageId: data.messageId || "",
    },
  };
  if (tag) {
    options.tag = tag;
    options.renotify = true;
  }
  if (data.image) options.image = data.image;

  await self.registration.showNotification(data.title || texts.defaultTitle || "Notification", options);
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePush(event));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Explicit url first, then the archived message, then the app root.
  const data = event.notification.data || {};
  const target = data.url
    ? data.url
    : data.messageId
      ? "/messages/" + encodeURIComponent(data.messageId)
      : "/";
  let targetUrl;
  try {
    targetUrl = new URL(target, self.registration.scope).href;
  } catch {
    targetUrl = new URL("/", self.registration.scope).href;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(self.registration.scope) && "focus" in client) {
          if ("navigate" in client) client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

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
