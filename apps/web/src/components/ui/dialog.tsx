import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  title,
  description,
  children,
  className,
  wide,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-40 bg-ink/35 backdrop-blur-[1px]" />
      <D.Content
        className={cn(
          "fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-32px)] w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-line bg-card shadow-[0_24px_64px_-24px_rgba(26,26,23,0.35)] focus:outline-none",
          wide ? "max-w-[640px]" : "max-w-[480px]",
          className,
        )}
      >
        <div className="flex items-start gap-3 border-b border-chip px-5 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <D.Title className="m-0 font-display text-lg font-bold">{title}</D.Title>
            {description ? (
              <D.Description className="m-0 mt-0.5 text-[13px] text-muted">
                {description}
              </D.Description>
            ) : (
              <D.Description className="sr-only">{title}</D.Description>
            )}
          </div>
          <D.Close
            aria-label="Close"
            className="-mr-1 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-chip hover:text-ink"
          >
            <X size={16} />
          </D.Close>
        </div>
        <div className="overflow-y-auto">{children}</div>
      </D.Content>
    </D.Portal>
  );
}

export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-chip bg-card-soft px-5 py-3">
      {children}
    </div>
  );
}
