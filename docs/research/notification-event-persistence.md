# Research: Notification Event Persistence & Local Database Schema Requirements

**Ticket**: [#3 Research notification event persistence and local database schema requirements](https://github.com/ayush0470/cohort-005-project-fork-1/issues/3)  
**Parent Map**: [#1 Map: In-App Notification System with Knock](https://github.com/ayush0470/cohort-005-project-fork-1/issues/1)  
**Author**: Antigravity Research Agent  
**Date**: November 2026  
**Status**: Completed  

---

## Executive Summary

This research investigates whether the **Cadence Course Platform** should maintain an internal SQLite table for notification records (e.g. `notifications` in `app/db/schema.ts`) or rely entirely on **Knock** (`knock.app`) as the single source of truth (SSOT) for in-app notification state (feed items, engagement timestamps such as `seen_at` and `read_at`, and unread badges).

### Core Recommendation: Direct Knock Queries Only (No Local SQLite Table)

Cadence should adopt a **Direct Knock Queries Only** architecture and **should NOT create a local `notifications` table or webhook mirror in SQLite**.

1. **Knock is the Single Source of Truth**: Knock's feed engine is purpose-built to manage notification lifecycles, engagement statuses (`seen_at`, `read_at`, `archived_at`), badge counters (`unread_count`, `unseen_count`), and cross-tab/device synchronization over persistent WebSockets.
2. **Eliminates the Dual-Write Problem**: Writing notifications to both SQLite and Knock introduces distributed transaction failure modes, race conditions, and eventual consistency lag between client UI interactions and backend webhook delivery.
3. **Preserves Cadence Architecture**: Cadence's database schema (`app/db/schema.ts`) models primary domain entities (users, courses, enrollments, purchases, refunds, comments). In-app notifications are transient delivery views derived from domain events; storing them in SQLite would duplicate Knock's rendering engine and require continuous database pruning.
4. **Superior Developer & Testing Experience**: Direct Knock client integration eliminates local tunneling requirements (e.g., ngrok for webhooks in dev) and allows clean, deterministic Vitest mocking of Knock workflow triggers and feed providers.

---

## Architectural Analysis: Direct Knock Queries vs. Local Webhook Mirror

To determine whether notification events belong in Cadence's internal database, we evaluate the two competing architectural patterns across five core dimensions: **Operational Complexity**, **Consistency & Synchronization**, **Latency & Performance**, **Offline Capabilities**, and **Testing & Verification**.

```
Option A: Direct Knock Queries (Recommended)
┌────────────────┐      (1) Domain Action       ┌──────────────┐
│  Browser / UI  │ ───────────────────────────> │ Cadence Node │
│ (React Router) │                              │    Server    │
└───────┬────────┘                              └──────┬───────┘
        │                                              │ (2) DB Transaction
        │                                              ▼
        │ (4) Persistent WS & Feed API          ┌──────────────┐
        │     (Knock SDK, real-time)            │ Local SQLite │
        │                                       │ (No notifs!) │
        ▼                                       └──────────────┘
┌────────────────┐                                     │
│  Knock Engine  │ <───────────────────────────────────┘
│   (SaaS SSOT)  │        (3) Async Workflow Trigger
└────────────────┘

─────────────────────────────────────────────────────────────────

Option B: Dual-Write / Local Webhook Mirror (Rejected)
┌────────────────┐      (1) Domain Action       ┌──────────────┐
│  Browser / UI  │ ───────────────────────────> │ Cadence Node │
│ (React Router) │                              │    Server    │
└───────▲────────┘                              └───┬──────┬───┘
        │                                           │      │ (2) DB Transaction
        │ (6) Poll / Revalidate                     │      ▼
        │                                           │  ┌──────────────┐
        │                                           │  │ Local SQLite │
        │                                           │  │  (Domain +   │
        │                                           │  │ Notif Table) │
        │                                           │  └──────▲───────┘
        │ (4) Async Webhook Ingress                 │         │
        │     (Lag: 200ms - 2000ms)                 ▼         │
┌───────┴────────┐ (3) Workflow Trigger ┌──────────────┐      │
│  Knock Engine  │ <─────────────────── │ Knock API    │      │
│   (SaaS SSOT)  │                      └──────────────┘      │
└───────┬────────┘                                            │
        └─────────────────────────────────────────────────────┘
                 (5) Webhook Handler & Mirror Write
```

---

### Detailed Trade-Off Matrix

| Dimension | Direct Knock Queries Only (Recommended) | Dual-Write / Local Webhook Mirror (Rejected) |
| :--- | :--- | :--- |
| **Source of Truth** | **Knock** is the single authority for notification delivery and engagement states. | **Split-brain risk**: Two conflicting stores of notification state (SQLite vs. Knock). |
| **Database Overhead** | **Zero DB overhead**: No new tables, migrations, indexes, or SQLite storage growth. | **High DB overhead**: New `notifications` table, indexes, write contention on SQLite WAL. |
| **Operational Friction** | **Zero backend ops**: Requires only API credentials (`KNOCK_API_KEY`, public key, channel ID). | **High ops burden**: Public webhook receiver, secret rotation, deduplication queues, retention jobs. |
| **Local Dev Experience** | **Frictionless**: Works out-of-the-box on `localhost:5173` without tunnels. | **Painful**: Requires `ngrok` or tunneling proxies to receive outbound webhooks locally. |
| **Consistency Model** | **Strongly consistent** within Knock's real-time feed; no sync drift. | **Eventually consistent** with high risk of race conditions, webhook loss, and out-of-order writes. |
| **Latency (Real-Time)** | **Sub-millisecond push** to client over persistent WebSocket connection. | **Lagged**: 200ms–2000ms webhook roundtrip plus client polling or server-sent events. |
| **Engagement State (`read_at`, `seen_at`)** | Managed natively with optimistic UI updates in `@knocklabs/react`. | Requires custom client action -> server action -> DB write -> Knock sync or webhook loop. |
| **SSR / Page Load** | **Fast**: Layout loaders execute zero notification SQL queries. | **Slower**: Every layout loader must query SQLite for unread notification count. |
| **Offline Value** | Browser caches recent session state in memory; Knock reconnects automatically. | Zero practical offline benefit: Cadence requires internet connectivity for all core actions. |
| **Testing Complexity** | **Low**: Mock Knock SDK calls in Vitest (`vi.fn()`) or MSW for HTTP/WS endpoints. | **High**: Must test DB migrations, webhook HMAC verification, replay attacks, and sync edge cases. |

---

### Deep-Dive: Why the Dual-Write / Webhook Mirror Fails in Practice

#### 1. The Distributed Dual-Write Problem
In distributed computing, writing to two distinct storage systems without a distributed two-phase commit (2PC) guarantees state inconsistency (*Kleppmann, "Designing Data-Intensive Applications"*).
* If Cadence commits an action locally (e.g., student submits comment in `app/routes/courses.$slug.lessons.$lessonId.tsx`) and the subsequent Knock API call fails (network partition, rate limit, timeout), a local notification row would be out-of-sync or missing.
* If Cadence triggers Knock before committing SQLite, and the SQLite transaction rolls back (e.g. database constraint violation), Knock dispatches notifications for an event that never occurred in the database.

#### 2. Knock Workflow Logic Disconnect
Knock is not just a passive storage queue; it is an intelligent notification workflow engine. Workflows support:
* **Batching & Digesting**: For example, grouping 10 lesson comment replies into a single notification digest over a 15-minute window.
* **Conditional Branching & Throttling**: Suppressing notifications if the recipient is currently viewing the active lesson.
* **Template Rendering**: Compiling markdown, dynamic liquid tags, localized strings, and role-specific action links.

If Cadence pre-writes notification records into a local SQLite table, Cadence cannot know what Knock's workflow engine will ultimately output, batch, or suppress. Writing to SQLite prior to Knock execution would bypass or contradict Knock's core feature set.

#### 3. Webhook Delivery Lag & UI Race Conditions
If Cadence instead mirrors notifications by listening to Knock outbound webhooks (`message.delivered`, `message.read`, `message.seen`):
* **Asynchronous Lag**: Knock webhooks are queued and dispatched asynchronously. Typical webhook delivery latency ranges from 200ms to several seconds.
* **The "Ghost Notification" Phenomenon**: When a student posts a comment and immediately refreshes the page or navigates, the local SQLite database has not yet received the webhook. The feed remains empty or stale.
* **At-Least-Once Delivery & Out-of-Order Execution**: Knock webhooks guarantee *at-least-once* delivery with exponential backoff retries (*Knock Outbound Webhooks Documentation*). If a network hiccup delays a `message.delivered` webhook until *after* the user has already opened the feed (generating a `message.seen` or `message.read` event), the older delivered payload could overwrite the read timestamp in SQLite unless complex timestamp fencing is maintained.

#### 4. Local Development Bottleneck
Cadence is developed locally (`npm run dev`) with an embedded SQLite database (`better-sqlite3` in WAL mode, as configured in `app/db/index.ts`).
* Outbound webhooks from Knock SaaS cannot reach `http://localhost:5173` without a public tunneling daemon (`ngrok`, `cloudflared`, or `localtunnel`).
* Forcing every developer and CI pipeline to configure webhook tunnels and webhook secrets creates unnecessary friction.
* With Direct Knock queries, local development requires only setting `KNOCK_PUBLIC_API_KEY` and `KNOCK_FEED_CHANNEL_ID` in `.env`.

---

## Cadence Codebase Architecture & Alignment

### 1. Database Schema (`app/db/schema.ts`)
Cadence's existing SQLite schema defines 17 tables:
* Core platform entities: `users`, `categories`, `courses`, `modules`, `lessons`
* Enrollment and tracking: `enrollments`, `lesson_progress`, `quizzes`, `quiz_questions`, `quiz_options`, `quiz_attempts`, `quiz_answers`
* Financials & Teams: `purchases`, `refunds`, `teams`, `team_members`, `coupons`
* Community & Engagement: `course_ratings`, `comments`, `video_watch_events`

#### Why Domain Events Belong in SQLite, but Notifications Do Not
* **`comments`**: Stored locally because comments are the canonical content of student-instructor discussions, rendered inline inside lesson pages, edited, and soft-deleted.
* **`video_watch_events`**: Stored locally because they directly enforce core business rules—namely, refund eligibility (`MAX_WATCHED_HOURS = 2` in `app/routes/courses.$slug.refund.ts`) and student progress analytics (`app/routes/instructor.analytics.tsx`).
* **`refunds`**: Stored locally because refund approvals govern platform access revocation and financial audit trails (ADR 0002).
* **In-App Notifications**: Unlike comments or refunds, notifications are **not** primary domain entities. They are ephemeral user-facing alerts. The underlying truth remains in the domain tables (`comments`, `refunds`, `enrollments`). Storing notifications in SQLite creates duplicate, redundant rows that must be periodically purged to prevent unbounded database growth.

### 2. Precedent: ADR 0002 (Decoupling External Gateways)
In [docs/adr/0002-decoupling-refund-approval-from-payment-gateway.md](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/docs/adr/0002-decoupling-refund-approval-from-payment-gateway.md), Cadence established a clear architectural principle:
> *"When a platform administrator approves a refund request in Cadence, the system immediately records the resolution in the database... without synchronously calling an external payment gateway... ensuring that payment gateway latency or downtime does not block platform administration."*

Applying this principle to notifications:
* Platform actions execute and commit their primary domain state in SQLite first.
* Knock workflow triggers are dispatched asynchronously out-of-band.
* If Knock is experiencing degraded performance, the user's primary business action (e.g., posting a comment or approving a refund) completes successfully and instantly without blocking.

### 3. Action and Loader Interaction Patterns
* **Loaders** in Cadence (`app/routes/layout.app.tsx`, `app/routes/dashboard.tsx`) read directly from SQLite using Drizzle queries (`db.select().from(...).all()`). Keeping notification state out of SQLite keeps layout loaders lean and prevents layout-level cache invalidation storms when notifications arrive.
* **Actions** (`app/routes/courses.$slug.refund.ts`, `app/routes/courses.$slug.lessons.$lessonId.tsx`) validate inputs via Zod, execute SQLite transactions, and return data or redirects. Adding a lightweight, non-blocking call to a notification trigger service aligns with Cadence's existing pattern.

---

## Detailed Evaluation of Direct Knock Queries Only

### 1. In-App Feed Capabilities (Knock React SDK)
Knock provides first-class client SDKs (`@knocklabs/client` and `@knocklabs/react`) designed specifically for modern React applications:
* **Real-Time WebSocket Integration**: The `KnockProvider` establishes and manages an authenticated WebSocket connection. When a workflow generates a notification for the current user, Knock pushes the item instantly.
* **State Management**:
  * `seen_at`: Set automatically when the user opens the notification feed container (`feedClient.markAllAsSeen()`), immediately clearing the unread badge count (`unseen_count`).
  * `read_at`: Set when the user clicks a specific notification row or clicks "Mark all as read" (`markAsRead(item)`).
  * `archived_at`: Supports removing items from the feed without deleting audit history in Knock.
* **Cross-Tab Synchronization**: If a user has three Cadence tabs open and clicks a notification in Tab 1, Knock's WebSocket pushes the `read_at` update to Tabs 2 and 3 in real-time. A local SQLite implementation would require implementing custom Server-Sent Events (SSE) or WebSockets in Node.js to achieve equivalent behavior.
* **Optimistic UI Updates**: The React hooks (`useNotifications()`) optimistically update local component state before the network request to Knock's API completes, providing instant feedback.

### 2. Latency & Performance Profile
* **Database I/O**: Zero write load on SQLite. SQLite is single-writer in WAL mode (`openDatabase` with `pragma journal_mode = WAL` in `app/db/index.ts`). Omitting high-volume notification ingestion protects SQLite write concurrency for critical operations like quiz submissions and video tracking.
* **Client Performance**: Notification feed data is loaded lazily from Knock's global Edge CDN when the user interacts with the notification bell, keeping the initial server-rendered HTML payload small.

### 3. Offline Capabilities & PWA Assessment
* **Web App Architecture**: Cadence is a server-rendered web application deployed via `react-router-serve` (`package.json`). It is not an offline-first Progressive Web App (PWA).
* **Network Requirement**: Students cannot stream lesson videos (hosted on YouTube), redeem team coupons, purchase courses, or submit quiz attempts while offline.
* **Conclusion**: Providing an offline-accessible notification feed in SQLite offers zero tangible user value because all notification destinations (e.g. lessons, comment threads, refund statuses) require an active network connection.

### 4. Testing & Verification Strategy
* **Vitest Unit/Integration Tests**:
  * Route actions that trigger notifications only need to verify that the notification dispatch helper was called with expected arguments (`recipientId`, `actorId`, `data`).
  * In Vitest, this is tested cleanly using standard function mocks (`vi.spyOn` or `vi.fn()`) or by intercepting Knock HTTP API requests with MSW (`msw@2.15.0`, already configured in `allowScripts` in `package.json`).
  * No test database seeding, migration rollbacks, or webhook payload crafting required.
* **Component Tests**:
  * Feed UI components can be tested using mock providers or custom mock hooks without network access.

---

## Recommended System Architecture & Implementation Blueprint

### 1. Data Flow & Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Student as Student (User)
    actor Instructor as Instructor
    participant UI as Cadence Browser UI
    participant Action as Cadence Route Action
    participant SQLite as Local SQLite DB
    participant Dispatcher as Notification Dispatcher (Server)
    participant Knock as Knock SaaS API & WS

    Note over Student,SQLite: Domain Action Phase
    Student->>UI: Submits Comment on Lesson
    UI->>Action: POST /courses/:slug/lessons/:id (FormData)
    Action->>SQLite: INSERT INTO comments (...)
    SQLite-->>Action: Comment Created (id: 42)
    
    Note over Action,Knock: Notification Trigger Phase
    Action->>Dispatcher: triggerCommentReply({ commentId: 42, actorId, recipientId })
    Action-->>UI: 200 OK / Redirect (Instant response)
    Dispatcher->>Knock: knock.workflows.trigger("comment-reply", { actor, recipients, data })
    
    Note over Knock,Instructor: Real-Time Feed Delivery Phase
    Knock->>Instructor: Push over active WebSocket
    Instructor->>Instructor: Notification Bell Badge increments (unseen_count + 1)
    Instructor->>Instructor: Opens Feed Popover -> Knock marks as seen (seen_at)
    Instructor->>Instructor: Clicks Comment Link -> Knock marks as read (read_at)
```

### 2. Responsibilities by Component

1. **Local SQLite (`app/db/`)**:
   - Stores zero notification records.
   - Remains the authoritative store for core domain models: users, enrollments, purchases, refunds, comments, progress.
2. **Server-Side Dispatcher (`app/lib/notifications.server.ts`)**:
   - Thin, resilient wrapper around `@knocklabs/node` SDK (`knock.workflows.trigger`).
   - Executes after SQLite transactions succeed.
   - Catches and logs errors without breaking the primary user action (fail-safe).
3. **Client-Side Notification Shell (`app/routes/layout.app.tsx`)**:
   - Injects `KnockProvider` and `KnockFeedProvider` around the app shell using environment variables (`KNOCK_PUBLIC_API_KEY`, `KNOCK_FEED_CHANNEL_ID`).
   - Passes authenticated user ID (`currentUser.id`) to the provider.
4. **UI Notification Bell & Feed (`app/components/sidebar.tsx` & `app/components/notification-feed.tsx`)**:
   - Places the notification bell icon in the navigation sidebar.
   - Leverages `@knocklabs/react` hooks or pre-built feed components for real-time counts, popovers, and mark-as-read/seen actions.

---

## Edge Cases & Exception Analysis

### Could Cadence Ever Need a Local Notification Table?
We evaluated potential edge cases where local persistence might be argued:

1. **Compliance / Long-Term Audit Trail**:
   - *Requirement*: If an enterprise customer requires keeping 7 years of notification logs for legal compliance beyond Knock's retention window.
   - *Resolution*: This should be handled via a cold-storage event warehouse (e.g. S3 Parquet / BigQuery) fed by Knock webhook firehoses, **not** by storing operational rows in Cadence's transactional SQLite database.
2. **User Notification Preferences**:
   - *Requirement*: Allowing students to opt out of specific notification types.
   - *Resolution*: Knock natively provides **Notification Preferences APIs** and SDK components (`knock.users.getPreferences()`, `knock.users.setPreferences()`). Preferences are stored and evaluated inside Knock's workflow engine prior to message generation, requiring zero local database tables.
3. **Cross-Service Reporting in SQL**:
   - *Requirement*: Running SQL queries like `SELECT * FROM users JOIN notifications ...` in administrative dashboards.
   - *Resolution*: Cadence's administrative dashboards report on **domain entities** (e.g. "How many refund requests are pending?", "How many comments were posted this week?"), not notification deliveries. The domain tables already provide full analytical fidelity.

---

## Downstream Ticket Directives

This decision directly resolves Ticket #3 and provides clear boundaries for subsequent frontier tickets under Map #1:

1. **Ticket #4: Define notification trigger payload schemas and routing metadata**:
   - Schemas should define payloads sent to `knock.workflows.trigger(workflowKey, { actor, recipients, data })`.
   - Data payloads should include entity references and routing links (e.g., `lessonSlug`, `courseSlug`, `commentId`, `actorName`, `actorAvatar`).
   - No database migration or Drizzle schema changes needed.
2. **Ticket #5: Define error handling, resilience, and retry policies for Knock dispatch**:
   - Focus entirely on the server-side dispatch seam: fire-and-forget vs. background worker, timeout handling, error logging with Sentry/console, and ensuring domain transactions in SQLite never roll back due to Knock API issues.
3. **Ticket #6: Prototype in-app notification feed UI and sidebar bell placement**:
   - Build client-side components using `@knocklabs/react` (`KnockFeedProvider`, `useNotifications`, popover / dropdown).
   - Position the notification bell in `app/components/sidebar.tsx` next to user profile / settings.
   - Consume feed items directly from Knock's WebSocket/REST feed.

---

## Primary Sources & References

### Knock Documentation & Specifications
* **Knock In-App Feed React SDK**: [https://docs.knock.app/in-app-ui/react/overview](https://docs.knock.app/in-app-ui/react/overview)
* **Knock Feed Provider & Hooks Reference**: [https://docs.knock.app/in-app-ui/react/feed](https://docs.knock.app/in-app-ui/react/feed)
* **Knock In-App Engagement Statuses (`seen_at`, `read_at`, `archived_at`)**: [https://docs.knock.app/in-app-ui/overview#message-statuses](https://docs.knock.app/in-app-ui/overview#message-statuses)
* **Knock Outbound Webhooks & HMAC Signatures**: [https://docs.knock.app/developer-tools/outbound-webhooks](https://docs.knock.app/developer-tools/outbound-webhooks)
* **Knock Preferences Architecture**: [https://docs.knock.app/managing-recipients/preferences](https://docs.knock.app/managing-recipients/preferences)

### Distributed Systems & Engineering Literature
* **Martin Kleppmann (2017)**: *Designing Data-Intensive Applications: The Big Ideas Behind Reliable, Scalable, and Maintainable Systems*, O'Reilly Media. (Chapter 11: "Stream Processing and Dual-Write Anti-Patterns").
* **Brandur Leach**: *Using the Outbox Pattern to Avoid Dual-Write Inconsistencies*, [https://brandur.org/job-drain](https://brandur.org/job-drain).

### Cadence Codebase References
* `app/db/schema.ts` — Existing 17 SQLite tables modeling core platform entities ([schema.ts](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/app/db/schema.ts)).
* `app/db/index.ts` — SQLite WAL-mode connection management with `better-sqlite3` and `drizzle-orm` ([index.ts](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/app/db/index.ts)).
* `app/routes/layout.app.tsx` — App layout, user session, and sidebar navigation shell ([layout.app.tsx](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/app/routes/layout.app.tsx)).
* `docs/adr/0002-decoupling-refund-approval-from-payment-gateway.md` — Precedent for decoupling local domain state from external service execution ([0002-decoupling-refund-approval-from-payment-gateway.md](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/docs/adr/0002-decoupling-refund-approval-from-payment-gateway.md)).
* `GLOSSARY.md` — Canonical Cadence domain terminology: In-App Notification, Notification Feed, Notification Trigger, Student, Instructor, Platform Administrator ([GLOSSARY.md](file:///Users/ayush/.gemini/antigravity-cli/worktrees/7e0085ac-d06e-4558-bf69-af11c829dc80/subagent-Research--Notification-Persistence-self-1c64f045/GLOSSARY.md)).
