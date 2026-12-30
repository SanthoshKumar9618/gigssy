import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** Heading of a staff page: icon tile, title and one or two lines on what the page is for. */
export function PageTitle({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="page-title">
      <span className="icon-tile amber lg" aria-hidden>
        <Icon size={22} />
      </span>
      <div>
        <h1>{title}</h1>
        <p>{children}</p>
      </div>
    </div>
  );
}
