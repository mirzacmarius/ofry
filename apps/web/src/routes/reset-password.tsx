import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { loadAuthClient } from "@/lib/auth";
import { toast } from "@/lib/toast";

/** Where the link in the "reset your password" email leads (convex/lib/email.ts). */
export const Route = createFileRoute("/reset-password")({
  validateSearch: (raw: Record<string, unknown>): { token?: string } => ({
    token: typeof raw.token === "string" ? raw.token : undefined,
  }),
  component: ResetPasswordPage,
  head: () => ({ meta: [{ title: "Parolă nouă · Ofry.ro" }] }),
});

function ResetPasswordPage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(!token);

  return (
    <div className="px-4">
      <div className="panel mx-auto mt-10 w-full max-w-md p-6 sm:p-8">
        <h1 className="text-2xl font-bold">{expired ? "Linkul nu mai este valabil" : "Alege o parolă nouă"}</h1>
        {expired ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              Un link de resetare ține o oră și poate fi folosit o singură dată. Cere altul din pagina de autentificare.
            </p>
            <Link to="/login" className="btn btn-primary mt-6 w-full">
              Mergi la autentificare
            </Link>
          </>
        ) : (
          <form
            className="mt-6 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (password.length < 8) return toast.error("Parola trebuie să aibă cel puțin 8 caractere.");
              setBusy(true);
              const { error } = await (await loadAuthClient()).resetPassword({ newPassword: password, token });
              setBusy(false);
              if (error) return setExpired(true);
              toast.success("Parola a fost schimbată. Intră în cont cu cea nouă.");
              void navigate({ to: "/login" });
            }}
          >
            <div>
              <label htmlFor="new-password" className="label">
                Parola nouă
              </label>
              <input
                id="new-password"
                type="password"
                className="field"
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onFocus={() => void loadAuthClient()}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary w-full" disabled={busy || !password}>
              {busy ? "Se salvează..." : "Salvează parola"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
