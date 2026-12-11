import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex, crossDomain } from "@convex-dev/better-auth/plugins";
import { betterAuth } from "better-auth/minimal";

import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { query } from "./_generated/server";
import authConfig from "./auth.config";
import { deliverQuietly, emailEnabled, resetPasswordEmail, verifyEmailEmail } from "./lib/email";

const siteUrl = process.env.SITE_URL!;

export const authComponent = createClient<DataModel>(components.betterAuth);

function createAuth(ctx: GenericCtx<DataModel>) {
  // Password reset and address confirmation exist only once email is configured (lib/email.ts).
  const email = emailEnabled();
  return betterAuth({
    baseURL: process.env.CONVEX_SITE_URL,
    trustedOrigins: [siteUrl],
    database: authComponent.adapter(ctx),
    emailAndPassword: {
      enabled: true,
      // Confirming the address earns a badge; it is not needed to sign in.
      requireEmailVerification: false,
      ...(email && {
        sendResetPassword: async ({ user, token }: { user: { email: string }; token: string }) => {
          await deliverQuietly(resetPasswordEmail(user.email, token));
        },
      }),
    },
    ...(email && {
      emailVerification: {
        sendOnSignUp: true,
        expiresIn: 24 * 60 * 60,
        sendVerificationEmail: async ({ user, token }: { user: { email: string }; token: string }) => {
          await deliverQuietly(verifyEmailEmail(user.email, token));
        },
        // Copied to the public profile, which the seller's badge reads.
        afterEmailVerification: async (user: { id: string }) => {
          if ("runMutation" in ctx) await ctx.runMutation(internal.account.markEmailVerified, { userId: user.id });
        },
      },
    }),
    user: {
      deleteUser: {
        enabled: true,
        // Remove the user's listings, favorites and the rest before the account goes.
        beforeDelete: async (user) => {
          if ("runMutation" in ctx) await ctx.runMutation(internal.account.purgeUserData, { userId: user.id });
        },
      },
    },
    plugins: [
      crossDomain({ siteUrl }),
      convex({
        authConfig,
        jwksRotateOnTokenGenerationError: true,
      }),
    ],
  });
}

export { createAuth };

export const getCurrentUser = query({
  args: {},
  handler: async (ctx) => {
    return await authComponent.safeGetAuthUser(ctx);
  },
});
