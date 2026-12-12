import { ConvexError } from "convex/values";

import type { MutationCtx } from "../_generated/server";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Rule = {
  /** How the refusal starts, e.g. "Ai trimis prea multe mesaje". */
  told: string;
  /** Every window must have room: 30 a minute and 300 an hour. */
  windows: { max: number; per: number }[];
};

/**
 * How often one person may do each thing. Generous for a person, tight for a script: a seller
 * with ten photos per listing still publishes ten listings an hour.
 */
export const LIMITS = {
  listing: {
    told: "Ai publicat prea multe anunțuri",
    windows: [
      { max: 10, per: HOUR },
      { max: 30, per: DAY },
    ],
  },
  listingEdit: { told: "Ai modificat anunțurile de prea multe ori", windows: [{ max: 60, per: HOUR }] },
  upload: { told: "Ai încărcat prea multe fotografii", windows: [{ max: 300, per: HOUR }] },
  message: {
    told: "Ai trimis prea multe mesaje",
    windows: [
      { max: 30, per: MINUTE },
      { max: 300, per: HOUR },
    ],
  },
  conversation: {
    told: "Ai scris prea multor vânzători",
    windows: [
      { max: 20, per: HOUR },
      { max: 60, per: DAY },
    ],
  },
  offer: { told: "Ai făcut prea multe oferte", windows: [{ max: 10, per: HOUR }] },
  report: { told: "Ai trimis prea multe raportări", windows: [{ max: 20, per: HOUR }] },
  review: { told: "Ai scris prea multe recenzii", windows: [{ max: 10, per: HOUR }] },
  favorite: { told: "Ai salvat prea multe anunțuri", windows: [{ max: 60, per: MINUTE }] },
  savedSearch: { told: "Ai salvat prea multe căutări", windows: [{ max: 30, per: HOUR }] },
  profile: { told: "Ți-ai modificat profilul de prea multe ori", windows: [{ max: 30, per: HOUR }] },
  device: { told: "Ai schimbat notificările de prea multe ori", windows: [{ max: 30, per: HOUR }] },
  contact: { told: "Ne-ai scris de prea multe ori", windows: [{ max: 5, per: HOUR }] },
  /** Everyone without an account together, so the contact form cannot be used to fill the database. */
  contactVisitors: { told: "Am primit prea multe mesaje", windows: [{ max: 60, per: HOUR }] },
} satisfies Record<string, Rule>;

export type Limit = keyof typeof LIMITS;

/** Windows older than this are of no use to any limit (limits.ts deletes them). */
export const LONGEST_WINDOW_MS = DAY;

/** "20 de minute", "3 ore": Romanian puts "de" after numbers ending in 00 or 20 to 99. */
function amount(n: number, one: string, many: string) {
  if (n === 1) return one;
  const tail = n % 100;
  return tail === 0 || tail >= 20 ? `${n} de ${many}` : `${n} ${many}`;
}

function wait(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  if (minutes < 60) return amount(minutes, "un minut", "minute");
  return amount(Math.ceil(ms / HOUR), "o oră", "ore");
}

/**
 * Counts one more `name` for `subject` (a user id, or a key of our own for visitors) and refuses
 * once a window is full. The refusal throws, so the mutation that asked is rolled back and the
 * refused attempt is not counted.
 */
export async function limit(ctx: MutationCtx, name: Limit, subject: string) {
  const now = Date.now();
  const rule: Rule = LIMITS[name];
  for (const { max, per } of rule.windows) {
    const key = `${name}/${per}/${subject}`;
    const row = await ctx.db
      .query("rateLimits")
      .withIndex("by_key", (i) => i.eq("key", key))
      .unique();
    if (!row) {
      await ctx.db.insert("rateLimits", { key, windowStart: now, count: 1 });
    } else if (now - row.windowStart >= per) {
      await ctx.db.patch(row._id, { windowStart: now, count: 1 });
    } else if (row.count >= max) {
      throw new ConvexError(
        `${rule.told} într-un timp scurt. Încearcă din nou peste ${wait(row.windowStart + per - now)}.`,
      );
    } else {
      await ctx.db.patch(row._id, { count: row.count + 1 });
    }
  }
}
