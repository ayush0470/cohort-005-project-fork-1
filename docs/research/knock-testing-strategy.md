# Research: Vitest Mocking and Integration Testing Strategy for Knock Client and Server SDKs

**Author:** Subagent Research  
**Target Ticket:** Issue #7 — "How should Vitest mock the Knock server SDK (`@knocklabs/node`) and React client SDK (`@knocklabs/react`) during unit, route integration, and component tests to ensure fast, deterministic tests without making real network requests or requiring active API keys?"  
**Date:** November 2026  
**Status:** Verified against Primary Sources & Cadence Codebase

---

## Executive Summary

Knock integrates into Cadence across two architectural tiers:
1. **Server-Side (`@knocklabs/node`)**: Dispatches workflow notifications post-commit within React Router route actions (`comment-reply`, `lesson-question`, `refund-status-changed`, `team-seat-redeemed`) and signs RS256 JWT user tokens via `signUserToken` (`@knocklabs/node/lib/tokenSigner`) within loaders (such as [`app/routes/layout.app.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/layout.app.tsx)) for Enhanced Security Mode.
2. **Client-Side (`@knocklabs/react` / `@knocklabs/client`)**: Powers the in-app notification bell, unread badge counter, notification popover/drawer, and real-time Sonner toast notifications (prototyped in [`app/components/notification-prototype/`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/components/notification-prototype/index.ts) and [`app/components/sidebar.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/components/sidebar.tsx)) via persistent Phoenix Channel WebSockets (`wss://api.knock.app`).

Running automated Vitest suites against live Knock servers is non-viable: it requires network access (blocked inside sandboxed runners), leaks API keys into CI, adds 200–500ms latency per test, triggers rate limits (`429`), and pollutes Knock environments. Furthermore, `@knocklabs/client` attempts to open WebSocket connections and perform HTTP fetches on mount, which fail or hang in Node.js / jsdom.

This document defines a deterministic, zero-network Vitest 5 testing strategy tailored to Cadence's codebase and prior Wayfinder decisions:
- **Server Module Mock (`app/test/mocks/knock.server.ts`)**: Mocks both `@knocklabs/node` (using a constructible `vi.fn(function () ...)` / `class` mock, avoiding Vitest's arrow-function constructor error) and `@knocklabs/node/lib/tokenSigner` (`signUserToken` returning `Promise<string>`). Captures `workflows.trigger(key, body, options)` calls—including `idempotencyKey` and `signal`/`timeout`—and supports one-line fault injection for **ADR 0006** resilience testing.
- **Client Module Mock (`app/test/mocks/knock.client.tsx`)**: Replaces `@knocklabs/react` (`KnockProvider`, `KnockFeedProvider`, `useKnockFeed`, `useNotificationStore`) with a stable in-memory Zustand-compatible feed state and event emitter (`items.received.realtime`, `items.received.page`, `items.received.*`), avoiding real WebSocket connections.
- **Transport-Level Interception (MSW v2)**: Optional `msw/node` (`http.post`, `http.get`, and `ws.link`) layer for dedicated HTTP header, `Idempotency-Key`, and `AbortController` timeout verification without mocking `@knocklabs/node` internals.

---

## 1. Primary Sources & Grounding

Every SDK signature, Vitest behavior, and Cadence contract in this document is verified against primary sources:

1. **Knock Node SDK (`@knocklabs/node` v1+)**:
   - Repository & Stainless client options (`Knock`, `RequestOptions`, `maxRetries`, `timeout`, `signal`): [github.com/knocklabs/knock-node](https://github.com/knocklabs/knock-node)
   - Workflow trigger API (`POST https://api.knock.app/v1/workflows/{key}/trigger` & `client.workflows.trigger(key, body, options)`): [docs.knock.app/send-notifications/triggering-workflows](https://docs.knock.app/send-notifications/triggering-workflows)
   - Idempotency keys (`Idempotency-Key` header & `RequestOptions.idempotencyKey`): [docs.knock.app/developer-tools/idempotency](https://docs.knock.app/developer-tools/idempotency)
   - Enhanced Security Mode & `signUserToken` (`@knocklabs/node/lib/tokenSigner`): [docs.knock.app/in-app-ui/security-and-authentication](https://docs.knock.app/in-app-ui/security-and-authentication)
2. **Knock JavaScript & React SDKs (`@knocklabs/client`, `@knocklabs/react`)**:
   - Monorepo & internal test patterns (`createMockKnock`, `authenticateKnock`): [github.com/knocklabs/javascript](https://github.com/knocklabs/javascript) and [packages/client/test/README.md](https://github.com/knocklabs/javascript/blob/main/packages/client/test/README.md)
   - React SDK (`KnockProvider`, `KnockFeedProvider`, `useKnockFeed`, `useNotificationStore`): [docs.knock.app/in-app-ui/react/sdk/reference](https://docs.knock.app/in-app-ui/react/sdk/reference)
   - JS FeedClient API (`fetch`, `markAsRead`, `markAllAsRead`, `markAsSeen`, `markAllAsSeen`, `listenForUpdates`, `teardown`, `items.received.realtime`, `items.received.page`, `items.received.*`): [docs.knock.app/in-app-ui/javascript/sdk/reference](https://docs.knock.app/in-app-ui/javascript/sdk/reference)
3. **Vitest v5 (`^5.0.5` in `package.json`)**:
   - Mocking classes & constructors (`vi.fn(function () ...)` vs arrow functions): [vitest.dev/guide/mocking](https://vitest.dev/guide/mocking)
   - Fake timers (`vi.useFakeTimers`, `vi.advanceTimersByTimeAsync`) & `@sinonjs/fake-timers` caveats: [vitest.dev/api/vi](https://vitest.dev/api/vi)
   - Environments (`node`, `jsdom`, `@vitest-environment jsdom`) & `test.projects` (replacing removed `environmentMatchGlobs`): [vitest.dev/guide/environment](https://vitest.dev/guide/environment), [vitest.dev/guide/projects](https://vitest.dev/guide/projects)
4. **MSW v2 (`msw`)**:
   - Node server (`setupServer` from `msw/node`), HTTP handlers (`http.post`, `http.get`, `HttpResponse`), and WebSocket mocking (`ws.link`): [mswjs.io/docs/integrations/node](https://mswjs.io/docs/integrations/node), [mswjs.io/docs/api/http](https://mswjs.io/docs/api/http), [mswjs.io/docs/api/ws](https://mswjs.io/docs/api/ws)
5. **Cadence Codebase & Prior Wayfinder Decisions**:
   - **Vitest & Packages**: [`vitest.config.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/vitest.config.ts), [`package.json`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/package.json), [`app/lib/country.server.test.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/lib/country.server.test.ts)
   - **Session & DB**: [`app/lib/session.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/lib/session.ts), [`app/db/index.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/db/index.ts), [`app/db/schema.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/db/schema.ts)
   - **Ticket #4 (Workflows & Idempotency)**: `comment-reply`, `lesson-question`, `refund-status-changed` (`refund-${refundId}-${refundStatus}`), `team-seat-redeemed`
   - **Ticket #5 / ADR 0006**: [`docs/adr/0006-resilient-non-blocking-notification-dispatch.md`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/docs/adr/0006-resilient-non-blocking-notification-dispatch.md) — post-commit dispatch, 2,500ms `AbortSignal` timeout, max 1 retry (~300ms backoff) on 5xx/network, no retry on 4xx, 429 retry only when `Retry-After <= 1s` (drop if `> 1s`), structured `[Knock Dispatch Failure]` logs
   - **Ticket #6 (In-App UI Prototype)**: [`app/components/notification-prototype/`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/components/notification-prototype/index.ts), [`app/routes/layout.app.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/layout.app.tsx)

---

## 2. Current Codebase State & Required Test Dependencies

Inspecting [`package.json`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/package.json) and [`vitest.config.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/vitest.config.ts) reveals several gaps that must be addressed before Knock tests can run:

1. **Vitest Version & Environment (`vitest.config.ts`)**:
   - Cadence uses `vitest: ^5.0.5` with `globals: true`. No `environment` is configured yet, so Vitest defaults to `node`.
   - Server/DB tests import `better-sqlite3` (via [`app/db/index.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/db/index.ts)) and **must run in `node`**, whereas React component tests (`.test.tsx`) require **`jsdom`**.
   - Note: `environmentMatchGlobs` was removed in Vitest 4/5. Use either a per-file `// @vitest-environment jsdom` docblock or Vitest 5 `test.projects` (with `extends: true` so `tsconfigPaths()` is inherited).
2. **Packages Not Yet Installed in `package.json`**:
   - Knock SDKs (runtime): `@knocklabs/node`, `@knocklabs/react`, `@knocklabs/client`
   - React & DOM testing (`devDependencies`): `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`
   - Transport mocking (`devDependencies`, optional for MSW suite): `msw` (note `package.json` `allowScripts` already permits `msw@2.15.0`)
3. **Authentication & Database Isolation**:
   - Cadence routes authenticate via [`getCurrentUserId(request)`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/lib/session.ts#L17-L21) using a signed `cadence_session` cookie—**not** an `x-user-id` request header. Route tests should mock `~/lib/session` (matching [`app/lib/country.server.test.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/lib/country.server.test.ts#L3-L9)) or mint a real cookie via `setCurrentUserId`.
   - [`app/db/index.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/db/index.ts#L11-L18) lazily opens `data.db` on disk. Route integration tests should avoid mutating the shared development `data.db`—either mock `~/db` for unit-level route tests or point tests at an isolated `:memory:` / temp SQLite database.

---

## 3. Server-Side Testing Strategy (`@knocklabs/node`)

### 3.1 Critical `@knocklabs/node` (v1+) & Vitest 5 API Facts

1. **Constructor Export & Vitest 5 Class Mocking**:
   - `@knocklabs/node` (v1+, Stainless-generated) supports `import Knock from "@knocklabs/node"` (default export) and `import { Knock } from "@knocklabs/node"` (named export), instantiated as `new Knock({ apiKey, maxRetries: 0, timeout: 2500 })`.
   - **Vitest 5 Pitfall**: Arrow functions (`vi.fn(() => ...)`) are **not constructible** in JavaScript. Calling `new Knock(...)` against an arrow-function mock throws `TypeError: () => ... is not a constructor` ([vitest.dev/guide/mocking](https://vitest.dev/guide/mocking)). Always mock `Knock` using `vi.fn(function () { return ...; })` or a `class`.
2. **SDK Built-in Retries vs. ADR 0006**:
   - By default, `@knocklabs/node` sets `maxRetries: 2` and `timeout: 60_000`, automatically retrying `408`, `409`, `429`, and `>= 500` responses ([github.com/knocklabs/knock-node](https://github.com/knocklabs/knock-node)).
   - Because **ADR 0006** enforces a strict **2,500ms total timeout budget** and a **single ~300ms retry** managed by Cadence's dispatch wrapper (plus dropping `429` when `Retry-After > 1s`), Cadence's server client must configure `maxRetries: 0` (either on `new Knock({ apiKey, maxRetries: 0 })` or per-call `RequestOptions`) so the SDK does not silently multiply retries.
3. **`workflows.trigger` Signature**:
   - Signature: `client.workflows.trigger(key: string, body: WorkflowTriggerParams, options?: RequestOptions): Promise<{ workflow_run_id: string }>`.
   - `options` (`RequestOptions`) accepts `{ idempotencyKey?: string; timeout?: number; maxRetries?: number; signal?: AbortSignal }`.
   - Knock sends `idempotencyKey` as the `Idempotency-Key` HTTP header and caches `2xx` responses for 24 hours ([docs.knock.app/developer-tools/idempotency](https://docs.knock.app/developer-tools/idempotency)).
4. **`signUserToken` Location & Async Return Type**:
   - In `@knocklabs/node` v1+, `signUserToken` is **not** a method on `knock.users`. It is a standalone **async** function (`Promise<string>`) exported from `"@knocklabs/node/lib/tokenSigner"` (and re-exported from root in newer builds; `"@knocklabs/node/lib/tokenSigner"` is the canonical subpath export recommended by Knock's docs to avoid bundling issues) ([docs.knock.app/in-app-ui/security-and-authentication](https://docs.knock.app/in-app-ui/security-and-authentication)).
   - Signature: `signUserToken(userId: string, options?: { signingKey?: string; expiresInSeconds?: number; shouldGenerateJti?: boolean; grants?: UserTokenGrant[] }): Promise<string>`.
5. **`AbortSignal.timeout()` vs. `vi.useFakeTimers()` Pitfall**:
   - Vitest's `vi.useFakeTimers()` uses `@sinonjs/fake-timers`, which **does not fake `AbortSignal.timeout(ms)`** (it relies on native platform timers).
   - If Cadence's notification wrapper uses `AbortSignal.timeout(2500)`, calling `vi.advanceTimersByTimeAsync(2600)` will not abort the request. Instead, use `const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 2500);` (cleared in `finally`) and pass `{ signal: controller.signal }` to `workflows.trigger(...)`.

---

### 3.2 The Server Mock Factory (`app/test/mocks/knock.server.ts`)

```typescript
// app/test/mocks/knock.server.ts
import { vi } from "vitest";

export interface MockWorkflowTriggerOptions {
  idempotencyKey?: string;
  timeout?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}

export interface MockKnockServer {
  knockInstance: {
    workflows: {
      trigger: ReturnType<typeof vi.fn>;
    };
  };
  KnockConstructorMock: ReturnType<typeof vi.fn>;
  triggerMock: ReturnType<typeof vi.fn>;
  signUserTokenMock: ReturnType<typeof vi.fn>;
  reset: () => void;
  simulateSuccess: (runId?: string) => void;
  simulateNetworkError: () => void;
  simulateHttp4xx: (statusCode?: number) => void;
  simulateHttp5xx: (statusCode?: number) => void;
  simulateRateLimit: (retryAfterSeconds: number) => void;
  simulateTimeoutAbort: () => void;
}

export function createMockKnockServer(): MockKnockServer {
  const triggerMock = vi.fn().mockResolvedValue({
    workflow_run_id: "mock_workflow_run_default",
  });

  // signUserToken is async (returns Promise<string>) in @knocklabs/node/lib/tokenSigner
  const signUserTokenMock = vi.fn(async (userId: string) => {
    return `mock_jwt_token_for_${userId}`;
  });

  const knockInstance = {
    workflows: {
      trigger: triggerMock,
    },
  };

  // Must be a regular function (not an arrow function) so `new Knock(...)` succeeds in Vitest 5
  const KnockConstructorMock = vi.fn(function () {
    return knockInstance;
  });

  const reset = () => {
    triggerMock.mockReset();
    triggerMock.mockResolvedValue({ workflow_run_id: "mock_run_reset" });
    signUserTokenMock.mockReset();
    signUserTokenMock.mockImplementation(
      async (userId: string) => `mock_jwt_token_for_${userId}`
    );
    KnockConstructorMock.mockClear();
  };

  return {
    knockInstance,
    KnockConstructorMock,
    triggerMock,
    signUserTokenMock,
    reset,
    simulateSuccess: (runId = "mock_workflow_run_success") => {
      triggerMock.mockResolvedValueOnce({ workflow_run_id: runId });
    },
    simulateNetworkError: () => {
      triggerMock.mockRejectedValueOnce(new Error("fetch failed: ECONNREFUSED"));
    },
    simulateHttp4xx: (statusCode = 422) => {
      const error = Object.assign(new Error(`Knock API Error: ${statusCode}`), {
        status: statusCode,
      });
      triggerMock.mockRejectedValueOnce(error);
    },
    simulateHttp5xx: (statusCode = 503) => {
      const error = Object.assign(new Error(`Knock API Error: ${statusCode}`), {
        status: statusCode,
      });
      triggerMock.mockRejectedValueOnce(error);
    },
    simulateRateLimit: (retryAfterSeconds: number) => {
      const error = Object.assign(
        new Error("Knock API Error: 429 Too Many Requests"),
        {
          status: 429,
          headers: new Headers({ "Retry-After": String(retryAfterSeconds) }),
        }
      );
      triggerMock.mockRejectedValueOnce(error);
    },
    // Simulates a stalled request that rejects when the caller's AbortSignal fires
    simulateTimeoutAbort: () => {
      triggerMock.mockImplementationOnce(
        (_key: string, _body: unknown, options?: MockWorkflowTriggerOptions) =>
          new Promise((_resolve, reject) => {
            const onAbort = () => {
              const abortErr = Object.assign(
                new Error("The operation was aborted due to timeout"),
                { name: "AbortError" }
              );
              reject(abortErr);
            };
            if (options?.signal?.aborted) {
              onAbort();
              return;
            }
            options?.signal?.addEventListener("abort", onAbort, { once: true });
          })
      );
    },
  };
}

export const mockKnockServer = createMockKnockServer();
```

---

### 3.3 Registering the Server Mock in Vitest

Because `vi.mock` calls are hoisted to the top of the module in Vitest, register both `@knocklabs/node` (using the constructible `KnockConstructorMock`) and `@knocklabs/node/lib/tokenSigner`:

```typescript
// At the top of server unit / route integration test files:
import { vi } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";

vi.mock("@knocklabs/node", () => ({
  default: mockKnockServer.KnockConstructorMock,
  Knock: mockKnockServer.KnockConstructorMock,
  signUserToken: mockKnockServer.signUserTokenMock,
}));

vi.mock("@knocklabs/node/lib/tokenSigner", () => ({
  signUserToken: mockKnockServer.signUserTokenMock,
}));
```

---

### 3.4 Route Action Integration Test Recipes (Cadence Conventions)

Cadence's existing route actions follow two important patterns verified in the codebase:
- **Student Refund Request** ([`app/routes/courses.$slug.refund.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/courses.$slug.refund.ts)): Validates `reason` via `FormData`, reads `getCurrentUserId(request)` from `~/lib/session`, inserts into `refunds` (`purchaseId`, `status: RefundStatus.Requested`, `reason`), and **returns** `redirect("/settings")`.
- **Team Seat Redemption** ([`app/routes/redeem.$code.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/redeem.$code.tsx)): Validates `intent: "confirm-redeem"`, reads `getCurrentUserId(request)` and `resolveCountry(request)`, updates `coupons`, inserts `teamMembers` + `enrollments`, and **throws** `redirect(...)`.
- **Admin Refund Resolution (Planned)**: An admin action resolving a refund (`Approved` / `Declined`) does not exist in `app/routes/` yet. When implemented, it will trigger `refund-status-changed` with idempotency key `refund-${refundId}-${refundStatus}` (per Ticket #4).

Below is a Cadence-aligned route integration example for the planned admin refund resolution action (and the same pattern applies to `redeem.$code.tsx` for `team-seat-redeemed` and `courses.$slug.lessons.$lessonId.tsx` for `comment-reply` / `lesson-question`):

```typescript
// app/routes/admin.refunds.test.ts (example for planned admin refund resolution route)
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";
import { RefundStatus, UserRole, CourseStatus } from "~/db/schema";

const mockSession = new Map<string, number>();
vi.mock("~/lib/session", () => ({
  getCurrentUserId: vi.fn(async () => mockSession.get("userId") ?? null),
}));

vi.mock("@knocklabs/node", () => ({
  default: mockKnockServer.KnockConstructorMock,
  Knock: mockKnockServer.KnockConstructorMock,
}));

// Example assuming an isolated test SQLite DB or mocked ~/db repository
// Schema columns match app/db/schema.ts:
// - users: { id, name, email, role }
// - courses: { id, title, slug, description, salesCopy, instructorId, categoryId, status }
// - purchases: { id, userId, courseId, amountPaid, country }
// - refunds: { id, purchaseId, status, reason, amountRefunded, resolvedAt, resolvedByUserId }

describe("Admin refund resolution notification dispatch", () => {
  beforeEach(() => {
    mockSession.clear();
    mockKnockServer.reset();
  });

  it("triggers refund-status-changed with Ticket #4 idempotencyKey even if Knock fails", async () => {
    mockSession.set("userId", 1); // Admin user ID via ~/lib/session mock

    // Example: simulate Knock outage (ADR 0006: primary DB commit must still succeed)
    mockKnockServer.simulateHttp5xx(503);
    mockKnockServer.simulateHttp5xx(503); // covers 1 retry

    const formData = new FormData();
    formData.set("intent", "approve-refund");
    formData.set("refundId", "101");

    const request = new Request("http://localhost:3000/admin/refunds", {
      method: "POST",
      body: formData,
    });

    // Invoke action({ request, params: {}, context: {} }) -> verify 200/302 & DB updated
    // Verify Knock call args & Ticket #4 idempotency key format:
    // expect(mockKnockServer.triggerMock).toHaveBeenCalledWith(
    //   "refund-status-changed",
    //   expect.objectContaining({
    //     recipients: ["user_42"],
    //     actor: "user_1",
    //     data: expect.objectContaining({
    //       courseTitle: "TypeScript Mastery",
    //       refundStatus: RefundStatus.Approved,
    //       targetUrl: "/settings",
    //       entityType: "refund",
    //       entityId: "101",
    //     }),
    //   }),
    //   expect.objectContaining({
    //     idempotencyKey: "refund-101-approved",
    //   })
    // );
  });
});
```

#### Ticket #4 Workflow Keys & Idempotency Key Contracts to Assert in Route Tests

| Domain Event | Cadence Route / Trigger | Workflow Key | Idempotency Key Pattern | `targetUrl` |
| :--- | :--- | :--- | :--- | :--- |
| Comment reply | `courses.$slug.lessons.$lessonId.tsx` (`create-comment` with `parentId`) | `comment-reply` | `comment-reply-${commentId}` | `/courses/${slug}/lessons/${lessonId}#comment-${commentId}` |
| Lesson question | `courses.$slug.lessons.$lessonId.tsx` (`create-comment`, top-level) | `lesson-question` | `lesson-question-${commentId}` | `/instructor/questions` (or lesson anchor) |
| Refund resolved | Admin refund resolution action | `refund-status-changed` | `refund-${refundId}-${refundStatus}` | `/settings` |
| Team seat redeemed | `redeem.$code.tsx` (`confirm-redeem`) | `team-seat-redeemed` | `team-seat-${couponId}` | `/team` |

---

### 3.5 ADR 0006 Resilience Verification Tests

Per [`docs/adr/0006-resilient-non-blocking-notification-dispatch.md`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/docs/adr/0006-resilient-non-blocking-notification-dispatch.md), Cadence's notification dispatch wrapper (`app/lib/notifications.server.ts`) must satisfy four strict invariants, all verifiable deterministically with `vi.useFakeTimers()` and `mockKnockServer`:

```typescript
// app/lib/notifications.server.test.ts
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";

vi.mock("@knocklabs/node", () => ({
  default: mockKnockServer.KnockConstructorMock,
  Knock: mockKnockServer.KnockConstructorMock,
}));

// Import after vi.mock so the wrapper binds to the mocked Knock constructor
// import { dispatchNotificationWithResilience } from "./notifications.server";

describe("dispatchNotificationWithResilience (ADR 0006)", () => {
  beforeEach(() => {
    mockKnockServer.reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries once (~300ms backoff) on transient 5xx and succeeds", async () => {
    mockKnockServer.simulateHttp5xx(503);
    mockKnockServer.simulateSuccess("run_after_retry");

    const promise = dispatchNotificationWithResilience({
      workflowKey: "comment-reply",
      recipients: ["user_2"],
      actor: "user_1",
      data: { courseTitle: "Intro to TS", targetUrl: "/courses/intro-ts/lessons/1" },
      idempotencyKey: "comment-reply-55",
    });

    await vi.advanceTimersByTimeAsync(350);
    const result = await promise;

    expect(result.ok).toBe(true);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(2);
    // Same idempotencyKey must be forwarded on the retry
    expect(mockKnockServer.triggerMock).toHaveBeenNthCalledWith(
      2,
      "comment-reply",
      expect.any(Object),
      expect.objectContaining({ idempotencyKey: "comment-reply-55" })
    );
  });

  it("fails immediately without retrying on HTTP 4xx client errors", async () => {
    mockKnockServer.simulateHttp4xx(400);

    const result = await dispatchNotificationWithResilience({
      workflowKey: "comment-reply",
      recipients: ["user_2"],
      data: {},
      idempotencyKey: "comment-reply-56",
    });

    expect(result.ok).toBe(false);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(1);
  });

  it("aborts via AbortController when dispatch exceeds 2,500ms budget", async () => {
    // Requires the wrapper to use AbortController + setTimeout (NOT AbortSignal.timeout)
    // so vi.useFakeTimers() controls the 2,500ms abort timer.
    mockKnockServer.simulateTimeoutAbort();

    const promise = dispatchNotificationWithResilience({
      workflowKey: "lesson-question",
      recipients: ["user_3"],
      data: {},
      idempotencyKey: "lesson-question-88",
    });

    await vi.advanceTimersByTimeAsync(2500);
    const result = await promise;

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/timeout|abort/i);
  });

  it("drops 429 when Retry-After > 1s, but retries once when <= 1s", async () => {
    // Case A: Retry-After = 5s -> drop immediately without waiting/retrying
    mockKnockServer.simulateRateLimit(5);
    const dropped = await dispatchNotificationWithResilience({
      workflowKey: "team-seat-redeemed",
      recipients: ["user_4"],
      data: {},
      idempotencyKey: "team-seat-12",
    });
    expect(dropped.ok).toBe(false);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(1);

    mockKnockServer.reset();

    // Case B: Retry-After = 0.3s (300ms <= 1000ms) -> retry once then succeed
    mockKnockServer.simulateRateLimit(0.3);
    mockKnockServer.simulateSuccess("run_429_ok");

    const retryPromise = dispatchNotificationWithResilience({
      workflowKey: "team-seat-redeemed",
      recipients: ["user_4"],
      data: {},
      idempotencyKey: "team-seat-13",
    });

    await vi.advanceTimersByTimeAsync(350);
    const recovered = await retryPromise;

    expect(recovered.ok).toBe(true);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(2);
  });
});
```

---

### 3.6 Route Loader Tests: Enhanced Security Mode (`signUserToken`)

When [`app/routes/layout.app.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/layout.app.tsx#L180-L223) is extended to return `knockUserToken` for authenticated users, test it by mocking `~/lib/session` (and `~/db` if avoiding `data.db`) plus `@knocklabs/node/lib/tokenSigner`:

```typescript
// app/routes/layout.app.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";

const mockSession = new Map<string, number>();
vi.mock("~/lib/session", () => ({
  getCurrentUserId: vi.fn(async () => mockSession.get("userId") ?? null),
  getDevCountry: vi.fn(async () => null),
}));

vi.mock("@knocklabs/node/lib/tokenSigner", () => ({
  signUserToken: mockKnockServer.signUserTokenMock,
}));

import { loader } from "./layout.app";

describe("AppLayout loader (Knock user token signing)", () => {
  beforeEach(() => {
    mockSession.clear();
    mockKnockServer.reset();
  });

  it("signs an async JWT user token when currentUserId is present", async () => {
    mockSession.set("userId", 1); // Seeded user ID

    const request = new Request("http://localhost:3000/");
    const data = await loader({ request, params: {}, context: {} } as never);

    expect(data.currentUser).not.toBeNull();
    // Once layout.app.tsx wires signUserToken:
    // expect(data.knockUserToken).toBe("mock_jwt_token_for_user_1");
    // expect(mockKnockServer.signUserTokenMock).toHaveBeenCalledWith(
    //   "user_1",
    //   expect.objectContaining({ expiresInSeconds: expect.any(Number) })
    // );
  });

  it("does not call signUserToken when no user is logged in", async () => {
    const request = new Request("http://localhost:3000/");
    const data = await loader({ request, params: {}, context: {} } as never);

    expect(data.currentUser).toBeNull();
    expect(mockKnockServer.signUserTokenMock).not.toHaveBeenCalled();
  });
});
```

---

## 4. Client-Side Testing Strategy (`@knocklabs/react` & `@knocklabs/client`)

### 4.1 Verified `@knocklabs/react` & `@knocklabs/client` API Surface

From [`github.com/knocklabs/javascript`](https://github.com/knocklabs/javascript) and [Knock's React/JS SDK Reference](https://docs.knock.app/in-app-ui/react/sdk/reference):

- **`<KnockProvider>` props**: `apiKey` (public key `pk_...`), `userId` or `user` (`{ id, name, email }`), `userToken` (JWT for Enhanced Security Mode), `enabled?: boolean` (when `false`, renders children without opening connections).
- **`<KnockFeedProvider>` props**: `feedId` (in-app channel UUID), `colorMode?: "light" | "dark"`, `defaultFeedOptions?: FeedClientOptions`.
- **`useKnockFeed()` return value**: `{ knock, feedClient, useFeedStore, statusFilter, setStatus }`, where `useFeedStore` is a Zustand store hook (`useStore`) accepting an optional selector `useFeedStore((state) => state.metadata)`.
- **`useNotificationStore(feedClient, selector?)`**: Standalone React hook binding directly to a `Feed` (`feedClient`) instance's Zustand store.
- **`FeedClient` (`Feed`) methods & events**:
  - Methods: `fetch()`, `markAsRead(itemOrItems)`, `markAllAsRead()`, `markAsSeen(itemOrItems)`, `markAllAsSeen()`, `on(event, callback)`, `off(event, callback)`, `listenForUpdates()`, `teardown()`.
  - Note the distinction: `markAsSeen(itemOrItems)` marks **specific items** seen, whereas `markAllAsSeen()` takes **zero arguments** and marks the entire feed seen (called when opening a bell popover).
  - Events: `"items.received.realtime"`, `"items.received.page"`, `"items.received.*"`, `"items.read"`, `"items.all_seen"`.
- **Knock's internal `createMockKnock` / `authenticateKnock`**:
  - [`packages/client/test/README.md`](https://github.com/knocklabs/javascript/blob/main/packages/client/test/README.md) documents `createMockKnock()` and `authenticateKnock(knock)` for unit-testing `@knocklabs/client` inside the `knocklabs/javascript` monorepo. Those helpers are **internal test utilities** (`./test-utils/mocks` inside the repo) and are **not** exported as a public `@knocklabs/client/test-utils` subpath for external apps. Cadence therefore implements its own lightweight React harness (`app/test/mocks/knock.client.tsx`).

### 4.2 The Client Mock Harness (`app/test/mocks/knock.client.tsx`)

Crucial design invariant: **`feedClient` must keep a stable object identity across renders** (backed by a `useRef` for listeners and latest state, plus subscriber callbacks for Zustand-like selectors). If `feedClient` were recreated inside `useMemo(..., [items, metadata])`, any component with `useEffect(() => { feedClient.on(...); return () => feedClient.off(...); }, [feedClient])` would tear down and re-subscribe on every feed state update.

```tsx
// app/test/mocks/knock.client.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { vi } from "vitest";
import type { FeedItem, FeedMetadata } from "@knocklabs/client";

export interface MockFeedState {
  items: FeedItem[];
  metadata: FeedMetadata;
  loading: boolean;
}

export interface MockKnockClientContextType {
  state: MockFeedState;
  feedClient: {
    markAsRead: ReturnType<typeof vi.fn>;
    markAllAsRead: ReturnType<typeof vi.fn>;
    markAsSeen: ReturnType<typeof vi.fn>;
    markAllAsSeen: ReturnType<typeof vi.fn>;
    fetch: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
    listenForUpdates: ReturnType<typeof vi.fn>;
    teardown: ReturnType<typeof vi.fn>;
    getState: () => MockFeedState;
  };
  emitRealtimeNotification: (item: Partial<FeedItem>) => void;
  setFeedState: React.Dispatch<React.SetStateAction<MockFeedState>>;
}

const MockKnockClientContext = createContext<MockKnockClientContextType | null>(
  null
);

function buildFeedItem(item: Partial<FeedItem>, index: number): FeedItem {
  return {
    id: item.id ?? `mock_item_${index}`,
    inserted_at: item.inserted_at ?? new Date().toISOString(),
    updated_at: item.updated_at ?? new Date().toISOString(),
    read_at: item.read_at ?? null,
    seen_at: item.seen_at ?? null,
    archived_at: item.archived_at ?? null,
    clicked_at: item.clicked_at ?? null,
    interacted_at: item.interacted_at ?? null,
    link_clicked_at: item.link_clicked_at ?? null,
    total_activities: 1,
    total_actors: 1,
    activities: [],
    actors: item.actors ?? [{ id: "user_1", name: "Alex Rivera" }],
    blocks: item.blocks ?? [],
    data: item.data ?? {},
    source: item.source ?? { key: "comment-reply", version_id: "1" },
    tenant: null,
    __cursor: `cursor_${index}`,
    ...item,
  } as FeedItem;
}

export function MockKnockProvider({
  children,
  initialItems = [],
  initialMetadata = {},
}: {
  children: React.ReactNode;
  initialItems?: Partial<FeedItem>[];
  initialMetadata?: Partial<FeedMetadata>;
}) {
  const [state, setState] = useState<MockFeedState>(() => {
    const items = initialItems.map((item, index) => buildFeedItem(item, index));
    const unread = items.filter((i) => !i.read_at).length;
    const unseen = items.filter((i) => !i.seen_at).length;
    return {
      items,
      metadata: {
        unread_count: initialMetadata.unread_count ?? unread,
        unseen_count: initialMetadata.unseen_count ?? unseen,
        total_count: initialMetadata.total_count ?? items.length,
        ...initialMetadata,
      },
      loading: false,
    };
  });

  const stateRef = useRef(state);
  stateRef.current = state;

  const listenersRef = useRef(new Map<string, Set<Function>>());

  const feedClient = useMemo(
    () => ({
      on: vi.fn((event: string, callback: Function) => {
        if (!listenersRef.current.has(event)) {
          listenersRef.current.set(event, new Set());
        }
        listenersRef.current.get(event)!.add(callback);
        return () => listenersRef.current.get(event)?.delete(callback);
      }),
      off: vi.fn((event: string, callback: Function) => {
        listenersRef.current.get(event)?.delete(callback);
      }),
      markAsRead: vi.fn(async (itemOrItems: FeedItem | FeedItem[]) => {
        const list = Array.isArray(itemOrItems) ? itemOrItems : [itemOrItems];
        const targetIds = new Set(list.map((i) => i.id));
        setState((prev) => {
          let newlyRead = 0;
          const items = prev.items.map((i) => {
            if (targetIds.has(i.id) && !i.read_at) {
              newlyRead++;
              return { ...i, read_at: new Date().toISOString() };
            }
            return i;
          });
          return {
            ...prev,
            items,
            metadata: {
              ...prev.metadata,
              unread_count: Math.max(0, prev.metadata.unread_count - newlyRead),
            },
          };
        });
      }),
      markAllAsRead: vi.fn(async () => {
        const now = new Date().toISOString();
        setState((prev) => ({
          ...prev,
          items: prev.items.map((i) => ({ ...i, read_at: i.read_at ?? now })),
          metadata: { ...prev.metadata, unread_count: 0 },
        }));
      }),
      markAsSeen: vi.fn(async (itemOrItems: FeedItem | FeedItem[]) => {
        const list = Array.isArray(itemOrItems) ? itemOrItems : [itemOrItems];
        const targetIds = new Set(list.map((i) => i.id));
        const now = new Date().toISOString();
        setState((prev) => {
          let newlySeen = 0;
          const items = prev.items.map((i) => {
            if (targetIds.has(i.id) && !i.seen_at) {
              newlySeen++;
              return { ...i, seen_at: now };
            }
            return i;
          });
          return {
            ...prev,
            items,
            metadata: {
              ...prev.metadata,
              unseen_count: Math.max(0, prev.metadata.unseen_count - newlySeen),
            },
          };
        });
      }),
      markAllAsSeen: vi.fn(async () => {
        const now = new Date().toISOString();
        setState((prev) => ({
          ...prev,
          items: prev.items.map((i) => ({ ...i, seen_at: i.seen_at ?? now })),
          metadata: { ...prev.metadata, unseen_count: 0 },
        }));
      }),
      fetch: vi.fn(async () => ({
        entries: stateRef.current.items,
        meta: stateRef.current.metadata,
      })),
      listenForUpdates: vi.fn(),
      teardown: vi.fn(),
      getState: () => stateRef.current,
    }),
    []
  );

  const emitRealtimeNotification = useCallback(
    (newItemPartial: Partial<FeedItem>) => {
      const newItem = buildFeedItem(
        {
          id: newItemPartial.id ?? `rt_${Date.now()}`,
          ...newItemPartial,
        },
        0
      );

      const nextMetadata: FeedMetadata = {
        ...stateRef.current.metadata,
        unread_count: stateRef.current.metadata.unread_count + 1,
        unseen_count: stateRef.current.metadata.unseen_count + 1,
        total_count: stateRef.current.metadata.total_count + 1,
      };

      setState((prev) => ({
        ...prev,
        items: [newItem, ...prev.items],
        metadata: {
          ...prev.metadata,
          unread_count: prev.metadata.unread_count + 1,
          unseen_count: prev.metadata.unseen_count + 1,
          total_count: prev.metadata.total_count + 1,
        },
      }));

      const payload = { items: [newItem], metadata: nextMetadata };
      listenersRef.current
        .get("items.received.realtime")
        ?.forEach((cb) => cb(payload));
      listenersRef.current
        .get("items.received.*")
        ?.forEach((cb) => cb(payload));
    },
    []
  );

  return (
    <MockKnockClientContext.Provider
      value={{
        state,
        feedClient,
        emitRealtimeNotification,
        setFeedState: setState,
      }}
    >
      {children}
    </MockKnockClientContext.Provider>
  );
}

export function useMockKnockFeed() {
  const ctx = useContext(MockKnockClientContext);
  if (!ctx) {
    throw new Error("useMockKnockFeed must be used within a MockKnockProvider");
  }
  return {
    knock: { userId: "user_1" },
    feedClient: ctx.feedClient,
    useFeedStore: <T = MockFeedState>(
      selector?: (state: MockFeedState) => T
    ): T => {
      return selector ? selector(ctx.state) : (ctx.state as unknown as T);
    },
    emitRealtimeNotification: ctx.emitRealtimeNotification,
  };
}
```

### 4.3 Mocking `@knocklabs/react`

```tsx
// In component test files or a jsdom Vitest setupFile:
import React from "react";
import { vi } from "vitest";
import { useMockKnockFeed } from "~/test/mocks/knock.client";

vi.mock("@knocklabs/react", () => ({
  KnockProvider: ({
    children,
  }: {
    children: React.ReactNode;
    apiKey?: string;
    userId?: string;
    user?: { id: string };
    userToken?: string;
    enabled?: boolean;
  }) => <>{children}</>,
  KnockFeedProvider: ({
    children,
  }: {
    children: React.ReactNode;
    feedId?: string;
    colorMode?: "light" | "dark";
  }) => <>{children}</>,
  useKnockFeed: () => useMockKnockFeed(),
  useNotificationStore: (
    client?: { getState?: () => unknown },
    selector?: (state: any) => any
  ) => {
    const { useFeedStore } = useMockKnockFeed();
    if (client?.getState && selector) {
      return selector(client.getState());
    }
    return useFeedStore(selector);
  },
}));
```

### 4.4 Component Test Recipes Aligned with Ticket #6 UI Architecture

In Cadence's Ticket #6 prototype ([`app/components/notification-prototype/variant-a.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/components/notification-prototype/variant-a.tsx) and [`notification-context.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/components/notification-prototype/notification-context.tsx)):
- **Header Bell & Badge (`VariantAHeaderBell` pattern)**:
  - Toggle button uses `aria-label="Toggle notifications popover"` and calls `markAllAsSeen()` (in Knock SDK; `markAsSeen()` in the prototype context) on open.
  - Unread badge is hidden when `unreadCount === 0`, shows exact count for `1..9`, and caps at `9+` when `unreadCount > 9` (not `99+`).
- **Popover Interactions (`All` / `Unread` filter & `Mark all read`)**:
  - Filter buttons are `<button>` controls labeled `All (N)` and `Unread (M)` (not `role="tab"`).
  - The bulk action button is labeled `Mark all read` (visible when `unreadCount > 0`).
  - Clicking a notification row calls `feedClient.markAsRead(item)`, closes the popover, and calls `navigate(item.data.targetUrl)`.
- **Real-Time Sonner Toast Alerts**:
  - Variant A calls `toast.info(title, { description, duration: 5000, action: { label: "View", onClick } })`.
  - **Mocking Pitfall**: Mocking `"sonner"` with only `{ toast: vi.fn() }` crashes when production code calls `toast.info(...)` or `toast.custom(...)`. The mock must expose `toast.info`, `toast.custom`, `toast.error`, `toast.success`, and `toast.dismiss`.

Below are concrete component test recipes (requiring `// @vitest-environment jsdom` and `@testing-library/react` + `@testing-library/jest-dom`) for Cadence's planned Knock-backed notification components:

```tsx
// @vitest-environment jsdom
// app/components/notifications/notification-bell.test.tsx (planned production component)
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MockKnockProvider,
  useMockKnockFeed,
} from "~/test/mocks/knock.client";

const mockNavigate = vi.fn();
vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>(
    "react-router"
  );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Mock sonner with both default toast() and method helpers (toast.info, toast.custom, toast.dismiss)
const mockToast = Object.assign(vi.fn(), {
  info: vi.fn(),
  custom: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  dismiss: vi.fn(),
});
vi.mock("sonner", () => ({
  toast: mockToast,
}));

// Example: test harness exercising Knock-backed bell + popover + realtime toast listener
describe("Knock-backed In-App Notification UI (Ticket #6 contract)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockToast.mockReset();
    mockToast.info.mockReset();
  });

  const testItems = [
    {
      id: "item_1",
      read_at: null,
      data: {
        title: "Alex Rivera replied to your comment in Introduction to TypeScript",
        summary: "Could you clarify if the abort signal cancels ongoing mutations?",
        targetUrl: "/courses/introduction-to-typescript/lessons/1",
        entityType: "comment",
      },
    },
    {
      id: "item_2",
      read_at: "2026-11-28T10:00:00Z",
      data: {
        title: "Your refund request for Advanced TypeScript was approved",
        summary: "A full refund of $149 has been processed.",
        targetUrl: "/settings",
        entityType: "refund",
      },
    },
  ];

  it("caps unread badge at 9+ when unread_count > 9 and hides when 0", () => {
    // Assert button[aria-label="Toggle notifications popover"]
    // Assert badge renders "9+" when initialMetadata={{ unread_count: 14 }}
    // Assert badge is absent when initialMetadata={{ unread_count: 0 }}
  });

  it("filters All/Unread, marks read on click, and navigates to targetUrl", async () => {
    // Render <MockKnockProvider initialItems={testItems}>...
    // 1. Open popover via aria-label="Toggle notifications popover" -> assert markAllAsSeen called
    // 2. Click "Unread (1)" button -> assert item_2 is removed from DOM
    // 3. Click item_1 -> assert markAsRead called with item_1 & mockNavigate called with targetUrl
    // 4. Click "Mark all read" -> assert markAllAsRead called
  });

  it("fires Sonner toast.info when items.received.realtime arrives", () => {
    function RealtimeTrigger() {
      const { emitRealtimeNotification } = useMockKnockFeed();
      return (
        <button
          type="button"
          onClick={() =>
            emitRealtimeNotification({
              id: "rt_99",
              data: {
                title: "Sarah Chen asked a question in Introduction to Drizzle ORM",
                summary: "How do SQLite migrations handle existing data?",
                targetUrl: "/instructor/questions",
                entityType: "lesson",
              },
            })
          }
        >
          Simulate Socket Push
        </button>
      );
    }

    render(
      <MockKnockProvider>
        {/* <RealtimeNotificationListener /> */}
        <RealtimeTrigger />
      </MockKnockProvider>
    );

    fireEvent.click(screen.getByText("Simulate Socket Push"));

    // Production listener using Variant A behavior calls toast.info(...)
    // expect(mockToast.info).toHaveBeenCalledWith(
    //   "Sarah Chen asked a question in Introduction to Drizzle ORM",
    //   expect.objectContaining({
    //     description: "How do SQLite migrations handle existing data?",
    //     action: expect.objectContaining({ label: "View" }),
    //   })
    // );
  });
});
```

---

## 5. Transport-Level Interception with MSW v2 (Optional Resilience Suite)

When testing raw HTTP serialization, `Authorization: Bearer <key>`, `Idempotency-Key` headers, or `AbortController` cancellation **without** mocking `@knocklabs/node`, use **MSW v2** (`msw/node` + `http` + `HttpResponse`).

### 5.1 MSW v2 HTTP & WebSocket Handlers (`app/test/mocks/handlers.knock.ts`)

```typescript
// app/test/mocks/handlers.knock.ts
import { http, HttpResponse, ws } from "msw";

export const knockApiHandlers = [
  // Server workflow trigger: POST https://api.knock.app/v1/workflows/:workflowKey/trigger
  http.post(
    "https://api.knock.app/v1/workflows/:workflowKey/trigger",
    async ({ request, params }) => {
      const authHeader = request.headers.get("Authorization");
      if (!authHeader?.startsWith("Bearer ")) {
        return HttpResponse.json(
          { message: "Unauthorized", status: 401 },
          { status: 401 }
        );
      }

      const idempotencyKey = request.headers.get("Idempotency-Key");
      const body = (await request.json()) as {
        recipients: unknown[];
        data?: Record<string, unknown>;
      };

      return HttpResponse.json(
        {
          workflow_run_id: `msw_run_${String(params.workflowKey)}_${idempotencyKey ?? "none"}`,
        },
        { status: 200 }
      );
    }
  ),

  // Client feed fetch: GET https://api.knock.app/v1/users/:userId/feeds/:feedId
  http.get(
    "https://api.knock.app/v1/users/:userId/feeds/:feedId",
    () => {
      return HttpResponse.json({
        entries: [
          {
            id: "msw_feed_item_1",
            read_at: null,
            seen_at: null,
            data: {
              title: "Welcome to Cadence",
              summary: "Explore courses",
              targetUrl: "/courses",
              entityType: "comment",
            },
            inserted_at: new Date().toISOString(),
          },
        ],
        meta: { unread_count: 1, unseen_count: 1, total_count: 1 },
        page_info: { before: null, after: null, page_size: 50 },
      });
    }
  ),
];

// MSW v2.6+ supports native WebSocket interception via ws.link()
// (Used only if testing raw @knocklabs/client Phoenix socket transport;
// component tests should prefer <MockKnockProvider>.)
export const knockSocketLink = ws.link("wss://api.knock.app/*");
```

### 5.2 Trade-off Matrix: `vi.mock()` vs. MSW v2

| Evaluation Vector | `vi.mock()` Module Mock (Default for Cadence) | MSW v2 Network Interception |
| :--- | :--- | :--- |
| **Execution Speed** | Sub-millisecond per call | ~5–15ms per intercepted fetch cycle |
| **Assertion Ergonomics** | Direct `expect(triggerMock).toHaveBeenCalledWith(...)` | Requires capturing requests inside `server.use(...)` |
| **Fault Injection (ADR 0006)** | One-liner helpers (`simulateHttp5xx`, `simulateRateLimit`, `simulateTimeoutAbort`) | `server.use(http.post(..., () => new HttpResponse(null, { status: 503 })))` |
| **WebSockets (`@knocklabs/client`)** | Trivial in-memory EventEmitter (`emitRealtimeNotification`) | Requires emulating Phoenix Channel join/heartbeat frames over `ws.link` |
| **Recommended Scope** | Unit tests, route actions/loaders, and all React component tests | Dedicated HTTP transport tests verifying `@knocklabs/node` headers (`Idempotency-Key`), `maxRetries: 0`, and `AbortSignal` |

---

## 6. Test Environment Configuration & Sandbox Safety

### 6.1 `vitest.config.ts` with Dual Environments (`node` + `jsdom`) & Env Stubs

Because Cadence runs `better-sqlite3` in server tests (`node`) and React Testing Library in component tests (`jsdom`), configure Vitest 5 `projects` (with `extends: true` to preserve `vite-tsconfig-paths`) and stub Knock environment variables so tests never fail on missing secrets or hit real endpoints:

```typescript
// vitest.config.ts
import { defineConfig, configDefaults } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    exclude: [...configDefaults.exclude],
    env: {
      KNOCK_API_KEY: "sk_test_mock_vitest_api_key",
      KNOCK_SIGNING_KEY: "mock_rs256_private_key_pem",
      KNOCK_PUBLIC_API_KEY: "pk_test_mock_public_api_key",
      KNOCK_FEED_CHANNEL_ID: "mock_feed_channel_id",
    },
    projects: [
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["app/**/*.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "client",
          environment: "jsdom",
          include: ["app/**/*.test.tsx"],
        },
      },
    ],
  },
});
```

*(Note: Until `projects` is added to [`vitest.config.ts`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/vitest.config.ts), individual `.test.tsx` files can opt into `jsdom` immediately via `// @vitest-environment jsdom` on line 1.)*

---

## 7. Summary Decision Matrix

| Test Layer | Target Component / File | Mocking Strategy | Primary Assertions |
| :--- | :--- | :--- | :--- |
| **Route Actions** | `redeem.$code.tsx`, `courses.$slug.lessons.$lessonId.tsx`, planned admin refund route | `vi.mock("@knocklabs/node")` via `KnockConstructorMock` (`vi.fn(function () ...)`); `vi.mock("~/lib/session")` | DB mutation commits; `trigger` called with Ticket #4 workflow key, recipient, actor, `data`, and `idempotencyKey` (`refund-${refundId}-${refundStatus}`). |
| **Dispatch Resilience** | Notification wrapper (`app/lib/notifications.server.ts`) | `mockKnockServer` fault helpers + `vi.useFakeTimers()` (`AbortController` + `setTimeout`, not `AbortSignal.timeout`) | 1 retry (~300ms) on 5xx/network; 0 retries on 4xx; 2,500ms abort; 429 drops if `Retry-After > 1s` and retries once if `<= 1s`. |
| **HTTP Transport** | `@knocklabs/node` integration suite | MSW v2 (`setupServer` from `msw/node`, `http.post`) | `Authorization: Bearer ...`, `Idempotency-Key` header, `maxRetries: 0` behavior, `AbortSignal` cancellation. |
| **Route Loaders** | [`app/routes/layout.app.tsx`](file:///Users/ayush/Documents/Claude%20projects/cohort-005-project/app/routes/layout.app.tsx) | `vi.mock("@knocklabs/node/lib/tokenSigner")` (`signUserToken` async mock) | Authenticated user receives awaited JWT string; anonymous session gets `null` without calling `signUserToken`. |
| **Bell & Badge** | Production bell component (Ticket #6 `VariantAHeaderBell` contract) | `<MockKnockProvider>` with `initialMetadata` | Badge hidden on `0`; shows `1..9` and `9+` on `> 9`; toggle button calls `markAllAsSeen()`. |
| **Feed Popover** | Production popover component | `<MockKnockProvider>` with `initialItems` | `All (N)` / `Unread (M)` filter buttons; item click calls `markAsRead(item)` and navigates to `targetUrl`; `Mark all read` clears unread count. |
| **Real-Time Toasts** | Production realtime listener | `<MockKnockProvider>` `emitRealtimeNotification` + `sonner` mock (`toast.info`, `toast.custom`, `toast.dismiss`) | `items.received.realtime` invokes Sonner `toast.info(...)` with title, description, and `"View"` action. |
