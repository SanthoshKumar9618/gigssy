/** Accepts "98765 43210", "09876543210" or "+91 98765 43210"; returns +91XXXXXXXXXX or null. */
export function toIndianE164(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0") ? digits.slice(1)
    : digits;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}
