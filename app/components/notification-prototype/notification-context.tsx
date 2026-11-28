import React, { createContext, useContext, useState, useCallback, useMemo } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Bell, Sparkles } from "lucide-react";
import type { NotificationItem, PrototypeVariant } from "./types";
import { INITIAL_MOCK_NOTIFICATIONS, generateRealtimeMockNotification } from "./mock-data";

interface NotificationContextType {
  notifications: NotificationItem[];
  unreadCount: number;
  unseenCount: number;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  markAsSeen: () => void;
  toggleEmptyState: () => void;
  isEmpty: boolean;
  triggerIncomingNotification: (variant: PrototypeVariant) => void;
  activeVariant: PrototypeVariant;
}

const NotificationContext = createContext<NotificationContextType | null>(null);

export function NotificationProvider({
  children,
  activeVariant,
}: {
  children: React.ReactNode;
  activeVariant: PrototypeVariant;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_MOCK_NOTIFICATIONS);
  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readAt).length,
    [notifications]
  );

  const unseenCount = useMemo(
    () => notifications.filter((n) => !n.seenAt).length,
    [notifications]
  );

  const markAsRead = useCallback((id: string) => {
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, readAt: new Date() } : item
      )
    );
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications((prev) =>
      prev.map((item) => ({ ...item, readAt: item.readAt ?? new Date() }))
    );
  }, []);

  const markAsSeen = useCallback(() => {
    setNotifications((prev) =>
      prev.map((item) => ({ ...item, seenAt: item.seenAt ?? new Date() }))
    );
  }, []);

  const toggleEmptyState = useCallback(() => {
    setNotifications((prev) =>
      prev.length === 0 ? INITIAL_MOCK_NOTIFICATIONS : []
    );
  }, []);

  const triggerIncomingNotification = useCallback(
    (variant: PrototypeVariant) => {
      const newItem = generateRealtimeMockNotification();
      setNotifications((prev) => [newItem, ...prev]);

      if (variant === "A") {
        // Variant A: Minimalist standard toast with action
        toast.info(newItem.title, {
          description: newItem.summary,
          duration: 5000,
          action: {
            label: "View",
            onClick: () => {
              markAsRead(newItem.id);
              navigate(newItem.targetUrl);
            },
          },
        });
      } else if (variant === "B") {
        // Variant B: Rich card toast with dual inline actions & entity badge
        toast.custom((t) => (
          <div className="flex w-88 max-w-sm items-start gap-3 rounded-lg border border-border bg-card p-3 shadow-xl text-card-foreground">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary font-bold text-xs">
              {newItem.actor.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {newItem.entityType.replace("_", " ")}
                </span>
                <span className="text-[10px] text-muted-foreground">Just now</span>
              </div>
              <p className="mt-1 text-xs font-semibold leading-tight text-foreground truncate">
                {newItem.title}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground line-clamp-2">
                {newItem.summary}
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  onClick={() => {
                    markAsRead(newItem.id);
                    toast.dismiss(t);
                  }}
                  className="rounded border border-border px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
                >
                  Mark Read
                </button>
                <button
                  onClick={() => {
                    markAsRead(newItem.id);
                    navigate(newItem.targetUrl);
                    toast.dismiss(t);
                  }}
                  className="rounded bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
                >
                  Open
                </button>
              </div>
            </div>
          </div>
        ));
      } else {
        // Variant C: High-contrast banner toast with drawer trigger
        toast(newItem.title, {
          description: newItem.summary,
          duration: 6000,
          className:
            "border-l-4 border-l-primary bg-sidebar text-sidebar-foreground shadow-2xl",
          action: {
            label: "Open Drawer",
            onClick: () => {
              markAsRead(newItem.id);
              setIsOpen(true);
            },
          },
        });
      }
    },
    [markAsRead, navigate]
  );

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        unseenCount,
        isOpen,
        setIsOpen,
        markAsRead,
        markAllAsRead,
        markAsSeen,
        toggleEmptyState,
        isEmpty: notifications.length === 0,
        triggerIncomingNotification,
        activeVariant,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotificationPrototype() {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error(
      "useNotificationPrototype must be used within NotificationProvider"
    );
  }
  return ctx;
}
