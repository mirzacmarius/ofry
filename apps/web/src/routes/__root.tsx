import { Toaster } from "@ofry/ui/components/sonner";
import { HeadContent, Link, Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";

import { BottomNav } from "@/components/bottom-nav";
import Header from "@/components/header";
import { Logo } from "@/components/logo";
import { ThemeProvider } from "@/components/theme-provider";

import "../index.css";

export interface RouterAppContext {}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  notFoundComponent: NotFound,
  head: () => ({
    meta: [
      { title: "Ofry.ro: anunțuri gratuite din toată România" },
      {
        name: "description",
        content:
          "Cumpără și vinde pe Ofry: imobiliare, mașini, electronice, mobilă, locuri de muncă și servicii în toată România.",
      },
    ],
    links: [{ rel: "icon", href: "/favicon.ico" }],
  }),
});

function NotFound() {
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <h1 className="text-title font-semibold">Pagina nu există</h1>
      <p className="mt-2 text-muted-foreground">Poate anunțul a fost șters sau linkul este greșit.</p>
      <Link to="/" className="btn btn-primary mt-6">
        Înapoi la prima pagină
      </Link>
    </div>
  );
}

/** Read when the app loads, not on every render. */
const YEAR = new Date().getFullYear();

const FOOTER_LINKS = [
  { to: "/help", label: "Ajutor" },
  { to: "/terms", label: "Termeni" },
  { to: "/privacy", label: "Confidențialitate" },
  { to: "/contact", label: "Contact" },
] as const;

function Footer() {
  return (
    <footer className="mt-16 border-t border-border pb-20 md:pb-0">
      <div className="container-page flex flex-col gap-4 py-8 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between">
        <span className="flex items-center gap-3">
          <Logo className="text-xl text-foreground" />© {YEAR} Ofry.ro
        </span>
        <nav aria-label="Informații" className="flex flex-wrap gap-x-5 gap-y-2">
          {FOOTER_LINKS.map((l) => (
            <Link key={l.label} to={l.to} className="hover:text-foreground hover:underline">
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}

function RootComponent() {
  return (
    <>
      <HeadContent />
      <ThemeProvider attribute="class" defaultTheme="light" disableTransitionOnChange storageKey="ofry-theme">
        <div className="flex min-h-svh flex-col">
          <Header />
          <main className="flex-1">
            <Outlet />
          </main>
          <Footer />
          <BottomNav />
        </div>
        <Toaster richColors position="top-center" />
      </ThemeProvider>
      {import.meta.env.DEV && <TanStackRouterDevtools position="bottom-left" />}
    </>
  );
}
