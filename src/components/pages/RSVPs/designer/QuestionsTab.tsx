import { QuestionsPanel } from "../../../molecules/questions/QuestionsPanel";
import type { QuestionDraftStore } from "../../../molecules/questions/questionDraftStore";

interface Props {
  eventGuid: string;
  /** Called with the saved question's id (after the write already succeeded). */
  onSaved: (questionId: string) => void;
  /** True while the open question form holds input the host has not saved. */
  onDirtyChange: (dirty: boolean) => void;
  /** Holds the unsaved question outside this component, so it survives a remount. */
  draftStore: QuestionDraftStore;
}

/**
 * The designer's Questions tab: the shared QuestionsPanel in compact mode.
 *
 * "Unsaved input" is the form's real state (its draft differs from where it
 * started), reported by the panel itself; merely opening a suggestion does not
 * count. The draft lives in `draftStore`, owned by the designer page, so
 * crossing the phone/desktop breakpoint (which swaps the aside for the drawer
 * and remounts this tab) keeps what the host typed. Only an explicit discard
 * clears it. The panel also asks before another question replaces an unsaved one.
 *
 * Nothing here writes to the design: question writes go through the Questions
 * API and never enter the designer's undo stack or its unsaved fingerprint.
 */
export function QuestionsTab({ eventGuid, onSaved, onDirtyChange, draftStore }: Props) {
  return (
    <div data-testid="designer-questions-panel">
      <QuestionsPanel eventGuid={eventGuid} compact onSaved={onSaved} draftStore={draftStore} onDirtyChange={onDirtyChange} />
    </div>
  );
}
