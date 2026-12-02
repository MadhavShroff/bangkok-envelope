import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center border-2 border-[#0E0E0E] px-2.5 py-0.5 font-mono text-xs font-bold uppercase tracking-wider",
  {
    variants: {
      variant: {
        default: "bg-[#0E0E0E] text-[#F4F3EE]",
        outline: "bg-[#FAF9F5] text-[#0E0E0E]",
        pass: "bg-[#156E3B] text-white border-[#0E0E0E]",
        fail: "bg-[#D92B2B] text-white border-[#0E0E0E]",
        warn: "bg-[#E89B0C] text-[#0E0E0E] border-[#0E0E0E]",
        muted: "bg-[#E7E5DD] text-[#57554F] border-[#57554F]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
