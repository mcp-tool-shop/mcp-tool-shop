export interface SafeHrefOptions {
  allowRelative?: boolean;
}

export function safeHref(
  raw: string | null | undefined,
  opts?: SafeHrefOptions,
): string | undefined;

export function safeExternalHref(raw: string | null | undefined): string | undefined;

export function safeHttpUrl(raw: string | null | undefined): string | undefined;

export function safeEvidencePath(rawPath: string | null | undefined): string | undefined;
