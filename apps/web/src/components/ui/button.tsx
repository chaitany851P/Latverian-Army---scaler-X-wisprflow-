import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

export const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-[transform,background-color,border-color,box-shadow] duration-150 ease-out active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 focus-visible:ring-offset-[#F7F6F2] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default:
          "bg-emerald-700 text-white shadow-[0_1px_2px_rgba(4,120,87,0.3),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-emerald-800",
        ink:
          "bg-stone-900 text-white shadow-xs hover:bg-stone-800",
        secondary:
          "border border-stone-200 bg-stone-100 text-stone-900 hover:bg-stone-200/80",
        outline:
          "border border-stone-300 bg-white text-stone-800 shadow-[0_1px_0_rgba(28,25,23,0.04)] hover:border-stone-400 hover:bg-stone-50",
        destructive:
          "bg-red-600 text-white shadow-xs hover:bg-red-700"
      },
      size: {
        default: "h-11 px-4 py-2",
        sm: "h-9 px-3 text-xs",
        lg: "h-12 px-6 text-base"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
