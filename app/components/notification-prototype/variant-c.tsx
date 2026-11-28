import { useState, useMemo, useEffect } from "react";
import { useNavigate } from "react-router";
import {
  Bell,
  Search,
  CheckCheck,
  Check,
  X,
  Sparkles,
  ArrowRight,
  Filter,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { useNotificationPrototype } from "./notification-context";
import type { NotificationItem, NotificationEntityType } from "./types";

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

export function VariantCNavItem() {
  const { unreadCount, isOpen, setIsOpen, markAsSeen } =
    useNotificationPrototype();

  const handleToggle = () => {
    const next = !isOpen;
    setIsOpen(next);
    if (next) {
      markAsSeen();
    }
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      className={cn(
        "flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors cursor-pointer",
        isOpen
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      )}
    >
      <div className="flex items-center gap-3">
        <Bell className="size-4" />
        <span>Notifications</span>
      </div>
      {unreadCount > 0 && (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">
          {unreadCount}
        </span>
      )}
    </button>
  );
}

export function VariantCSlideOverDrawer() {
  const {
    notifications,
    unreadCount,
    isOpen,
    setIsOpen,
    markAsRead,
    markAllAsRead,
  } = useNotificationPrototype();

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | "discussions" | "admin"
  >("all");
  const navigate = useNavigate();

  // Escape key closes drawer
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, setIsOpen]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((item) => {
      // Category filter
      if (categoryFilter === "discussions") {
        if (item.entityType !== "comment" && item.entityType !== "lesson") {
          return false;
        }
      } else if (categoryFilter === "admin") {
        if (item.entityType !== "refund" && item.entityType !== "team_seat") {
          return false;
        }
      }

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(query) ||
          item.summary.toLowerCase().includes(query) ||
          item.actor.name.toLowerCase().includes(query)
        );
      }

      return true;
    });
  }, [notifications, categoryFilter, searchQuery]);

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={() => setIsOpen(false)}
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs transition-opacity animate-in fade-in-0 duration-150"
      />

      {/* Slide-over Sheet / Drawer */}
      <div className="fixed inset-y-0 left-56 z-50 flex w-96 flex-col border-r border-border bg-card text-card-foreground shadow-2xl animate-in slide-in-from-left duration-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3.5">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-base">Notifications</h3>
            {unreadCount > 0 && (
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                {unreadCount} unread
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={markAllAsRead}
                className="flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                <CheckCheck className="size-3.5" />
                Mark all read
              </button>
            )}
            <button
              onClick={() => setIsOpen(false)}
              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="border-b border-border p-3 space-y-2 bg-muted/20">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
            <input
              type="text"
              placeholder="Filter notifications..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="flex gap-1.5">
            <button
              onClick={() => setCategoryFilter("all")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                categoryFilter === "all"
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
            >
              All
            </button>
            <button
              onClick={() => setCategoryFilter("discussions")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                categoryFilter === "discussions"
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
            >
              Discussions
            </button>
            <button
              onClick={() => setCategoryFilter("admin")}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                categoryFilter === "admin"
                  ? "bg-primary text-primary-foreground font-semibold"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
            >
              Admin & Team
            </button>
          </div>
        </div>

        {/* Content List */}
        <div className="flex-1 overflow-y-auto divide-y divide-border">
          {filteredNotifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 p-6 text-center">
              <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground mb-3">
                <Sparkles className="size-6 text-primary" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                No notifications to display
              </p>
              <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                {searchQuery
                  ? "No notifications matching your search filter."
                  : "All caught up! New events will appear here in real time."}
              </p>
            </div>
          ) : (
            filteredNotifications.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  markAsRead(item.id);
                  navigate(item.targetUrl);
                  setIsOpen(false);
                }}
                className={cn(
                  "group flex flex-col gap-1.5 p-4 text-left transition-colors cursor-pointer hover:bg-muted/50",
                  !item.readAt && "bg-primary/5"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-bold text-foreground">
                      {item.actor.name.slice(0, 2).toUpperCase()}
                    </span>
                    <span className="text-xs font-semibold text-foreground truncate">
                      {item.actor.name}
                    </span>
                  </div>
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {formatRelativeTime(item.createdAt)}
                  </span>
                </div>

                <p
                  className={cn(
                    "text-xs leading-snug",
                    !item.readAt
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground font-normal"
                  )}
                >
                  {item.title}
                </p>

                <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                  {item.summary}
                </p>

                <div className="mt-1 flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-primary group-hover:underline">
                    View details
                    <ArrowRight className="size-3" />
                  </span>
                  {!item.readAt && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        markAsRead(item.id);
                      }}
                      className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <Check className="size-3" />
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-border px-4 py-2.5 bg-muted/30 text-[11px] text-muted-foreground flex items-center justify-between">
          <span>Press ESC or click outside to close</span>
          <span className="font-mono text-[10px]">Variant C</span>
        </div>
      </div>
    </>
  );
}
