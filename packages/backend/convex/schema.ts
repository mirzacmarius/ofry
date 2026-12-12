import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const listingStatus = v.union(v.literal("active"), v.literal("sold"), v.literal("inactive"));
export const messageKind = v.union(v.literal("text"), v.literal("offer"), v.literal("image"));
export const offerStatus = v.union(v.literal("pending"), v.literal("accepted"), v.literal("declined"));
export const reportReason = v.union(
  v.literal("fraud"),
  v.literal("sold"),
  v.literal("duplicate"),
  v.literal("wrong_category"),
  v.literal("prohibited"),
  v.literal("other"),
);
export const notificationKind = v.union(
  v.literal("offer"),
  v.literal("offer_answer"),
  v.literal("price_drop"),
  v.literal("saved_search"),
  v.literal("expiring"),
  /** To a seller: a listing was hidden or shown again, or the account was suspended or restored. */
  v.literal("moderation"),
  /** To a moderator: something waits on the moderation page. */
  v.literal("review"),
);
/** The filters of a search, as in the /search URL. */
export const searchParams = {
  q: v.optional(v.string()),
  category: v.optional(v.string()),
  subcategory: v.optional(v.string()),
  county: v.optional(v.string()),
  condition: v.optional(v.union(v.literal("new"), v.literal("used"))),
  minPrice: v.optional(v.number()),
  maxPrice: v.optional(v.number()),
  minYear: v.optional(v.number()),
  maxYear: v.optional(v.number()),
  maxMileage: v.optional(v.number()),
  fuel: v.optional(v.string()),
  gearbox: v.optional(v.string()),
  minRooms: v.optional(v.number()),
  minArea: v.optional(v.number()),
  maxArea: v.optional(v.number()),
  make: v.optional(v.string()),
  model: v.optional(v.string()),
  /** A town of `county`, as lib/localities.ts spells it. */
  city: v.optional(v.string()),
};
export const listingCondition = v.union(v.literal("new"), v.literal("used"));

export const listingFields = {
  title: v.string(),
  description: v.string(),
  /** Price in whole RON. 0 means "free". */
  price: v.number(),
  negotiable: v.boolean(),
  category: v.string(),
  subcategory: v.string(),
  condition: v.optional(listingCondition),
  county: v.string(),
  city: v.string(),
  images: v.array(v.id("_storage")),
  /** 400 px copies of `images` for cards and thumbnails, in the same order; null where none could be made. Missing on older listings. */
  thumbs: v.optional(v.array(v.union(v.id("_storage"), v.null()))),
  phone: v.optional(v.string()),
  // Category specific attributes
  year: v.optional(v.number()),
  mileage: v.optional(v.number()),
  fuel: v.optional(v.string()),
  gearbox: v.optional(v.string()),
  rooms: v.optional(v.number()),
  area: v.optional(v.number()),
  /** Cars only (lib/cars.ts): a make from the list or "Altă marcă", and its model. */
  make: v.optional(v.string()),
  model: v.optional(v.string()),
};

export default defineSchema({
  /**
   * Figures worked out on a schedule rather than on every visit (crons.ts): `categoryCounts`
   * holds the active listings per category for the home page's tiles.
   */
  siteStats: defineTable({
    key: v.string(),
    counts: v.record(v.string(), v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  /** One-off changes to stored data and how far each got (migrations.ts). */
  migrations: defineTable({
    name: v.string(),
    done: v.boolean(),
    /** Where the next batch starts; null before the first. */
    cursor: v.union(v.string(), v.null()),
    updatedAt: v.number(),
  }).index("by_name", ["name"]),

  listings: defineTable({
    ...listingFields,
    sellerId: v.string(),
    sellerName: v.string(),
    status: listingStatus,
    /** Views counted before `listingViews` existed; the live count is in `listingViews` (see lib/views.ts). */
    views: v.number(),
    /** What the full text search index reads, lowercase and without diacritics (lib/searchText.ts). */
    searchText: v.string(),
    /** Price before the latest reduction, shown crossed out. Cleared when the price goes back up. */
    previousPrice: v.optional(v.number()),
    priceDroppedAt: v.optional(v.number()),
    /** Active listings are hidden after this time unless renewed. Missing means never. */
    expiresAt: v.optional(v.number()),
    /** Set once the "expires soon" notification went out for the current period. */
    expiryNotified: v.optional(v.boolean()),
    /** Set when the listing was switched off because it expired. */
    expiredAt: v.optional(v.number()),
    /**
     * Set when the listing was hidden after reports, by a moderator or with its seller's suspension
     * (moderation.ts). A hidden listing is inactive and only a moderator can show it again.
     */
    hiddenAt: v.optional(v.number()),
    /** The status the listing had when it was hidden, and returns to when shown again. */
    hiddenFrom: v.optional(listingStatus),
  })
    .index("by_status", ["status"])
    .index("by_status_category", ["status", "category"])
    .index("by_status_category_subcategory", ["status", "category", "subcategory"])
    .index("by_status_price", ["status", "price"])
    .index("by_status_category_price", ["status", "category", "price"])
    .index("by_seller", ["sellerId"])
    .index("by_seller_status", ["sellerId", "status"])
    .index("by_status_expires", ["status", "expiresAt"])
    .index("by_status_make", ["status", "make"])
    .index("by_status_make_model", ["status", "make", "model"])
    .index("by_hidden", ["hiddenAt"])
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["status", "category", "county"],
    }),

  /** Public seller profile, next to the Better Auth user (which holds name and email). */
  profiles: defineTable({
    userId: v.string(),
    phone: v.optional(v.string()),
    county: v.optional(v.string()),
    city: v.optional(v.string()),
    bio: v.optional(v.string()),
    avatarId: v.optional(v.id("_storage")),
    /** Set once the user confirmed their address from the link we emailed (auth.ts). */
    emailVerified: v.optional(v.boolean()),
    /** False when the user switched off emails about messages and listings. Missing means on. */
    emailNotifications: v.optional(v.boolean()),
    /** Set while a moderator has suspended the account: it cannot publish, write, review or report. */
    suspendedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_suspended", ["suspendedAt"]),

  /** Total views per listing, kept off the listing so a view does not re-run every query over listings. */
  listingViews: defineTable({
    listingId: v.id("listings"),
    views: v.number(),
  }).index("by_listing", ["listingId"]),

  /** Views per listing per day (day = days since 1970, UTC), for the seller charts. */
  dailyViews: defineTable({
    listingId: v.id("listings"),
    sellerId: v.string(),
    day: v.number(),
    views: v.number(),
  })
    .index("by_listing_day", ["listingId", "day"])
    .index("by_seller_day", ["sellerId", "day"]),

  favorites: defineTable({
    userId: v.string(),
    listingId: v.id("listings"),
  })
    .index("by_user", ["userId"])
    .index("by_user_listing", ["userId", "listingId"])
    .index("by_listing", ["listingId"]),

  conversations: defineTable({
    listingId: v.id("listings"),
    listingTitle: v.string(),
    buyerId: v.string(),
    buyerName: v.string(),
    sellerId: v.string(),
    sellerName: v.string(),
    lastMessage: v.string(),
    lastMessageAt: v.number(),
    lastSenderId: v.string(),
    buyerLastReadAt: v.number(),
    sellerLastReadAt: v.number(),
    /** When each side was last emailed about unread messages here (emails.ts). */
    buyerEmailedAt: v.optional(v.number()),
    sellerEmailedAt: v.optional(v.number()),
  })
    .index("by_buyer", ["buyerId", "lastMessageAt"])
    .index("by_seller", ["sellerId", "lastMessageAt"])
    .index("by_listing_buyer", ["listingId", "buyerId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.string(),
    body: v.string(),
    /** Missing means a plain text message. */
    kind: v.optional(messageKind),
    /** For kind "offer": the amount in lei and what the seller answered. */
    offerAmount: v.optional(v.number()),
    offerStatus: v.optional(offerStatus),
    /** For kind "image": the uploaded photo. */
    imageId: v.optional(v.id("_storage")),
  }).index("by_conversation", ["conversationId"]),

  savedSearches: defineTable({
    userId: v.string(),
    ...searchParams,
    /** Send a notification when new listings match. */
    notify: v.boolean(),
    /** Listings that matched since the user last opened this search. */
    newCount: v.number(),
    lastSeenAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_category", ["category"]),

  notifications: defineTable({
    userId: v.string(),
    kind: notificationKind,
    title: v.string(),
    body: v.string(),
    listingId: v.optional(v.id("listings")),
    conversationId: v.optional(v.id("conversations")),
    savedSearchId: v.optional(v.id("savedSearches")),
    /** How many events this row stands for (new matches are grouped). */
    count: v.optional(v.number()),
    read: v.boolean(),
    /** Updated when a grouped notification gets a new event. */
    at: v.number(),
  })
    .index("by_user", ["userId", "at"])
    .index("by_user_read", ["userId", "read", "at"])
    .index("by_saved_search", ["savedSearchId", "read"]),

  /** A buyer's review of a seller, one per conversation. */
  reviews: defineTable({
    sellerId: v.string(),
    reviewerId: v.string(),
    reviewerName: v.string(),
    conversationId: v.id("conversations"),
    listingTitle: v.string(),
    rating: v.number(),
    text: v.string(),
  })
    .index("by_seller", ["sellerId"])
    .index("by_conversation", ["conversationId"])
    .index("by_reviewer", ["reviewerId"]),

  /** Messages sent through the contact page, read on the moderation page. */
  contactMessages: defineTable({
    name: v.string(),
    email: v.string(),
    topic: v.string(),
    body: v.string(),
    userId: v.optional(v.string()),
    /** Set once a moderator dealt with the message. */
    handledAt: v.optional(v.number()),
  }).index("by_handled", ["handledAt"]),

  reports: defineTable({
    listingId: v.id("listings"),
    reporterId: v.string(),
    reason: reportReason,
    details: v.string(),
    /** Set once a moderator decided about the listing. Open reports are the ones without it. */
    resolvedAt: v.optional(v.number()),
  })
    .index("by_listing", ["listingId"])
    .index("by_reporter_listing", ["reporterId", "listingId"])
    .index("by_resolved", ["resolvedAt"]),

  /** One person stopped another from writing to them (blocks.ts). Neither can message the other. */
  blocks: defineTable({
    blockerId: v.string(),
    blockedId: v.string(),
    /** The blocked person's name when it happened, for the list in the account. */
    blockedName: v.string(),
  })
    .index("by_pair", ["blockerId", "blockedId"])
    .index("by_blocked", ["blockedId"]),

  /** How often someone did a limited thing in the current window (lib/rateLimit.ts). */
  rateLimits: defineTable({
    /** The limit, its window and who: "message/60000/user-id". */
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_window", ["windowStart"]),

  /**
   * The key pair that names this server to the browsers' push services (pushNode.ts): one row,
   * created by the deploy, read only by internal functions. The public half goes to browsers.
   */
  pushKeys: defineTable({
    /** The P-256 public key, uncompressed, base64url: what a browser subscribes with. */
    publicKey: v.string(),
    /** The private key, base64url. Never leaves the server. */
    privateKey: v.string(),
  }),

  /** A browser on a device where the user switched notifications on (push.ts). */
  pushSubscriptions: defineTable({
    userId: v.string(),
    /** The address the browser's push service gave this browser. */
    endpoint: v.string(),
    /** The browser's keys, base64url: a notification is encrypted so only this browser can read it. */
    p256dh: v.string(),
    auth: v.string(),
  })
    .index("by_user", ["userId"])
    .index("by_endpoint", ["endpoint"]),
});
