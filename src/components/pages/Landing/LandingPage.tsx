import { useRef, useState } from "react";
import { Link } from "react-router";

import { DEMO_EVENT_DATE, isDemoEnabled } from "../../../demo";
import "./LandingPage.css";

type InviteDesign = { name: string; tone: string; image: string; dark?: boolean };

// The same backgrounds the RSVP designer offers, so the hero shows real designs.
const inviteDesigns: InviteDesign[] = [
  { name: "Wildflowers", tone: "#d39175", image: "/backgrounds/bg-03c-wildflower-peach.webp" },
  { name: "Eucalyptus", tone: "#829b87", image: "/backgrounds/bg-05c-eucalyptus.webp" },
  { name: "Midnight", tone: "#404359", image: "/backgrounds/bg-06-celestial-midnight.webp", dark: true },
  { name: "Misty mountains", tone: "#ae9779", image: "/backgrounds/bg-01-misty-mountains.webp" },
];

const tools = [
  {
    title: "Design your RSVP",
    desc: "Set the date, add a venue and choose a look. Send one link so guests can reply without creating an account.",
    img: "/showcase/landing/rsvp.webp",
    alt: "The RSVP designer with a live phone preview of the invitation",
    href: "/features#rsvp-designer",
    more: "More about RSVP pages",
  },
  {
    title: "Track replies",
    desc: "Find a guest by name and check how many people are in each party.",
    img: "/showcase/landing/guests.webp",
    alt: "The guest list with party sizes, tables and RSVP status",
    href: "/features#guest-management",
    more: "More about the guest list",
  },
  {
    title: "Plan the room",
    desc: "Arrange tables and move whole parties together. See how many seats are still free.",
    img: "/showcase/landing/floorplan.webp",
    alt: "The floor plan with round tables, a stage, a dance floor and the guest panel",
    href: "/features#seating-floor-plan",
    more: "More about seating",
  },
  {
    title: "Follow the budget",
    desc: "Compare vendor payments with your budget as you book the details.",
    img: "/showcase/landing/budget.webp",
    alt: "The budget page with total budget, spending by category and transactions",
    href: "/features#budget",
    more: "More about the budget",
  },
];

const steps = [
  { title: "Create your event", desc: "Set the date and venue. Your planning dashboard is ready in minutes." },
  { title: "Share your RSVP link", desc: "Guests open your invitation and reply. They never need to log in." },
  { title: "Seat your guests", desc: "See replies and dietary needs as they arrive, then give every party a table." },
  { title: "Check in on the day", desc: "Scan guest QR codes at the entrance and see who has arrived." },
];

const faqs = [
  // Describes /demo, so it only makes sense while the demo is switched on.
  ...(isDemoEnabled
    ? [{
        q: "What can I try in the sample wedding?",
        a: "Look through the guest list, seat a party and follow the budget for Aisha and Wei Ming's wedding. It is the real planner with sample data. You don't need an account, and nothing you change is saved.",
      }]
    : []),
  {
    q: "Do my guests need to sign up?",
    a: "No. They can respond directly through the RSVP link you share.",
  },
  {
    q: "Can I keep a family together?",
    a: "Yes. One RSVP represents one party. The planner counts everyone in that party when checking table space.",
  },
  {
    q: "How does check-in work?",
    a: "On the day, your team can scan guest QR codes at the entrance.",
  },
];

// Follows the sample wedding, whose date always rolls forward to the next 14 March.
const inviteDate = [
  DEMO_EVENT_DATE.getDate(),
  DEMO_EVENT_DATE.getMonth() + 1,
  DEMO_EVENT_DATE.getFullYear(),
].map((n) => String(n).padStart(2, "0")).join(" · ");

/**
 * The page's main action. The demo link is a full page load, not a router
 * navigation, because /demo sets a flag the providers only read on first render.
 * /login sends visitors who are already signed in straight to their dashboard.
 */
function PrimaryCta() {
  return isDemoEnabled ? (
    <a className="lp-pill" href="/demo">Try a sample wedding <span aria-hidden>→</span></a>
  ) : (
    <Link className="lp-pill" to="/login">Start planning <span aria-hidden>→</span></Link>
  );
}

function InvitationPreview() {
  const [selected, setSelected] = useState(0);
  const card = (offset: number) => {
    const design = inviteDesigns[(selected + offset) % inviteDesigns.length];
    return {
      "data-dark": design.dark || undefined,
      style: { backgroundImage: `url(${design.image})` },
    };
  };

  return (
    <section aria-label="Sample invitation">
      <div className="lp-stage">
        <div className="lp-card lp-card-left" aria-hidden {...card(1)}><div className="lp-monogram">A</div></div>
        <div className="lp-card lp-card-right" aria-hidden {...card(2)}><div className="lp-monogram">W</div></div>
        <div className="lp-card" data-testid="invite-card" {...card(0)}>
          <div className="lp-tiny">Together with our families</div>
          <div className="lp-names">Aisha<span>&amp;</span>Wei Ming</div>
          <div className="lp-date">{inviteDate}</div>
          <div className="lp-tiny">Kuala Lumpur</div>
          {isDemoEnabled ? (
            <a className="lp-rsvp" href="/demo" aria-label="RSVP: open the sample wedding">RSVP</a>
          ) : (
            <span className="lp-rsvp" aria-hidden>RSVP</span>
          )}
        </div>
      </div>
      <div className="lp-swatches" role="group" aria-label="Try a design">
        <span aria-hidden>Try a design</span>
        {inviteDesigns.map((design, i) => (
          <button
            key={design.name}
            type="button"
            aria-label={design.name}
            aria-pressed={i === selected}
            onClick={() => setSelected(i)}
          >
            <span style={{ background: design.tone }} />
          </button>
        ))}
      </div>
    </section>
  );
}

function ProductShowcase() {
  const [selected, setSelected] = useState(0);
  const zoomRef = useRef<HTMLDialogElement>(null);
  const tool = tools[selected];

  return (
    <section className="lp-feature" id="features">
      <div className="lp-wrap">
        <div className="lp-small">Inside MYBigDay</div>
        <h2>See how the plans <i>come together.</i></h2>
        <div className="lp-grid">
          <div>
            {tools.map((t, i) => (
              <button
                key={t.title}
                type="button"
                className="lp-tab"
                aria-pressed={i === selected}
                onClick={() => setSelected(i)}
              >
                <b>{t.title}</b>
                <span>{t.desc}</span>
              </button>
            ))}
          </div>
          <div>
            <button
              type="button"
              className="lp-preview"
              aria-label={`Enlarge screenshot: ${tool.title}`}
              onClick={() => zoomRef.current?.showModal()}
            >
              <img src={tool.img} alt={tool.alt} width={1440} height={900} loading="lazy" />
            </button>
            <p className="lp-caption">
              <span>Shown with sample data.</span>
              <Link className="lp-link" to={tool.href}>{tool.more}</Link>
            </p>
          </div>
        </div>
      </div>
      {/* Native dialog: Escape, focus trapping and focus return come built in. */}
      <dialog
        ref={zoomRef}
        className="lp-zoom"
        aria-label={tool.title}
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        <button type="button" className="lp-close" aria-label="Close" onClick={() => zoomRef.current?.close()}>×</button>
        <img src={tool.img} alt={tool.alt} width={1440} height={900} loading="lazy" />
      </dialog>
    </section>
  );
}

export default function LandingPage() {
  return (
    <div className="lp">
      {/* React hoists this into <head>, and only while this page is mounted. */}
      <meta
        name="description"
        content="Design your wedding invitation, collect RSVPs, seat every guest and keep the budget in one place with MYBigDay."
      />

      <div className="lp-wrap lp-hero">
        <section className="lp-intro">
          <div className="lp-eyebrow">Wedding planning for couples</div>
          <h1>From the first<br />invite to the<br /><i>last dance.</i></h1>
          {/* Before the text on purpose: short phones show it in this order (LandingPage.css). */}
          <div className="lp-row">
            <PrimaryCta />
            <a className="lp-link" href="#features">See the tools</a>
          </div>
          <p>
            Design your invitation, collect RSVPs and give every guest a seat. Keep the wedding budget in the same place.
          </p>
          {isDemoEnabled && (
            <div className="lp-hint">
              No account needed to explore. Ready to plan yours? <Link to="/login">Get started</Link>
            </div>
          )}
        </section>
        <InvitationPreview />
      </div>

      <ProductShowcase />

      <section className="lp-wrap lp-journey" aria-labelledby="lp-journey-title">
        <div className="lp-small">How it works</div>
        <h2 id="lp-journey-title">From first visit to <i>wedding day.</i></h2>
        <ol>
          {steps.map((step, i) => (
            <li key={step.title}>
              <span className="lp-num" aria-hidden>{i + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="lp-wrap lp-faq" id="faq">
        <div>
          <div className="lp-small">Before you begin</div>
          <h2>A few <i>questions.</i></h2>
          <div className="lp-row">
            <PrimaryCta />
            {isDemoEnabled && <Link className="lp-pill lp-pill-outline" to="/login">Get started</Link>}
          </div>
        </div>
        <div>
          {faqs.map((faq, i) => (
            <details key={faq.q} open={i === 0}>
              <summary>{faq.q}</summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
