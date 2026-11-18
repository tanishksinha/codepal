import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "border-accent bg-accent text-on-accent hover:bg-accent/90",
        secondary:
          "border-border bg-surface-2 text-text hover:border-border-strong hover:bg-surface",
        outline:
          "border-border bg-transparent text-text hover:border-border-strong hover:bg-surface-2",
        ghost: "border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-text",
        danger: "border-danger bg-danger/15 text-danger hover:bg-danger/25",
      },
      size: {
        default: "min-h-9 px-3 py-1.5",
        sm: "min-h-8 px-2.5 py-1 text-xs",
        lg: "min-h-11 px-4 py-2.5 text-base",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
    );
  },
);
Button.displayName = "Button";

export { buttonVariants };
