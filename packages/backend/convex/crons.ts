import { cronJobs } from "convex/server";

import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("expire listings", { hours: 1 }, internal.listings.expire, {});
crons.interval("count categories", { minutes: 10 }, internal.listings.recountCategories, {});
crons.interval("prune rate limits", { hours: 6 }, internal.limits.prune, {});

export default crons;
