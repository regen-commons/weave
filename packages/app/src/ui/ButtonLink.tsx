import type { ReactNode } from "react";
import { Link } from "../router.tsx";

type ButtonLinkProps = {
  href: string;
  variant: "primary" | "secondary" | "quiet";
  size?: "sm" | "lg";
  /** In an action bar, shown on a wide screen only, where a phone offers it elsewhere on the page. */
  from?: "wide";
  /** What a plain press does in place of following the link. Opened in a new tab, the link is followed. */
  onPress?(): void;
  children: ReactNode;
};

/** Button atom (`rc-button`) for navigation. One primary per region. */
export function ButtonLink({ href, variant, size, from, onPress, children }: ButtonLinkProps) {
  return (
    <Link className="rc-button" data-variant={variant} data-size={size} data-from={from} href={href}
      onClick={onPress && ((event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onPress();
      })}>
      {children}
    </Link>
  );
}
