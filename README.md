# 🐊 GatorGroups
 
[![CI](https://github.com/NitinPanwar10/gatorgroups/actions/workflows/ci.yml/badge.svg)](https://github.com/NitinPanwar10/gatorgroups/actions/workflows/ci.yml)
 
A course hub for University of Florida students. Every course gets one page with three things, plus a way to talk to the people you meet there:
 
- **Study groups**: find or start a session (in person or online) and chat with the group live.
- **Course and professor reviews**: anonymous ratings for difficulty, workload and "would take again", broken down by professor.
- **Textbook sharing**: sell, lend or give away books to students in the same course.
- **Direct messages**: message people in your study groups and textbook sellers; classmates in the same course can send a message request.
 
Only `@ufl.edu` emails can sign up, and students confirm their address with a 6-digit code sent to their UF inbox.
 
### Live demo: **[gatorgroups.onrender.com](https://gatorgroups.onrender.com)**
 
Try it without signing up: log in as **alex@ufl.edu / password123**, then open a private window and log in as **nandani@ufl.edu / password123**. Open the "Fibonacci heaps" group under COP 5536 in both to see the live chat, typing indicator and presence. Then, as Alex, click **Message** next to Nandani in the members list to try direct messages: the unread badge on **Messages** updates live in her window.
 
> Hosted on Render's free plan, which sleeps after 15 minutes without visitors, so the first load can take about a minute. The demo accounts are shared, so please keep messages friendly.
 
**Highlights**
- Real-time group chat with presence, typing indicators, reconnect recovery and per-user rate limiting
- Direct messages with message requests, blocking, reports and live unread badges
- UF email verification and password reset with one-time codes (hashed, expiring, attempt-limited)
- Load-tested at **3,000 concurrent WebSocket users and 3,000 messages/s, 8 ms p95 latency** ([results](#load-test))
- Scales horizontally: two instances behind nginx share chat rooms through Redis pub/sub
- 78 tests (including real WebSocket and two-instance tests) run in CI on every push
- Structured logs and Prometheus metrics
 
**Stack:** TypeScript · React 19 · Vite · Tailwind CSS · TanStack Query · Node.js · Express 5 · MongoDB (Mongoose) · Socket.io · Redis · nginx · Prometheus metrics · pino · Docker · GitHub Actions · Vitest
 
---
 
## Run it locally
 
You need **Node 20+**, **MongoDB** and **Redis**.
 
```bash
# MongoDB and Redis, either with Homebrew (macOS)…
brew tap mongodb/brew && brew trust mongodb/brew
brew install mongodb-community redis
brew services start mongodb-community && brew services start redis
# …or with Docker
docker compose up -d mongo redis
 
npm install                      # installs server and client (npm workspaces)
cp server/.env.example server/.env
npm run seed:demo                # course catalogue + demo users, groups, reviews, books
npm run dev                      # API on :4000, React app on http://localhost:5173
```
 
Log in as **alex@ufl.edu / password123** (demo accounts are already verified). When you sign up a new account locally, the verification code is printed in the server terminal. To try the live chat, open a second browser (or a private window), log in as **nandani@ufl.edu / password123**, and open the same group. Both are in the "Fibonacci heaps" group for COP 5536.
 
Don't want to install MongoDB? Create a free MongoDB Atlas cluster and put its connection string in `MONGO_URL`. Leave `REDIS_URL` empty and the server falls back to an in-memory cache.
 
## Tests
 
```bash
npm test                                          # 74 tests
TEST_REDIS_URL=redis://localhost:6379 npm test    # all 78, including Redis and the two-instance test
```
 
78 tests run against a real (throwaway) MongoDB, started automatically by `mongodb-memory-server`. The first run downloads a MongoDB binary, so it takes a minute. They cover:
 
- auth (UF-only emails, look-alike domains, same error for wrong password and unknown email)
- email verification: codes stored hashed, single use, 15-minute expiry, dead after 5 wrong guesses, one resend a minute, no account enumeration, and an email-provider outage
- password reset: the old password stops working, sign-up codes can't be used as reset codes, unknown emails get the same answer, and a reset also verifies an unverified account
- direct messages: who may message whom, one thread per pair even when both start it at once, unread counters, requests (capped at 3 messages, accept, decline, reply-to-accept), blocking both ways, reports, and live delivery and typing over real sockets
- the capacity race: 5 students joining a group with 2 free seats at once, exactly 2 succeed
- ownership hand-over when the organiser leaves, cascade delete of chat
- review anonymity, one review per student per professor, the per-professor aggregates, report → auto-hide
- textbook rules (price forced to 0 for lend/free, ISBN clean-up, only the seller can edit)
- **real-time chat over real sockets**: auth on connect, membership checks, delivery, presence, kicking a user who left, and the message rate limit
- **two server instances sharing Redis** (runs when `TEST_REDIS_URL` is set): cross-instance chat, presence and kicks
- the cache layer, against both the in-memory cache and a real Redis
 
CI (`.github/workflows/ci.yml`) runs typecheck → tests (with MongoDB and Redis service containers) → build → Docker image build on every push.
 
## Deploy (free tier)
 
The `Dockerfile` builds one image that serves both the API and the React app, so you only deploy one service.
 
1. **Database:** create a free cluster on MongoDB Atlas and copy the connection string.
2. **Redis (optional but recommended):** create a free Redis on Upstash or Render and copy its URL.
3. **App:** on Render, create a *Web Service* from your GitHub repo and pick **Docker**. Set these environment variables:
   - `MONGO_URL`: your Atlas string
   - `REDIS_URL`: your Redis URL
   - `JWT_SECRET`: a long random string (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)
   - `CLIENT_ORIGIN`: your Render URL, e.g. `https://gatorgroups.onrender.com`
   - `PORT`: `4000`
   - `BREVO_API_KEY` and `MAIL_FROM_EMAIL`: for the verification emails (see below)
4. Seed the courses once from your laptop: `MONGO_URL="<atlas string>" npm run seed:demo`.
 
**Verification emails.** Render's free plan blocks outgoing SMTP, so the codes go out through Brevo's HTTPS API (free: 300 emails/day). Create a Brevo account, verify your sending address under *Senders*, create an API key under *SMTP & API*, then set `BREVO_API_KEY` and `MAIL_FROM_EMAIL` on Render. Without a key the codes only appear in the server log. Codes sent from a Gmail address can land in UF's Junk folder (the app tells students to check it); a custom domain with SPF/DKIM fixes that.
 
To run the full production image locally: `docker compose up --build`, then open http://localhost:4000.
 
---
 
## Performance, scaling and monitoring
 
### Monitoring
- **Structured logs** (pino): one JSON line per request with a request id, status, duration and the instance that served it. The id is also returned as the `X-Request-Id` header, so a bug report can be matched to its log line. Passwords and auth headers are redacted. In development the logs are pretty-printed.
- **Prometheus metrics** at `GET /metrics` (open in development; set `METRICS_TOKEN` to protect it in production):
  - `gg_http_request_duration_seconds`: latency histogram by method, **route template** and status
  - `gg_sockets_connected`: open WebSockets per instance
  - `gg_chat_messages_total{result}` and `gg_chat_message_handle_seconds`: chat throughput and server-side handling time (including the DB write)
  - `gg_cache_lookups_total{family,result}`: cache hit rate per key family
  - Node's own metrics: event-loop lag, heap, GC
- Routes are labelled by template (`/api/groups/:id`), never by real URL. One label per id would create unbounded time series. `deploy/prometheus.yml` has a scrape config and example queries.
 
### Two instances behind nginx
```bash
brew install nginx
npm run cluster        # builds, starts server-a (:4001) + server-b (:4002), nginx on :8080
open http://localhost:8080
for i in 1 2 3 4; do curl -s localhost:8080/api/health; echo; done   # alternates a / b
```
Log in as Alex in one browser and Nandani in another. nginx usually puts them on different instances, and chat, presence and "someone left" still work, because every room broadcast goes through Redis pub/sub. `tests/cluster.test.ts` proves this automatically: two real server instances, a user on each, messages in both directions, cross-instance presence, and a user who leaves through instance A's API being removed from the chat room on instance B.
 
The client uses WebSocket only (no long-polling fallback), so nginx doesn't need sticky sessions.
 
### Load test
```bash
ulimit -n 10240                                   # in the server's terminal AND this one (macOS allows 256 open files)
USERS=50 DURATION=10 npm run loadtest             # quick check first
USERS=1000 npm run loadtest                       # one instance on :4000
USERS=1000 TARGET=http://localhost:8080 npm run loadtest   # through nginx to the two-instance cluster
```
It creates N test students in groups of 10, opens one WebSocket each, has everyone send a message every 3 seconds for 60 seconds, then reports connection success, messages/second, **delivery ratio**, **p50/p95/p99 delivery latency** (send → received by every other group member), ack latency, how users split across instances and how many deliveries crossed instances through Redis. Results are saved to `server/loadtest/results/`, and the test data is deleted afterwards. It also measures its own event-loop delay, because an overloaded load generator inflates the latencies it reports.
 
Settings: `USERS`, `GROUP_SIZE`, `DURATION` (s), `INTERVAL` (ms), `RAMP_UP` (s), `TARGET` (comma-separated URLs), `KEEP=1`.
 
**Results** (MacBook Pro, single machine: the server, MongoDB, Redis and the load generator all ran on one laptop, so there's no real network latency included):
 
| Setup | Users | Msgs/s | Deliveries/s | Delivered | p50 | p95 | p99 |
|---|---|---|---|---|---|---|---|
| 1 instance | 1,000 | 333 | 3,000 | 100% | 2 ms | 3 ms | 5 ms |
| 1 instance | 3,000 | 1,000 | 9,000 | 100% | 1 ms | 3 ms | 4 ms |
| 1 instance, 1 msg/s per user | 3,000 | 3,000 | 26,800 | 100%* | 3 ms | 8 ms | 10 ms |
| 2 instances + nginx | 1,000 | 333 | 3,000 | 100% | 2 ms | 3 ms | 5 ms |
 
\* 100% of accepted messages. At 1 message/second, timer jitter sometimes pushes a user over the rate limit (10 messages / 10 s), and the server rejects those messages (1,601 of 180,000). Every message the server accepted reached every group member.
 
In the 2-instance run, nginx split users 500 / 500 and 55.6% of deliveries crossed between instances through Redis, with no change in latency. That's the expected share: each user's 9 group-mates are split about 5 on the other instance and 4 on the same one, and 5 / 9 = 55.6%.
 
---
 
## How it works
 
```
React (Vite)  ──HTTP /api──►  Express 5  ──►  MongoDB
     │                          │   └──────►  Redis (cache)
     └──WebSocket /socket.io──► Socket.io ──► Redis pub/sub (when running several servers)
```
 
```
server/src/
  app.ts          Express app: security headers, CORS, rate limits, logging, metrics, routes
  index.ts        Starts HTTP + Socket.io on one port, graceful shutdown
  socket.ts       Real-time chat: auth, rooms, presence, typing, rate limit, Redis adapter
  routes/         auth, courses, groups (+ chat history), reviews, textbooks, dms, me (dashboard)
  models/         Mongoose schemas + indexes
  lib/cache.ts    Cache interface with Redis and in-memory implementations
  lib/logger.ts   Structured logging (pino)
  lib/metrics.ts  Prometheus metrics
  lib/verification.ts  One-time codes for email verification and password reset
  lib/mailer.ts   Sends codes through Brevo's HTTPS API (or the log in development)
  seed.ts         Course catalogue and demo data
  lib/demo.ts     Keeps the demo accounts' study groups a few weeks in the future
server/loadtest/  Chat load test
server/tests/     78 tests
client/src/
  pages/          Dashboard, Courses, Course (3 tabs), Group (details + chat), Messages, Login/Register
  hooks/useGroupChat.ts   All chat state: history, live messages, presence, reconnects
  lib/            API client, auth context, socket singleton, types
deploy/           nginx.conf (load balancer), prometheus.yml
scripts/          cluster.sh (two instances + nginx)
```
 
### Design decisions worth talking about in an interview
 
- **No overbooking, without locks.** Joining a group is a single atomic `findOneAndUpdate` whose filter says "I'm not already a member **and** `$size(members) < capacity`". If two students race for the last seat, MongoDB applies the updates one at a time, so only one filter still matches. There's a test that fires 5 joins at once at 2 free seats.
- **Chat is authorised twice.** The socket handshake verifies the JWT once. Every `message:send` also re-checks group membership in the database, because a user can leave the group in another tab while their socket is still open. When someone leaves through the REST API, the server also removes their sockets from the room.
- **Horizontal scaling.** With `REDIS_URL` set, Socket.io uses the Redis adapter, so a message sent to server A reaches users connected to server B. Presence is computed with `fetchSockets()`, which also works across servers.
- **Caching with explicit invalidation.** Course search results (5 min) and review summaries (10 min) are cached. Every write deletes the exact keys it affects: a new course clears `courses:list:*` (using `SCAN`, not `KEYS`, so Redis is never blocked), and a review write clears that course's summary. If Redis is down, requests still work and just skip the cache.
- **Indexes match the queries.** `{course, meetingTime}` for "upcoming groups in this course", `{group, createdAt: -1}` for chat history, and a unique `{course, author, professorKey}` index that enforces one review per student per professor at the database level.
- **Chat history uses cursor pagination** (`?before=<timestamp>`) instead of `skip`, so it stays fast however long a chat gets and never duplicates or skips messages while new ones arrive.
- **Email verification without storing secrets.** Codes are 6 random digits from a cryptographic RNG, stored only as an HMAC, compared in constant time, valid for 15 minutes, dead after 5 wrong guesses, and resendable once a minute. Registering doesn't log you in; `/verify` issues the token. `/resend` answers the same way for unknown emails, so it can't reveal who has an account. An unverified account can be re-registered by the real owner, so nobody can squat an address they don't control. Password reset reuses the same codes, but every code is tagged with its purpose, so a sign-up code can never reset a password, and `/forgot` always answers `{ ok: true }`.
- **Direct messages that can't be used to spam.** You can only message people you share something with: a study group or a textbook listing opens a chat straight away, while sharing just a course (or asking a group's organiser) sends a *message request* that's capped at 3 messages until accepted. Blocking stops everything in both directions. Each pair of people has exactly one thread, enforced by a unique index on the sorted pair of user ids, so two people clicking "Message" at the same moment still end up in one thread. Unread badges come from a per-member counter that's incremented in the same update that stores the message, so the inbox never counts messages. Messages are sent over REST and pushed live through each user's personal Socket.io room, which also works across server instances through Redis.
- **Privacy.** Reviews never include the author. Online meeting links are only sent to group members. Login returns the same error, after the same bcrypt work, whether or not the email exists, so it can't be used to find out who has an account.
- **Abuse protection.** Rate limits on the API overall and on auth specifically, a per-socket limit of 10 messages per 10 seconds, input validation with Zod on every endpoint, and reviews hide automatically after 3 unique reports.
- **Reconnects.** The client rejoins its chat room and re-fetches the latest messages on every reconnect, merging by message id, so dropped Wi-Fi never loses or duplicates messages.
 
## API
 
All routes except register, verify, resend, login, forgot and reset need `Authorization: Bearer <token>`.
 
| Method | Path | What it does |
|---|---|---|
| POST | `/api/auth/register` | Creates the account and emails a 6-digit code |
| POST | `/api/auth/verify` | Checks the code, returns `{ token, user }` |
| POST | `/api/auth/resend` | Sends a new code (at most once a minute) |
| POST | `/api/auth/login` | Returns `{ token, user }`, or 403 `EMAIL_NOT_VERIFIED` |
| POST | `/api/auth/forgot` | Emails a password reset code (same answer for unknown emails) |
| POST | `/api/auth/reset` | Code + new password, returns `{ token, user }` |
| GET/PATCH | `/api/auth/me` | Current user / update name or major |
| GET | `/api/me/dashboard` | My courses, my upcoming groups |
| GET/POST | `/api/courses?q=` | Search / add a course |
| GET | `/api/courses/:code` | Course + stats + whether I'm enrolled |
| POST/DELETE | `/api/courses/:code/enroll` | Add to / remove from my courses |
| GET/POST | `/api/courses/:code/groups` | Upcoming groups / create one |
| GET/DELETE | `/api/groups/:id` | Group details / delete (organiser only) |
| POST | `/api/groups/:id/join` · `/leave` | Join or leave |
| GET | `/api/groups/:id/messages?before=&limit=` | Chat history (members only) |
| GET/POST | `/api/courses/:code/reviews?professor=` | Summary + reviews / write one |
| DELETE | `/api/reviews/:id` | Delete my review |
| POST | `/api/reviews/:id/report` | Report a review |
| GET/POST | `/api/courses/:code/textbooks?status=` | Listings / list a book |
| PATCH/DELETE | `/api/textbooks/:id` | Mark gone, change price / delete (seller only) |
| GET | `/api/dms` | My chats and message requests, with unread counts |
| GET | `/api/dms/unread` | Total unread, for the navigation badge |
| POST | `/api/dms` | Open (or reuse) a thread: `{ userId, groupId?, textbookId? }` |
| GET/POST | `/api/dms/:id/messages` | Thread history / send a message |
| POST | `/api/dms/:id/read` · `/accept` · `/decline` · `/block` · `/unblock` · `/report` | Thread actions |
 
**Socket.io events.** Client → server: `group:join`, `group:leave`, `message:send`, `typing`, `dm:typing`. Server → client: `message:new`, `presence`, `typing`, `group:members`, `group:deleted`, `dm:message`, `dm:typing`, `dm:updated`, `dm:read`.
 
## Ideas for later
 
- Read receipts and email notifications for unread direct messages
- Notifications: "a group was created in your course", reminders an hour before a session
- Club and event listings
- Moderator dashboard for reported reviews
- Log out other devices after a password reset (tokens are stateless JWTs that expire after 7 days)
 
The demo study groups are always scheduled about three weeks ahead: the server moves them forward on startup when they get within a week, and `npm run seed:demo` resets them. The seeded course list is a starting set. Check the titles against the UF catalogue, and students can add any missing course in the app. Demo professors and demo students are made-up names.
 
*Not affiliated with the University of Florida.*
 