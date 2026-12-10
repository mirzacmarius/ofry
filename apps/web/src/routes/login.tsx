import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useConvexAuth } from "convex/react";
import { useEffect } from "react";

import { AuthCard } from "@/components/auth-card";

export const Route = createFileRoute("/login")({
  validateSearch: (raw: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof raw.redirect === "string" ? raw.redirect : undefined,
  }),
  component: LoginPage,
});

function LoginPage() {
  const { redirect } = Route.useSearch();
  const navigate = useNavigate();
  const { isAuthenticated } = useConvexAuth();
  // Only allow same-site redirects.
  const target = redirect?.startsWith("/") && !redirect.startsWith("//") ? redirect : "/";

  useEffect(() => {
    if (isAuthenticated) void navigate({ href: target, replace: true });
  }, [isAuthenticated, navigate, target]);

  return (
    <div className="px-4">
      <AuthCard />
    </div>
  );
}
