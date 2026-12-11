import { api } from "@ofry/backend/convex/_generated/api";
import { useForm } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useState } from "react";
import z from "zod";

import { loadAuthClient, startAuth } from "@/lib/auth";
import { toast } from "@/lib/toast";

const signInSchema = z.object({
  name: z.string(),
  email: z.email("Adresa de email nu este validă"),
  password: z.string().min(8, "Parola trebuie să aibă cel puțin 8 caractere"),
});
const signUpSchema = signInSchema.extend({
  name: z.string().trim().min(2, "Numele trebuie să aibă cel puțin 2 caractere"),
});
const forgotSchema = signInSchema.extend({ password: z.string() });

const TITLES = { signIn: "Intră în cont", signUp: "Creează cont", forgot: "Ai uitat parola?" };

export function AuthCard({ onSuccess, intro }: { onSuccess?: () => void; intro?: string }) {
  const [mode, setMode] = useState<"signIn" | "signUp" | "forgot">("signIn");
  const isSignUp = mode === "signUp";
  // Password reset and the confirmation email exist only once email is configured on the server.
  const email = useQuery(api.emails.enabled) === true;

  const form = useForm({
    defaultValues: { name: "", email: "", password: "" },
    onSubmit: async ({ value }) => {
      const handlers = {
        onSuccess: () => {
          // The session is stored now: switch the app to Better Auth (lib/auth.tsx).
          void startAuth();
          toast.success(
            !isSignUp
              ? "Te-ai autentificat"
              : email
                ? "Cont creat. Ți-am trimis un email ca să îți confirmi adresa."
                : "Cont creat. Bine ai venit pe Ofry!",
          );
          onSuccess?.();
        },
        onError: (error: { error: { message?: string; statusText: string } }) => {
          toast.error(error.error.message || error.error.statusText);
        },
      };
      const authClient = await loadAuthClient();
      if (mode === "forgot") {
        const { error } = await authClient.requestPasswordReset({ email: value.email });
        if (error) {
          toast.error(error.message || "Nu am putut trimite emailul. Încearcă din nou.");
          return;
        }
        // The same answer whether or not the address has an account.
        toast.success("Dacă există un cont cu această adresă, ți-am trimis un link pentru o parolă nouă.");
        setMode("signIn");
        return;
      }
      if (isSignUp) {
        await authClient.signUp.email(
          { name: value.name.trim(), email: value.email, password: value.password },
          handlers,
        );
      } else {
        await authClient.signIn.email({ email: value.email, password: value.password }, handlers);
      }
    },
    validators: { onSubmit: isSignUp ? signUpSchema : mode === "forgot" ? forgotSchema : signInSchema },
  });

  const fields = [
    ...(isSignUp ? [{ name: "name" as const, label: "Nume", type: "text", autoComplete: "name" }] : []),
    { name: "email" as const, label: "Email", type: "email", autoComplete: "email" },
    ...(mode === "forgot"
      ? []
      : [
          {
            name: "password" as const,
            label: "Parolă",
            type: "password",
            autoComplete: isSignUp ? "new-password" : "current-password",
          },
        ]),
  ];

  return (
    <div className="panel mx-auto mt-10 w-full max-w-md p-6 sm:p-8">
      <h1 className="text-2xl font-bold">{TITLES[mode]}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "forgot"
          ? "Scrie adresa contului și îți trimitem un link pentru o parolă nouă."
          : (intro ?? "Publică anunțuri, salvează favorite și vorbește cu vânzătorii.")}
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void form.handleSubmit();
        }}
        className="mt-6 space-y-4"
      >
        {fields.map((f) => (
          <form.Field key={f.name} name={f.name}>
            {(field) => (
              <div>
                <label htmlFor={field.name} className="label">
                  {f.label}
                </label>
                <input
                  id={field.name}
                  name={field.name}
                  type={f.type}
                  autoComplete={f.autoComplete}
                  className="field"
                  value={field.state.value}
                  // Typing is the intent: fetch Better Auth's client before the submit needs it.
                  onFocus={() => void loadAuthClient()}
                  onBlur={field.handleBlur}
                  onChange={(e) => field.handleChange(e.target.value)}
                />
                {field.state.meta.errors.map((error, i) => (
                  <p key={i} className="mt-1 text-xs text-destructive">
                    {error?.message}
                  </p>
                ))}
              </div>
            )}
          </form.Field>
        ))}

        <form.Subscribe selector={(s) => ({ canSubmit: s.canSubmit, isSubmitting: s.isSubmitting })}>
          {({ canSubmit, isSubmitting }) => (
            <button type="submit" className="btn btn-primary w-full" disabled={!canSubmit || isSubmitting}>
              {isSubmitting ? "Se trimite..." : mode === "forgot" ? "Trimite linkul" : TITLES[mode]}
            </button>
          )}
        </form.Subscribe>
      </form>

      {email && mode !== "signUp" && (
        <p className="mt-4 text-center text-sm">
          <button
            type="button"
            className="font-medium text-muted-foreground underline underline-offset-4"
            onClick={() => setMode(mode === "forgot" ? "signIn" : "forgot")}
          >
            {mode === "forgot" ? "Înapoi la autentificare" : "Ai uitat parola?"}
          </button>
        </p>
      )}

      {isSignUp && (
        <p className="mt-4 text-center text-xs text-muted-foreground">
          Creând un cont accepți{" "}
          <Link to="/terms" className="underline underline-offset-2">
            Termenii
          </Link>{" "}
          și{" "}
          <Link to="/privacy" className="underline underline-offset-2">
            Politica de confidențialitate
          </Link>
          .
        </p>
      )}

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {isSignUp ? "Ai deja cont?" : "Nu ai cont?"}{" "}
        <button
          type="button"
          className="font-medium underline underline-offset-4"
          onClick={() => {
            form.reset();
            setMode(isSignUp ? "signIn" : "signUp");
          }}
        >
          {isSignUp ? "Intră în cont" : "Creează unul gratuit"}
        </button>
      </p>
    </div>
  );
}
