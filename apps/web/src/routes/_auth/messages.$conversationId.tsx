import { api } from "@ofry/backend/convex/_generated/api";
import type { Id } from "@ofry/backend/convex/_generated/dataModel";
import { ChatComposer, DateDivider, MessageBubble, OfferBubble, QuickReplies } from "@ofry/ui/components/ofry-chat";
import { Alert } from "@ofry/ui/components/ofry-feedback";
import { Avatar } from "@ofry/ui/components/ofry-market";
import { cn } from "@ofry/ui/lib/utils";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, Ban, HandCoins, ImageOff, Loader2, Star } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import Loader from "@/components/loader";
import { OfferDialog } from "@/components/offer-dialog";
import { ReviewDialog } from "@/components/review-dialog";
import { clockTime, dayLabel, errorMessage, formatPrice, uploadErrorMessage } from "@/lib/format";
import { toast } from "@/lib/toast";
import { uploadImage } from "@/lib/upload";

export const Route = createFileRoute("/_auth/messages/$conversationId")({
  component: ConversationPage,
});

const REPLIES = {
  buyer: ["Mai este disponibil?", "Care e prețul final?", "Unde se poate ridica?", "Se poate livra?"],
  seller: ["Da, e disponibil.", "Prețul e ușor negociabil.", "Când poți trece să-l vezi?", "Pot trimite prin curier."],
} as const;

function ConversationPage() {
  const { conversationId } = Route.useParams();
  const thread = useQuery(api.messages.thread, { conversationId });
  const review = useQuery(api.reviews.forConversation, thread ? { conversationId: thread._id } : "skip");
  const [reviewing, setReviewing] = useState(false);
  const send = useMutation(api.messages.send);
  const sendImage = useMutation(api.messages.sendImage);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const respond = useMutation(api.messages.respondToOffer);
  const markRead = useMutation(api.messages.markRead);
  const setBlocked = useMutation(api.blocks.set);
  const [blocking, setBlocking] = useState(false);
  const [body, setBody] = useState("");
  const [offering, setOffering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [answering, setAnswering] = useState<Id<"messages">>();
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const count = thread?.messages.length ?? 0;
  const threadId = thread?._id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
    if (!threadId) return;
    // Read means seen: a conversation left open in a tab in the background stays unread, so its
    // messages still reach the person as a notification or an email.
    const seen = () => {
      if (document.visibilityState === "visible") markRead({ conversationId: threadId }).catch(() => {});
    };
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [count, threadId, markRead]);

  if (thread === undefined) return <Loader />;
  if (thread === null) return <p className="p-10 text-center text-muted-foreground">Conversația nu a fost găsită.</p>;

  const submit = async () => {
    const text = body.trim();
    if (!text) return;
    setBody("");
    try {
      await send({ conversationId: thread._id, body: text });
    } catch (err) {
      setBody(text);
      toast.error(errorMessage(err));
    }
  };

  const attach = async (file: File) => {
    setUploading(true);
    try {
      const storageId = await uploadImage(file, generateUploadUrl);
      await sendImage({ conversationId: thread._id, storageId, body: body.trim() || undefined });
      setBody("");
    } catch (err) {
      toast.error(uploadErrorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const answer = async (messageId: Id<"messages">, accept: boolean) => {
    setAnswering(messageId);
    try {
      await respond({ messageId, accept });
      toast.success(accept ? "Ai acceptat oferta" : "Ai refuzat oferta");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAnswering(undefined);
    }
  };

  const block = async (blocked: boolean) => {
    try {
      await setBlocked({ conversationId: thread._id, blocked });
      toast.success(blocked ? "Utilizator blocat" : "Utilizator deblocat");
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const active = thread.listingStatus === "active";
  const canOffer =
    thread.canWrite && thread.role === "buyer" && active && thread.listingNegotiable && (thread.listingPrice ?? 0) > 0;
  const otherReadAt = thread.otherReadAt;
  const last = thread.messages.at(-1);
  // Offer quick replies when it's your turn to answer and you haven't started typing.
  const showReplies = !body && (!last || !last.mine) && thread.listingStatus === "active";

  return (
    <div className="flex h-[calc(100dvh-9.75rem)] flex-col md:h-full">
      <div className="flex items-center gap-3 border-b border-border px-3 py-2.5">
        <Link to="/messages" className="btn btn-ghost btn-icon -ml-1 md:hidden" aria-label="Înapoi">
          <ArrowLeft />
        </Link>
        <Avatar name={thread.otherName} size="md" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{thread.otherName}</div>
          <div className="truncate text-xs text-muted-foreground">
            {thread.role === "seller" ? "Cumpărător interesat" : "Vânzător"}
          </div>
        </div>
        {review?.canReview && (
          <button type="button" className="chip chip-sm shrink-0" onClick={() => setReviewing(true)}>
            <Star className="text-rating" /> Evaluează
          </button>
        )}
        {review?.review && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title="Recenzia ta">
            <Star className="size-3.5 fill-rating text-rating" /> {review.review.rating}/5
          </span>
        )}
        {!thread.blocked && (
          <button
            type="button"
            aria-label="Blochează utilizatorul"
            title="Blochează utilizatorul"
            className="btn btn-ghost btn-icon -mr-1 shrink-0 text-muted-foreground"
            onClick={() => setBlocking(true)}
          >
            <Ban />
          </button>
        )}
      </div>
      <ConfirmDialog
        open={blocking}
        onClose={() => setBlocking(false)}
        onConfirm={() => block(true)}
        icon={<Ban />}
        title={`Blochezi utilizatorul ${thread.otherName}?`}
        confirmLabel="Blochează"
        danger
      >
        Nu vă veți mai putea scrie unul altuia. Conversația rămâne, iar blocarea o poți anula oricând de aici sau din
        Contul meu.
      </ConfirmDialog>
      {review?.canReview && (
        <ReviewDialog
          open={reviewing}
          onClose={() => setReviewing(false)}
          conversationId={thread._id}
          sellerName={thread.otherName}
        />
      )}

      <Link
        to="/listing/$id"
        params={{ id: thread.listingId }}
        className="surface mx-3 mt-3 flex items-center gap-3 rounded-2xl p-2 pr-3 transition hover:bg-surface-strong"
      >
        <span className="size-12 shrink-0 overflow-hidden rounded-xl bg-background">
          {thread.imageUrl ? (
            <img src={thread.imageUrl} alt="" className="size-full object-cover" />
          ) : (
            <span className="flex size-full items-center justify-center text-muted-foreground">
              <ImageOff className="size-4" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{thread.listingTitle}</span>
          {thread.listingPrice !== undefined && (
            <span className="block text-sm font-bold text-price">{formatPrice(thread.listingPrice)}</span>
          )}
        </span>
        {thread.listingStatus === "sold" && <span className="badge badge-dark">Vândut</span>}
        {thread.listingStatus === "inactive" && <span className="badge">Dezactivat</span>}
      </Link>

      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-4 sm:px-4">
        {thread.messages.map((m, i) => {
          const newDay =
            i === 0 ||
            new Date(thread.messages[i - 1]._creationTime).toDateString() !== new Date(m._creationTime).toDateString();
          return (
            <Fragment key={m._id}>
              {newDay && <DateDivider>{dayLabel(m._creationTime)}</DateDivider>}
              {m.kind === "offer" ? (
                <OfferBubble
                  mine={m.mine}
                  amount={m.offerAmount ?? 0}
                  listPrice={thread.listingPrice}
                  status={m.offerStatus}
                  actions={
                    !m.mine && thread.role === "seller" && active && thread.canWrite ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={answering === m._id}
                          onClick={() => answer(m._id, false)}
                        >
                          Refuză
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={answering === m._id}
                          onClick={() => answer(m._id, true)}
                        >
                          Acceptă
                        </button>
                      </>
                    ) : undefined
                  }
                />
              ) : (
                <MessageBubble
                  mine={m.mine}
                  time={clockTime(m._creationTime)}
                  status={m.mine ? (m._creationTime <= otherReadAt ? "read" : "sent") : undefined}
                  className={cn(m.kind === "image" && "[&>div]:p-1.5 [&>div]:pb-2")}
                >
                  {m.kind === "image" && (
                    <a href={m.imageUrl ?? undefined} target="_blank" rel="noreferrer" className="block">
                      {m.imageUrl ? (
                        <img
                          src={m.imageUrl}
                          alt="Fotografie trimisă"
                          onLoad={() => bottomRef.current?.scrollIntoView({ block: "end" })}
                          className="max-h-72 w-full rounded-[1.25rem] object-cover"
                        />
                      ) : (
                        <span className="flex h-32 w-48 items-center justify-center rounded-[1.25rem] bg-background/20">
                          <ImageOff className="size-6" />
                        </span>
                      )}
                    </a>
                  )}
                  {m.body && (
                    <span
                      className={cn("block break-words whitespace-pre-wrap", m.kind === "image" && "px-2.5 pt-1.5")}
                    >
                      {m.body}
                    </span>
                  )}
                </MessageBubble>
              )}
            </Fragment>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {thread.canWrite ? (
        <div className="space-y-2 border-t border-border p-3">
          {showReplies && <QuickReplies replies={[...REPLIES[thread.role]]} onPick={setBody} />}
          <ChatComposer
            value={body}
            onValueChange={setBody}
            onSubmit={submit}
            disabled={!body.trim()}
            maxLength={2000}
            onAttach={uploading ? undefined : () => fileRef.current?.click()}
            start={
              <>
                {uploading && (
                  <Loader2
                    className="size-5 shrink-0 animate-spin text-muted-foreground"
                    aria-label="Se trimite fotografia"
                  />
                )}
                {canOffer && (
                  <button
                    type="button"
                    aria-label="Fă o ofertă"
                    title="Fă o ofertă"
                    className="btn btn-ghost btn-icon shrink-0 rounded-full text-brand-ink"
                    onClick={() => setOffering(true)}
                  >
                    <HandCoins />
                  </button>
                )}
              </>
            }
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void attach(file);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <div className="border-t border-border p-3">
          <Alert
            tone="warning"
            title={thread.blocked ? `Ai blocat utilizatorul ${thread.otherName}` : "Nu mai poți scrie aici"}
            action={
              thread.blocked ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => block(false)}>
                  Deblochează
                </button>
              ) : undefined
            }
          >
            {thread.blocked
              ? "Niciunul dintre voi nu îi mai poate scrie celuilalt."
              : "Această persoană nu mai primește mesaje de la tine."}
          </Alert>
        </div>
      )}
      {canOffer && thread.listingPrice !== undefined && (
        <OfferDialog
          open={offering}
          onClose={() => setOffering(false)}
          listingId={thread.listingId}
          price={thread.listingPrice}
        />
      )}
    </div>
  );
}
