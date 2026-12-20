import St from "gi://St";
import Clutter from "gi://Clutter";
import GObject from "gi://GObject";
import type { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { idleAdd } from "./timeouts.js";

import {
  calculate,
  formatAmount,
  MAX_AMOUNT_LENGTH,
  parseAmount,
  type CalculatorSide,
} from "./quick-calculator.js";
import type { IndicatorOptions } from "./settings.js";

const DECIMAL_SAMPLE = 1.1;
const SELECTION_END = -1;

export function isAmountEditingValue(value: string, decimalSeparator: string): boolean {
  if (value.length > MAX_AMOUNT_LENGTH || decimalSeparator.length !== 1) {
    return false;
  }
  const normalized = decimalSeparator === "." ? value : value.replace(decimalSeparator, ".");
  // Accept unfinished decimal and exponent suffixes; completed values pass parseAmount.
  if (normalized === "") {
    return true;
  }
  // A bare decimal separator is editable, though it is not a convertible amount.
  if (normalized === ".") {
    return true;
  }
  // An incomplete exponent is allowed after a digit, as in `1e` or `1e+`.
  // A trailing decimal point cannot introduce an exponent, as in `1.e`.
  if (!/^(?:(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]*)?)$/iu.test(normalized)) {
    return false;
  }
  return /[0-9]e[+-]?$/iu.test(normalized) || parseAmount(value, decimalSeparator) !== undefined;
}

export function selectAllOnControlA(
  text: Clutter.Text,
  keySymbol: number,
  hasControl: boolean,
): boolean {
  if (!hasControl || keySymbol !== Clutter.KEY_a) {
    return false;
  }
  text.set_selection(0, SELECTION_END);
  return true;
}

function fullTextReplacement(text: Clutter.Text): {
  readonly value: string;
  readonly start: number;
  readonly end: number;
} {
  return { end: text.text.length, start: 0, value: text.text };
}

interface TextReplacement {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

function captureReplacement(
  text: Clutter.Text,
  event: Clutter.Event,
  current?: TextReplacement,
): {
  readonly replacement: TextReplacement | undefined;
  readonly result: boolean;
} {
  if (selectAllOnControlA(text, event.get_key_symbol(), event.has_control_modifier())) {
    return { replacement: fullTextReplacement(text), result: Clutter.EVENT_STOP };
  }
  const cursor = text.get_cursor_position();
  const bound = text.get_selection_bound();
  const keyval = event.get_key_symbol();
  const isPaste =
    event.has_control_modifier() && (keyval === Clutter.KEY_v || keyval === Clutter.KEY_V);
  const isTypedCharacter = !event.has_control_modifier() && Clutter.keysym_to_unicode(keyval) > 0;
  if (cursor !== bound && (isPaste || isTypedCharacter)) {
    return {
      replacement: {
        end: Math.max(cursor, bound),
        start: Math.min(cursor, bound),
        value: text.text,
      },
      result: Clutter.EVENT_PROPAGATE,
    };
  }
  return { replacement: isPaste ? current : undefined, result: Clutter.EVENT_PROPAGATE };
}

function connectEntryInputHandling(entry: St.Entry, decimalSeparator: string): void {
  const text = entry.clutter_text;
  let acceptedValue = text.text;
  let acceptedSelection = { end: text.get_selection_bound(), start: text.get_cursor_position() };
  let replacement: TextReplacement | undefined;
  text.connect("delete-text", (_actor, start: number, end: number) => {
    const cursor = text.get_cursor_position();
    const bound = text.get_selection_bound();
    if (cursor !== bound && start === Math.min(cursor, bound) && end === Math.max(cursor, bound)) {
      const pending = { end, start, value: text.text };
      replacement = pending;
      acceptedValue = pending.value;
      acceptedSelection = { end: pending.end, start: pending.start };
      // A standalone Delete/Backspace has no following insert-text signal.
      // Retire this snapshot after the native key event had a chance to insert.
      idleAdd(() => {
        if (replacement === pending) {
          replacement = undefined;
          if (isAmountEditingValue(text.text, decimalSeparator)) {
            acceptedValue = text.text;
            acceptedSelection = {
              end: text.get_selection_bound(),
              start: text.get_cursor_position(),
            };
          }
        }
      });
    }
  });
  text.connect("insert-text", (actor, inserted: string, position: number) => {
    const cursor = text.get_cursor_position();
    const bound = text.get_selection_bound();
    const pendingReplacement = replacement;
    replacement = undefined;
    const hasSelection = cursor !== bound;
    const value = pendingReplacement?.value ?? text.text;
    const start = pendingReplacement?.start ?? (hasSelection ? Math.min(cursor, bound) : position);
    const end = pendingReplacement?.end ?? (hasSelection ? Math.max(cursor, bound) : position);
    const insertionPoint = start < 0 ? value.length : start;
    const deletionEnd = end < 0 ? value.length : end;
    const candidate = `${value.slice(0, insertionPoint)}${inserted}${value.slice(deletionEnd)}`;
    if (!isAmountEditingValue(candidate, decimalSeparator)) {
      GObject.signal_stop_emission_by_name(actor, "insert-text");
      if (pendingReplacement !== undefined) {
        // StEntry/Clutter.Text updates the cursor after insert-text handlers
        // Returns. Restore after that native update so it cannot collapse the
        // Selection we need to preserve for the rejected paste.
        idleAdd(() => {
          text.text = pendingReplacement.value;
          text.set_selection(pendingReplacement.start, pendingReplacement.end);
          acceptedValue = pendingReplacement.value;
          acceptedSelection = { end: pendingReplacement.end, start: pendingReplacement.start };
        });
      }
    }
  });
  text.connect("text-changed", () => {
    if (!isAmountEditingValue(text.text, decimalSeparator)) {
      text.text = acceptedValue;
      text.set_selection(acceptedSelection.start, acceptedSelection.end);
      replacement = undefined;
      return;
    }
    if (replacement !== undefined) {
      return;
    }
    acceptedValue = text.text;
    acceptedSelection = { end: text.get_selection_bound(), start: text.get_cursor_position() };
  });
  text.connect("key-press-event", (_actor, event) => {
    const { replacement: nextReplacement, result } = captureReplacement(text, event, replacement);
    replacement = nextReplacement;
    return result;
  });
}

export function createCalculatorMenuItems(
  menu: PopupMenu.PopupMenu,
  extension: Extension,
  options: IndicatorOptions,
  onEdit: (side: CalculatorSide) => void,
): {
  baseEntry: St.Entry;
  quoteEntry: St.Entry;
  hint: PopupMenu.PopupMenuItem;
  decimalSeparator: string;
  baseLabel: St.Label;
  quoteLabel: St.Label;
} {
  const decimalSeparator =
    new Intl.NumberFormat().formatToParts(DECIMAL_SAMPLE).find((part) => part.type === "decimal")
      ?.value ?? ".";
  const baseRow = new PopupMenu.PopupBaseMenuItem({ activate: false, can_focus: false });
  const quoteRow = new PopupMenu.PopupBaseMenuItem({ activate: false, can_focus: false });
  baseRow.set_style("spacing: 8px; padding: 2px 8px;");
  quoteRow.set_style("spacing: 8px; padding: 2px 8px;");
  const baseLabel = new St.Label({ text: options.base, y_align: Clutter.ActorAlign.CENTER });
  const quoteLabel = new St.Label({ text: options.quote, y_align: Clutter.ActorAlign.CENTER });
  baseLabel.set_style("min-width: 5em;");
  quoteLabel.set_style("min-width: 5em;");
  const baseEntry = new St.Entry({
    can_focus: true,
    hint_text: extension.gettext("Amount"),
    style_class: "market-quotes-calculator-entry",
    x_expand: true,
  });
  const quoteEntry = new St.Entry({
    can_focus: true,
    hint_text: extension.gettext("Amount"),
    style_class: "market-quotes-calculator-entry",
    x_expand: true,
  });
  baseEntry.clutter_text.max_length = MAX_AMOUNT_LENGTH;
  quoteEntry.clutter_text.max_length = MAX_AMOUNT_LENGTH;
  for (const entry of [baseEntry, quoteEntry]) {
    connectEntryInputHandling(entry, decimalSeparator);
  }
  baseEntry.accessible_name = `${options.base} ${extension.gettext("Amount")}`;
  quoteEntry.accessible_name = `${options.quote} ${extension.gettext("Amount")}`;
  baseRow.add_child(baseLabel);
  baseRow.add_child(baseEntry);
  quoteRow.add_child(quoteLabel);
  quoteRow.add_child(quoteEntry);
  menu.addMenuItem(baseRow);
  menu.addMenuItem(quoteRow);
  const hint = new PopupMenu.PopupMenuItem("", { activate: false, can_focus: false, hover: false });
  hint.label.add_style_class_name("market-quotes-calculator-hint");
  hint.label.clutter_text.set_line_wrap(true);
  menu.addMenuItem(hint);
  baseEntry.clutter_text.connect("text-changed", () => {
    onEdit("base");
  });
  quoteEntry.clutter_text.connect("text-changed", () => {
    onEdit("quote");
  });
  return { baseEntry, baseLabel, decimalSeparator, hint, quoteEntry, quoteLabel };
}

export function updateCalculatorFields(
  baseEntry: St.Entry,
  quoteEntry: St.Entry,
  side: CalculatorSide,
  rate: number | undefined,
  decimalSeparator: string,
): void {
  const source = side === "base" ? baseEntry.text : quoteEntry.text;
  const target = side === "base" ? quoteEntry : baseEntry;
  target.text = formatAmount(
    calculate(parseAmount(source, decimalSeparator), side, rate),
    decimalSeparator,
  );
}

export function updateCalculatorHint(
  hint: PopupMenu.PopupMenuItem,
  extension: Extension,
  options: IndicatorOptions,
  rate: number | undefined,
  stale: boolean,
  hasError: boolean,
  decimalSeparator: string,
): void {
  let text: string;
  if (rate === undefined) {
    text = extension.gettext("No valid rate; conversion unavailable");
  } else if (stale || hasError) {
    text = extension.gettext("Using the last known rate; quote is outdated");
  } else {
    text = `${extension.gettext("Rate")}: 1 ${options.base} = ${formatAmount(rate, decimalSeparator)} ${options.quote}`;
  }
  hint.label.clutter_text.set_text(text);
}
