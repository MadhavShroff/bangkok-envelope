import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap font-bold uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D92B2B] disabled:pointer-events-none disabled:opacity-40 cursor-pointer border-2 border-[#0E0E0E]",
  {
    variants: {
      variant: {
        default: "bg-[#0E0E0E] text-[#F4F3EE] hover:bg-[#D92B2B] hover:border-[#D92B2B]",
        accent: "bg-[#D92B2B] text-white border-[#0E0E0E] hover:bg-[#0E0E0E]",
        outline: "bg-[#FAF9F5] text-[#0E0E0E] hover:bg-[#0E0E0E] hover:text-[#F4F3EE]",
        ghost: "border-transparent bg-transparent text-[#0E0E0E] hover:bg-[#E7E5DD]",
      },
      size: {
        default: "h-11 px-4 py-2 text-sm",
        sm: "h-9 px-3 text-xs",
        lg: "h-12 px-6 text-base",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
