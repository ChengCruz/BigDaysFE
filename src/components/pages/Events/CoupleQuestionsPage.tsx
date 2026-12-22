// src/components/pages/Events/CoupleQuestionsPage.tsx
//
// Couple-mode "What to ask". Same route as planner mode (/app/form-fields), same
// hooks, same API contract; only the page chrome differs. The list, the editor,
// the suggestions and every write live in the shared QuestionsPanel, so this page
// and the planner page (and later the designer panel) cannot drift apart.
// See docs/COUPLE_MODE.md and routes.tsx:FormFieldsRoute.
//
// Backend facts the shared form is built around (verified in MyBigDays_Mono):
// - `hasExistingAnswers` does not exist on the backend. Updating an answered
//   question is refused as HTTP 200 with `statusCode: 422` inside the envelope,
//   and the form reacts to that (see QuestionEditorForm).
// - Update is a FULL REPLACE, so every write sends every field.
import { useState } from "react";
import { useNavigate } from "react-router";

import { PageLoader } from "../../atoms/PageLoader";
import { NoEventsState } from "../../molecules/NoEventsState";
import { QuestionsPanel } from "../../molecules/questions/QuestionsPanel";
import { useEventContext } from "../../../context/EventContext";
import { isDemoActive, DemoGate } from "../../../demo";

export default function CoupleQuestionsPage() {
  const navigate = useNavigate();
  const { eventId, eventsLoading } = useEventContext()!;

  // The demo serves seeded questions and no write routes, so everything that
  // would change one is routed to the sign-up gate instead of being offered.
  const demo = isDemoActive();
  const [questionGate, setQuestionGate] = useState(false);

  if (eventsLoading) return <PageLoader />;
  if (!eventId) {
    return (
      <NoEventsState
        title="No event yet"
        message="Create your event first, then you can choose what to ask your guests."
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => navigate("/app/guests")}
          className="self-start text-[12px] font-semibold text-text/45 transition-colors hover:text-text/70"
        >
          ← Back to guests
        </button>
        <h1 className="font-display text-3xl font-semibold text-text">What to ask</h1>
        <p className="text-sm text-text/60">
          Optional questions your guests answer when they reply. Once a guest has answered a question, it
          can’t be edited; hide it instead if you no longer want to ask it.
        </p>
      </div>

      <QuestionsPanel
        eventGuid={eventId}
        readOnly={demo}
        onBlockedAction={() => setQuestionGate(true)}
      />

      <DemoGate
        isOpen={questionGate}
        onClose={() => setQuestionGate(false)}
        action="ask your own questions"
        reason="Questions go out on your invite and collect real answers from your guests, so they belong to an account rather than a sample."
        source="add_question"
      />
    </div>
  );
}
