import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { lazy, Suspense } from "react";

import Loader from "@/components/loader";

// The sign-in form loads only for visitors who are signed out, not on every page of this layout.
const AuthCard = lazy(() => import("@/components/auth-card").then((m) => ({ default: m.AuthCard })));

/** Pages under this layout require an account; signing in renders the page in place. */
export const Route = createFileRoute("/_auth")({
  component: AuthLayout,
});

function AuthLayout() {
  return (
    <>
      <Authenticated>
        <Outlet />
      </Authenticated>
      <Unauthenticated>
        <div className="px-4">
          <Suspense fallback={<Loader />}>
            <AuthCard intro="Ai nevoie de un cont pentru a continua. Durează mai puțin de un minut." />
          </Suspense>
        </div>
      </Unauthenticated>
      <AuthLoading>
        <Loader />
      </AuthLoading>
    </>
  );
}
