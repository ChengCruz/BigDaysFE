import { useState } from "react";
import { StudioButton } from "../../studio/Studio";

/** Says "Copied" once it has. If the clipboard refuses, shows the text to copy by hand. */
export function CopyButton({ value, children, ...rest }: { value: string; children: string; "aria-label"?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("manual");
    }
  };

  return (
    <>
      <StudioButton onClick={() => void copy()} {...rest}>
        {state === "copied" ? "Copied" : children}
      </StudioButton>
      {state === "manual" && (
        <label className="st-field basis-full">
          Copy manually
          <textarea
            className="st-input"
            rows={3}
            readOnly
            autoFocus
            value={value}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
    </>
  );
}
