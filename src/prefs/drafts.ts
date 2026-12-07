import { NewIndicatorDefaults } from "../defaults.js";
import { parseIndicator, validateEditedIndicator, type IndicatorOptions } from "../settings.js";

export const MOVE_UP = -1;
export const MOVE_DOWN = 1;
export type MoveDirection = typeof MOVE_UP | typeof MOVE_DOWN;

export interface IndicatorDraft {
  raw: string;
  options: IndicatorOptions | undefined;
  edited: boolean;
}

export function loadDrafts(raw: readonly string[]): IndicatorDraft[] {
  return raw.map((entry) => {
    try {
      return { edited: false, options: parseIndicator(entry), raw: entry };
    } catch {
      return { edited: false, options: undefined, raw: entry };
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
  };
}

export function sameSettings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

export function serializeDrafts(drafts: readonly IndicatorDraft[]): string[] {
  return drafts.map((draft) => {
    if (!draft.edited) {
      return draft.raw;
    }
    if (draft.options === undefined) {
      throw new Error("Invalid indicator draft");
    }
    return JSON.stringify(validateEditedIndicator(draft.options));
  });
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
