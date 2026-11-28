// A link that opens a stock's page (`/stock?s=SYMBOL`). Inside the app it moves without reloading; with no router
// (a test, a print view) or with a modified click it is an ordinary link.
import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

export const stockHref = (symbol: string) => `/stock?s=${encodeURIComponent(symbol)}`;

export function StockLink({
  symbol,
  className,
  children,
  label,
}: {
  symbol: string;
  className?: string;
  children: ReactNode;
  label?: string;
}) {
  const router = useRouter({ warn: false });
  return (
    <a
      href={stockHref(symbol)}
      className={className}
      aria-label={label}
      onClick={(e) => {
        if (!router || e.defaultPrevented || e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        void router.navigate({ to: "/stock", search: { s: symbol } as never });
      }}
    >
      {children}
    </a>
  );
}
