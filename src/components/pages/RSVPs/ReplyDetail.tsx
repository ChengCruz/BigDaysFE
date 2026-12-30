// What one reply said, read only. Shared by the RSVPs page and the couple guest list.
import type { ReactNode } from "react";
import type { AnswerRow } from "../../../utils/guestSummary";

export function ReplyDetail({ name, phone, status, answers, message, children }: {
  name: string;
  phone?: string;
  status: string;
  answers: AnswerRow[];
  message?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <p><b>{name}</b>{phone ? ` · ${phone}` : ""}</p>
      <p className="mt-1.5">{status}</p>
      {answers.length > 0 && (
        <dl className="st-answers">
          {answers.map((a) => (
            <div key={a.questionId} className="contents">
              <dt>{a.label}{a.hidden ? " (hidden)" : ""}</dt>
              <dd>{a.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {message && (
        <div className="mt-2">
          <b>Personal message</b>
          <p className="whitespace-pre-line">{message}</p>
        </div>
      )}
      {answers.length === 0 && !message && <p className="st-sub mt-2">No answers or personal message recorded.</p>}
      {children && <div className="st-tools mt-3">{children}</div>}
    </>
  );
}
