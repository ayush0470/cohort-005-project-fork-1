import { useEffect, useCallback } from "react";
import { useSearchParams } from "react-router";
import {
  ChevronLeft,
  ChevronRight,
  BellRing,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import type { PrototypeVariant } from "./types";
import { useNotificationPrototype } from "./notification-context";

const VARIANTS: { key: PrototypeVariant; name: string }[] = [
  { key: "A", name: "Header Bell & Flyout Popover" },
  { key: "B", name: "Profile Dock & Bottom Popover" },
  { key: "C", name: "Primary Nav Item & Slide-Over Drawer" },
];

export function PrototypeSwitcher({
  currentVariant,
}: {
  currentVariant: PrototypeVariant;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    unreadCount,
    triggerIncomingNotification,
    toggleEmptyState,
    isEmpty,
  } = useNotificationPrototype();

  // Hidden in production builds
  if (process.env.NODE_ENV === "production") {
    return null;
  }

  const currentIndex = VARIANTS.findIndex((v) => v.key === currentVariant);
  const safeIndex = currentIndex === -1 ? 0 : currentIndex;

  const setVariant = useCallback(
    (variantKey: PrototypeVariant) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("variant", variantKey);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const cyclePrev = useCallback(() => {
    const prevIndex = (safeIndex - 1 + VARIANTS.length) % VARIANTS.length;
    setVariant(VARIANTS[prevIndex].key);
  }, [safeIndex, setVariant]);

  const cycleNext = useCallback(() => {
    const nextIndex = (safeIndex + 1) % VARIANTS.length;
    setVariant(VARIANTS[nextIndex].key);
  }, [safeIndex, setVariant]);

  // Keyboard navigation: ArrowLeft / ArrowRight
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        cyclePrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        cycleNext();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cyclePrev, cycleNext]);

  const current = VARIANTS[safeIndex];

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/90 px-3 py-1.5 text-zinc-100 shadow-2xl backdrop-blur-md">
      {/* Prototype Badge */}
      <div className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-400 border-r border-zinc-700/80 mr-1">
        <Sparkles className="size-3" />
        UI Prototype
      </div>

      {/* Prev arrow */}
      <button
        type="button"
        onClick={cyclePrev}
        title="Previous variant (←)"
        className="rounded-full p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer"
      >
        <ChevronLeft className="size-4" />
      </button>

      {/* Current Variant Label */}
      <div className="px-2 text-center select-none min-w-56">
        <span className="font-bold text-xs text-white">Variant {current.key}</span>
        <span className="ml-1.5 text-[11px] text-zinc-400 hidden sm:inline">
          ({current.name})
        </span>
      </div>

      {/* Next arrow */}
      <button
        type="button"
        onClick={cycleNext}
        title="Next variant (→)"
        className="rounded-full p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer"
      >
        <ChevronRight className="size-4" />
      </button>

      <div className="h-4 w-px bg-zinc-700 mx-1" />

      {/* Test Realtime Notification Button */}
      <button
        type="button"
        onClick={() => triggerIncomingNotification(current.key)}
        className="flex items-center gap-1.5 rounded-full bg-primary/20 px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary/30 transition-colors cursor-pointer"
        title="Simulate incoming real-time Knock push event & toast"
      >
        <BellRing className="size-3 text-primary" />
        <span className="hidden md:inline">Test Realtime Toast</span>
        {unreadCount > 0 && (
          <span className="rounded-full bg-primary px-1.5 py-0.2 text-[9px] font-bold text-white">
            {unreadCount}
          </span>
        )}
      </button>

      {/* Toggle Empty State */}
      <button
        type="button"
        onClick={toggleEmptyState}
        className="flex items-center gap-1 rounded-full bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-700 hover:text-white transition-colors cursor-pointer"
        title="Toggle between populated notifications and empty state"
      >
        <RotateCcw className="size-3" />
        <span className="hidden md:inline">
          {isEmpty ? "Restore Items" : "Test Empty State"}
        </span>
      </button>
    </div>
  );
}
