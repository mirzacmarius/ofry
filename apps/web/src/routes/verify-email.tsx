import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import Loader from "@/components/loader";
import { loadAuthClient } from "@/lib/auth";

/** Where the link in the "confirm your address" email leads (convex/lib/email.ts). */
export const Route = createFileRoute("/verify-email")({
  validateSearch: (raw: Record<string, unknown>): { token?: string } => ({
    token: typeof raw.token === "string" ? raw.token : undefined,
  }),
  component: VerifyEmailPage,
  head: () => ({ meta: [{ title: "Confirmă adresa · Ofry.ro" }] }),
});

/** One request per token, also when React runs the effect twice in development. */
const started = new Map<string, Promise<boolean>>();
function verify(token: string) {
  let request = started.get(token);
  if (!request) {
    request = loadAuthClient()
      .then((client) => client.verifyEmail({ query: { token } }))
      .then(
        ({ error }) => !error,
        () => false,
      );
    started.set(token, request);
  }
  return request;
}

function VerifyEmailPage() {
  const { token } = Route.useSearch();
  const [confirmed, setConfirmed] = useState<boolean | undefined>(token ? undefined : false);

  useEffect(() => {
    if (token) void verify(token).then(setConfirmed);
  }, [token]);

  if (confirmed === undefined) return <Loader />;
  return (
    <div className="px-4">
      <div className="panel mx-auto mt-10 w-full max-w-md p-6 sm:p-8">
        <h1 className="text-2xl font-bold">{confirmed ? "Adresa a fost confirmată" : "Linkul nu mai este valabil"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {confirmed
            ? "Mulțumim. Pe profilul tău apare acum că adresa de email este confirmată."
            : "Un link de confirmare ține o zi. Cere altul din Contul meu."}
        </p>
        <Link to={confirmed ? "/" : "/account"} className="btn btn-primary mt-6 w-full">
          {confirmed ? "Mergi la anunțuri" : "Deschide Contul meu"}
        </Link>
      </div>
    </div>
  );
}
