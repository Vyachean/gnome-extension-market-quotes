import { NewIndicatorDefaults } from "../defaults.js";
import {
  MAX_ACTIVE_INDICATORS,
  parseIndicator,
  validateEditedIndicator,
  type IndicatorOptions,
} from "../settings.js";

export const MOVE_UP = -1;
export const MOVE_DOWN = 1;
export type MoveDirection = typeof MOVE_UP | typeof MOVE_DOWN;

export interface IndicatorDraft {
  /** Last stored raw entry; empty while the row has never been saved. */
  raw: string;
  options: IndicatorOptions | undefined;
  edited: boolean;
  /** False only for a new row that has not been written yet. */
  saved: boolean;
}

/** `immediate` is false for text entry, which the controller debounces before saving. */
export type EditChanged = (immediate: boolean) => void;

export interface SaveEntry {
  readonly draft: IndicatorDraft;
  readonly raw: string;
  /** True only when this row's current edit validated and is being written. */
  readonly valid: boolean;
}

export interface SavePlan {
  /** Full configuration to write: active rows first, then preserved overflow entries. */
  readonly raws: string[];
  readonly entries: readonly SaveEntry[];
  readonly invalid: readonly IndicatorDraft[];
}

export function loadDrafts(raw: readonly string[]): IndicatorDraft[] {
  return raw.map((entry) => {
    try {
      return { edited: false, options: parseIndicator(entry), raw: entry, saved: true };
    } catch {
      return { edited: false, options: undefined, raw: entry, saved: true };
    }
  });
}

export function newDraft(): IndicatorDraft {
  return {
    edited: true,
    options: {
      api: NewIndicatorDefaults.api,
      attribute: NewIndicatorDefaults.attribute,
      base: NewIndicatorDefaults.base,
      format: NewIndicatorDefaults.format,
      quote: NewIndicatorDefaults.quote,
      show_change: NewIndicatorDefaults.show_change,
    },
    raw: "",
    saved: false,
  };
}

export function sameSettings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function serializeEdited(draft: IndicatorDraft): string {
  if (draft.options === undefined) {
    throw new Error("Invalid indicator draft");
  }
  return JSON.stringify(validateEditedIndicator(draft.options));
}

export function serializeDrafts(drafts: readonly IndicatorDraft[]): string[] {
  return drafts.map((draft) => (draft.edited ? serializeEdited(draft) : draft.raw));
}

/**
 * Builds the configuration that would be saved now. Invalid edits never reach the output:
 * a previously saved row keeps its exact stored raw, and an unsaved invalid row is omitted.
 */
export function planSave(drafts: readonly IndicatorDraft[], overflow: readonly string[]): SavePlan {
  const entries: SaveEntry[] = [];
  const invalid: IndicatorDraft[] = [];
  for (const draft of drafts) {
    if (!draft.edited) {
      if (draft.saved) {
        entries.push({ draft, raw: draft.raw, valid: false });
      }
      continue;
    }
    try {
      entries.push({ draft, raw: serializeEdited(draft), valid: true });
    } catch {
      invalid.push(draft);
      if (draft.saved) {
        entries.push({ draft, raw: draft.raw, valid: false });
      }
    }
  }
  return {
    entries,
    invalid,
    raws: [...entries.map((entry) => entry.raw), ...overflow],
  };
}

/**
 * Moves preserved overflow entries into free active slots, appending them as untouched drafts
 * with their exact stored bytes. Returns the overflow that remains inactive. Call only after the
 * same order has been written, so the active boundary matches what Shell activates.
 */
export function promoteOverflow(drafts: IndicatorDraft[], overflow: readonly string[]): string[] {
  const slots = Math.max(0, MAX_ACTIVE_INDICATORS - drafts.length);
  const promoted = overflow.slice(0, slots);
  drafts.push(...loadDrafts(promoted));
  return overflow.slice(promoted.length);
}

export function moveDraft(drafts: IndicatorDraft[], index: number, offset: MoveDirection): boolean {
  const destination = index + offset;
  const first = drafts[index];
  const second = drafts[destination];
  if (first === undefined || second === undefined) {
    return false;
  }
  drafts[index] = second;
  drafts[destination] = first;
  return true;
}

export function canApplyDrafts(drafts: readonly IndicatorDraft[]): boolean {
  try {
    serializeDrafts(drafts);
    return true;
  } catch {
    return false;
  }
}
