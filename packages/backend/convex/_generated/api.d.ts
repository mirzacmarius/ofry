/* eslint-disable */
  /**
   * Generated `api` utility.
   *
   * THIS CODE IS AUTOMATICALLY GENERATED.
   *
   * To regenerate, run `npx convex dev`.
   * @module
   */
  
  import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";
  import type * as account from "../account.js";
import type * as auth from "../auth.js";
import type * as blocks from "../blocks.js";
import type * as contact from "../contact.js";
import type * as crons from "../crons.js";
import type * as emails from "../emails.js";
import type * as favorites from "../favorites.js";
import type * as files from "../files.js";
import type * as healthCheck from "../healthCheck.js";
import type * as http from "../http.js";
import type * as lib_blocks from "../lib/blocks.js";
import type * as lib_carMatch from "../lib/carMatch.js";
import type * as lib_cards from "../lib/cards.js";
import type * as lib_cars from "../lib/cars.js";
import type * as lib_constants from "../lib/constants.js";
import type * as lib_email from "../lib/email.js";
import type * as lib_localities from "../lib/localities.js";
import type * as lib_localityMatch from "../lib/localityMatch.js";
import type * as lib_moderation from "../lib/moderation.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_placeholder from "../lib/placeholder.js";
import type * as lib_priceBand from "../lib/priceBand.js";
import type * as lib_profile from "../lib/profile.js";
import type * as lib_push from "../lib/push.js";
import type * as lib_rateLimit from "../lib/rateLimit.js";
import type * as lib_searchMatch from "../lib/searchMatch.js";
import type * as lib_searchText from "../lib/searchText.js";
import type * as lib_seedData from "../lib/seedData.js";
import type * as lib_seo from "../lib/seo.js";
import type * as lib_session from "../lib/session.js";
import type * as limits from "../limits.js";
import type * as listings from "../listings.js";
import type * as messages from "../messages.js";
import type * as migrations from "../migrations.js";
import type * as moderation from "../moderation.js";
import type * as notifications from "../notifications.js";
import type * as photos from "../photos.js";
import type * as push from "../push.js";
import type * as pushNode from "../pushNode.js";
import type * as reports from "../reports.js";
import type * as reviews from "../reviews.js";
import type * as savedSearches from "../savedSearches.js";
import type * as seed from "../seed.js";
import type * as seo from "../seo.js";

  /**
   * A utility for referencing Convex functions in your app's API.
   *
   * Usage:
   * ```js
   * const myFunctionReference = api.myModule.myFunction;
   * ```
   */
  declare const fullApi: ApiFromModules<{
    "account": typeof account,
"auth": typeof auth,
"blocks": typeof blocks,
"contact": typeof contact,
"crons": typeof crons,
"emails": typeof emails,
"favorites": typeof favorites,
"files": typeof files,
"healthCheck": typeof healthCheck,
"http": typeof http,
"lib/blocks": typeof lib_blocks,
"lib/carMatch": typeof lib_carMatch,
"lib/cards": typeof lib_cards,
"lib/cars": typeof lib_cars,
"lib/constants": typeof lib_constants,
"lib/email": typeof lib_email,
"lib/localities": typeof lib_localities,
"lib/localityMatch": typeof lib_localityMatch,
"lib/moderation": typeof lib_moderation,
"lib/notify": typeof lib_notify,
"lib/placeholder": typeof lib_placeholder,
"lib/priceBand": typeof lib_priceBand,
"lib/profile": typeof lib_profile,
"lib/push": typeof lib_push,
"lib/rateLimit": typeof lib_rateLimit,
"lib/searchMatch": typeof lib_searchMatch,
"lib/searchText": typeof lib_searchText,
"lib/seedData": typeof lib_seedData,
"lib/seo": typeof lib_seo,
"lib/session": typeof lib_session,
"limits": typeof limits,
"listings": typeof listings,
"messages": typeof messages,
"migrations": typeof migrations,
"moderation": typeof moderation,
"notifications": typeof notifications,
"photos": typeof photos,
"push": typeof push,
"pushNode": typeof pushNode,
"reports": typeof reports,
"reviews": typeof reviews,
"savedSearches": typeof savedSearches,
"seed": typeof seed,
"seo": typeof seo,
  }>;
  export declare const api: FilterApi<typeof fullApi, FunctionReference<any, "public">>;
  export declare const internal: FilterApi<typeof fullApi, FunctionReference<any, "internal">>;
  
export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
};
