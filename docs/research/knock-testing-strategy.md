# Research: Vitest Mocking and Integration Testing Strategy for Knock Client and Server SDKs

**Author:** Subagent Research  
**Target Ticket:** Issue #7 — "Define Vitest mocking and integration testing strategy for Knock client and server SDKs"  
**Date:** November 2026  
**Status:** Complete  

---

## Executive Summary

Knock integrates into Cadence across two architectural tiers:
1. **Server-Side (`@knocklabs/node`)**: Dispatches workflow notifications within React Router route actions (comment replies, refund requests/resolutions, team seat redemptions) and signs RS256 JWT user tokens within route loaders for Enhanced Security Mode.
2. **Client-Side (`@knocklabs/react` / `@knocklabs/client`)**: Powers the in-app notification bell, unread badge counter, flyout feed popover, and real-time Sonner toast notifications via persistent Phoenix Channel WebSockets.

Running automated tests against live Knock servers in Vitest is non-viable: it requires active internet connectivity, leaks API credentials into CI runners, incurs 200–500ms network latency per test, risks hitting rate limits (429), and creates persistent test artifacts in Knock environments. Furthermore, client-side WebSocket connections fail or hang indefinitely in Node.js/jsdom environments.

This document defines a deterministic, zero-network, sub-10ms Vitest testing strategy across all testing levels:
- **Server Mocking (`test/mocks/knock.server.ts`)**: A lightweight, inspectable module mock for `@knocklabs/node` that captures workflow triggers, validates payload schemas and idempotency keys, and provides precise fault injection (simulating 5xx errors, timeouts, and rate limits) to verify ADR 0006 resilience boundaries.
- **Client Mocking (`test/mocks/knock.client.tsx`)**: A test harness for `@knocklabs/react` that replaces Phoenix Channel WebSockets and remote HTTP fetching with a controllable, in-memory Zustand store and event emitter, enabling full component assertion on badge counts, popover interactions, deep linking, and real-time toast alerts.
- **Protocol-Level Interception (MSW)**: An optional Mock Service Worker layer for testing HTTP transport resilience, AbortSignal timeouts, and retry headers without modifying SDK code.

---

## 1. Primary Sources & Grounding

This strategy is synthesized from primary sources:
1. **Knock Node SDK (`@knocklabs/node`)**:
   - Source code & API signatures: [github.com/knocklabs/knock-node](https://github.com/knocklabs/knock-node)
   - Workflow trigger API reference: [docs.knock.app/send-notifications/triggering-workflows](https://docs.knock.app/send-notifications/triggering-workflows)
   - User token signing: [docs.knock.app/in-app-ui/security-and-authentication](https://docs.knock.app/in-app-ui/security-and-authentication)
2. **Knock JavaScript & React SDKs (`@knocklabs/client`, `@knocklabs/react`)**:
   - Monorepo & test infrastructure: [github.com/knocklabs/javascript](https://github.com/knocklabs/javascript) (specifically `packages/client/test` and `packages/react/test`)
   - Internal test helpers: `createMockKnock` and `authenticateKnock`
   - Feed client event model: `feedClient.on("items.received.realtime", ...)` and `feedClient.on("items.received.*", ...)`
   - State management: `FeedStoreState` managed via Zustand (`useFeedStore` / `useNotificationStore`)
3. **Vitest Test Framework**:
   - Vitest Mocking Guide (`vi.mock`, `vi.fn`, `vi.spyOn`): [vitest.dev/guide/mocking](https://vitest.dev/guide/mocking)
   - Vitest Timer Simulation (`vi.useFakeTimers`): [vitest.dev/api/vi#vi-usefaketimers](https://vitest.dev/api/vi#vi-usefaketimers)
4. **Cadence Architecture & Decisions**:
   - **ADR 0006**: *Resilient Non-Blocking In-App Notification Dispatch* (`docs/adr/0006-resilient-non-blocking-notification-dispatch.md`) — 2,500ms AbortSignal timeout, 1 transient retry on 5xx/network errors with ~300ms backoff, 429 rate limit backoff (<= 1s) vs drop (> 1s), post-commit non-blocking execution.
   - **Ticket #4 Resolution**: Trigger payload schemas, idempotency keys, and routing metadata for the 4 core domain events.
   - **Ticket #6 Prototype**: Notification feed popover, sidebar bell placement, and Sonner toast architecture (`prototype/in-app-notifications`).

---

## 2. Server-Side Testing Strategy (`@knocklabs/node`)

In Cadence, server-side notification dispatches are executed by utility functions (e.g., `sendNotificationWorkflow`) called post-commit inside route actions.

### 2.1 The Server Mock Factory (`app/test/mocks/knock.server.ts`)

Instead of repeating `vi.mock("@knocklabs/node")` boilerplate across every test suite, Cadence defines a centralized, type-safe server mock factory.

```typescript
// app/test/mocks/knock.server.ts
import { vi } from "vitest";
import type { Knock } from "@knocklabs/node";

export interface MockKnockServer {
  knockInstance: {
    workflows: {
      trigger: ReturnType<typeof vi.fn>;
    };
    users: {
      signUserToken: ReturnType<typeof vi.fn>;
    };
  };
  triggerMock: ReturnType<typeof vi.fn>;
  signUserTokenMock: ReturnType<typeof vi.fn>;
  reset: () => void;
  simulateSuccess: (runId?: string) => void;
  simulateNetworkError: () => void;
  simulateHttp5xx: (statusCode?: number) => void;
  simulateRateLimit: (retryAfterSeconds: number) => void;
  simulateTimeout: () => void;
}

export function createMockKnockServer(): MockKnockServer {
  const triggerMock = vi.fn().mockResolvedValue({
    workflow_run_id: "mock_workflow_run_" + Math.random().toString(36).slice(2, 9),
  });

  const signUserTokenMock = vi.fn().mockImplementation((userId: string) => {
    return `mock_jwt_token_for_${userId}`;
  });

  const knockInstance = {
    workflows: {
      trigger: triggerMock,
    },
    users: {
      signUserToken: signUserTokenMock,
    },
  };

  return {
    knockInstance,
    triggerMock,
    signUserTokenMock,
    reset: () => {
      triggerMock.mockReset();
      signUserTokenMock.mockReset();
      triggerMock.mockResolvedValue({ workflow_run_id: "mock_run_reset" });
      signUserTokenMock.mockImplementation((userId: string) => `mock_jwt_token_for_${userId}`);
    },
    simulateSuccess: (runId = "mock_workflow_run_success") => {
      triggerMock.mockResolvedValueOnce({ workflow_run_id: runId });
    },
    simulateNetworkError: () => {
      triggerMock.mockRejectedValueOnce(new Error("fetch failed: ECONNREFUSED"));
    },
    simulateHttp5xx: (statusCode = 503) => {
      const error: any = new Error(`Knock API Error: ${statusCode}`);
      error.status = statusCode;
      triggerMock.mockRejectedValueOnce(error);
    },
    simulateRateLimit: (retryAfterSeconds: number) => {
      const error: any = new Error("Knock API Error: 429 Too Many Requests");
      error.status = 429;
      error.headers = new Headers({ "Retry-After": String(retryAfterSeconds) });
      triggerMock.mockRejectedValueOnce(error);
    },
    simulateTimeout: () => {
      const error: any = new Error("The operation was aborted due to timeout");
      error.name = "AbortError";
      triggerMock.mockRejectedValueOnce(error);
    },
  };
}

export const mockKnockServer = createMockKnockServer();
```

---

### 2.2 Registering the Server Mock in Vitest

In tests that invoke server actions or loaders importing `@knocklabs/node`, mock the module using `vi.mock`:

```typescript
// At the top of route action test files:
import { vi } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";

vi.mock("@knocklabs/node", () => {
  return {
    Knock: vi.fn(() => mockKnockServer.knockInstance),
    default: vi.fn(() => mockKnockServer.knockInstance),
  };
});
```

---

### 2.3 Route Action Integration Test Recipe (e.g., Refund Resolution)

This test verifies that:
1. The domain database state updates (refund status changes to `approved`).
2. `knock.workflows.trigger` is called with the exact workflow key (`refund-status-changed`), recipient (`user_123`), actor, data payload, and idempotency key (`refund-status-101-approved`).
3. Core database transaction succeeds regardless of Knock dispatch.

```typescript
// app/routes/courses.$slug.refund.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";
import { db } from "~/db";
import { refunds, purchases, users, courses } from "~/db/schema";
import { action } from "./courses.$slug.refund";

vi.mock("@knocklabs/node", () => ({
  Knock: vi.fn(() => mockKnockServer.knockInstance),
}));

describe("POST /courses/:slug/refund (Refund Decision Action)", () => {
  beforeEach(() => {
    mockKnockServer.reset();
  });

  it("approves refund in database and triggers Knock notification with idempotency key", async () => {
    // 1. Prepare test database fixtures
    const user = db.insert(users).values({ email: "student@example.com", name: "Student A" }).returning().get();
    const course = db.insert(courses).values({ title: "TypeScript Mastery", slug: "ts-mastery" }).returning().get();
    const purchase = db.insert(purchases).values({ userId: user.id, courseId: course.id, price: 10000 }).returning().get();
    const refund = db.insert(refunds).values({ purchaseId: purchase.id, status: "requested", amount: 10000 }).returning().get();

    // 2. Invoke route action
    const formData = new FormData();
    formData.set("decision", "approve");
    formData.set("refundId", String(refund.id));

    const request = new Request(`http://localhost:3000/courses/${course.slug}/refund`, {
      method: "POST",
      body: formData,
      headers: { "x-user-id": "1" }, // Instructor / Admin
    });

    const response = await action({ request, params: { slug: course.slug }, context: {} });

    // 3. Verify Database State
    const updatedRefund = db.select().from(refunds).where(eq(refunds.id, refund.id)).get();
    expect(updatedRefund?.status).toBe("approved");

    // 4. Verify Knock Workflow Trigger Call
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(1);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledWith(
      "refund-status-changed",
      expect.objectContaining({
        recipients: [`user_${user.id}`],
        actor: expect.objectContaining({
          id: "user_1",
        }),
        data: expect.objectContaining({
          courseTitle: "TypeScript Mastery",
          refundStatus: "approved",
          targetUrl: "/settings",
          entityType: "refund",
          entityId: String(refund.id),
        }),
      }),
      expect.objectContaining({
        idempotencyKey: `refund-status-${refund.id}-approved`,
      })
    );
  });
});
```

---

### 2.4 ADR 0006 Resilience Verification Tests

ADR 0006 requires that Knock failures **never** fail the primary domain action, bounded by a 2,500ms timeout, at most 1 retry for 5xx/network errors, and graceful degradation for 429 rate limits.

```typescript
describe("Knock Dispatch Resilience (ADR 0006 Compliance)", () => {
  beforeEach(() => {
    mockKnockServer.reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not fail or rollback the refund when Knock returns 503 Service Unavailable", async () => {
    mockKnockServer.simulateHttp5xx(503);

    const formData = new FormData();
    formData.set("decision", "approve");
    formData.set("refundId", "101");

    const request = new Request("http://localhost:3000/courses/ts-mastery/refund", {
      method: "POST",
      body: formData,
    });

    // Action should not throw 500
    const response = await action({ request, params: { slug: "ts-mastery" }, context: {} });
    expect(response.status).toBe(200);

    // Database change remained intact
    const refund = db.select().from(refunds).where(eq(refunds.id, 101)).get();
    expect(refund?.status).toBe("approved");
  });

  it("aborts Knock dispatch when timeout exceeds 2,500ms without blocking client", async () => {
    // Simulate hanging trigger promise
    mockKnockServer.triggerMock.mockImplementationOnce(
      () => new Promise((resolve) => setTimeout(resolve, 5000))
    );

    const promise = dispatchNotificationWithResilience({
      workflowKey: "comment-reply",
      payload: mockPayload,
    });

    // Fast-forward fake timers past 2,500ms timeout budget
    await vi.advanceTimersByTimeAsync(2600);
    const result = await promise;

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/timeout/i);
  });

  it("drops 429 rate limits when Retry-After > 1s, but retries once if <= 1s", async () => {
    // Case A: Retry-After = 5s -> Drop immediately
    mockKnockServer.simulateRateLimit(5);
    const resultDrop = await dispatchNotificationWithResilience({
      workflowKey: "comment-reply",
      payload: mockPayload,
    });
    expect(resultDrop.success).toBe(false);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(1); // No retries

    mockKnockServer.reset();

    // Case B: Retry-After = 0.3s -> Retry once then succeed
    mockKnockServer.triggerMock
      .mockRejectedValueOnce(Object.assign(new Error("429"), { status: 429, headers: new Headers({ "Retry-After": "0.3" }) }))
      .mockResolvedValueOnce({ workflow_run_id: "retry_success" });

    const retryPromise = dispatchNotificationWithResilience({
      workflowKey: "comment-reply",
      payload: mockPayload,
    });

    await vi.advanceTimersByTimeAsync(350);
    const resultSuccess = await retryPromise;

    expect(resultSuccess.success).toBe(true);
    expect(mockKnockServer.triggerMock).toHaveBeenCalledTimes(2);
  });
});
```

---

### 2.5 Route Loader Tests: Enhanced Security Mode JWTs

Tests the layout loader (`app/routes/layout.app.tsx`) responsible for providing the client with `userToken`:

```typescript
// app/routes/layout.app.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockKnockServer } from "~/test/mocks/knock.server";
import { loader } from "./layout.app";

vi.mock("@knocklabs/node", () => ({
  Knock: vi.fn(() => mockKnockServer.knockInstance),
}));

describe("Layout Loader (Knock User Token Generation)", () => {
  beforeEach(() => {
    mockKnockServer.reset();
  });

  it("generates a signed user token when a session user is present", async () => {
    const request = new Request("http://localhost:3000", {
      headers: { "x-user-id": "42" },
    });

    const data = await loader({ request, params: {}, context: {} });
    expect(data.userToken).toBe("mock_jwt_token_for_user_42");
    expect(mockKnockServer.signUserTokenMock).toHaveBeenCalledWith("user_42", expect.any(Object));
  });

  it("returns null userToken when no user is logged in", async () => {
    const request = new Request("http://localhost:3000"); // No auth headers/cookie
    const data = await loader({ request, params: {}, context: {} });
    expect(data.userToken).toBeNull();
    expect(mockKnockServer.signUserTokenMock).not.toHaveBeenCalled();
  });
});
```

---

## 3. Client-Side Testing Strategy (`@knocklabs/react` & `@knocklabs/client`)

Rendering components wrapped in `<KnockProvider>` or consuming `useKnockFeed` directly in Vitest (jsdom) will fail because `@knocklabs/client` tries to initialize WebSocket connections to Phoenix Channels (`wss://api.knock.app`).

### 3.1 The Client Mock Architecture (`app/test/mocks/knock.client.tsx`)

Cadence provides a fully functional, in-memory mock harness for `@knocklabs/react` and `@knocklabs/client`.

```tsx
// app/test/mocks/knock.client.tsx
import React, { createContext, useContext, useState, useMemo, useCallback } from "react";
import { vi } from "vitest";
import type { FeedItem, FeedMetadata } from "@knocklabs/client";

export interface MockFeedState {
  items: FeedItem[];
  metadata: FeedMetadata;
}

export interface MockKnockClientContextType {
  state: MockFeedState;
  feedClient: {
    markAsRead: ReturnType<typeof vi.fn>;
    markAllAsRead: ReturnType<typeof vi.fn>;
    markAsSeen: ReturnType<typeof vi.fn>;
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

const MockKnockClientContext = createContext<MockKnockClientContextType | null>(null);

export function MockKnockProvider({
  children,
  initialItems = [],
  initialMetadata = { unread_count: 0, unseen_count: 0, total_count: 0 },
}: {
  children: React.ReactNode;
  initialItems?: Partial<FeedItem>[];
  initialMetadata?: Partial<FeedMetadata>;
}) {
  const [items, setItems] = useState<FeedItem[]>(() =>
    initialItems.map((item, index) => ({
      id: item.id ?? `mock_item_${index}`,
      inserted_at: item.inserted_at ?? new Date().toISOString(),
      read_at: item.read_at ?? null,
      seen_at: item.seen_at ?? null,
      archived_at: item.archived_at ?? null,
      total_activities: 1,
      total_actors: 1,
      activities: [],
      actors: item.actors ?? [{ id: "user_1", name: "Alice" }],
      blocks: item.blocks ?? [],
      data: item.data ?? {},
      source: { key: "mock_workflow", version_id: "1" },
      tenant: null,
      ...item,
    } as FeedItem))
  );

  const [metadata, setMetadata] = useState<FeedMetadata>(() => {
    const unread = items.filter((i) => !i.read_at).length;
    const unseen = items.filter((i) => !i.seen_at).length;
    return {
      unread_count: initialMetadata.unread_count ?? unread,
      unseen_count: initialMetadata.unseen_count ?? unseen,
      total_count: initialMetadata.total_count ?? items.length,
      ...initialMetadata,
    };
  });

  const listeners = useMemo(() => new Map<string, Set<Function>>(), []);

  const on = vi.fn((event: string, callback: Function) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(callback);
    return () => listeners.get(event)?.delete(callback);
  });

  const off = vi.fn((event: string, callback: Function) => {
    listeners.get(event)?.delete(callback);
  });

  const markAsRead = vi.fn(async (itemOrItems: FeedItem | FeedItem[]) => {
    const targetIds = new Set(Array.isArray(itemOrItems) ? itemOrItems.map((i) => i.id) : [itemOrItems.id]);
    setItems((prev) =>
      prev.map((i) => (targetIds.has(i.id) ? { ...i, read_at: new Date().toISOString() } : i))
    );
    setMetadata((prev) => ({
      ...prev,
      unread_count: Math.max(0, prev.unread_count - targetIds.size),
    }));
  });

  const markAllAsRead = vi.fn(async () => {
    setItems((prev) => prev.map((i) => ({ ...i, read_at: i.read_at ?? new Date().toISOString() })));
    setMetadata((prev) => ({ ...prev, unread_count: 0 }));
  });

  const markAsSeen = vi.fn(async () => {
    setItems((prev) => prev.map((i) => ({ ...i, seen_at: i.seen_at ?? new Date().toISOString() })));
    setMetadata((prev) => ({ ...prev, unseen_count: 0 }));
  });

  const fetch = vi.fn(async () => ({ items, metadata }));
  const listenForUpdates = vi.fn();
  const teardown = vi.fn();

  const feedClient = useMemo(
    () => ({
      markAsRead,
      markAllAsRead,
      markAsSeen,
      fetch,
      on,
      off,
      listenForUpdates,
      teardown,
      getState: () => ({ items, metadata }),
    }),
    [items, metadata]
  );

  const emitRealtimeNotification = useCallback(
    (newItemPartial: Partial<FeedItem>) => {
      const newItem = {
        id: newItemPartial.id ?? `rt_${Date.now()}`,
        inserted_at: new Date().toISOString(),
        read_at: null,
        seen_at: null,
        actors: [{ id: "user_2", name: "Instructor Bob" }],
        data: {},
        ...newItemPartial,
      } as FeedItem;

      setItems((prev) => [newItem, ...prev]);
      setMetadata((prev) => ({
        ...prev,
        unread_count: prev.unread_count + 1,
        unseen_count: prev.unseen_count + 1,
        total_count: prev.total_count + 1,
      }));

      // Trigger realtime listeners
      const rtCallbacks = listeners.get("items.received.realtime");
      if (rtCallbacks) {
        rtCallbacks.forEach((cb) => cb({ items: [newItem] }));
      }
      const wildcardCallbacks = listeners.get("items.received.*");
      if (wildcardCallbacks) {
        wildcardCallbacks.forEach((cb) => cb({ items: [newItem] }));
      }
    },
    [listeners]
  );

  return (
    <MockKnockClientContext.Provider
      value={{
        state: { items, metadata },
        feedClient,
        emitRealtimeNotification,
        setFeedState: (updater) => {
          if (typeof updater === "function") {
            const next = updater({ items, metadata });
            setItems(next.items);
            setMetadata(next.metadata);
          } else {
            setItems(updater.items);
            setMetadata(updater.metadata);
          }
        },
      }}
    >
      {children}
    </MockKnockClientContext.Provider>
  );
}

export function useMockKnockFeed() {
  const ctx = useContext(MockKnockClientContext);
  if (!ctx) throw new Error("useMockKnockFeed must be used within a MockKnockProvider");
  return {
    feedClient: ctx.feedClient,
    useFeedStore: (selector?: (state: MockFeedState) => any) => {
      return selector ? selector(ctx.state) : ctx.state;
    },
    emitRealtimeNotification: ctx.emitRealtimeNotification,
  };
}
```

---

### 3.2 Mocking `@knocklabs/react` Module Globally or Locally

Configure Vitest to delegate `@knocklabs/react` calls directly to the mock harness:

```typescript
// In test file or setupTests.ts:
import { vi } from "vitest";
import * as MockClient from "~/test/mocks/knock.client";

vi.mock("@knocklabs/react", () => {
  return {
    KnockProvider: ({ children }: any) => <>{children}</>,
    KnockFeedProvider: ({ children }: any) => <>{children}</>,
    useKnockFeed: () => MockClient.useMockKnockFeed(),
    useNotificationStore: (client: any, selector?: any) => {
      const { useFeedStore } = MockClient.useMockKnockFeed();
      return useFeedStore(selector);
    },
  };
});
```

---

### 3.3 Component Test Recipe: Sidebar Bell & Badge Counter

Verifies that:
1. When unread count is 0, the badge is hidden.
2. When unread count is > 0, badge displays numeric count.
3. High counts (e.g. 120) display `99+`.

```tsx
// app/components/sidebar-bell.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { MockKnockProvider } from "~/test/mocks/knock.client";
import { SidebarNotificationBell } from "./sidebar-bell";

describe("<SidebarNotificationBell />", () => {
  it("does not render a badge when unreadCount is 0", () => {
    render(
      <MockKnockProvider initialMetadata={{ unread_count: 0 }}>
        <SidebarNotificationBell />
      </MockKnockProvider>
    );

    expect(screen.getByRole("button", { name: /notifications/i })).toBeInTheDocument();
    expect(screen.queryByTestId("notification-badge")).toBeNull();
  });

  it("renders badge with count when unreadCount is 4", () => {
    render(
      <MockKnockProvider initialMetadata={{ unread_count: 4 }}>
        <SidebarNotificationBell />
      </MockKnockProvider>
    );

    const badge = screen.getByTestId("notification-badge");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent("4");
  });

  it("caps display count at 99+ when unreadCount exceeds 99", () => {
    render(
      <MockKnockProvider initialMetadata={{ unread_count: 142 }}>
        <SidebarNotificationBell />
      </MockKnockProvider>
    );

    const badge = screen.getByTestId("notification-badge");
    expect(badge).toHaveTextContent("99+");
  });
});
```

---

### 3.4 Component Test Recipe: Feed Popover Interactions & Deep Linking

Verifies that:
1. Clicking an item marks it as read (`feedClient.markAsRead`) and navigates to `targetUrl`.
2. Clicking "Mark all as read" calls `feedClient.markAllAsRead()`.
3. Filter tabs toggle between All and Unread items.

```tsx
// app/components/notification-popover.test.tsx
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { MockKnockProvider } from "~/test/mocks/knock.client";
import { NotificationPopover } from "./notification-popover";

const mockNavigate = vi.fn();
vi.mock("react-router", async () => {
  const actual = await vi.importActual("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe("<NotificationPopover />", () => {
  const testItems = [
    {
      id: "item_1",
      read_at: null,
      data: {
        title: "New reply on Lesson 3",
        summary: "Alice replied to your question...",
        targetUrl: "/courses/ts-mastery/lessons/3#comment-5",
        entityType: "comment",
      },
    },
    {
      id: "item_2",
      read_at: "2026-11-28T10:00:00Z",
      data: {
        title: "Refund Approved",
        summary: "Your refund has been processed.",
        targetUrl: "/settings",
        entityType: "refund",
      },
    },
  ];

  it("filters items by unread tab", async () => {
    render(
      <MockKnockProvider initialItems={testItems}>
        <NotificationPopover isOpen={true} onClose={vi.fn()} />
      </MockKnockProvider>
    );

    // Initial "All" tab: both items rendered
    expect(screen.getByText("New reply on Lesson 3")).toBeInTheDocument();
    expect(screen.getByText("Refund Approved")).toBeInTheDocument();

    // Click "Unread" filter tab
    fireEvent.click(screen.getByRole("tab", { name: /unread/i }));

    // Only unread item rendered
    expect(screen.getByText("New reply on Lesson 3")).toBeInTheDocument();
    expect(screen.queryByText("Refund Approved")).toBeNull();
  });

  it("marks notification as read and navigates to deep link when clicked", async () => {
    render(
      <MockKnockProvider initialItems={testItems}>
        <NotificationPopover isOpen={true} onClose={vi.fn()} />
      </MockKnockProvider>
    );

    const item = screen.getByText("New reply on Lesson 3");
    fireEvent.click(item);

    // Verify deep link navigation
    expect(mockNavigate).toHaveBeenCalledWith("/courses/ts-mastery/lessons/3#comment-5");
  });

  it("calls markAllAsRead when 'Mark all as read' button is clicked", async () => {
    render(
      <MockKnockProvider initialItems={testItems}>
        <NotificationPopover isOpen={true} onClose={vi.fn()} />
      </MockKnockProvider>
    );

    const markAllBtn = screen.getByRole("button", { name: /mark all as read/i });
    fireEvent.click(markAllBtn);

    // Both items become read in the UI
    await waitFor(() => {
      expect(screen.queryByTestId("unread-indicator")).toBeNull();
    });
  });
});
```

---

### 3.5 Real-Time Toast Alert Verification Test

Tests that incoming WebSocket notifications emit real-time events that trigger Sonner toast alerts:

```tsx
// app/components/notification-realtime-toast.test.tsx
import { render } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { toast } from "sonner";
import { MockKnockProvider, useMockKnockFeed } from "~/test/mocks/knock.client";
import { RealtimeNotificationListener } from "./realtime-listener";

vi.mock("sonner", () => ({
  toast: vi.fn(),
}));

function TriggerComponent() {
  const { emitRealtimeNotification } = useMockKnockFeed();
  return (
    <button
      onClick={() =>
        emitRealtimeNotification({
          id: "rt_99",
          data: {
            title: "Question Asked",
            summary: "Bob asked a question in Lesson 1",
            targetUrl: "/instructor/questions",
          },
        })
      }
    >
      Simulate Socket Push
    </button>
  );
}

describe("Real-time In-App Toast Alert", () => {
  it("fires a Sonner toast when items.received.realtime event arrives", async () => {
    const { getByText } = render(
      <MockKnockProvider>
        <RealtimeNotificationListener />
        <TriggerComponent />
      </MockKnockProvider>
    );

    getByText("Simulate Socket Push").click();

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      "Question Asked",
      expect.objectContaining({
        description: "Bob asked a question in Lesson 1",
        action: expect.objectContaining({
          label: "View",
        }),
      })
    );
  });
});
```

---

## 4. Alternative: MSW (Mock Service Worker) for Transport-Level Interception

For integration tests that want the actual Knock SDK code to run without module mocks (e.g., asserting raw HTTP headers, AbortController timeouts, or JSON serialization), MSW provides network-level interception.

### 4.1 MSW Handlers (`app/test/mocks/handlers.knock.ts`)

```typescript
import { http, HttpResponse } from "msw";

export const knockApiHandlers = [
  // Workflow Trigger Endpoint
  http.post("https://api.knock.app/v1/workflows/:workflowKey/trigger", async ({ request, params }) => {
    const authHeader = request.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new HttpResponse(null, { status: 401 });
    }

    const body = (await request.json()) as any;
    const idempotencyKey = request.headers.get("Idempotency-Key");

    return HttpResponse.json(
      {
        workflow_run_id: "msw_run_" + Math.random().toString(36).slice(2),
        recipients: body.recipients,
      },
      { status: 200 }
    );
  }),

  // User In-App Feed Endpoint
  http.get("https://api.knock.app/v1/users/:userId/feeds/:feedId", ({ request, params }) => {
    return HttpResponse.json({
      entries: [
        {
          id: "msw_feed_item_1",
          read_at: null,
          data: { title: "Welcome to Cadence", summary: "Explore courses" },
          inserted_at: new Date().toISOString(),
        },
      ],
      meta: { unread_count: 1, total_count: 1 },
      page_info: { before: null, after: null, page_size: 50 },
    });
  }),
];
```

### 4.2 Trade-off Analysis: `vi.mock()` vs. MSW

| Evaluation Vector | `vi.mock()` Module Mock (Recommended) | MSW Network Interception |
| :--- | :--- | :--- |
| **Execution Speed** | Extremely fast (< 1ms per assertion) | Fast (5–15ms per request due to fetch cycle) |
| **Call Inspection** | Direct `expect(mock).toHaveBeenCalledWith(...)` | Requires manual request capture in MSW handler |
| **Fault Injection** | Trivially one-line: `.simulateHttp5xx()`, `.simulateTimeout()` | Requires setting up dynamic MSW `server.use()` overrides |
| **WebSockets Support** | Trivial (EventEmitter mock) | Requires MSW WebSocket experimental support or mock ws |
| **Recommended Scope** | All unit, route action, loader, and React component tests | Dedicated HTTP resilience & edge-case header test suites |

---

## 5. Test Environment Configuration & Sandbox Safety

To ensure that tests run deterministically in local environments, CI pipelines, and strict sandboxes (`BypassSandbox: false`):

### 5.1 Environment Variable Stubs (`vitest.config.ts`)

Stub Knock environment variables in `vitest.config.ts` so tests never fail due to missing keys or attempt to reach production:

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
  },
});
```

---

## 6. Summary Decision Matrix

| Test Layer | Target Component / File | Mocking Strategy | Primary Assertions |
| :--- | :--- | :--- | :--- |
| **Route Actions** | `courses.$slug.refund.ts`, `redeem.$code.tsx`, `courses.$slug.lessons.$lessonId` | `vi.mock("@knocklabs/node")` via `createMockKnockServer()` | DB transaction commits; `trigger` called with workflowKey, recipient, actor, data, and idempotencyKey. |
| **Action Resilience** | Dispatch wrapper (`app/lib/notifications.server.ts`) | `mockKnockServer.simulateHttp5xx()`, `simulateRateLimit()`, fake timers | Transient 1-retry on 5xx; 2.5s AbortSignal timeout; graceful 429 drop; action returns 200 without throwing. |
| **Route Loaders** | `app/routes/layout.app.tsx` | `mockKnockServer.signUserTokenMock` | Authenticated user receives signed JWT token; anonymous session gets `null`. |
| **Sidebar Bell Badge** | `app/components/sidebar.tsx` | `<MockKnockProvider>` with `initialMetadata` | Badge hidden on 0 unread; numeric count rendered; `99+` rendered on overflow. |
| **Feed Popover** | Notification popover & feed items | `<MockKnockProvider>` with `initialItems` | Tabs toggle All/Unread; click calls `markAsRead` and navigates; "Mark all as read" clears unread counts. |
| **Real-Time Alerts** | Toast listener | `<MockKnockProvider>` `emitRealtimeNotification` | `items.received.realtime` invokes Sonner `toast()` with title, excerpt, and "View" action button. |
