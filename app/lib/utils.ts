import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * The URL when it is safe to use as an href (http, https, mailto or relative), else null.
 * Senders control these URLs, so javascript:, data: and friends must never become links.
 */
export function safeHref(url: string): string | null {
  // Browsers ignore tabs, newlines and leading control chars inside a scheme ("java\nscript:").
  const probe = url.replace(/[\u0000-\u0020\u007f-\u009f]/g, "")
  if (!probe) return null
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(probe)
  if (scheme && !["http", "https", "mailto"].includes(scheme[1].toLowerCase())) return null
  return url.replace(/^[\u0000-\u0020\u007f-\u009f]+/, "")
}
