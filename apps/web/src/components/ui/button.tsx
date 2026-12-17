import { cva, type VariantProps } from "class-variance-authority";
import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../../lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-[7px] whitespace-nowrap rounded-lg border font-semibold transition-colors cursor-pointer no-underline disabled:cursor-not-allowed disabled:opacity-55 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "bg-teal border-teal text-white hover:bg-teal-dark hover:border-teal-dark hover:text-white",
        secondary:
          "bg-card border-line text-ink hover:bg-card-soft hover:border-line-strong hover:text-ink",
        danger: "bg-card border-red-line text-red hover:bg-red-soft hover:text-red",
        dark: "bg-ink border-ink text-white hover:bg-ink-2 hover:text-white",
        ghost: "bg-transparent border-transparent text-ink-2 hover:bg-chip hover:text-ink",
        violet: "bg-violet border-violet text-white hover:bg-violet-dark hover:text-white",
      },
      size: {
        sm: "h-8 px-3 text-[13px]",
        md: "h-10 px-4 text-sm",
        icon: "h-9 w-9 p-0",
        iconSm: "h-8 w-8 p-0",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = "Button";
