import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type ErrorInfo } from "react";
import { useSearchParams } from "react-router";
import { useEventContext } from "../../../context/EventContext";
import { useAuth } from "../../../api/hooks/useAuth";
import { PageLoader } from "../../atoms/PageLoader";
import { NoEventsState } from "../../molecules/NoEventsState";
import { isDemoActive, DemoGate } from "../../../demo";
import { CHECK_IN_ERROR_MESSAGES, mapCheckInError } from "../../../utils/checkInErrors";
import { formatEventDate } from "../../../utils/eventUtils";
import { StudioButton, StudioChoice, StudioDialog, StudioTag } from "../../studio/Studio";
import { useDoorData, type DoorGuest } from "./useDoorData";
import { useQrScanner } from "./useQrScanner";
import { PracticeCodes } from "./PracticeCodes";

// Backend role id for a Crew (Staff) login.
const CREW_ROLE = 6;
// Once-per-session flag: crew get the Practice or Start choice right after they log in,
// not on every navigation back to Check-in.
const CREW_PRACTICE_SEEN_KEY = "bigdays.practiceCheckIn.crewSeen";
// Past this the answer is treated as unknown, so one hung request cannot stall the queue at the door.
const ANSWER_TIMEOUT_MS = 15_000;
// A good result covers the camera this long, then shrinks to a strip so the next code can be aimed.
const CARD_MS = 3000;

type OutcomeKind = "in" | "already" | "undone" | "notfound" | "wrongevent" | "refused" | "undorefused" | "unconfirmed";

interface Subject {
  token?: string;
  guestId?: string;
  name?: string;
  pax?: number;
}

interface Outcome extends Subject {
  kind: OutcomeKind;
  message?: string;
}

const TITLES: Record<OutcomeKind, string> = {
  in: "✓ Checked in",
  already: "Already checked in",
  undone: "Check-in undone",
  notfound: "Not found",
  wrongevent: "Wrong event",
  refused: "Not checked in",
  undorefused: "Not undone",
  unconfirmed: "Not confirmed",
};

function beep(frequency: number, duration = 120) {
  try {
    const AC: typeof AudioContext = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
    if (!AC) return;
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close().catch(() => {}); }, duration);
  } catch { /* ignore */ }
}

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try { navigator.vibrate(pattern); } catch { /* ignore */ }
  }
}

function formatArrival(value: string) {
  // The API stores UTC and sends it without a zone.
  const at = new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(value) ? value : `${value}Z`);
  return at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function classify(err: unknown, practice: boolean): { kind: OutcomeKind; message?: string } {
  const code = mapCheckInError(err);
  const status = (err as { response?: { status?: number } })?.response?.status;
  switch (code) {
    case "ALREADY_CHECKED_IN":
      return { kind: "already" };
    case "TOKEN_NOT_FOUND":
      return {
        kind: "notfound",
        message: practice
          ? "That is not a demo QR. Real guest QRs are not checked in during practice."
          : `${CHECK_IN_ERROR_MESSAGES[code]}. Check the invitation or search by name.`,
      };
    case "WRONG_EVENT":
    case "NOT_ALLOWED":
      return { kind: "wrongevent", message: CHECK_IN_ERROR_MESSAGES[code] };
    case "UNKNOWN":
      return {
        kind: "unconfirmed",
        message: !status
          ? "No answer from the server. Do not count them in yet. Check the signal, then search the name to see if it saved."
          : status >= 500
            ? "The server had a problem. Do not count them in yet. Search the name to see if it saved, or use the printed sheet."
            : `${CHECK_IN_ERROR_MESSAGES[code]}. Do not count them in yet.`,
      };
    default:
      return { kind: "refused", message: CHECK_IN_ERROR_MESSAGES[code] };
  }
}

function withTimeout<T>(request: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("No answer")), ANSWER_TIMEOUT_MS);
    request.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

const subscribeOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};

class CameraErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } { return { hasError: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("Camera error:", error, info); }
  render() {
    if (this.state.hasError) {
      return (
        <div className="st-panel st-empty">
          <h2 className="st-h2">Camera encountered an error</h2>
          <StudioButton tone="primary" className="st-btn-big mt-3" onClick={() => { this.setState({ hasError: false }); this.props.onReset(); }}>
            Restart Camera
          </StudioButton>
        </div>
      );
    }
    return this.props.children;
  }
}

/** `menu` is the couple-mode way to the rest of Big Day. */
export default function CheckInPage({ menu }: { menu?: ReactNode }) {
  const { eventId, eventsLoading } = useEventContext();
  const [params, setParams] = useSearchParams();
  if (eventsLoading) return <PageLoader message="Loading..." />;
  if (!eventId) return <NoEventsState title="No Event Selected" message="Select or create an event to start checking in guests." />;
  const practice = params.has("practice") && !isDemoActive();
  const setPractice = (on: boolean) =>
    setParams((p) => { if (on) p.set("practice", "1"); else p.delete("practice"); return p; }, { replace: true });
  // One check-in session per event, and per practice or live. The event switcher does not leave this
  // route, so keying throws away everything that belongs to the previous one (results, Undo buttons,
  // the camera) instead of carrying it over.
  return <CheckInSession key={`${eventId}:${practice}`} eventId={eventId} practice={practice} setPractice={setPractice} menu={menu} />;
}

function CheckInSession({ eventId, practice, setPractice, menu }: {
  eventId: string;
  practice: boolean;
  setPractice: (on: boolean) => void;
  menu?: ReactNode;
}) {
  const { userRole } = useAuth();
  const { event } = useEventContext();
  const isCrew = userRole === CREW_ROLE;
  /*
   * Check-in is the one section the demo shows but does not let you run.
   *
   * Every way in is closed: the camera, manual check-in, the check-in without a
   * QR, and undo. Practice goes too: it is a self-contained sandbox that would
   * work perfectly well signed out, so this is a product decision rather than a
   * technical boundary. Scanning guests in is the thing worth having an account
   * for, and a visitor who can rehearse it has less reason to make one.
   *
   * They all raise the SAME gate. One boundary explained once reads as a rule;
   * four separate walls read as a maze.
   */
  const demo = isDemoActive();
  const [gate, setGate] = useState(false);

  const door = useDoorData(eventId, practice);
  const connected = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const offline = !practice && !connected;

  const [choseStart, setChoseStart] = useState(() => {
    try { return !!sessionStorage.getItem(CREW_PRACTICE_SEEN_KEY); } catch { return false; }
  });
  const firstRun = isCrew && !practice && !choseStart;

  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [cameraStopped, setCameraStopped] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmGuest, setConfirmGuest] = useState<DoorGuest | null>(null);
  const [offlineNotice, setOfflineNotice] = useState(false);
  const busyRef = useRef(false);
  const stageRef = useRef<HTMLElement>(null);

  // A request started in this session can answer after the user switched event (this session is then
  // unmounted). Its answer must not show up or make a sound. The cache refresh for the event it was
  // sent for still runs (it lives in the mutation hooks).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const tokenOfGuest = new Map(door.tokens.map((t) => [t.guestId, t]));

  /** The one way anything is sent: one request at a time, and "done" only on a confirmed answer. */
  function act(action: "in" | "undone", subject: Subject, send: () => Promise<{ guestName?: string; noOfPax?: number; token?: string } | void>) {
    if (busyRef.current) return false;
    if (!practice && !navigator.onLine) { setOfflineNotice(true); return false; }
    busyRef.current = true;
    setBusy(true);
    setSearching(false);
    setQuery("");
    stageRef.current?.scrollIntoView({ block: "nearest" });
    void (async () => {
      try {
        const result = await withTimeout(send());
        if (!alive.current) return;
        setOutcome({
          ...subject,
          kind: action,
          token: result?.token ?? subject.token,
          name: result?.guestName || subject.name,
          pax: result?.noOfPax || subject.pax,
        });
        if (action === "in") { beep(880, 150); vibrate(80); }
      } catch (err) {
        if (!alive.current) return;
        let failure = classify(err, practice);
        if (action === "undone") {
          const code = (err as { response?: { data?: { errorCode?: string } } })?.response?.data?.errorCode;
          failure = code === "NOT_CHECKED_IN"
            ? { kind: "undone", message: "This check-in was already undone. They are not checked in." }
            : failure.kind === "unconfirmed"
              ? { kind: "unconfirmed", message: "The undo was not confirmed. Search the name to see if they are still checked in." }
              : { kind: "undorefused", message: "The undo was refused. Search the name to see if they are checked in." };
        }
        setOutcome({ ...subject, ...failure });
        // The list may be behind (another phone got there first, or our request did save).
        if (action === "undone" || failure.kind === "already" || failure.kind === "unconfirmed") door.refresh();
        beep(220, 200);
        vibrate([80, 60, 80]);
      } finally {
        busyRef.current = false;
        if (alive.current) setBusy(false);
      }
    })();
    return true;
  }

  const checkInToken = (token: string, guestId = door.tokens.find((t) => t.token === token)?.guestId) =>
    act("in", { token, guestId }, () => door.checkIn(token));
  const undo = (token: string, guestId?: string) =>
    demo ? setGate(true) : act("undone", { token, guestId }, () => door.undo(token));
  const checkInGuest = (guest: DoorGuest) => {
    if (demo) return setGate(true);
    const token = tokenOfGuest.get(guest.id)?.token;
    if (token) checkInToken(token, guest.id);
    else setConfirmGuest(guest);
  };
  const confirmWithoutQr = () => {
    const guest = confirmGuest;
    if (!guest) return;
    setConfirmGuest(null);
    act("in", { guestId: guest.id, name: guest.name, pax: guest.pax }, () => door.force(guest.id));
  };

  const cameraWanted = !demo && !firstRun && !searching && !offline && !cameraStopped;
  const scanner = useQrScanner(cameraWanted, (code) => checkInToken(code));
  const cameraOn = cameraWanted && !scanner.error;

  const [shrunk, setShrunk] = useState<Outcome | null>(null);
  useEffect(() => {
    if (outcome?.kind !== "in" && outcome?.kind !== "undone") return;
    const timer = window.setTimeout(() => setShrunk(outcome), CARD_MS);
    return () => window.clearTimeout(timer);
  }, [outcome]);
  const asStrip = !!outcome && shrunk === outcome && cameraOn && !busy;

  const startCamera = () => {
    if (demo) return setGate(true);
    scanner.clearError();
    setCameraStopped(false);
  };
  const showSearch = (on: boolean) => {
    if (on && offline) return setOfflineNotice(true);
    if (!on) {
      scanner.clearError();
      setCameraStopped(false);
    }
    setSearching(on);
  };
  const retry = () => {
    scanner.forget();
    setOutcome(null);
    startCamera();
  };

  const start = (withPractice: boolean) => {
    try { sessionStorage.setItem(CREW_PRACTICE_SEEN_KEY, "1"); } catch { /* sessionStorage unavailable */ }
    setChoseStart(true);
    if (withPractice) setPractice(true);
  };

  // Counted against the CURRENT guest list. A guest who checked in and was later removed (declined,
  // pax 0) keeps their check-in history on the token, but no longer counts.
  const active = door.guests.filter((g) => !g.isDeleted);
  const arrivals = active
    .flatMap((guest) => {
      const token = tokenOfGuest.get(guest.id);
      return token?.checkedInAt ? [{ guest, token: token.token, at: token.checkedInAt }] : [];
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  const sumPax = (list: DoorGuest[]) => list.reduce((s, g) => s + g.pax, 0);
  const totalPax = sumPax(active);
  const arrivedPax = sumPax(arrivals.map((a) => a.guest));

  const q = query.trim().toLowerCase();
  const matches = door.guests
    .filter((g) => !q || g.name.toLowerCase().includes(q) || (g.phoneNo ?? "").toLowerCase().includes(q))
    .sort((a, b) => Number(!!tokenOfGuest.get(a.id)?.checkedInAt) - Number(!!tokenOfGuest.get(b.id)?.checkedInAt));

  const describe = (guest: DoorGuest) => [`${guest.pax} pax`, door.tableOf(guest)].filter(Boolean).join(" · ");

  // The result on screen, filled in from the latest lists.
  const resultToken = outcome?.token ? door.tokens.find((t) => t.token === outcome.token) : undefined;
  const resultGuest = door.guests.find((g) => g.id === (outcome?.guestId ?? resultToken?.guestId));
  const resultName = outcome?.name ?? resultGuest?.name;
  const resultPax = outcome?.pax ?? resultGuest?.pax;
  const resultDetail = [resultPax && `${resultPax} pax`, resultGuest && door.tableOf(resultGuest)].filter(Boolean).join(" · ");
  const arrivedAt = (outcome?.kind === "in" || outcome?.kind === "already") && resultToken?.checkedInAt
    ? formatArrival(resultToken.checkedInAt)
    : null;
  const announcement = busy
    ? "Checking"
    : outcome
      ? [TITLES[outcome.kind].replace("✓ ", ""), resultName, resultDetail, outcome.message].filter(Boolean).join(". ")
      : "";

  const header = (
    <div data-tour="checkin-header" className="st-between flex-nowrap!">
      <div className="st-grow">
        <span className="st-cap">{practice ? "Practice · No live changes" : event?.date ? formatEventDate(event.date) : null}</span>
        <h1 className="st-h1">{event?.title || "Check-in"}</h1>
      </div>
      {isCrew ? <StudioTag tone="quiet">Crew</StudioTag> : menu}
    </div>
  );

  if (firstRun) {
    return (
      <div className="studio st-page max-w-[980px]!">
        {header}
        <div className="st-panel st-pad st-stack">
          <h2 className="st-h2">Welcome to check-in</h2>
          <p>Scan a QR code or look up a name. Check the party size before welcoming everyone in.</p>
          <StudioButton tone="primary" className="st-btn-big" onClick={() => start(false)}>Start live check-in</StudioButton>
          <StudioButton className="st-btn-big" onClick={() => start(true)}>Practice</StudioButton>
          <small className="st-sub">Practice uses a separate list and leaves arrivals unchanged.</small>
        </div>
      </div>
    );
  }

  const loadState = door.failed ? (
    <div className="st-pad" role="alert">
      <p>Could not load the guest list. Check the signal, then try again.</p>
      <StudioButton className="st-btn-big mt-3" onClick={door.refresh}>Try again</StudioButton>
    </div>
  ) : door.loading ? (
    <p className="st-pad st-sub" role="status">Loading guests…</p>
  ) : null;

  // An unknown outcome stays readable even after the signal is gone.
  const showOffline = offline && outcome?.kind !== "unconfirmed";

  const resultAction = outcome?.token && (outcome.kind === "in" || outcome.kind === "already") ? (
    <StudioButton className="st-btn-big" onClick={() => undo(outcome.token!, outcome.guestId)}>Undo</StudioButton>
  ) : outcome?.token && outcome.kind === "undone" ? (
    <StudioButton tone="primary" className="st-btn-big" onClick={() => checkInToken(outcome.token!, outcome.guestId)}>Check in</StudioButton>
  ) : null;

  const camera = (
    <div className="relative grid min-h-[312px] place-items-center overflow-hidden rounded-[18px] bg-[linear-gradient(125deg,#302f29,#4f5045_55%,#22281f)] text-center text-white lg:min-h-[360px]">
      {cameraOn && <div id="qr-reader" className="w-full self-center" />}
      <div data-testid="scan-result" className={`absolute inset-0 grid overflow-y-auto p-3 ${!busy && !outcome && !showOffline && cameraOn ? "pointer-events-none" : ""}`}>
        <div className={asStrip && !showOffline ? "flex w-full flex-col gap-2" : "m-auto w-full"}>
          {showOffline ? (
            <Card title="Offline">
              <p>Reconnect before checking anyone in. No changes will be saved.</p>
              <StudioButton tone="primary" className="st-btn-big" onClick={() => window.dispatchEvent(new Event(navigator.onLine ? "online" : "offline"))}>Try again</StudioButton>
            </Card>
          ) : busy ? (
            <Card><p className="motion-safe:animate-pulse">Checking…</p></Card>
          ) : outcome && asStrip ? (
            <>
              <div className="grid flex-1 place-items-center">
                <div className="aspect-square h-[172px] rounded-[22px] border-2 border-white/60" />
              </div>
              <div className="flex items-center gap-3 rounded-xl bg-white p-2.5 text-left text-[var(--st-ink)]">
                <span className="min-w-0 flex-1">
                  <b className="line-clamp-2 [overflow-wrap:anywhere]">{resultName}</b>
                  <small className="st-small">{[TITLES[outcome.kind], resultDetail].filter(Boolean).join(" · ")}</small>
                </span>
                {resultAction}
              </div>
            </>
          ) : outcome ? (
            <Card>
              <div className="*:block *:text-base!"><StudioTag tone={outcome.kind === "in" ? undefined : "warn"}>{TITLES[outcome.kind]}</StudioTag></div>
              {resultName && <strong className="text-2xl leading-tight [overflow-wrap:anywhere]">{resultName}</strong>}
              {resultDetail && <b>{resultDetail}</b>}
              {arrivedAt && <span>Checked in at {arrivedAt}</span>}
              {outcome.message && <p>{outcome.message}</p>}
              {resultAction}
              {(outcome.kind === "notfound" || outcome.kind === "unconfirmed" || outcome.kind === "refused" || outcome.kind === "undorefused") && (
                <StudioButton tone="primary" className="st-btn-big" onClick={() => showSearch(true)}>Search by name</StudioButton>
              )}
              {outcome.kind === "unconfirmed" && <StudioButton className="st-btn-big" onClick={retry}>Scan again</StudioButton>}
              {cameraOn && outcome.kind !== "in" && outcome.kind !== "undone" && outcome.kind !== "unconfirmed" && (
                <StudioButton onClick={() => setOutcome(null)}>Dismiss</StudioButton>
              )}
              {cameraOn ? (
                <small className="st-sub">{scanner.running ? "Ready for the next scan" : "Starting camera…"}</small>
              ) : !demo && (
                <>
                  <small className="st-sub">The camera is off.</small>
                  <StudioButton onClick={startCamera}>Start Camera</StudioButton>
                </>
              )}
            </Card>
          ) : scanner.error ? (
            <Card title={scanner.error === "blocked" ? "Camera blocked" : "Camera not working"}>
              <p>
                {scanner.error === "blocked"
                  ? "Allow camera access in your browser, or search for the guest by name."
                  : "Could not start the camera. Make sure no other app is using it, or search for the guest by name."}
              </p>
              <StudioButton tone="primary" className="st-btn-big" onClick={startCamera}>Try again</StudioButton>
              <StudioButton className="st-btn-big" onClick={() => showSearch(true)}>Search by name</StudioButton>
            </Card>
          ) : !cameraOn ? (
            <Card title="Camera off">
              <p>Tap Start Camera to begin, or search for the guest by name.</p>
              <StudioButton tone="primary" className="st-btn-big" onClick={startCamera}>Start Camera</StudioButton>
            </Card>
          ) : (
            <div>
              <div className="mx-auto mb-3 aspect-square h-[185px] rounded-[22px] border-2 border-white/60 bg-[linear-gradient(transparent_49%,#efb08a_50%,transparent_51%)]" />
              <b className="block drop-shadow">{scanner.running ? "Ready to scan" : "Starting camera…"}</b>
              <span className="drop-shadow">Centre the QR code inside the square.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="studio st-page max-w-[980px]!">
      {header}
      <p className="sr-only" role="status" aria-live="assertive">{announcement}</p>

      <div data-tour="checkin-stats" data-testid="checkin-stats" className="st-panel st-row">
        <div>
          <b className="block">{door.loading || door.failed ? "–" : `${arrivals.length} / ${active.length}`} parties</b>
          <small className="st-small">{door.loading || door.failed ? "–" : `${arrivedPax} / ${totalPax}`} pax in</small>
        </div>
        <div>
          <b className="block">{door.loading || door.failed ? "–" : active.length - arrivals.length} parties left</b>
          <small className="st-small">{door.loading || door.failed ? "–" : totalPax - arrivedPax} pax left</small>
        </div>
        {/* No Practice in the demo: it would work signed out, and that is the product decision above. */}
        {!demo && (
          <StudioButton tone={practice ? undefined : "plain"} data-tour="checkin-practice" onClick={() => setPractice(!practice)}>
            {practice ? "End practice" : "Practice"}
          </StudioButton>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1.35fr_1fr] lg:gap-5">
        <section ref={stageRef} className="st-stack" aria-label="Check guests in">
          <div data-tour="checkin-manual">
            <StudioChoice
              look="big"
              label="Scan or search"
              options={[{ value: "scan", label: "Scan" }, { value: "search", label: "Search" }]}
              value={searching && !offline ? "search" : "scan"}
              onChange={(v) => showSearch(v === "search")}
            />
          </div>

          {searching && !offline ? (
            <>
              <input
                type="search"
                autoFocus
                aria-label="Search by name or phone"
                placeholder="Search by name or phone"
                className="st-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="st-panel" data-testid="checkin-search">
                {loadState ?? (matches.length === 0 ? (
                  <p className="st-pad st-sub">{query ? "No matches found." : "No guests yet."}</p>
                ) : matches.map((g) => {
                  const token = tokenOfGuest.get(g.id);
                  return (
                    <GuestRow key={g.id} name={g.name} detail={[describe(g), g.phoneNo].filter(Boolean).join(" · ")} arrivedAt={token?.checkedInAt}
                      tag={!token ? "No QR code" : token.isRevoked && !token.checkedInAt ? "QR revoked" : undefined}>
                      {token?.checkedInAt ? (
                        <StudioButton className="st-btn-big" disabled={busy} onClick={() => undo(token.token, g.id)}>Undo</StudioButton>
                      ) : token?.isRevoked ? null : (
                        <StudioButton tone="primary" className="st-btn-big" disabled={busy} onClick={() => checkInGuest(g)}>
                          {token ? "Check in" : "Check in without QR"}
                        </StudioButton>
                      )}
                    </GuestRow>
                  );
                }))}
              </div>
            </>
          ) : (
            <CameraErrorBoundary onReset={() => setCameraStopped(true)}>
              <div data-tour="checkin-scanner">{camera}</div>
              {cameraOn && (
                <StudioButton tone="link" className="justify-self-center" onClick={() => setCameraStopped(true)}>Stop camera</StudioButton>
              )}
            </CameraErrorBoundary>
          )}

          {practice && (
            <PracticeCodes
              disabled={busy}
              onSimulate={(token) => checkInToken(token)}
              onReset={() => { door.reset(); setOutcome(null); }}
            />
          )}
        </section>

        <section className="st-stack" aria-labelledby="recent-activity">
          <h2 id="recent-activity" className="st-h2">Recent activity</h2>
          <div className="st-panel" data-testid="recent-activity">
            {loadState ?? (arrivals.length === 0 ? (
              <p className="st-pad">No arrivals yet.</p>
            ) : arrivals.slice(0, 10).map(({ guest, token, at }) => (
              <GuestRow key={guest.id} name={guest.name} detail={describe(guest)} arrivedAt={at}>
                {!offline && (
                  <StudioButton className="st-btn-big" disabled={busy} onClick={() => undo(token, guest.id)}>Undo</StudioButton>
                )}
              </GuestRow>
            )))}
          </div>
        </section>
      </div>

      {confirmGuest && (
        <StudioDialog title="Check in without a QR code?" onClose={() => setConfirmGuest(null)}>
          <p>
            Confirm {confirmGuest.name} {confirmGuest.pax > 1 ? `and all ${confirmGuest.pax} people are` : "is"} here. This also creates QR passes for everyone who does not have one yet.
          </p>
          <div className="st-tools mt-5 justify-end">
            <StudioButton onClick={() => setConfirmGuest(null)}>Cancel</StudioButton>
            <StudioButton tone="primary" onClick={confirmWithoutQr}>Check in</StudioButton>
          </div>
        </StudioDialog>
      )}
      {offlineNotice && (
        <StudioDialog title="Offline" onClose={() => setOfflineNotice(false)}>
          <p>Reconnect before searching the guest list or checking anyone in.</p>
        </StudioDialog>
      )}

      <DemoGate
        isOpen={gate}
        onClose={() => setGate(false)}
        action="check guests in"
        reason="Check-in scans the passes you sent your real guests and records who actually arrived, so it runs against a real guest list rather than a sample."
        source="checkin"
      />
    </div>
  );
}

/** The panel that sits over the camera. */
function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="grid w-full gap-2.5 rounded-[13px] bg-[#fffffc] p-4 text-[var(--st-ink)] lg:p-[22px]">
      {title && <h2 className="st-h2">{title}</h2>}
      {children}
    </div>
  );
}

function GuestRow({ name, detail, arrivedAt, tag, children }: {
  name: string;
  detail: string;
  arrivedAt?: string | null;
  tag?: string;
  children?: ReactNode;
}) {
  return (
    <div className="st-row" data-testid="guest-row">
      <div className="st-grow">
        <b className="block">{name || "Unnamed guest"}</b>
        <small className="st-small">{detail}</small>
        {arrivedAt ? <small className="st-small">Checked in at {formatArrival(arrivedAt)}</small> : tag && <StudioTag tone="warn">{tag}</StudioTag>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
