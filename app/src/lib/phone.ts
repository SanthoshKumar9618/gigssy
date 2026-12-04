/**
 * Owner's phone rules (4 Dec 2026): an Indian mobile, exactly 10 digits starting 6-9.
 * "+91" in front is optional. Spaces are allowed while typing ("98765 43210") and dropped;
 * letters and other characters (dashes, brackets, a leading 0) are refused.
 * Returns +91XXXXXXXXXX, or null.
 */
export function toIndianE164(input: string): string | null {
  const compact = input.replace(/\s/g, "");
  const match = /^(?:\+91)?([6-9]\d{9})$/.exec(compact);
  return match ? `+91${match[1]}` : null;
}
