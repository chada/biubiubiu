# PWA Push Notification Test

Proof of concept for receiving push notifications on iOS Safari PWA (home screen app).

## Tech Stack

- **Frontend**: React 19 + React Router 7 + shadcn/ui + Tailwind CSS 4
- **Backend**: Hono.js on Cloudflare Workers
- **Storage**: Cloudflare KV (push subscriptions)
- **Push**: Web Push Protocol with VAPID keys

## Development

```bash
npm install
npm run dev
```

## Deploy

```bash
npm run deploy
```

## Testing Push Notifications

After deploying and adding the PWA to your iPhone home screen:

```bash
curl -X POST https://push.example.com/api/send \
  -H "Content-Type: application/json" \
  -d '{"title":"Test","body":"Hello from server!"}'
```

## API Endpoints

- `GET /api/vapid-key` - Get VAPID public key
- `POST /api/subscribe` - Save push subscription
- `POST /api/send` - Send push notification to all subscribers

## iOS Requirements

- iOS 16.4+
- Must be added to Home Screen (Share -> Add to Home Screen)
- User must grant notification permission
