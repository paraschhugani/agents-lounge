import * as S from "@radix-ui/react-switch";
import { Lock } from "lucide-react";
import { cn } from "../../lib/utils";

export function Switch({ locked, className, ...props }: S.SwitchProps & { locked?: boolean }) {
  return (
    <S.Root
      {...props}
      disabled={props.disabled || locked}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-0 p-0 transition-colors data-[state=checked]:bg-teal data-[state=unchecked]:bg-line-strong disabled:cursor-not-allowed",
        locked && "data-[state=checked]:bg-teal/70",
        className,
      )}
    >
      <S.Thumb className="flex h-5 w-5 translate-x-0.5 items-center justify-center rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]">
        {locked ? <Lock size={10} className="text-teal-dark" aria-hidden /> : null}
      </S.Thumb>
    </S.Root>
  );
}
