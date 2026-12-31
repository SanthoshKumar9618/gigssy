import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Copy, Ellipsis, Mail, MessageCircle, Share2 } from "lucide-react";
import { shareLink } from "./share";

interface ShareButtonProps {
  title: string;
  /** What to send, without the link: it is added. Never a phone number, an email or ID details. */
  text?: string;
  /** Only the icon, for the bar at the top. */
  iconOnly?: boolean;
}

/** WhatsApp, email, copy, or the computer's own share window. Whoever opens the link has to sign in. */
export function ShareButton({ title, text, iconOnly }: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { pathname, search } = useLocation();

  useEffect(() => {
    setOpen(false);
    setSaid(null);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const link = shareLink(window.location.origin, pathname, search);
  const message = `${text ?? `Gigssy staff console: ${title}`}\n${link}`;
  const done = () => setOpen(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setSaid("Copied.");
    } catch {
      setSaid("This browser doesn't allow copying.");
    }
  }
  async function system() {
    done();
    try {
      await navigator.share({ title, text: message });
    } catch {
      // closed without choosing: nothing to say
    }
  }

  return (
    <div className="share" ref={box}>
      <button
        type="button"
        className={iconOnly ? "icon-btn" : "btn btn-outline"}
        aria-expanded={open}
        aria-label={iconOnly ? "Share this page" : undefined}
        title={iconOnly ? "Share this page" : undefined}
        onClick={() => {
          setSaid(null);
          setOpen(!open);
        }}
      >
        <Share2 size={iconOnly ? 18 : 16} aria-hidden /> {!iconOnly && "Share"}
      </button>
      {open && (
        <div className="share-menu" role="group" aria-label={`Share ${title}`}>
          <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" onClick={done}>
            <MessageCircle size={18} aria-hidden /> WhatsApp
          </a>
          <a href={`mailto:?subject=${encodeURIComponent(`Gigssy: ${title}`)}&body=${encodeURIComponent(message)}`} onClick={done}>
            <Mail size={18} aria-hidden /> Email
          </a>
          <button type="button" onClick={() => void copy()}>
            <Copy size={18} aria-hidden /> Copy
          </button>
          {"share" in navigator && (
            <button type="button" onClick={() => void system()}>
              <Ellipsis size={18} aria-hidden /> More apps…
            </button>
          )}
          <small role="status">{said ?? "Only staff can open the link."}</small>
        </div>
      )}
    </div>
  );
}
