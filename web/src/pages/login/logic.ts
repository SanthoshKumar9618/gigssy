/** Owner's email rules (4 Dec 2026), the same as the server's: exactly one @, a real-looking
 * domain with a 2+ letter ending (gmail.com, mail.example.in), no spaces, at most 254
 * characters, no leading, trailing or double dots before the @. Compared lower-cased. */
const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}(?<!\.)@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

/**
 * What the reviewer typed in "Mobile number or email" -> what the API expects
 * (an E.164 Indian mobile or a lower-cased email), or null if it's neither.
 * Same rules as the mobile app, so one account signs in the same way everywhere.
 */
export function toLoginIdentifier(input: string): string | null {
  const text = input.trim();
  if (text.includes("@")) {
    const email = text.toLowerCase();
    return email.length <= 254 && EMAIL.test(email) ? email : null;
  }
  return toIndianE164(text);
}

/** 10-digit Indian mobile, "+91" optional, spaces dropped -> +91XXXXXXXXXX, else null. */
export function toIndianE164(input: string): string | null {
  const match = /^(?:\+91)?([6-9]\d{9})$/.exec(input.replace(/\s/g, ""));
  return match ? `+91${match[1]}` : null;
}
