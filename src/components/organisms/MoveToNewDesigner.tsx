import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  CheckIcon,
  ExclamationIcon,
  ExternalLinkIcon,
  XIcon,
} from "@heroicons/react/solid";
import { Button } from "../atoms/Button";
import type { Event } from "../../api/hooks/useEventsApi";
import { useDesignerMoveOption, useMoveToNewDesigner, type DesignerMoveOption } from "../../api/hooks/useDesignerMoveApi";
import { isDemoActive } from "../../demo";
import { designerLink } from "../../utils/questionsHome";

/**
 * published: the latest version is live. newerDraft: live, plus a newer draft.
 * draft: designed but never published. empty: nothing designed yet.
 */
type MoveState = "published" | "newerDraft" | "draft" | "empty";

function moveState(o: DesignerMoveOption): MoveState {
  if (o.latestVersion === null) return "empty";
  if (o.publishedVersion === null) return "draft";
  return o.publishedVersion === o.latestVersion ? "published" : "newerDraft";
}

const INTRO: Record<MoveState, string> = {
  published: "Your invitation moves as it is now. Your guest link stays online the whole time.",
  newerDraft: "Your invitation moves as it is now. Your guest link stays online the whole time.",
  draft: "Your saved invitation moves as it is now. Guests can open it once you publish it in the new designer.",
  empty: "You haven’t designed an invitation yet. You’ll start it in the new designer.",
};

const MOVED: Record<MoveState, { title: string; text: string }> = {
  published: { title: "Your invitation has moved", text: "Your guest link still works. Your invitation design has been kept." },
  newerDraft: { title: "Your invitation has moved", text: "Your guest link still works. Your invitation design has been kept." },
  draft: { title: "Your invitation has moved", text: "Your invitation design has been kept. Publish it in the new designer so guests can open it." },
  empty: { title: "You’re on the new designer", text: "Open it to start your invitation." },
};

type MoveToNewDesignerProps = {
  variant: "card" | "strip";
  eventId: string | undefined;
  event: Event | undefined;
  replyCount: number;
  questionCount: number;
  className?: string;
};

const secondaryAction =
  "inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-primary/30 px-3.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function countLabel(count: number, singular: string, plural: string) {
  return `${count.toLocaleString("en")} ${count === 1 ? singular : plural}`;
}

export function MoveToNewDesigner({
  variant,
  eventId,
  event,
  replyCount,
  questionCount,
  className = "",
}: MoveToNewDesignerProps) {
  const [open, setOpen] = useState(false);
  // What was moved. Kept here because the event is on the new designer from then on.
  const [moved, setMoved] = useState<MoveState | null>(null);
  const { data: option } = useDesignerMoveOption(eventId ?? "", !isDemoActive() && event?.designerVersion === 3 && !moved);
  const move = useMoveToNewDesigner(eventId ?? "");
  // The last offer stays on screen: when a move lands but its answer is lost, the next check says there is
  // nothing to move, and trying again must still describe the invitation the host agreed to move.
  const [offer, setOffer] = useState<DesignerMoveOption | null>(null);
  if (option?.canMove && option !== offer) setOffer(option);
  const state = offer ? moveState(offer) : "published";

  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const successRef = useRef<HTMLAnchorElement>(null);

  const titleId = useId();
  const descriptionId = useId();

  const rowClass =
    variant === "card"
      ? "flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-primary/15 bg-white px-4 py-3"
      : "flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-primary/15 bg-white px-4 py-3 sm:px-5";

  function showDialog() {
    setOpen(true);

    requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      if (!dialog?.isConnected) return;

      if (!dialog.open) dialog.showModal();
      cancelRef.current?.focus({ preventScroll: true });
    });
  }

  function cancelMove() {
    if (move.isPending) return; // the answer decides what the host sees next
    dialogRef.current?.close();
    setOpen(false);
    move.reset();

    requestAnimationFrame(() => {
      triggerRef.current?.focus({ preventScroll: true });
    });
  }

  function confirmMove() {
    if (!offer) return;
    move.mutate(offer, {
      onSuccess: () => {
        dialogRef.current?.close();
        setOpen(false);
        setMoved(state);
        requestAnimationFrame(() => {
          successRef.current?.focus({ preventScroll: true });
        });
      },
    });
  }

  function handleDialogKeyDown(
    event: KeyboardEvent<HTMLDialogElement>,
  ) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelMove();
      return;
    }

    if (event.key !== "Tab") return;

    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), a[href], [tabindex="0"]',
      ),
    );

    const first = controls[0];
    const last = controls[controls.length - 1];

    if (!first || !last) return;

    const active = document.activeElement;

    if (event.shiftKey && (active === first || active === event.currentTarget)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // The answer stays cached after the move, so the event itself decides as well.
  if (!moved && !open && !(option?.canMove && event?.designerVersion === 3)) return null;

  return (
    <>
      <div data-testid="move-designer" className={`${rowClass} ${className}`}>
        {moved ? (
          <>
            <div
              className="flex min-w-0 flex-1 basis-[220px] items-start gap-2.5"
              role="status"
            >
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </span>

              <div className="min-w-0">
                <p className="text-sm font-semibold text-text">
                  {MOVED[moved].title}
                </p>
                <p className="mt-0.5 text-[13px] leading-5 text-text/60">
                  {MOVED[moved].text}
                </p>
              </div>
            </div>

            <a
              ref={successRef}
              href={designerLink(eventId)}
              className={secondaryAction}
            >
              Open new designer
              <ExternalLinkIcon
                className="h-4 w-4"
                aria-hidden="true"
              />
            </a>
          </>
        ) : (
          <>
            <div className="min-w-0 flex-1 basis-[220px]">
              <p className="text-sm font-semibold text-text">
                Move to the new invitation designer
              </p>
              <p className="mt-0.5 text-[13px] leading-5 text-text/60">
                Your invitation, questions and replies come with you.
              </p>
            </div>

            <button
              ref={triggerRef}
              type="button"
              className={secondaryAction}
              aria-haspopup="dialog"
              onClick={showDialog}
            >
              Move to new designer
            </button>
          </>
        )}
      </div>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <dialog
            ref={dialogRef}
            data-testid="move-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onKeyDown={handleDialogKeyDown}
            onCancel={(event) => {
              event.preventDefault();
              cancelMove();
            }}
            className="fixed inset-0 z-50 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[500px] overflow-hidden rounded-2xl border-0 bg-white p-0 text-text shadow-xl backdrop:bg-black/50"
          >
            <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
              <header className="flex shrink-0 items-start justify-between gap-2 border-b border-primary/15 px-4 py-4 sm:px-6">
                <div className="min-w-0">
                  <h2
                    id={titleId}
                    className="text-lg font-semibold leading-6 text-text"
                  >
                    Move to the new designer?
                  </h2>
                  <p className="mt-1 break-words text-[13px] leading-5 text-text/60">
                    {event?.title}
                  </p>
                </div>

                <button
                  type="button"
                  aria-label="Close and stay here"
                  onClick={cancelMove}
                  className="-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-text/60 hover:bg-primary/5 hover:text-text focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <XIcon className="h-5 w-5" aria-hidden="true" />
                </button>
              </header>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-5 sm:px-6 sm:py-5">
                <p id={descriptionId} className="text-text/80">
                  {INTRO[state]}
                </p>

                <section aria-labelledby={`${titleId}-kept`}>
                  <div className="flex items-center gap-2">
                    <CheckIcon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <h3 id={`${titleId}-kept`} className="font-semibold text-text">What comes with you</h3>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-6 text-[13px] leading-5 text-text/80 marker:text-primary">
                    {state !== "empty" && <li>Your latest saved invitation: words, photos, colours and layout</li>}
                    <li>
                      {countLabel(replyCount, "reply", "replies")} and {countLabel(questionCount, "RSVP question", "RSVP questions")}
                    </li>
                    <li>Guest list, tables, check-in QR codes and your guest link address</li>
                  </ul>
                </section>

                <section aria-labelledby={`${titleId}-changes`}>
                  <div className="flex items-center gap-2">
                    <ExclamationIcon className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                    <h3 id={`${titleId}-changes`} className="font-semibold text-text">What changes</h3>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-6 text-[13px] leading-5 text-text/80 marker:text-amber-600">
                    <li>Guests choose Attending or Can’t attend first. Your questions appear after they choose Attending.</li>
                    {state === "draft" && (
                      <li>You have never published this invitation. Guests can open your saved draft today. After the move, they can’t until you press Publish in the new designer.</li>
                    )}
                    {state === "newerDraft" ? (
                      <>
                        <li>Your published invitation stays live as version 1. Your newer draft is kept separately as version 2 and won’t be published.</li>
                        <li>Older saved versions are deleted.</li>
                      </>
                    ) : (
                      state !== "empty" && <li>Older saved versions are deleted. Your invitation starts again at version 1.</li>
                    )}
                    <li>You can’t switch back to the old designer.</li>
                  </ul>
                </section>

                {move.isError && (
                  <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-800">
                    {move.error.message}
                  </p>
                )}
              </div>

              <footer className="flex shrink-0 flex-col-reverse gap-2 border-t border-primary/15 bg-white px-4 py-3 sm:flex-row sm:justify-end sm:gap-3 sm:px-6 sm:py-4">
                <button
                  ref={cancelRef}
                  type="button"
                  onClick={cancelMove}
                  disabled={move.isPending}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-primary/30 px-4 text-sm font-semibold text-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  Not now
                </button>

                <Button type="button" variant="primary" onClick={confirmMove} disabled={move.isPending} className="min-h-[44px] rounded-lg text-sm">
                  {move.isPending ? "Moving..." : state === "empty" ? "Move to new designer" : "Move my invitation"}
                </Button>
              </footer>
            </div>
          </dialog>,
          document.body,
        )}
    </>
  );
}
