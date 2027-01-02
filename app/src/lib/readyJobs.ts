/**
 * Ready-made jobs for "Post a gig", step 1. Only the lists and the rules are here; the words are
 * in src/i18n (`rj.<job>.t` title, `rj.<job>.d` description, `rd.<detail>`), so a missing
 * translation stops the build. Keys are the server's category codes; a category that isn't here
 * ("other", or a new one) gets the normal boxes.
 */
import type { StringKey } from "../i18n";

type JobId = Extract<StringKey, `rj.${string}.t`> extends `rj.${infer Id}.t` ? Id : never;
type DetailId = Extract<StringKey, `rd.${string}`> extends `rd.${infer Id}` ? Id : never;

interface Ready {
  jobs: readonly JobId[];
  /** Of the details in one group, only one can be on. */
  details: readonly (readonly DetailId[])[];
}

export const READY_JOBS: Readonly<Record<string, Ready>> = {
  house_cleaning: { jobs: ["full_house", "kitchen", "bathroom"], details: [["bhk1", "bhk2", "bhk3"], ["materials", "bring_materials"]] },
  home_cook: { jobs: ["one_meal", "full_day_meals", "small_party"], details: [["veg"], ["ingredients"]] },
  handyman: { jobs: ["pipe", "fitting", "furniture"], details: [["bring_tools"], ["parts"]] },
  movers_helper: { jobs: ["shifting", "load_unload", "heavy_item"], details: [["lift", "no_lift"]] },
  delivery: { jobs: ["parcel", "documents", "shop_orders"], details: [["own_bike"], ["fuel"]] },
  driving: { jobs: ["local_trip", "outstation", "airport"], details: [["automatic", "manual"]] },
  tuition: { jobs: ["school", "exam", "english"], details: [["at_home", "online"], ["books"]] },
  event_staff: { jobs: ["desk", "guests", "ushers"], details: [["uniform"], ["food"], ["standing"]] },
  catering: { jobs: ["serving", "kitchen_help", "cleanup"], details: [["food"], ["uniform"], ["veg_food"]] },
  decoration: { jobs: ["birthday", "wedding", "stage"], details: [["materials", "bring_materials"], ["clean_after"]] },
  photo_video: { jobs: ["event_photos", "event_video", "product_photos"], details: [["bring_camera"], ["edited"], ["indoor"]] },
  gardening: { jobs: ["garden", "planting", "grass"], details: [["tools", "bring_tools"], ["waste"]] },
  dog_walking: { jobs: ["walk_morning", "walk_evening", "walk_both"], details: [["small_dog", "large_dog"], ["leash"]] },
  senior_tech: { jobs: ["phone", "apps", "tv_wifi"], details: [["android", "iphone"], ["wifi"]] },
  security_guard: { jobs: ["guard_event", "guard_shop", "guard_night"], details: [["uniform"], ["food"], ["chair"]] },
  lifeguard: { jobs: ["pool_party", "swim_class", "pool_daily"], details: [["children"], ["safety_gear"]] },
  warehouse: { jobs: ["wh_loading", "wh_packing", "wh_stock"], details: [["heavy"], ["gloves"], ["food"]] },
  promoter: { jobs: ["leaflets", "shop_promo", "stall"], details: [["materials"], ["tshirt"], ["outdoor"]] },
  retail_staff: { jobs: ["billing", "sales", "shelves"], details: [["training"], ["food"], ["standing"]] },
  office_help: { jobs: ["data_entry", "filing", "reception"], details: [["computer", "bring_laptop"], ["food"]] },
};

export interface ReadyJob {
  id: string;
  title: StringKey;
  description: StringKey;
}

export const readyJobs = (category: string | null): ReadyJob[] =>
  (category ? (READY_JOBS[category]?.jobs ?? []) : []).map((id) => ({ id, title: `rj.${id}.t`, description: `rj.${id}.d` }));

export const detailGroups = (category: string | null): StringKey[][] =>
  (category ? (READY_JOBS[category]?.details ?? []) : []).map((group) => group.map((id): StringKey => `rd.${id}`));

/** "All categories" on My gigs: the form opens with the full list. Not a category code. */
export const ALL = "all";
export const newGigHref = (category: string): string => `/jobs/new?category=${category}`;

const lines = (text: string) => text.split("\n");

/** On = the description has exactly this line, so the chips can never say something the text doesn't. */
export const hasDetail = (description: string, detail: string): boolean => lines(description).includes(detail);

const without = (description: string, details: readonly string[]) =>
  lines(description)
    .filter((l) => !details.includes(l))
    .join("\n");

/** Adds the line, or takes only that line out. `group`: the details that can't be on together. */
export function toggleDetail(description: string, detail: string, group: readonly string[]): string {
  if (hasDetail(description, detail)) return without(description, [detail]);
  const text = without(description, group).trimEnd();
  return text ? `${text}\n${detail}` : detail;
}

export interface GigText {
  title: string;
  description: string;
}

/**
 * Would replacing the text lose something the client wrote? `filled` is what a ready-made job put
 * there (null: nothing did). Tapped details don't count: they are one tap to put back.
 */
export function wroteText(now: GigText, filled: GigText | null, details: readonly string[]): boolean {
  const title = now.title.trim();
  const description = without(now.description, details).trim();
  return title !== (filled?.title ?? "") || description !== (filled?.description ?? "");
}
