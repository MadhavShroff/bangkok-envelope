"use client";

import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    className={cn(
      "peer inline-flex h-7 w-12 shrink-0 cursor-pointer items-center border-2 border-[#0E0E0E] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D92B2B] data-[state=checked]:bg-[#0E0E0E] data-[state=unchecked]:bg-[#E7E5DD]",
      className
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block h-5 w-5 border-2 border-[#0E0E0E] bg-[#FAF9F5] transition-transform data-[state=checked]:translate-x-5 data-[state=checked]:bg-[#D92B2B] data-[state=unchecked]:translate-x-0.5"
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = SwitchPrimitive.Root.displayName;

export { Switch };
