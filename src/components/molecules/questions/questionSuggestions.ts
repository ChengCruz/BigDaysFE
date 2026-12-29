// src/components/molecules/questions/questionSuggestions.ts
//
// Ideas a host can start from. A suggestion is never created directly: clicking
// one opens the question form PREFILLED, and nothing is sent until Save.
//
// No option is preselected anywhere, and nothing here asks for sensitive data
// beyond what the host chooses to keep.
import type { TypeKey } from "../../../utils/questionForm";

export interface QuestionSuggestion {
  id: string;
  /** Short chip label. */
  label: string;
  text: string;
  type: TypeKey;
  options?: string[];
  /** Guidance shown beside the form. Not stored: the backend has no hint field. */
  hint?: string;
}

export const QUESTION_SUGGESTIONS: QuestionSuggestion[] = [
  {
    id: "transport",
    label: "Transport",
    text: "Do you need transport to the venue?",
    type: "radio",
    options: ["Yes", "No"],
  },
  {
    id: "parking",
    label: "Parking",
    text: "Will you need a parking space?",
    type: "radio",
    options: ["Yes", "No"],
  },
  {
    id: "baby-chair",
    label: "Baby chair",
    text: "How many baby chairs does your party need?",
    type: "number",
    hint: "Enter the actual number of chairs",
  },
  {
    id: "accommodation",
    label: "Accommodation",
    text: "Do you need accommodation?",
    type: "radio",
    options: ["Yes", "No"],
  },
  {
    id: "song",
    label: "Song request",
    text: "Any song requests?",
    type: "text",
  },
  {
    id: "meals",
    label: "Vegetarian meals",
    text: "How many vegetarian meals does your party need?",
    type: "number",
    hint: "Enter the actual number of meals",
  },
];
