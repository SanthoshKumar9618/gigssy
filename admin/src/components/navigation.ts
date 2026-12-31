import {
  Briefcase,
  CalendarCheck,
  ChartColumn,
  ContactRound,
  Eraser,
  FileSpreadsheet,
  FileText,
  Flag,
  HeartPulse,
  House,
  IdCard,
  Inbox,
  LayoutGrid,
  ListTodo,
  Megaphone,
  MessageSquareWarning,
  Plug,
  RotateCcw,
  Scale,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Tag,
  TrendingUp,
  UserCog,
  Users,
  UserX,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { OpsKpiSnapshot } from "../api/types";
import { describeQuery } from "../pages/users/logic";

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** The KPI that says how many things on this page wait for a person. */
  count?: keyof OpsKpiSnapshot;
}

/** Every page of the staff console: the sidebar and the search bar both read this list. */
export const NAV_GROUPS: Array<{ title?: string; items: NavItem[] }> = [
  {
    items: [
      { to: "/admin", label: "Overview", icon: House, end: true },
      { to: "/admin/decisions", label: "To decide", icon: ListTodo },
      { to: "/admin/metrics", label: "Weekly metrics", icon: ChartColumn },
      { to: "/admin/growth", label: "Growth", icon: TrendingUp },
      { to: "/admin/excel", label: "Excel reports", icon: FileSpreadsheet },
    ],
  },
  {
    title: "Trust and safety",
    items: [
      { to: "/admin/kyc", label: "KYC review", icon: IdCard, count: "kyc_queue_depth" },
      { to: "/admin/reports", label: "Reports", icon: Flag, count: "open_reports" },
      { to: "/admin/disputes", label: "Disputes", icon: Scale, count: "open_disputes" },
      { to: "/admin/no-shows", label: "No-shows", icon: UserX },
      { to: "/admin/feedback", label: "Feedback", icon: MessageSquareWarning },
      { to: "/admin/signals", label: "Fraud signals", icon: ShieldAlert },
    ],
  },
  {
    title: "Marketplace",
    items: [
      { to: "/admin/users", label: "Users", icon: Users },
      { to: "/admin/contact-changes", label: "Phone and email", icon: ContactRound, count: "contact_changes_waiting" },
      { to: "/admin/announcements", label: "Announcements", icon: Megaphone, count: "announcements_waiting" },
      { to: "/admin/jobs", label: "Jobs", icon: Briefcase },
      { to: "/admin/categories", label: "Categories", icon: LayoutGrid },
    ],
  },
  {
    title: "Money",
    items: [
      { to: "/admin/orders", label: "Orders", icon: ShoppingBag, count: "stuck_unlocks" },
      { to: "/admin/payments", label: "Refunds", icon: RotateCcw, count: "refunds_waiting" },
      { to: "/admin/prices", label: "Prices", icon: Tag },
      { to: "/admin/boosts", label: "Boosts", icon: Zap },
      { to: "/admin/plan", label: "Plans and GST", icon: CalendarCheck },
    ],
  },
  {
    title: "System",
    items: [
      { to: "/admin/deletions", label: "Deletions (DPDP)", icon: Eraser, count: "deletions_stuck" },
      { to: "/admin/staff", label: "Staff and roles", icon: UserCog },
      { to: "/admin/audit", label: "Audit log", icon: FileText },
      { to: "/admin/webhooks", label: "Webhook log", icon: Plug },
      { to: "/admin/dead-letters", label: "Dead letters", icon: Inbox, count: "dead_letters_count" },
      { to: "/admin/health", label: "System health", icon: HeartPulse },
      { to: "/admin/settings", label: "Settings", icon: Settings },
    ],
  },
];

export interface SearchOption {
  to: string;
  label: string;
  icon: LucideIcon;
}

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/**
 * What the search bar offers for a text: pages whose name matches, then a search in Users and in
 * Jobs. It asks the server nothing itself; the Users and Jobs pages run the real search.
 */
export function searchOptions(raw: string): SearchOption[] {
  const q = raw.trim();
  const pages = NAV_GROUPS.flatMap((g) => g.items);
  if (!q) return pages;
  if (UUID.test(q)) {
    return [
      { to: `/admin/users/${q}`, label: "Open the user with this id", icon: Users },
      { to: `/admin/jobs/${q}`, label: "Open the job with this id", icon: Briefcase },
    ];
  }
  const at = (p: NavItem) => p.label.toLowerCase().indexOf(q.toLowerCase());
  const options: SearchOption[] = pages
    .filter((p) => at(p) >= 0)
    .sort((a, b) => Number(at(a) > 0) - Number(at(b) > 0)); // names that start with it come first
  if (describeQuery(q).ok) {
    options.push({ to: `/admin/users?q=${encodeURIComponent(q)}`, label: `Find “${q}” in Users`, icon: Users });
  }
  // A number is a phone number, and jobs have none.
  if (q.length >= 2 && !/^[\d\s+-]+$/.test(q)) {
    options.push({ to: `/admin/jobs?q=${encodeURIComponent(q)}`, label: `Find “${q}” in Jobs`, icon: Briefcase });
  }
  return options;
}
