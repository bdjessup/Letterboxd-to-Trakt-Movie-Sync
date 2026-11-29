/** Extract a username. The Worker constructs its own canonical RSS URL from this value. */
export function letterboxdUsername(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 200) return null;
  const match =
    /^(?:@?([a-z0-9_-]+)|(?:https:\/\/)?(?:www\.)?letterboxd\.com\/([a-z0-9_-]+)(?:\/rss)?\/?)$/i.exec(
      input.trim(),
    );
  return (match?.[1] ?? match?.[2])?.toLowerCase() ?? null;
}
