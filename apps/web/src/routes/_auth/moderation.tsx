import { api } from "@ofry/backend/convex/_generated/api";
import type { Id } from "@ofry/backend/convex/_generated/dataModel";
import { REPORT_REASONS } from "@ofry/backend/convex/lib/constants";
import { Tabs } from "@ofry/ui/components/ofry-forms";
import { Avatar, ListingRow } from "@ofry/ui/components/ofry-market";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { Ban, Check, EyeOff, Flag, Mail, ShieldCheck, Undo2 } from "lucide-react";
import { type ReactNode, useState } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import Loader from "@/components/loader";
import { errorMessage, timeAgo } from "@/lib/format";
import { toast } from "@/lib/toast";

export const Route = createFileRoute("/_auth/moderation")({
  component: ModerationPage,
  head: () => ({ meta: [{ title: "Moderare · Ofry.ro" }] }),
});

type Board = NonNullable<ReturnType<typeof useBoard>>;
type Listing = Board["hidden"][number];
type Tab = "cases" | "hidden" | "messages" | "suspended";

const useBoard = () => useQuery(api.moderation.board);

const REASON = new Map<string, string>(REPORT_REASONS.map((r) => [r.value, r.label]));
const STATUS = { active: "Activ", sold: "Vândut", inactive: "Dezactivat" } as const;

function Nothing({ children }: { children: ReactNode }) {
  return (
    <EmptyState icon={<ShieldCheck />} title="Nimic de verificat">
      {children}
    </EmptyState>
  );
}

/** A listing on the board: what it is, whose it is, and the moderator's buttons under it. */
function ListingCase({ listing, children, actions }: { listing: Listing; children?: ReactNode; actions: ReactNode }) {
  return (
    <li className="panel p-3 sm:p-4">
      <Link
        to="/listing/$id"
        params={{ id: listing._id }}
        className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
      >
        <ListingRow
          image={listing.imageUrl}
          title={listing.title}
          price={listing.price}
          badges={
            <>
              <span className={listing.hiddenAt === undefined ? "badge badge-brand" : "badge badge-dark"}>
                {listing.hiddenAt === undefined ? STATUS[listing.status] : "Ascuns"}
              </span>
              {listing.sellerSuspended && <span className="badge">Cont suspendat</span>}
            </>
          }
          meta={`${listing.sellerName} · ${listing.city}`}
        />
      </Link>
      {children}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">{actions}</div>
    </li>
  );
}

function ModerationPage() {
  const board = useBoard();
  const decide = useMutation(api.moderation.decide);
  const suspend = useMutation(api.moderation.suspend);
  const handleMessage = useMutation(api.moderation.handleMessage);
  const [tab, setTab] = useState<Tab>("cases");
  const [suspending, setSuspending] = useState<{ userId: string; name: string }>();

  if (board === undefined) return <Loader />;
  if (board === null) return <p className="p-10 text-center text-muted-foreground">Pagina nu a fost găsită.</p>;

  const run = async (fn: () => Promise<unknown>, success: string) => {
    try {
      await fn();
      toast.success(success);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const keep = (listingId: Id<"listings">, hidden: boolean) =>
    run(() => decide({ listingId, keep: true }), hidden ? "Anunțul este din nou pe site" : "Anunț păstrat");
  const hide = (listingId: Id<"listings">) => run(() => decide({ listingId, keep: false }), "Anunț ascuns");

  const sellerActions = (listing: Listing) => (
    <>
      <Link to="/seller/$id" params={{ id: listing.sellerId }} className="btn btn-ghost btn-sm">
        Profilul vânzătorului
      </Link>
      {!listing.sellerSuspended && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => setSuspending({ userId: listing.sellerId, name: listing.sellerName })}
        >
          <Ban /> Suspendă contul
        </button>
      )}
    </>
  );

  const lists: Record<Tab, ReactNode> = {
    cases:
      board.cases.length === 0 ? (
        <Nothing>
          Aici apar anunțurile raportate. După trei raportări un anunț se ascunde singur până îl verifici.
        </Nothing>
      ) : (
        <ul className="space-y-3">
          {board.cases.map(({ listing, reports }) => {
            const hidden = listing.hiddenAt !== undefined;
            return (
              <ListingCase
                key={listing._id}
                listing={listing}
                actions={
                  <>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => keep(listing._id, hidden)}>
                      {hidden ? <Undo2 /> : <Check />} {hidden ? "Arată din nou" : "Păstrează pe site"}
                    </button>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => hide(listing._id)}>
                      <EyeOff /> {hidden ? "Lasă ascuns" : "Ascunde anunțul"}
                    </button>
                    {sellerActions(listing)}
                  </>
                }
              >
                <ul className="mt-3 space-y-2">
                  {reports.map((r) => (
                    <li key={r._id} className="surface rounded-xl px-3 py-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Flag className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="font-medium">{REASON.get(r.reason) ?? r.reason}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{timeAgo(r.at)}</span>
                      </div>
                      {r.details && <p className="mt-1 break-words whitespace-pre-wrap">{r.details}</p>}
                    </li>
                  ))}
                </ul>
              </ListingCase>
            );
          })}
        </ul>
      ),
    hidden:
      board.hidden.length === 0 ? (
        <Nothing>Aici rămân anunțurile pe care le-ai ascuns, ca să le poți arăta din nou.</Nothing>
      ) : (
        <ul className="space-y-3">
          {board.hidden.map((listing) => (
            <ListingCase
              key={listing._id}
              listing={listing}
              actions={
                <>
                  {!listing.sellerSuspended && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => keep(listing._id, true)}>
                      <Undo2 /> Arată din nou
                    </button>
                  )}
                  {sellerActions(listing)}
                </>
              }
            />
          ))}
        </ul>
      ),
    messages:
      board.messages.length === 0 ? (
        <Nothing>Aici apar mesajele trimise din pagina Contact.</Nothing>
      ) : (
        <ul className="space-y-3">
          {board.messages.map((m) => (
            <li key={m._id} className="panel p-4">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-semibold">{m.name}</span>
                <span className="badge">{m.topic}</span>
                <span className="ml-auto text-xs text-muted-foreground">{timeAgo(m._creationTime)}</span>
              </div>
              <p className="mt-2 text-sm break-words whitespace-pre-wrap">{m.body}</p>
              <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                <a href={`mailto:${m.email}`} className="btn btn-primary btn-sm">
                  <Mail /> Răspunde la {m.email}
                </a>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => run(() => handleMessage({ id: m._id, handled: true }), "Mesaj rezolvat")}
                >
                  <Check /> Rezolvat
                </button>
              </div>
            </li>
          ))}
        </ul>
      ),
    suspended:
      board.suspended.length === 0 ? (
        <Nothing>Niciun cont nu este suspendat.</Nothing>
      ) : (
        <ul className="panel divide-y divide-border px-4">
          {board.suspended.map((p) => (
            <li key={p.userId} className="flex items-center gap-3 py-3">
              <Avatar name={p.name} size="md" />
              <div className="min-w-0 flex-1">
                <Link to="/seller/$id" params={{ id: p.userId }} className="block truncate font-medium hover:underline">
                  {p.name}
                </Link>
                {p.since !== undefined && (
                  <div className="text-xs text-muted-foreground">Suspendat {timeAgo(p.since)}</div>
                )}
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => run(() => suspend({ userId: p.userId, suspended: false }), "Cont reactivat")}
              >
                <Undo2 /> Reactivează contul
              </button>
            </li>
          ))}
        </ul>
      ),
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="mb-5 text-heading font-semibold">Moderare</h1>
      <Tabs<Tab>
        className="mb-5"
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: "cases", label: "Raportări", count: board.cases.length },
          { value: "hidden", label: "Ascunse", count: board.hidden.length },
          { value: "messages", label: "Mesaje", count: board.messages.length },
          { value: "suspended", label: "Conturi suspendate", count: board.suspended.length },
        ]}
      />
      {lists[tab]}
      <ConfirmDialog
        open={!!suspending}
        onClose={() => setSuspending(undefined)}
        onConfirm={() =>
          suspending && run(() => suspend({ userId: suspending.userId, suspended: true }), "Cont suspendat")
        }
        icon={<Ban />}
        title={`Suspenzi contul ${suspending?.name ?? ""}?`}
        confirmLabel="Suspendă contul"
        danger
      >
        Anunțurile acestui cont ies de pe site, iar contul nu mai poate publica, scrie, evalua sau raporta. Îl poți
        reactiva din „Conturi suspendate”.
      </ConfirmDialog>
    </div>
  );
}
