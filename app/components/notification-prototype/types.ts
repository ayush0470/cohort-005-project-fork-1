export type NotificationEntityType = "comment" | "lesson" | "refund" | "team_seat";

export interface NotificationItem {
  id: string;
  title: string;
  summary: string;
  targetUrl: string;
  entityType: NotificationEntityType;
  entityId: string;
  actor: {
    name: string;
    avatar?: string | null;
  };
  createdAt: Date;
  readAt: Date | null;
  seenAt: Date | null;
}

export type PrototypeVariant = "A" | "B" | "C";
