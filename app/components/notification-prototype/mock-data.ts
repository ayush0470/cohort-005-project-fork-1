import type { NotificationItem } from "./types";

export const INITIAL_MOCK_NOTIFICATIONS: NotificationItem[] = [
  {
    id: "notif-1",
    title: "Alex Rivera replied to your comment in Introduction to TypeScript",
    summary:
      "Great explanation! Could you clarify if the abort signal cancels ongoing mutations or just fetch requests?",
    targetUrl: "/courses/introduction-to-typescript/lessons/1",
    entityType: "comment",
    entityId: "101",
    actor: {
      name: "Alex Rivera",
      avatar: null,
    },
    createdAt: new Date(Date.now() - 5 * 60 * 1000), // 5m ago
    readAt: null,
    seenAt: null,
  },
  {
    id: "notif-2",
    title: "Sarah Chen asked a question in Introduction to Drizzle ORM",
    summary:
      "How do SQLite migrations handle existing data when adding a column without a default value?",
    targetUrl: "/instructor/questions",
    entityType: "lesson",
    entityId: "102",
    actor: {
      name: "Sarah Chen",
      avatar: null,
    },
    createdAt: new Date(Date.now() - 42 * 60 * 1000), // 42m ago
    readAt: null,
    seenAt: null,
  },
  {
    id: "notif-3",
    title: "Your refund request for Advanced TypeScript was approved",
    summary:
      "A full refund of $149 has been processed to your original payment method. Thank you for trying Cadence.",
    targetUrl: "/settings",
    entityType: "refund",
    entityId: "103",
    actor: {
      name: "Platform Billing Team",
      avatar: null,
    },
    createdAt: new Date(Date.now() - 2.5 * 60 * 60 * 1000), // 2.5h ago
    readAt: new Date(Date.now() - 1 * 60 * 60 * 1000),
    seenAt: new Date(Date.now() - 1 * 60 * 60 * 1000),
  },
  {
    id: "notif-4",
    title: "Elena Chen redeemed a team seat for Fullstack Next.js",
    summary:
      "Elena Chen (elena@acme.corp) claimed seat 4 of 10. 6 team seats remain available.",
    targetUrl: "/team",
    entityType: "team_seat",
    entityId: "104",
    actor: {
      name: "Elena Chen",
      avatar: null,
    },
    createdAt: new Date(Date.now() - 28 * 60 * 60 * 1000), // 1d ago
    readAt: new Date(Date.now() - 20 * 60 * 60 * 1000),
    seenAt: new Date(Date.now() - 20 * 60 * 60 * 1000),
  },
];

const REALTIME_MOCK_POOL = [
  {
    title: "David Miller replied to your comment in Introduction to TypeScript",
    summary:
      "That generic constraint syntax solved my issue completely, thanks a lot!",
    targetUrl: "/courses/introduction-to-typescript/lessons/1",
    entityType: "comment" as const,
    actorName: "David Miller",
  },
  {
    title: "New student question from Michael Scott in React Patterns",
    summary:
      "Is it better to use Context or Zustand for cross-component global state?",
    targetUrl: "/instructor/questions",
    entityType: "lesson" as const,
    actorName: "Michael Scott",
  },
  {
    title: "Your refund request for Rust Fundamentals was declined",
    summary:
      "Your course completion exceeded the 25% threshold required by our refund policy.",
    targetUrl: "/settings",
    entityType: "refund" as const,
    actorName: "Support Team",
  },
  {
    title: "Jessica Taylor redeemed a team seat for Docker & K8s",
    summary:
      "Jessica Taylor (jessica@initech.io) claimed seat 5 of 10. 5 seats remaining.",
    targetUrl: "/team",
    entityType: "team_seat" as const,
    actorName: "Jessica Taylor",
  },
];

let poolIndex = 0;

export function generateRealtimeMockNotification(): NotificationItem {
  const template = REALTIME_MOCK_POOL[poolIndex % REALTIME_MOCK_POOL.length];
  poolIndex++;

  return {
    id: `realtime-${Date.now()}-${poolIndex}`,
    title: template.title,
    summary: template.summary,
    targetUrl: template.targetUrl,
    entityType: template.entityType,
    entityId: `rt-${Date.now()}`,
    actor: {
      name: template.actorName,
      avatar: null,
    },
    createdAt: new Date(),
    readAt: null,
    seenAt: null,
  };
}
