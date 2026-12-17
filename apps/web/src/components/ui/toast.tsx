/**
 * Minimal toasts. `toast.error(...)` works from anywhere (including the
 * QueryClient's global error handler); <Toaster /> renders them.
 */
import { CircleCheck, CircleX, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../../lib/utils";

interface ToastItem {
  id: number;
  kind: "error" | "success" | "info";
  message: string;
}

type Listener = (items: ToastItem[]) => void;
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<Listener>();
const emit = () => {
  for (const l of listeners) l(items);
};

function push(kind: ToastItem["kind"], message: string) {
  // Don't stack identical messages.
  if (items.some((t) => t.message === message)) return;
  const id = nextId++;
  items = [...items, { id, kind, message }].slice(-4);
  emit();
  setTimeout(() => dismiss(id), kind === "error" ? 7000 : 4000);
}

function dismiss(id: number) {
  items = items.filter((t) => t.id !== id);
  emit();
}

export const toast = {
  error: (m: string) => push("error", m),
  success: (m: string) => push("success", m),
  info: (m: string) => push("info", m),
};

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(items);
  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  return (
    <section
      aria-label="Notifications"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-12 z-[70] flex w-[min(380px,calc(100vw-32px))] flex-col gap-2"
    >
      {list.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-sm shadow-[0_12px_32px_-12px_rgba(26,26,23,0.3)]",
            t.kind === "error" ? "border-red-line" : "border-line",
          )}
        >
          {t.kind === "error" ? (
            <CircleX size={17} className="mt-px shrink-0 text-red" aria-hidden />
          ) : (
            <CircleCheck size={17} className="mt-px shrink-0 text-teal" aria-hidden />
          )}
          <span className="min-w-0 flex-1">{t.message}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
            className="-m-1 cursor-pointer rounded border-0 bg-transparent p-1 text-muted hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </section>
  );
}
