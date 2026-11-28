import { useState, useRef, useEffect, useMemo } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  Check,
  CheckCheck,
  SlidersHorizontal,
  ArrowUpRight,
  Inbox,
  X,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { useNotificationPrototype } from "./notification-context";
import type { NotificationItem, NotificationEntityType } from "./types";

function getCategoryBadge(type: NotificationEntityType) {
  switch (type) {
    case "comment":
      return (
        <span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
          Comment
        </span>
      );
    case "lesson":
      return (
        <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
          Question
        </span>
      );
    case "refund":
      return (
        <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
          Refund
        </span>
      );
    case "team_seat":
      return (
        <span className="rounded bg-purple-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-purple-600 dark:text-purple-400 uppercase tracking-wider">
          Team Seat
        </span>
      );
  }
}

function getActionLabel(type: NotificationEntityType) {
  switch (type) {
    case "comment":
      return "Go to Thread";
    case "lesson":
      return "Answer Question";
    case "refund":
      return "View Status";
    case "team_seat":
      return "Manage Team";
  }
}

function formatRelativeTime(date: Date): string {
  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  if (diffMinutes < 1) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function VariantBProfileDock() {
  const {
    notifications,
    unreadCount,
    isOpen,
    setIsOpen,
    markAsRead,
    markAllAsRead,
    markAsSeen,
  } = useNotificationPrototype();

  const [onlyUnread, setOnlyUnread] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Close when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, setIsOpen]);

  const handleToggleOpen = () => {
    const next = !isOpen;
    setIsOpen(next);
    if (next) {
      markAsSeen();
    }
  };

  // Timeline Grouping: Today vs Earlier
  const groupedNotifications = useMemo(() => {
    const filtered = onlyUnread
      ? notifications.filter((n) => !n.readAt)
      : notifications;

    const today: NotificationItem[] = [];
    const earlier: NotificationItem[] = [];

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    for (const item of filtered) {
      if (item.createdAt >= startOfToday) {
        today.push(item);
      } else {
        earlier.push(item);
      }
    }

    return { today, earlier, total: filtered.length };
  }, [notifications, onlyUnread]);

  return (
    <div className="relative inline-block" ref={popoverRef}>
      {/* Bottom Dock Bell Icon Button */}
      <button
        type="button"
        onClick={handleToggleOpen}
        title="Notifications"
        className={cn(
          "relative rounded-md p-1.5 text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer",
          isOpen && "bg-sidebar-accent text-sidebar-accent-foreground"
        )}
      >
        <Bell className="size-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-bold text-primary-foreground shadow-xs">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Bottom Floating Panel */}
      {isOpen && (
        <div className="absolute bottom-12 -left-36 z-50 w-96 rounded-2xl border border-border bg-card text-card-foreground shadow-2xl animate-in fade-in-0 slide-in-from-bottom-2 duration-150">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">Activity Feed</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold text-primary-foreground">
                  {unreadCount}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyUnread}
                  onChange={(e) => setOnlyUnread(e.target.checked)}
                  className="rounded border-border text-primary focus:ring-primary size-3.5"
                />
                Unread
              </label>

              {unreadCount > 0 && (
                <button
                  onClick={markAllAsRead}
                  className="text-xs text-primary hover:underline transition-colors cursor-pointer"
                >
                  Mark all read
                </button>
              )}

              <button
                onClick={() => setIsOpen(false)}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>

          {/* Grouped Content */}
          <div className="max-h-84 overflow-y-auto p-3 space-y-4">
            {groupedNotifications.total === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-center">
                <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground mb-2">
                  <Inbox className="size-5" />
                </div>
                <p className="text-sm font-medium text-foreground">
                  No activity found
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {onlyUnread
                    ? "You have zero unread notifications."
                    : "No notifications logged yet."}
                </p>
              </div>
            ) : (
              <>
                {groupedNotifications.today.length > 0 && (
                  <div>
                    <div className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Today
                    </div>
                    <div className="space-y-2">
                      {groupedNotifications.today.map((item) => (
                        <FeedCardItem
                          key={item.id}
                          item={item}
                          onMarkRead={markAsRead}
                          onNavigate={(url) => {
                            navigate(url);
                            setIsOpen(false);
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {groupedNotifications.earlier.length > 0 && (
                  <div>
                    <div className="mb-2 px-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Earlier
                    </div>
                    <div className="space-y-2">
                      {groupedNotifications.earlier.map((item) => (
                        <FeedCardItem
                          key={item.id}
                          item={item}
                          onMarkRead={markAsRead}
                          onNavigate={(url) => {
                            navigate(url);
                            setIsOpen(false);
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FeedCardItem({
  item,
  onMarkRead,
  onNavigate,
}: {
  item: NotificationItem;
  onMarkRead: (id: string) => void;
  onNavigate: (url: string) => void;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border p-3 transition-all hover:border-primary/40 bg-card hover:shadow-sm",
        !item.readAt && "border-primary/30 bg-primary/5"
      )}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2">
          {getCategoryBadge(item.entityType)}
          <span className="text-[11px] font-medium text-foreground">
            {item.actor.name}
          </span>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {formatRelativeTime(item.createdAt)}
        </span>
      </div>

      <p className="text-xs font-semibold text-foreground line-clamp-1">
        {item.title}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground line-clamp-2">
        {item.summary}
      </p>

      <div className="mt-2.5 flex items-center justify-between pt-2 border-t border-border/50">
        <button
          onClick={() => {
            onMarkRead(item.id);
            onNavigate(item.targetUrl);
          }}
          className="flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline cursor-pointer"
        >
          {getActionLabel(item.entityType)}
          <ArrowUpRight className="size-3" />
        </button>

        {!item.readAt ? (
          <button
            onClick={() => onMarkRead(item.id)}
            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <Check className="size-3" />
            Mark read
          </button>
        ) : (
          <span className="flex items-center gap-1 text-[10px] text-muted-foreground/60">
            <CheckCheck className="size-3" />
            Read
          </span>
        )}
      </div>
    </div>
  );
}
