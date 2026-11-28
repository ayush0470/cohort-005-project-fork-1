import { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  Check,
  CheckCheck,
  MessageSquare,
  GraduationCap,
  ShieldCheck,
  Users,
  CheckCircle2,
  X,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { useNotificationPrototype } from "./notification-context";
import type { NotificationItem, NotificationEntityType } from "./types";

function getEntityIcon(type: NotificationEntityType) {
  switch (type) {
    case "comment":
      return <MessageSquare className="size-3.5 text-blue-500" />;
    case "lesson":
      return <GraduationCap className="size-3.5 text-amber-500" />;
    case "refund":
      return <ShieldCheck className="size-3.5 text-emerald-500" />;
    case "team_seat":
      return <Users className="size-3.5 text-purple-500" />;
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

export function VariantAHeaderBell() {
  const {
    notifications,
    unreadCount,
    isOpen,
    setIsOpen,
    markAsRead,
    markAllAsRead,
    markAsSeen,
  } = useNotificationPrototype();

  const [activeTab, setActiveTab] = useState<"all" | "unread">("all");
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

  const displayedNotifications =
    activeTab === "unread"
      ? notifications.filter((n) => !n.readAt)
      : notifications;

  return (
    <div className="relative inline-block" ref={popoverRef}>
      {/* Top Header Bell Button */}
      <button
        onClick={handleToggleOpen}
        aria-label="Toggle notifications popover"
        className={cn(
          "relative flex size-8 items-center justify-center rounded-lg border border-sidebar-border bg-sidebar text-sidebar-foreground transition-all hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer",
          isOpen && "bg-sidebar-accent text-sidebar-accent-foreground ring-2 ring-primary/40"
        )}
      >
        <Bell className="size-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground shadow-sm animate-in zoom-in-50">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {/* Floating Dropdown Popover */}
      {isOpen && (
        <div className="absolute top-10 -left-2 z-50 w-96 rounded-xl border border-border bg-card text-card-foreground shadow-2xl animate-in fade-in-0 zoom-in-95 duration-150">
          {/* Popover Header */}
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">Notifications</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  onClick={markAllAsRead}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  title="Mark all as read"
                >
                  <CheckCheck className="size-3.5" />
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

          {/* Filter Tabs */}
          <div className="flex border-b border-border bg-muted/40 p-1">
            <button
              onClick={() => setActiveTab("all")}
              className={cn(
                "flex-1 rounded-md py-1 text-xs font-medium transition-colors cursor-pointer",
                activeTab === "all"
                  ? "bg-card text-card-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              All ({notifications.length})
            </button>
            <button
              onClick={() => setActiveTab("unread")}
              className={cn(
                "flex-1 rounded-md py-1 text-xs font-medium transition-colors cursor-pointer",
                activeTab === "unread"
                  ? "bg-card text-card-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Unread ({unreadCount})
            </button>
          </div>

          {/* Notifications Feed List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-border">
            {displayedNotifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-8 text-center">
                <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground mb-3">
                  <CheckCircle2 className="size-5 text-emerald-500" />
                </div>
                <p className="text-sm font-medium text-foreground">
                  You're all caught up!
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {activeTab === "unread"
                    ? "No unread notifications to review."
                    : "No notifications in your inbox yet."}
                </p>
              </div>
            ) : (
              displayedNotifications.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    markAsRead(item.id);
                    navigate(item.targetUrl);
                    setIsOpen(false);
                  }}
                  className={cn(
                    "group relative flex items-start gap-3 p-3 text-left transition-colors cursor-pointer hover:bg-muted/60",
                    !item.readAt && "bg-primary/5 hover:bg-primary/10"
                  )}
                >
                  {/* Entity Icon / Actor Avatar */}
                  <div className="relative mt-0.5 shrink-0">
                    <div className="flex size-8 items-center justify-center rounded-full bg-muted text-xs font-medium text-foreground">
                      {item.actor.name.slice(0, 2).toUpperCase()}
                    </div>
                    <span className="absolute -bottom-1 -right-1 rounded-full bg-card p-0.5 shadow-xs border border-border">
                      {getEntityIcon(item.entityType)}
                    </span>
                  </div>

                  {/* Body Content */}
                  <div className="flex-1 min-w-0 pr-4">
                    <p
                      className={cn(
                        "text-xs leading-snug line-clamp-2",
                        !item.readAt
                          ? "font-semibold text-foreground"
                          : "text-muted-foreground font-normal"
                      )}
                    >
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground/80 line-clamp-2 leading-tight">
                      {item.summary}
                    </p>
                    <span className="mt-1 inline-block text-[10px] text-muted-foreground">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>

                  {/* Unread indicator / action */}
                  <div className="flex flex-col items-center justify-between self-stretch shrink-0">
                    {!item.readAt && (
                      <span className="size-2 rounded-full bg-primary" />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        markAsRead(item.id);
                      }}
                      title="Mark as read"
                      className="opacity-0 group-hover:opacity-100 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-opacity cursor-pointer"
                    >
                      <Check className="size-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
