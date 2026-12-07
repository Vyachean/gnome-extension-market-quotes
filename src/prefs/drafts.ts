import { Defaults } from "../defaults.js";
import { parseIndicator, type IndicatorOptions } from "../settings.js";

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
  return { edited: true, options: Object.assign({}, Defaults), raw: "" };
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
    return JSON.stringify(parseIndicator(JSON.stringify(draft.options)));
  });
}

export function moveDraft(drafts: IndicatorDraft[], index: number, offset: -1 | 1): boolean {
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
