import { X } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";

/** A row of removable chips plus a text field; Enter or comma adds a chip. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder,
  tone = "neutral",
  disabled,
  "aria-describedby": describedBy,
  normalize = (s) => s.trim().toLowerCase(),
}: {
  id?: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  tone?: "neutral" | "red";
  disabled?: boolean;
  "aria-describedby"?: string;
  normalize?: (s: string) => string;
}) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const t = normalize(raw);
    if (t && !value.includes(t)) onChange([...value, t]);
    setDraft("");
  };
  return (
    <div
      className={cn(
        "flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-card px-2.5 py-1.5 focus-within:border-teal focus-within:ring-2 focus-within:ring-teal/15",
        disabled && "opacity-60",
      )}
    >
      {value.map((t) => (
        <span
          key={t}
          className={cn(
            "inline-flex items-center gap-1 rounded-[4px] py-0.5 pr-1 pl-1.5 font-mono text-[11.5px]",
            tone === "red" ? "bg-red-soft font-semibold text-red" : "bg-chip text-muted",
          )}
        >
          {t}
          {disabled ? null : (
            <button
              type="button"
              aria-label={`Remove ${t}`}
              onClick={() => onChange(value.filter((x) => x !== t))}
              className="inline-flex cursor-pointer rounded border-0 bg-transparent p-0.5 text-current opacity-70 hover:opacity-100"
            >
              <X size={11} />
            </button>
          )}
        </span>
      ))}
      <input
        id={id}
        value={draft}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(e) => {
          const v = e.target.value;
          if (v.endsWith(",")) add(v.slice(0, -1));
          else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add(draft);
          } else if (e.key === "Backspace" && !draft && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => draft && add(draft)}
        placeholder={placeholder}
        className="h-7 min-w-[120px] flex-1 border-0 bg-transparent text-sm outline-none"
      />
    </div>
  );
}
