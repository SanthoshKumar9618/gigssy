import MARK from "../assets/logo-mark.png";
import WORDMARK from "../assets/wordmark.png";

/** The Gigssy mark and name with "Staff console" under it: the menu and the sign-in page. */
export function StaffLogo({ note, size = 38 }: { note?: string; size?: number }) {
  return (
    <div className="staff-brand">
      <img src={MARK} alt="" width={size} height={size} />
      <div className="side-text">
        <img src={WORDMARK} alt="Gigssy" height={Math.round(size * 0.55)} />
        <div className="staff-brand-name">Staff console</div>
        {note && <div className="staff-brand-sub">{note}</div>}
      </div>
    </div>
  );
}
