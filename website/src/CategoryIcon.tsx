import {
  BookOpen,
  Boxes,
  Brush,
  Camera,
  Car,
  ChefHat,
  Dog,
  HandHelping,
  LifeBuoy,
  Megaphone,
  Package,
  PartyPopper,
  Shield,
  Sprout,
  Store,
  Truck,
  Utensils,
  Users,
  Wrench,
  Laptop,
  Smartphone,
  type LucideIcon,
} from "lucide-react";

/** Pictures only: which categories exist, and their names, come from the API. An admin can add
 * one at any time; it gets the helping hand until it has a picture here. */
const ICONS: Record<string, LucideIcon> = {
  catering: Utensils,
  decoration: PartyPopper,
  delivery: Package,
  dog_walking: Dog,
  driving: Car,
  event_staff: Users,
  gardening: Sprout,
  handyman: Wrench,
  home_cook: ChefHat,
  house_cleaning: Brush,
  lifeguard: LifeBuoy,
  movers_helper: Truck,
  office_help: Laptop,
  photo_video: Camera,
  promoter: Megaphone,
  retail_staff: Store,
  security_guard: Shield,
  senior_tech: Smartphone,
  tuition: BookOpen,
  warehouse: Boxes,
};

export function CategoryIcon({ code }: { code: string }) {
  const Icon = ICONS[code] ?? HandHelping;
  return <Icon size={24} aria-hidden />;
}
