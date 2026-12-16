# Tariq backend

One NestJS app with Postgres and Redis, made to run on one VPS with Docker Compose.

**Who uses it:** only Tariq Plus members. Free users keep everything on the phone and the app makes no calls here. Plus members sign in with Apple or Google and get cloud backup and sync across devices.

**No points:** the server stores what the app already stores (goals, Khatam, Hifz and so on). It never computes or returns a score.

## What's inside

| Module | What it does |
|---|---|
| `auth` | Sign in with Apple / Google. Returns a 15-minute access token (JWT) and a 60-day refresh token that rotates on every use. A reused refresh token signs the user out everywhere. |
| `billing` | Tariq Plus status from RevenueCat (webhook + on-demand check). `PlusGuard` closes Plus-only endpoints. |
| `sync` | Cloud copy of the app's AsyncStorage keys, one JSON row per key, with versions so two devices can't overwrite each other. |
| `users` | Profile (name and time zone), push devices, notification settings, and `DELETE /v1/me` to delete the account (the App Store requires this). |
| `buddies` | Friend streaks (Plus on both sides): invites, buddy pairs and their shared deeds, done marks, and the reminder pushes. |
| `push` | Sends Expo push notifications and forgets phones that uninstalled the app. |
| `social` | What friends see on your profile, friends' profiles, block and report, and the posts feed with reactions and comments. |
| `chat` | One chat per pair of friends: REST to send and read, a socket.io connection for live updates and online status, and a push when the friend isn't in the app. |
| `live` | "1,284 reciting azkar" counts and anonymous moments ("Someone just finished their tasbih"), kept only in Redis. |
| `health` | `GET /health` checks Postgres and Redis. |

**Postgres** is the record: `User`, `Identity`, `RefreshToken`, `Subscription`, `SyncItem` (see `prisma/schema.prisma`).
**Redis** only holds things that can be rebuilt: the Plus status cache (5 minutes), live counts and moments, who's online, push de-duplication and the scheduler lock.

## API

All routes are under `/v1` except `/health`. Send `Authorization: Bearer <accessToken>` where noted.

| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/auth/apple` | – | `{ identityToken, deviceName? }` → `{ accessToken, refreshToken, userId }` |
| POST | `/auth/google` | – | `{ idToken, deviceName? }` → same |
| POST | `/auth/email/signup` | – | `{ email, password (8+), name?, deviceName? }` → same; 409 if the email has an account |
| POST | `/auth/email/signin` | – | `{ email, password, deviceName? }` → same; 401 "Wrong email or password" |
| POST | `/auth/refresh` | – | `{ refreshToken }` → a new pair |
| POST | `/auth/logout` | – | `{ refreshToken }` → 204 |
| GET | `/me` | token | `{ id, identities, avatarUrl, plus: { active, expiresAt } }` |
| DELETE | `/me` | token | 204, deletes the account and all synced data |
| POST | `/billing/refresh` | token | Re-checks Plus with RevenueCat → `{ active, expiresAt }` |
| POST | `/billing/revenuecat` | webhook secret | RevenueCat webhook |
| PUT | `/me/profile` | token | `{ displayName?, timezone? }` (IANA, e.g. `Asia/Karachi`; send on every launch) |
| PUT | `/me/avatar` | token | `{ image: base64 }` JPEG, PNG or WebP, 1 MB at most (the app sends a 512 px JPEG) → `{ avatarUrl }`. 10 a minute |
| DELETE | `/me/avatar` | token | 204, back to the default avatar (drawn in the app from the user id) |
| GET | `/avatars/:userId?v=...` | none | The picture. Cached for good; `v` changes on every upload. Every person in the API has `avatarUrl` (this path, or `null`) |
| GET / PUT | `/me/notifications` | token | `{ friendDone, atRisk, atRiskTime: "21:30", morning, morningTime: "08:00", messages, sound, shareMode: "ask" \| "auto" }` (PUT takes any subset) |
| POST | `/me/notifications/test` | token | `{ kind: "friendDone" \| "atRisk" \| "morning" }` sends that push to your own phones now |
| POST | `/me/devices` | token | `{ token: "ExponentPushToken[...]", platform? }` → 204 |
| DELETE | `/me/devices/:token` | token | 204 (on sign-out) |
| GET | `/buddies` | token + Plus | `{ today, buddies: [{ id, friend: { id, name }, deeds: [{ deed, current, best, meToday, friendToday }] }] }` |
| POST | `/buddies/requests` | token + Plus | `{ friendId, deeds: [1–5 deeds] }` asks someone to keep streaks on those deeds. `{ status: sent\|started }` (started when they had already asked you). Pushes `{ type: 'streakRequest' }` |
| GET | `/buddies/requests` | token + Plus | `{ received: [{ id, deeds, createdAt, person: { id, name, avatarUrl } }], sent: [...] }` |
| POST | `/buddies/requests/:id/accept` | token + Plus | Adds the deeds to your pair (makes you friends if needed) and returns the buddy. Pushes `{ type: 'streakAccepted' }` |
| DELETE | `/buddies/requests/:id` | token + Plus | Decline, or take back one you sent |
| POST | `/buddies/invites` | token + Plus | `{ deeds: ["prayer","tasbih",...] }` → `{ code, deeds, expiresAt }` (8 letters, 7 days) |
| POST | `/buddies/invites/:code/accept` | token + Plus | → the new buddy, same shape as in `GET /buddies`. `403 FRIEND_NOT_PLUS` if the inviter's Plus lapsed |
| PATCH | `/buddies/:id` | token + Plus | `{ deeds: [...] }` → the buddy |
| DELETE | `/buddies/:id` | token + Plus | 204 |
| PUT | `/deeds` | token + Plus | `{ deed, done: true \| false, day: "YYYY-MM-DD" }` (the phone's date, today or yesterday) |
| PUT | `/me/public` | token + Plus | `{ status?, interests?, shares?, stats? }` what friends see. Stats whose share is off are dropped |
| GET | `/friends/:id` | token + Plus | A friend's name, online, status, interests, shares and stats. 404 if not friends |
| PUT | `/me/location` | token + Plus | `{ city?, country? (ISO, e.g. "PK"), lat?, lng?, discoverable? }`. lat/lng are rounded to ~1 km; `null` forgets them. `discoverable: false` hides you from search, suggestions and nearby |
| GET | `/people/search?q=` | token + Plus | Name contains `q` (2+ letters, any case; pg_trgm index). `{ people: [person] }` |
| GET | `/people/suggested?scope=city\|country\|everywhere&interest=&limit=` | token + Plus | Random members from your city or country, not yet friends. `{ people, needsLocation }` |
| GET | `/people/nearby?radiusKm=&interest=` | token + Plus | Members within the radius (1–100 km), nearest first, with a rough `distanceKm` (whole km). `{ people, needsLocation }` |
| GET | `/people/:id` | token + Plus | One member: `{ id, name, city, country, online, isFriend, request: { id, direction: sent\|received } \| null, status, interests, shares, stats, distanceKm }` |
| POST | `/people/:id/request` | token + Plus | "Send salam". `{ status: sent\|friends }` (friends at once if they had already sent you one). Pushes `{ type: 'salam' }` |
| GET | `/friend-requests` | token + Plus | `{ received: [{ id, createdAt, person }], sent: [...] }` |
| POST | `/friend-requests/:id/accept` | token + Plus | Become friends (a pair with no shared deeds). Pushes `{ type: 'friendAccepted' }` to the sender |
| DELETE | `/friend-requests/:id` | token + Plus | Decline, or take back one you sent |
| DELETE | `/friends/:id` | token + Plus | Unfriend (ends streaks and chat with them) |
| POST / DELETE | `/users/:id/block` | token | Block (also ends the friendship and waiting requests) / unblock |
| GET | `/blocks` | token | Users you blocked |
| POST | `/reports` | token | `{ targetType: user \| post \| comment \| message, targetId, reason? }`. A reported post or comment is hidden from the person who reported it |
| GET | `/posts?scope=friends\|ummah&before=&limit=` | token + Plus | `{ posts: [{ id, author: { id, name }, kind, text, visibility, createdAt, reactions: { ameen, jazak, mashallah }, myReactions, comments, mine }] }` |
| POST | `/posts` | token + Plus | `{ kind: reflection \| dua \| milestone, text, visibility?: friends \| ummah }` (10 an hour) |
| DELETE | `/posts/:id` | token + Plus | Your own post |
| POST | `/posts/:id/reactions` | token + Plus | `{ kind: ameen \| jazak \| mashallah }` toggles it, returns the post |
| GET / POST | `/posts/:id/comments` | token + Plus | List / `{ text }` |
| DELETE | `/comments/:id` | token + Plus | Your comment, or any comment on your post |
| GET | `/chats` | token + Plus | `[{ friend: { id, name, online }, lastMessage, unread }]` |
| GET | `/chats/:friendId/messages?before=&limit=` | token + Plus | `[{ id, from: me \| them, text, createdAt }]`, oldest first |
| POST | `/chats/:friendId/messages` | token + Plus | `{ text }` |
| POST | `/chats/:friendId/read` | token + Plus | Marks the chat read |
| GET | `/live` | – | `{ counts: { prayer, quran, tasbih, azkar, tahajjud }, moments: [{ activity, text, at }] }`, cached 10 s |
| PUT | `/live/presence` | token + Plus | `{ activity, active? }` every minute while on that screen; `active: false` when leaving |
| GET | `/sync?since=<serverTime>` | token | `{ serverTime, items: [{ key, version, data, updatedAt }] }` |
| PUT | `/sync` | token + Plus | `{ items: [{ key, baseVersion, data }] }` → `{ saved, conflicts }` |

Reading `/sync` works for any signed-in user, so someone whose Plus lapsed can still restore their data. Writing needs active Plus (`403 { code: "PLUS_REQUIRED" }`).

### How the app should sync

1. Only progress is backed up. The server accepts these AsyncStorage keys and refuses the rest (the list is `SYNCED_KEYS` in `src/sync/sync.service.ts`):
   - **Synced:** `tariq.goals.v1`, `tariq.hifz.v1`, `tariq.devotion.v1`, `tariq.khatam.v1`, `tariq.prayers.v1`, `tariq.tahajjud.v1`, `tariq.jannah.v1`, `tariq.darajat.v1`, `tariq.tasbih.v1`
   - **Stay on the phone:** all settings (`azkarSettings`, `goalSettings`, `jannahSettings`, `reader`, `sakinah`, `translationLang`), `entitlement`, `social`, `testMode`
   - Before pushing, the app should drop device-only fields from a synced key, such as audio `downloads` in `devotion` and scheduled notification ids.
2. On launch (Plus only): `GET /v1/sync?since=<last serverTime>`, apply the items and remember each key's `version`.
3. When a key changes, wait a few seconds (debounce), then `PUT /v1/sync` with `baseVersion` = the version you last saw (0 for a new key).
4. A key in `conflicts` was changed on another device: merge it with the local copy (or take the server copy), then push again with the returned `version`.
5. Limits: 64 keys per user, 512 KB per key, 32 keys per request.

### RevenueCat

- After sign-in, call `Purchases.logIn(userId)` with the `userId` from `/auth/*`, so webhooks name our user.
- In RevenueCat, add a webhook to `https://<API_DOMAIN>/v1/billing/revenuecat` and set its Authorization header to `REVENUECAT_WEBHOOK_SECRET`.
- Set `PLUS_ENTITLEMENT_ID` to the entitlement id you use for Tariq Plus.
- After a purchase or restore, the app calls `POST /v1/billing/refresh` so Plus works right away (needs `REVENUECAT_API_KEY`).

### Friends, posts and chat

- Friends are made with the same invite code as buddies: `POST /buddies/invites { deeds: [] }` makes plain friends, and `PATCH /buddies/:id` adds shared deeds later. `GET /buddies` is the friends list.
- There is no "people nearby" or masjid search: that needs the user's location, so it's left out until you decide how to handle it.
- Live updates: connect socket.io to the API with path `/ws` and `auth: { token: <accessToken> }` (Plus only). Events: `message { friendId, message }` and `read { friendId, at }`. While a socket is open the user shows as online and gets no message pushes.
- Names, statuses, posts, comments and messages with abusive words are refused with 400 `WORDS_NOT_ALLOWED`. The list is in `src/social/word-filter.ts`.
- Reports land in the `Report` table, with who was reported (`reportedId`) and a copy of the text (`content`). Apple expects reports to be acted on within 24 hours. Check it regularly (for example in Prisma Studio: `npx prisma studio`) until there's an admin screen.

### Friend streaks

- Deeds: `prayer` (all five), `tahajjud`, `tasbih`, `quran`, `azkar`. Only done or not done is stored, never amounts or times, and a buddy only sees the deeds you share with them.
- A day counts when both buddies did the deed on their own local date. A streak stays alive through today until midnight, so `current` already shows yesterday's streak in the morning.
- Pushes:
  1. **Friend did it:** when you mark a shared deed, each buddy who hasn't done it yet gets one push (once per deed per day).
  2. **Streak at risk:** at each user's `atRiskTime`, one push listing their live streaks still missing today.
  3. **Morning:** at `morningTime`, which streaks were kept yesterday and which ended.
  The server checks each user's settings before every push. The scheduler runs every minute and uses a Redis lock, so it's safe with more than one API container.
- Pushes use the Android channel id `buddies`. Create it in the app.

## Run locally

Postgres and Redis run in Docker. The API runs with Node directly, so it restarts on every save, which is much faster than rebuilding an image each time.

```bash
docker compose -f docker-compose.dev.yml up -d   # Postgres + Redis only
cp .env.example .env
# in .env: DATABASE_URL=postgresql://tariq:tariq@localhost:5433/tariq
#          REDIS_URL=redis://localhost:6380
#          JWT_SECRET=anything-long   ALLOW_DEV_LOGIN=true
# (ports 5433/6380 so they don't clash with a Postgres or Redis already on your Mac)
npm install
npx prisma migrate dev      # creates the tables
npm run start:dev
curl localhost:3000/health
```

To try the full production setup on your Mac instead (API in Docker too, behind Caddy), use `docker compose up --build` with the main `docker-compose.yml`. It has no auto-reload.

With `ALLOW_DEV_LOGIN=true`, `POST /v1/auth/dev {"subject":"me"}` signs in without Apple or Google (never in production). Add `"plus": true` to give that user Tariq Plus that never expires, so you can test sync and friend streaks without a store purchase, and `"plus": false` to make them a free user again. The app's Test login (Me tab, development builds) uses this. The same `subject` always signs in as the same user; use two subjects (for example `"zayd"` and `"ahad"`) to test buddies. Both are switched off when `ALLOW_DEV_LOGIN` isn't `true` or `NODE_ENV` is `production`.

To change the data model: edit `prisma/schema.prisma`, then `npx prisma migrate dev --name <what-changed>`.

### Sentry

Set `SENTRY_DSN` in `.env` to turn it on (empty = off). What you get:

- **Errors:** crashes and unexpected 500s, tagged with the user's id (never their name or email). Normal answers like 401 or 403 aren't sent.
- **Performance (Traces):** each request's timing, broken down into Postgres queries, Redis calls and outgoing calls (Expo, RevenueCat). All requests in development, 10% in production (`SENTRY_TRACES_SAMPLE_RATE`). Health checks and `/v1/live` are never traced, since every phone polls them.
- **Profiling:** CPU profiles of traced requests, showing which functions were slow (`SENTRY_PROFILE_SAMPLE_RATE`, default 1 = every traced request).
- **Logs:** everything the API logs at info, warn and error level, searchable next to errors and traces.
- **Metrics:** counts of deeds marked, buddy pairings, chat messages, posts, sync saves and conflicts, pushes sent and failed, and RevenueCat events. Counts only: no ids or content.
- **Crons:** the buddy reminder job checks in every 5 minutes; Sentry alerts you if a run fails, runs over 4 minutes or doesn't happen.

IPs, headers, cookies and request bodies (tokens, chat messages, posts) are stripped before anything leaves the server.

To check it works, run with `ALLOW_DEV_LOGIN=true` and open `http://localhost:3000/v1/health/debug-sentry`: a test error should appear in Sentry within a minute.

The free plan has monthly limits on errors, spans, logs and profiles. If you get near them, lower `SENTRY_TRACES_SAMPLE_RATE` (for example to 0.02) first.

### Tests

```bash
npm test            # unit tests, no database needed
npm run test:e2e    # end-to-end: needs the dev Postgres and Redis running
```

- **Unit tests** (`src/**/*.spec.ts`) cover Apple and Google token checks (wrong app, wrong issuer, expired, forged key), sign-in, refresh-token rotation and theft detection, logout, and the access-token guard.
- **End-to-end tests** (`test/*.e2e-spec.ts`) start the real API against Postgres and Redis and call the auth routes over HTTP. Only Apple's and Google's signature check is faked. They delete the users they create.

### Postman

Import `tariq-api.postman_collection.json` and run the folders from top to bottom (or click **Run collection**). The dev sign-in requests save the tokens, the invite code and the buddy id for the later requests. Change `baseUrl` under the collection's Variables to test the VPS.

## Deploy on the VPS

```bash
# once: install Docker, point API_DOMAIN's DNS at the VPS, open ports 80 and 443
git clone <repo> /opt/tariq-backend && cd /opt/tariq-backend
cp .env.example .env && nano .env      # real secrets, ALLOW_DEV_LOGIN=false
docker compose up -d --build
curl https://$API_DOMAIN/health
```

Updating: `git pull && docker compose up -d --build api`. New migrations run when the API starts.

Memory (12 GB VPS): Postgres gets 3 GB of shared buffers, Redis is capped at 1 GB and the API at 3 GB (about 2.5 GB of it for Node, enough for roughly 40,000 to 60,000 open chat sockets). The rest is OS file cache, which Postgres also uses. On a 24 GB VPS, double the Postgres values in `docker-compose.yml` and give Redis 2 GB.

Provider snapshots are not a replacement for the nightly backup: they live with the same provider and are taken while Postgres is writing.

## Backups

`scripts/backup.sh` dumps Postgres every night and sends it off the server with [restic](https://restic.net) (Backblaze B2 or any S3). It keeps 7 daily, 4 weekly and 6 monthly copies. Add it to cron:

```
15 3 * * * cd /opt/tariq-backend && ./scripts/backup.sh >> /var/log/tariq-backup.log 2>&1
```

Restore:

```bash
restic restore latest --tag tariq-db --target /tmp/restore
docker compose exec -T postgres pg_restore -U tariq -d tariq --clean --if-exists < /tmp/restore/opt/tariq-backend/backups/<file>.dump
```

Test a restore once before launch. Redis isn't backed up because it holds nothing that can't be rebuilt.

## Not built yet

- People nearby and masjids (needs location, see above).
- An admin screen for reports.
- Password reset and email verification for email sign-in (both need an email-sending service).

## Quran content (word meanings and translations)

The app never calls a third-party Quran API: it reads `GET /v1/quran/words/:surah?lang=`
and `GET /v1/quran/translations/:key/:surah` (signed-in users only). The server keeps
its own copy in Postgres (`src/quran`):

- **Word-by-word meanings + Arabic words:** Quran Foundation Content Sync API. Needs
  `QF_CLIENT_ID` / `QF_CLIENT_SECRET` (a backend app at dev-console.quran.foundation)
  and `QF_ENV` (`production`, the default, or `prelive`, which only has surahs 1 and 2).
  Their terms: re-sync at least every 7 days, show the content only inside the app,
  credit Quran Foundation.
- **Translations:** QuranEnc.com, re-downloaded when QuranEnc publishes a new version.
  Their terms: unchanged text, credit QuranEnc and show the version.

The first sync starts by itself when the API boots with empty tables (a few minutes;
watch the `QuranSyncService` log lines). After that it runs every day at 03:20 UTC.
`GET /v1/quran/status` shows what the server has.
