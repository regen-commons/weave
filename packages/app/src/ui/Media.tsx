import { useState } from "react";
import { Icon } from "./Icon.tsx";

/**
 * A record's picture, or a placeholder where it has none. `src` is a picture Weave serves itself, such as a
 * public initiative's banner (DL-161): it is decorative beside the record's own words unless `alt` says what it
 * shows, it loads when it nears the screen, and one that fails to load leaves no gap or broken frame. With
 * `initials` it is a record's mark, drawn from its name: decorative, since the record's heading already names it.
 */
export function Media({ thumb, wide, initials, src, alt = "" }: {
  thumb?: boolean; wide?: boolean; initials?: string; src?: string; alt?: string;
}) {
  const [failed, setFailed] = useState(false);
  const size = thumb ? "thumb" : wide ? "wide" : undefined;
  if (src)
    return failed ? null : (
      <div className="rc-media" data-size={size}>
        <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      </div>
    );
  if (initials)
    return (
      <div className="rc-media" data-size={size} data-content="initials" aria-hidden="true">
        {initials}
      </div>
    );
  return (
    <div className="rc-media" data-size={size} role="img" aria-label="No image yet">
      <Icon name="sprout" size="lg" />
    </div>
  );
}
