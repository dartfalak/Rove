/**
 * Formats personal names into proper Title Case while preserving valid uppercase initials.
 * Example: "falak jamil" -> "Falak Jamil", "S. M. ali" -> "S. M. Ali"
 */
export function formatDisplayName(name?: string | null): string {
  const cleaned = (name || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  const isWholeStringAllCaps = cleaned === cleaned.toUpperCase() && cleaned !== cleaned.toLowerCase();

  const formatSegment = (segment: string): string => {
    if (!segment) return '';

    // Preserve single-letter tokens and dot-separated initials (e.g. "A", "A.", "J.K.", "s.m.")
    if (/^[a-zA-Z](\.[a-zA-Z])*\.?$/.test(segment)) {
      return segment.toUpperCase();
    }

    // Preserve explicit 2-letter uppercase initials when the full name is not shouted in ALL CAPS
    if (!isWholeStringAllCaps && /^[A-Z]{2}$/.test(segment)) {
      return segment;
    }

    // Standard Title Case: capitalize first letter, lowercase remaining letters
    return segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase();
  };

  return cleaned
    .split(' ')
    .map((word) => word.split('-').map(formatSegment).join('-'))
    .join(' ');
}

/**
 * Formats email addresses cleanly in lowercase for consistent UI display.
 * Example: "FalakJamil@Example.com" -> "falakjamil@example.com"
 */
export function formatDisplayEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}
