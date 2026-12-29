// src/components/pages/Events/FormFieldsPage.tsx
//
// Planner-mode question builder. Couple mode renders CoupleQuestionsPage from the
// same route (see routes.tsx:FormFieldsRoute). Both render the shared
// QuestionsPanel: one form, one validator, one API path, one set of result checks
// (the endpoints answer refusals inside a HTTP 200 envelope; see utils/apiEnvelope).
import { PageLoader } from "../../atoms/PageLoader";
import { NoEventsState } from "../../molecules/NoEventsState";
import { QuestionsPanel } from "../../molecules/questions/QuestionsPanel";
import { useEventContext } from "../../../context/EventContext";

export default function FormFieldsPage() {
  const { eventId, eventsLoading } = useEventContext();

  // Check BEFORE loading: with no event there is nothing to load.
  if (!eventId) {
    if (eventsLoading) return <PageLoader />;
    return (
      <NoEventsState
        title="No Event Selected"
        message="Create your first event to start customizing your RSVP form fields."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-2xl font-semibold">Custom RSVP Fields</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Once a guest has answered a question, it can’t be edited; hide it instead if you no longer want to
          ask it.
        </p>
      </div>
      <QuestionsPanel eventGuid={eventId} />
    </div>
  );
}
