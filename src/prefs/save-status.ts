import type Adw from "gi://Adw";
import { canApplyDrafts, type IndicatorDraft } from "./drafts.js";
import type { Translate } from "./indicator-editor.js";

/** Explains an edited row that cannot be written yet; saved data is left unchanged. */
export function markRow(draft: IndicatorDraft, row: Adw.ExpanderRow, translate: Translate): void {
  if (draft.edited && !canApplyDrafts([draft])) {
    row.subtitle = translate(
      "Not saved: fix the highlighted values. Saved data is unchanged until then.",
    );
  }
}

/** The single status line for a finished save attempt; undefined when nothing needs reporting. */
export function saveStatus(
  translate: Translate,
  firstRunPending: boolean,
  invalidCount: number,
): string | undefined {
  const notices: string[] = [];
  if (firstRunPending) {
    notices.push(translate("Saved, but the first-run setting could not be updated."));
  }
  if (invalidCount > 0) {
    notices.push(
      translate("Not saved: fix the highlighted values. Saved data is unchanged until then."),
    );
  }
  return notices.length > 0 ? notices.join(" ") : undefined;
}
