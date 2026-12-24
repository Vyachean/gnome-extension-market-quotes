import type Adw from "gi://Adw";
import Gdk from "gi://Gdk";
import Gtk from "gi://Gtk";
import { assert } from "./assert.js";
import { fieldDiagnostics, waitFor } from "./prefs-inline-status-smoke.js";

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

function focusIsInRow(row: Adw.EntryRow, popover?: Gtk.Popover): boolean {
  const focus = row.get_root()?.get_focus();
  const editable = focus === row || (focus?.is_ancestor(row) ?? false);
  const inPopover =
    popover !== undefined && (focus === popover || (focus?.is_ancestor(popover) ?? false));
  return editable && !inPopover;
}

export async function checkQuoteKeyboard(
  quote: Adw.EntryRow,
  popover: Gtk.Popover,
  settle: () => Promise<void>,
): Promise<void> {
  await waitFor(() => quote.get_mapped(), "Quote row did not map before keyboard focus");
  quote.grab_focus();
  await waitFor(() => focusIsInRow(quote), "Quote entry did not receive focus");
  await settle();
  const controllers = quote.observe_controllers();
  let keyController: Gtk.EventControllerKey | undefined;
  for (let index = 0; index < controllers.get_n_items(); index += 1) {
    const controller = controllers.get_item(index);
    if (controller instanceof Gtk.EventControllerKey) {
      keyController = controller;
    }
  }
  assert(keyController !== undefined, "Quote keyboard controller missing");
  const press = (key: number): void => {
    keyController.emit("key-pressed", key, 0, Gdk.ModifierType.NO_MODIFIER_MASK);
  };
  press(Gdk.KEY_Down);
  await waitFor(
    () => popover.get_mapped(),
    `Down did not map quote suggestions (${fieldDiagnostics(quote, popover)})`,
  );
  assert(
    popover.get_visible(),
    `Down did not open quote suggestions (${fieldDiagnostics(quote, popover)})`,
  );
  assert(focusIsInRow(quote, popover), "Opening suggestions moved focus out of the editable row");
  assert(
    popover.get_width() <= quote.get_width(),
    `Suggestions exceeded anchor width (${popover.get_width()} > ${quote.get_width()})`,
  );
  press(Gdk.KEY_Up);
  press(Gdk.KEY_Down);
  press(Gdk.KEY_Escape);
  assert(!popover.get_visible(), "Escape did not close quote suggestions");
  const quoteBeforeHiddenEnter = quote.text;
  press(Gdk.KEY_Return);
  assert(quote.text === quoteBeforeHiddenEnter, "Hidden Enter changed the quote");
  press(Gdk.KEY_Down);
  await waitFor(
    () => popover.get_mapped(),
    `Down did not reopen quote suggestions (${fieldDiagnostics(quote, popover)})`,
  );
  press(Gdk.KEY_Return);
  assert(!popover.get_visible(), "Enter left quote suggestions open");
}

async function selectBaseCandidate(
  base: Adw.EntryRow,
  popover: Gtk.Popover,
  filter: string,
  value: string,
  settle: () => Promise<void>,
): Promise<void> {
  base.text = filter;
  await waitFor(() => base.get_mapped(), "Base row did not map before candidate focus");
  base.grab_focus();
  await waitFor(
    () => focusIsInRow(base),
    `Base entry did not receive focus (${fieldDiagnostics(base, popover)})`,
  );
  await settle();
  await waitFor(
    () => popover.get_mapped(),
    `Base suggestions did not map (${fieldDiagnostics(base, popover)})`,
  );
  assert(
    popover.get_visible(),
    `Base suggestions did not open (${fieldDiagnostics(base, popover)})`,
  );
  const choice = [...descendants(popover)].find(
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.tooltip_text === value,
  );
  assert(choice instanceof Gtk.Button, `Expected base suggestion ${value} missing`);
  choice.emit("clicked");
  assert(base.text === value, `Explicit base selection did not update to ${value}`);
}

export async function checkIncompatibleQuoteAcrossBaseChanges(
  base: Adw.EntryRow,
  quote: Adw.EntryRow,
  settle: () => Promise<void>,
): Promise<void> {
  const quoteValue = (): string => quote.text;
  const popover = [...descendants(base)].find((widget) => widget instanceof Gtk.Popover);
  assert(popover instanceof Gtk.Popover, "Base suggestions popover missing");
  await selectBaseCandidate(base, popover, "E", "ETH", settle);
  assert(quoteValue() === "USD", "Incompatible manual quote changed with ETH base");
  await selectBaseCandidate(base, popover, "B", "BTC", settle);
  assert(quoteValue() === "USD", "Manual quote changed across BTC base selection");
  await selectBaseCandidate(base, popover, "E", "ETH", settle);
  assert(quoteValue() === "USD", "Manual quote changed across ETH base selection");
}

export async function openQuoteSuggestions(
  quote: Adw.EntryRow,
  settle: () => Promise<void>,
): Promise<Gtk.Popover> {
  const popover = [...descendants(quote)].find((widget) => widget instanceof Gtk.Popover);
  const show = [...descendants(quote)].find(
    (widget) => widget instanceof Gtk.Button && widget.tooltip_text === "Show market suggestions",
  );
  assert(popover instanceof Gtk.Popover, "Quote suggestions popover missing");
  assert(show instanceof Gtk.Button, "Quote suggestions action missing");
  show.emit("clicked");
  await settle();
  assert(popover.get_visible(), "Populated quote suggestions did not open");
  return popover;
}
