import { toIndianE164 } from "./phone";

/** Owner's email rules (4 Dec 2026), the same as the server's: exactly one @, a real-looking
 * domain with a 2+ letter ending (gmail.com, mail.example.in), no spaces, at most 254
 * characters, no leading, trailing or double dots before the @. Compared lower-cased. */
const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]{1,64}(?<!\.)@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

/** Cleans what the user typed in "Mobile number or email". Returns null if it's neither. */
export function toLoginIdentifier(input: string): string | null {
  const text = input.trim();
  if (text.includes("@")) return toEmail(text);
  return toIndianE164(text);
}

/** Lower-cased, trimmed email, or null if it doesn't look like one. */
export function toEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

/** Same rules as the server (identity/domain/models.py); the server checks again and also
 * refuses common passwords. Passwords are case-sensitive. */
import { translate as tr } from "../i18n";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
export const PASSWORD_HINT =
  "8-64 characters, no spaces, with A-Z, a-z, 0-9 and a symbol like @ # $ % & !";

/** The rules this password breaks, in plain words; [] means it meets them all. Pass the
 * phone (E.164) and email when known, so they can't be used inside the password. */
export function passwordProblems(
  password: string,
  phoneE164?: string | null,
  email?: string | null,
): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)
    problems.push(tr("pw.length", { min: PASSWORD_MIN, max: PASSWORD_MAX }));
  if (/\s/.test(password)) problems.push(tr("pw.noSpaces"));
  if (!/[A-Z]/.test(password)) problems.push(tr("pw.upper"));
  if (!/[a-z]/.test(password)) problems.push(tr("pw.lower"));
  if (!/[0-9]/.test(password)) problems.push(tr("pw.number"));
  if (!/[^A-Za-z0-9\s]/.test(password))
    problems.push(tr("pw.symbol"));
  const digits = phoneE164?.replace(/^\+91/, "");
  const name = email?.split("@")[0]?.toLowerCase() ?? "";
  if (
    (digits && password.includes(digits)) ||
    (name.length >= 3 && password.toLowerCase().includes(name))
  )
    problems.push(tr("pw.notPersonal"));
  return problems;
}

/** One sentence for the field's error, or null if the password is fine. */
export function passwordError(
  password: string,
  phoneE164?: string | null,
  email?: string | null,
): string | null {
  const problems = passwordProblems(password, phoneE164, email);
  return problems.length ? tr("pw.needs", { list: problems.join(", ") }) : null;
}
