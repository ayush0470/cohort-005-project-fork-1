# Research: Knock SDK Architecture, Authentication, and In-App Feed Integration for React Router 7

**Author:** Subagent Research  
**Target Ticket:** Issue #2 — "Research Knock SDK architecture, auth, and in-app feed integration for React Router"  
**Date:** November 2026  
**Status:** Complete  

---

## Executive Summary

Knock is a notifications infrastructure platform that decouples notification logic, cross-channel routing, batching, template management, and user preferences from application backends. For a React Router 7 application like Cadence Course Platform, Knock provides:

1. **Server-side SDK (`@knocklabs/node`)**: Enables asynchronous workflow triggering, recipient identification (both predefined and inline), arbitrary JSON payload passing, and built-in 24-hour idempotency protection to prevent duplicate message dispatch.
2. **Enhanced Security Mode (JWT User Tokens)**: Protects user notification feeds from unauthorized access. The server cryptographically signs a JWT using an RS256 private key (`KNOCK_SIGNING_KEY`), which the client uses to authenticate against Knock's public API without exposing server secrets.
3. **Client-side SDKs (`@knocklabs/react` and `@knocklabs/client`)**: Integrates real-time in-app notification feeds, unseen/unread badge counters, floating popovers, and toast notifications powered by persistent WebSocket connections (Phoenix Channels) with optimistic state updates via an internal Zustand store.

This document details the architectural mechanisms, code patterns, security requirements, and an actionable implementation blueprint tailored to Cadence.

---

## 1. Server-Side Knock SDK Architecture (`@knocklabs/node`)

The Node SDK (`@knocklabs/node`) acts as the server-to-Knock communication layer. In React Router 7, it is executed strictly on the server within route loaders, actions, or background service tasks.

### 1.1 SDK Initialization

```typescript
import { Knock } from "@knocklabs/node";

const knock = new Knock({
  apiKey: process.env.KNOCK_API_KEY, // Secret API key from Knock dashboard (sk_test_... or sk_live_...)
});
```

*Source: [Knock Node SDK Documentation](https://docs.knock.app/send-notifications/triggering-workflows)*

---

### 1.2 Workflow Triggering (`knock.workflows.trigger`)

Workflows in Knock are configured in the Knock Dashboard and identified by a unique `workflowKey` string (e.g., `course-purchase`, `refund-requested`, `new-comment`).

#### Method Signature
```typescript
await knock.workflows.trigger(
  workflowKey: string,
  payload: {
    recipients: Recipient[];
    actor?: Actor;
    data?: Record<string, any>;
    cancellation_key?: string;
    tenant?: string;
  },
  options?: {
    idempotencyKey?: string;
  }
): Promise<{ workflow_run_id: string }>;
```

#### Trigger Response
The API call responds with a JSON payload containing:
* `workflow_run_id`: A UUID v4 identifying the queued workflow run. The trigger endpoint is asynchronous—Knock enqueues the run and processes downstream steps (in-app messages, emails, batches, delays) in background queues.

*Source: [Knock API Trigger Reference](https://docs.knock.app/reference#trigger-workflow)*

---

### 1.3 Recipient Identification

Knock supports flexible recipient targeting. In the `recipients` array, elements can take three forms:

1. **User Identifier String (Referenced Recipient):**
   ```typescript
   recipients: ["user_123", "user_456"]
   ```
   If a user with this ID does not exist in Knock, Knock lazily creates a user record with this identifier upon triggering.

2. **Object Reference (Non-User Recipient):**
   ```typescript
   recipients: [
     { id: "cohort-005", collection: "courses" }
   ]
   ```
   Knock "Objects" represent non-user entities (e.g., courses, teams, projects). Workflows can be sent to objects, and Knock fans out the notification to any users subscribed to that object.

3. **Inline Identification (Upsert with Properties):**
   ```typescript
   recipients: [
     {
       id: "user_123",
       name: "Jane Doe",
       email: "jane@example.com",
       avatar: "https://example.com/avatar.jpg",
       properties: {
         role: "student",
         tier: "tier_1",
       },
     },
   ]
   ```
   Inline identification upserts recipient details simultaneously with triggering the workflow. This eliminates race conditions where a separate `knock.users.identify()` call might not have completed before the workflow evaluates channel templates.

*Source: [Knock Identifying Recipients Guide](https://docs.knock.app/send-notifications/identifying-recipients)*

---

### 1.4 Actor Attribution

The `actor` represents the entity that initiated the action causing the notification:

```typescript
actor: {
  id: "instructor_99",
  name: "Matt Pocock",
  avatar: "https://example.com/matt.jpg",
}
// Or simply a string user ID: actor: "instructor_99"
```

In in-app feed templates, the actor's name and avatar can be rendered dynamically (e.g., `"{{ actor.name }} replied to your question"`). In batch steps, multiple actors can be grouped (e.g., `"Alice and 3 others liked your comment"`).

---

### 1.5 Data Payloads and Template Integration

The `data` property accepts any arbitrary JSON-serializable object:

```typescript
data: {
  courseTitle: "TypeScript Pro Essentials",
  courseSlug: "typescript-pro-essentials",
  lessonTitle: "Advanced Generics",
  commentText: "Great question! Let me clarify...",
  priceFormatted: "$99.00",
}
```

* **Liquid Templating**: Inside the Knock workflow builder, templates access these properties via `{{ data.courseTitle }}` or conditional tags `{% if data.priceFormatted %}...{% endif %}`.
* **Type Safety Pattern**: In TypeScript codebases, workflow payloads should be defined with Zod or TypeScript interfaces to ensure strict typing across callers.

---

### 1.6 Idempotency and Deduplication

Network timeouts, client retries, or server crashes can lead to duplicate workflow executions. Knock provides native idempotency support:

* **Header / Option**: Pass `idempotencyKey` in the options argument:
  ```typescript
  await knock.workflows.trigger(
    "course-purchase",
    { recipients: ["student_1"], data: { orderId: "ord_123" } },
    { idempotencyKey: `purchase-ord_123` }
  );
  ```
* **Cache Lifetime**: Knock caches successful `2xx` responses for **24 hours**.
* **Behavior**: If a request arrives with an identical key within 24 hours:
  * If the payload matches, Knock returns the original cached response with `workflow_run_id` without executing new workflow steps or sending duplicate messages.
  * If the payload parameters differ from the cached request, Knock rejects the request with an idempotency mismatch error to prevent accidental collisions.

*Source: [Knock Idempotency Documentation](https://docs.knock.app/send-notifications/idempotency)*

---

### 1.7 Cancellation Keys

For workflows with delays, batch windows, or scheduled reminders, Knock allows cancellation:

```typescript
// When triggering:
await knock.workflows.trigger("abandoned-checkout-reminder", {
  recipients: ["user_1"],
  cancellation_key: `cart_${cartId}`,
  data: { cartId },
});

// If the user completes purchase before the reminder fires:
await knock.workflows.cancel("abandoned-checkout-reminder", `cart_${cartId}`, {
  recipients: ["user_1"],
});
```

*Source: [Knock Canceling Workflows](https://docs.knock.app/send-notifications/canceling-workflows)*

---

## 2. Knock Authentication & Security

Client-side notification feeds connect directly to Knock's infrastructure to fetch feed items and maintain WebSocket connections. Securing these requests is critical.

### 2.1 The Security Vulnerability Without User Tokens

If a client only uses a public API key (`pk_test_...`) and a user ID (`userId: "123"`), a malicious user could inspect browser network traffic and change the `userId` in local state to `"456"`, immediately exposing another user's private notification feed.

### 2.2 Enhanced Security Mode (Signed User Tokens)

Knock solves this with **Enhanced Security Mode**:
1. When enabled in the Knock Dashboard under **Settings > Authentication & Security**, all client requests using public API keys **must** include an `X-Knock-User-Token` header.
2. The user token is an **RS256-signed JSON Web Token (JWT)**.
3. The private signing key (`KNOCK_SIGNING_KEY`) is kept strictly on the backend. Knock holds the corresponding public key and verifies every WebSocket connection and REST request.

*Source: [Knock Security & Authentication](https://docs.knock.app/in-app-ui/security-and-authentication)*

---

### 2.3 Generating Signed User Tokens (`signUserToken`)

`@knocklabs/node` provides the `signUserToken` utility:

```typescript
import { signUserToken } from "@knocklabs/node/lib/tokenSigner";

export async function generateKnockUserToken(userId: string | number): Promise<string> {
  const token = await signUserToken(String(userId), {
    signingKey: process.env.KNOCK_SIGNING_KEY, // Defaults to process.env.KNOCK_SIGNING_KEY
    expiresInSeconds: 3600, // Token lifetime (default: 3600s / 1 hour)
  });
  return token;
}
```

#### JWT Claims Generated
* `sub`: Subject identifier (the `userId`). Must match the `userId` passed to the client SDK.
* `iat`: Issued-at epoch timestamp.
* `exp`: Expiration epoch timestamp.
* `grants` (Optional): Scope restrictions (e.g., restricting access to specific tenants or channels).

---

### 2.4 Server Loader Integration in React Router 7

In React Router 7, the root layout loader (`app/routes/layout.app.tsx`) authenticates the user session from the cookie and mints the token:

```typescript
// app/routes/layout.app.tsx
import { getCurrentUserId } from "~/lib/session";
import { generateKnockUserToken } from "~/lib/knock.server";

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);
  const currentUser = currentUserId ? getUserById(currentUserId) : null;

  let knockToken: string | null = null;
  if (currentUser && process.env.KNOCK_SIGNING_KEY) {
    knockToken = await generateKnockUserToken(currentUser.id);
  }

  return {
    currentUser,
    knockConfig: {
      apiKey: process.env.KNOCK_PUBLIC_API_KEY ?? "",
      feedChannelId: process.env.KNOCK_FEED_CHANNEL_ID ?? "",
      userToken: knockToken,
    },
    // ... existing loader data
  };
}
```

> **Security Rule**: The private key (`KNOCK_SIGNING_KEY`) and secret API key (`KNOCK_API_KEY`) must never be leaked to the client or bundled into client code. Only `KNOCK_PUBLIC_API_KEY`, `KNOCK_FEED_CHANNEL_ID`, and the signed `userToken` are exposed.

---

## 3. Client-Side Integration in React Router 7 (`@knocklabs/react`)

The client architecture combines `@knocklabs/react` and `@knocklabs/client`.

### 3.1 Package Hierarchy

```
┌─────────────────────────────────────────────────────────────┐
│                      @knocklabs/react                       │
│  - KnockProvider (Root Client Context & Auth)              │
│  - KnockFeedProvider (Feed Context & Scope)                │
│  - NotificationIconButton (Badge & Trigger)                │
│  - NotificationFeedPopover (Pre-built UI Panel)            │
│  - useKnockFeed, useFeedStore (Headless Custom Hooks)       │
└──────────────────────────────┬──────────────────────────────┘
                               │ relies on
┌──────────────────────────────▼──────────────────────────────┐
│                      @knocklabs/client                      │
│  - Knock (Core JS Client)                                   │
│  - FeedClient (Feed state, REST pagination, markAsRead)     │
│  - RealtimeSocket (WebSocket over Phoenix Channels)         │
│  - Zustand Store (Reactive item & count cache)              │
└─────────────────────────────────────────────────────────────┘
```

---

### 3.2 Provider Setup & SSR Hydration Guard

In full-stack frameworks like React Router 7, components are evaluated both on the server (SSR) and in the browser (client hydration). Because WebSocket connections and browser event loops only exist in the browser, `KnockProvider` must be configured with the `enabled` prop to avoid premature or broken initializations during SSR.

```tsx
import { useState, useRef } from "react";
import {
  KnockProvider,
  KnockFeedProvider,
  NotificationIconButton,
  NotificationFeedPopover,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css"; // Knock's default stylesheet

export function NotificationWidget({
  apiKey,
  feedChannelId,
  userId,
  userToken,
}: {
  apiKey: string;
  feedChannelId: string;
  userId: string | null;
  userToken: string | null;
}) {
  const [isVisible, setIsVisible] = useState(false);
  const notifButtonRef = useRef<HTMLButtonElement | null>(null);

  // If unauthenticated or keys missing, do not mount active socket
  const isEnabled = Boolean(apiKey && feedChannelId && userId && userToken);

  return (
    <KnockProvider
      apiKey={apiKey}
      userId={userId ?? ""}
      userToken={userToken ?? undefined}
      enabled={isEnabled}
    >
      <KnockFeedProvider feedId={feedChannelId}>
        <div className="relative inline-block">
          <NotificationIconButton
            ref={notifButtonRef}
            onClick={() => setIsVisible((prev) => !prev)}
            badgeCountType="unread" // "unseen" | "unread" | "all"
          />
          <NotificationFeedPopover
            buttonRef={notifButtonRef}
            isVisible={isVisible}
            onClose={() => setIsVisible(false)}
          />
        </div>
      </KnockFeedProvider>
    </KnockProvider>
  );
}
```

*Source: [Knock React Feed Setup](https://docs.knock.app/in-app-ui/react/feed)*

---

### 3.3 Notification Badges: `unseen` vs `unread` Counts

Knock manages distinct engagement counters:

| Metric | Status Definition | Recommended Badge UX |
| :--- | :--- | :--- |
| **`unseen_count`** | Items generated and delivered to the channel, but never rendered in the user's active viewport/popover. | Default in Knock. Disappears as soon as user opens the popover/feed, even if individual notifications are not clicked. Prevents persistent badge fatigue. |
| **`unread_count`** | Items where `read_at` is `null`. The user has not clicked the item or clicked "Mark all as read". | Used when every notification demands explicit user acknowledgment or action. |

The `NotificationIconButton` prop `badgeCountType` accepts:
* `"unseen"` (default)
* `"unread"`
* `"all"`

*Source: [Knock Feed Statuses and Counts](https://docs.knock.app/in-app-ui/feed/overview)*

---

### 3.4 Custom / Headless Integration (`useKnockFeed` & `useFeedStore`)

When pre-built UI components do not match an application's design system (such as Tailwind CSS and Shadcn UI used in Cadence), headless hooks provide complete UI customization:

```tsx
import { useKnockFeed } from "@knocklabs/react";

export function CustomNotificationList() {
  const { feedClient, useFeedStore } = useKnockFeed();

  // Reactive state subscribed from Knock's internal Zustand store
  const items = useFeedStore((state) => state.items);
  const metadata = useFeedStore((state) => state.metadata);
  const isLoading = useFeedStore((state) => state.loading);

  return (
    <div className="w-80 rounded-lg border bg-card p-4 shadow-lg">
      <div className="flex items-center justify-between pb-2 border-b">
        <h4 className="font-semibold text-sm">
          Notifications ({metadata.unread_count} unread)
        </h4>
        <button
          onClick={() => feedClient.markAllAsRead()}
          className="text-xs text-primary hover:underline"
        >
          Mark all read
        </button>
      </div>

      {isLoading ? (
        <div className="py-6 text-center text-xs text-muted-foreground">Loading...</div>
      ) : items.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted-foreground">No notifications</div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li
              key={item.id}
              onClick={() => feedClient.markAsRead(item)}
              className={`p-3 text-sm cursor-pointer transition-colors hover:bg-accent ${
                !item.read_at ? "font-medium bg-muted/40" : "text-muted-foreground"
              }`}
            >
              {item.blocks?.map((b, i) => (
                <div key={i} dangerouslySetInnerHTML={{ __html: b.rendered }} />
              ))}
              <span className="text-[10px] text-muted-foreground block mt-1">
                {new Date(item.inserted_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

#### Core `FeedClient` Methods
* `feedClient.markAsRead(itemOrItems)`
* `feedClient.markAsUnread(itemOrItems)`
* `feedClient.markAsSeen(itemOrItems)`
* `feedClient.markAllAsRead()`
* `feedClient.markAllAsSeen()`
* `feedClient.markAsArchived(itemOrItems)`
* `feedClient.fetchNextPage()`

*Source: [Knock Custom Feed UI](https://docs.knock.app/in-app-ui/react/custom-feed)*

---

### 3.5 Real-Time Updates & In-App Toast Integration

`@knocklabs/client` automatically establishes a persistent WebSocket connection to Knock's real-time messaging gateway.

Whenever a workflow triggers a message targeting the current user's feed channel, Knock pushes the message over the socket. `KnockFeedProvider` immediately updates the internal store, causing badge counts and item lists to update reactively without polling.

To display real-time toasts (for example, using `sonner`, which is already integrated in Cadence's `app/routes/layout.app.tsx`):

```tsx
import { useEffect } from "react";
import { useKnockFeed } from "@knocklabs/react";
import { toast } from "sonner";

export function RealtimeNotificationToasts() {
  const { feedClient } = useKnockFeed();

  useEffect(() => {
    // Listen for new incoming feed items over WebSockets
    const onRealtimeItem = ({ items }: { items: any[] }) => {
      items.forEach((item) => {
        const title = item.blocks?.[0]?.rendered ?? "New notification";
        toast.info(title, {
          description: "Click to view your notification feed",
          action: {
            label: "Mark Read",
            onClick: () => feedClient.markAsRead(item),
          },
        });
      });
    };

    feedClient.on("items.received.realtime", onRealtimeItem);

    return () => {
      feedClient.off("items.received.realtime", onRealtimeItem);
    };
  }, [feedClient]);

  return null;
}
```

*Source: [Knock Real-Time Feed Events](https://docs.knock.app/in-app-ui/react/toast)*

---

### 3.6 Navigation inside React Router

When a notification links to a route within the application (e.g., `/courses/react-patterns/lessons/10` or `/instructor/questions`):
* Standard HTML anchors trigger a full page reload and re-instantiate the WebSocket connection.
* React Router's `useNavigate()` or `<Link>` should be used in custom cell rendering to perform client-side transitions:

```tsx
import { useNavigate } from "react-router";

function handleNotificationClick(item: any) {
  feedClient.markAsRead(item);
  if (item.data?.targetUrl) {
    navigate(item.data.targetUrl);
  }
}
```

---

## 4. Architectural Blueprint for Cadence Course Platform

This section provides concrete architectural patterns and file plans to integrate Knock into `cadence-course-platform`.

### 4.1 Environment Configuration (`.env`)

```bash
# Server-side secrets (never expose to client)
KNOCK_API_KEY="sk_test_..."
KNOCK_SIGNING_KEY="-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQD...-----END PRIVATE KEY-----"

# Client-accessible public variables
KNOCK_PUBLIC_API_KEY="pk_test_..."
KNOCK_FEED_CHANNEL_ID="98020ff6-4279-43c2-bf72-13a82f3ef6fa"
```

---

### 4.2 Server Helper (`app/lib/knock.server.ts`)

```typescript
import { Knock } from "@knocklabs/node";
import { signUserToken } from "@knocklabs/node/lib/tokenSigner";

if (!process.env.KNOCK_API_KEY) {
  console.warn("KNOCK_API_KEY environment variable is not defined");
}

export const knock = new Knock({
  apiKey: process.env.KNOCK_API_KEY || "",
});

export async function signKnockUserToken(userId: number | string): Promise<string> {
  if (!process.env.KNOCK_SIGNING_KEY) {
    throw new Error("KNOCK_SIGNING_KEY environment variable is required to sign user tokens");
  }
  return signUserToken(String(userId), {
    signingKey: process.env.KNOCK_SIGNING_KEY,
    expiresInSeconds: 3600 * 24, // 24 hours
  });
}
```

---

### 4.3 Triggering Workflows on Key Domain Events

#### Event 1: Course Purchase
When a student completes a purchase in `app/routes/courses.$slug.purchase.tsx`:

```typescript
import { knock } from "~/lib/knock.server";

// Inside purchase action after DB transaction:
await knock.workflows.trigger("course-enrolled", {
  recipients: [
    {
      id: String(user.id),
      name: user.name,
      email: user.email,
    },
  ],
  actor: String(course.instructorId),
  data: {
    courseId: course.id,
    courseTitle: course.title,
    courseSlug: course.slug,
    amountFormatted: `$${(amountCents / 100).toFixed(2)}`,
  },
}, {
  idempotencyKey: `course-purchase-${user.id}-${course.id}`,
});
```

#### Event 2: Refund Requested
When a student requests a refund in `app/routes/courses.$slug.refund.ts`:

```typescript
await knock.workflows.trigger("refund-requested", {
  recipients: ["admin_users_group", String(course.instructorId)],
  actor: {
    id: String(user.id),
    name: user.name,
  },
  data: {
    refundId: refundRecord.id,
    courseTitle: course.title,
    reason: refundReason,
    requestedAt: new Date().toISOString(),
  },
}, {
  idempotencyKey: `refund-req-${refundRecord.id}`,
});
```

#### Event 3: New Question / Comment
When a student posts a comment on a lesson:

```typescript
await knock.workflows.trigger("lesson-comment", {
  recipients: [String(course.instructorId)],
  actor: {
    id: String(commenter.id),
    name: commenter.name,
    avatarUrl: commenter.avatarUrl,
  },
  data: {
    lessonTitle: lesson.title,
    commentText: comment.body,
    lessonUrl: `/courses/${course.slug}/lessons/${lesson.id}`,
  },
});
```

---

### 4.4 Layout & Sidebar Integration (`app/routes/layout.app.tsx` & `app/components/sidebar.tsx`)

1. **In `app/routes/layout.app.tsx` loader:**
   Mint the signed token for `currentUser.id` and pass `knockConfig` in `loaderData`.
2. **In `app/components/sidebar.tsx`:**
   Render the notification icon bell directly adjacent to the theme toggle or user avatar card at the bottom of the sidebar.
3. **In `app/routes/layout.app.tsx` component:**
   Mount `<RealtimeNotificationToasts />` alongside the existing `<Toaster position="bottom-right" />` to deliver toast alerts when notifications arrive in real time.

---

## 5. Summary & Checklist for Follow-up Implementation

- [x] **SDK Architecture Analyzed:** Explored `@knocklabs/node` triggering, recipient schemas (IDs, objects, inline upsert), actor attribution, data payloads, and 24-hr idempotency.
- [x] **Authentication Validated:** Explored Enhanced Security Mode, RS256 signing with `KNOCK_SIGNING_KEY`, token claims, and React Router server loader generation.
- [x] **Client SDK Analyzed:** Explored `@knocklabs/react` and `@knocklabs/client`, `KnockProvider`, `KnockFeedProvider`, `NotificationIconButton`, `NotificationFeedPopover`, `useKnockFeed`, and real-time WebSockets.
- [x] **Cadence-Specific Plan Created:** Designed exact file layout and domain triggers for purchases, refunds, and lesson comments.

---

## 6. Primary Sources & Citations

1. **Knock Documentation**:
   - [Triggering Workflows](https://docs.knock.app/send-notifications/triggering-workflows)
   - [Identifying Recipients](https://docs.knock.app/send-notifications/identifying-recipients)
   - [Idempotency](https://docs.knock.app/send-notifications/idempotency)
   - [Canceling Workflows](https://docs.knock.app/send-notifications/canceling-workflows)
   - [Security & Authentication (Signed User Tokens)](https://docs.knock.app/in-app-ui/security-and-authentication)
   - [React SDK Overview](https://docs.knock.app/in-app-ui/react/overview)
   - [React Feed Components](https://docs.knock.app/in-app-ui/react/feed)
   - [Custom Feed UI with Hooks](https://docs.knock.app/in-app-ui/react/custom-feed)
   - [Engagement Statuses & Feed Counts](https://docs.knock.app/in-app-ui/feed/overview)
2. **SDK Repositories & Packages**:
   - [Knock Node SDK (`@knocklabs/node`)](https://github.com/knocklabs/knock-node)
   - [Knock JavaScript & React SDKs (`@knocklabs/react`, `@knocklabs/client`)](https://github.com/knocklabs/javascript)
