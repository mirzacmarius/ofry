// The queries a public page shows first, shared by the pages and the script index.html runs
// before the app (first-view.ts in apps/web). The pages must ask for exactly these arguments,
// or the early answer would not match what they subscribe to.

/** How many of the newest listings the home page shows. */
export const HOME_LATEST_LIMIT = 16;

/** Listings per page of search results. */
export const SEARCH_PAGE_SIZE = 24;
