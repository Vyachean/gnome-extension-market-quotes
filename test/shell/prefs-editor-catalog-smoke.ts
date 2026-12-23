import Adw from "gi://Adw";
import Gdk from "gi://Gdk";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import { setCatalogFetcherForTests } from "../../src/prefs/provider-catalog.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import {
  checkOfflineCachedStatus,
  fieldDiagnostics,
  inlineStatus,
  waitFor,
} from "./prefs-inline-status-smoke.js";

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

function find<T extends Gtk.Widget>(
  root: Gtk.Widget,
  predicate: (widget: Gtk.Widget) => widget is T,
  description: string,
): T {
  const widget = [...descendants(root)].find((candidate) => predicate(candidate));
  assert(widget !== undefined, `Missing widget: ${description}`);
  return widget;
}

function button(root: Gtk.Widget, label: string): Gtk.Button {
  return find(
    root,
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === label,
    label,
  );
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function saved(settings: Gio.Settings): string {
  const [raw] = settings.get_strv("indicators");
  assert(raw !== undefined, "Saved indicator missing");
  return raw;
}

const PROMISE_TURNS_TO_SETTLE = 8;

async function settlePromiseTurns(turns: number): Promise<void> {
  if (turns > 0) {
    await Promise.resolve();
    await settlePromiseTurns(turns - 1);
  }
}

async function settleCatalogPromises(): Promise<void> {
  await settlePromiseTurns(PROMISE_TURNS_TO_SETTLE);
}

function baseEntry(editor: Adw.ExpanderRow): Adw.EntryRow {
  return find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Base",
    "Base",
  );
}

async function checkQuoteKeyboard(quote: Adw.EntryRow, popover: Gtk.Popover): Promise<void> {
  quote.grab_focus();
  await settleCatalogPromises();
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
): Promise<void> {
  base.text = filter;
  base.grab_focus();
  await waitFor(
    () => base.get_mapped() && base.has_focus,
    `Base row did not map/focus (${fieldDiagnostics(base, popover)})`,
  );
  await settleCatalogPromises();
  await waitFor(
    () => popover.get_mapped(),
    `Base suggestions did not map (${fieldDiagnostics(base, popover)})`,
  );
  assert(
    popover.get_visible(),
    `Base suggestions did not open (${fieldDiagnostics(base, popover)})`,
  );
  const choice = [...descendants(popover)].find(
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === value,
  );
  assert(choice instanceof Gtk.Button, `Expected base suggestion ${value} missing`);
  choice.emit("clicked");
  const selectedBase: string = base.text;
  assert(selectedBase === value, `Explicit base selection did not update to ${value}`);
}

async function checkIncompatibleQuoteAcrossBaseChanges(
  base: Adw.EntryRow,
  quote: Adw.EntryRow,
): Promise<void> {
  const readQuote = (): string => quote.text;
  const popover = find(
    base,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "base suggestions popover",
  );
  await selectBaseCandidate(base, popover, "E", "ETH");
  assert(readQuote() === "USD", "Incompatible manual quote changed with ETH base");
  await selectBaseCandidate(base, popover, "B", "BTC");
  assert(readQuote() === "USD", "Manual quote changed across BTC base selection");
  await selectBaseCandidate(base, popover, "E", "ETH");
  assert(readQuote() === "USD", "Manual quote changed across ETH base selection");
}

async function checkPairBaseEdit(page: Adw.PreferencesPage, settings: Gio.Settings): Promise<void> {
  print("PREFS_PAIR_BASE_EDIT_BEGIN");
  const editor = [...descendants(page)].find(
    (widget): widget is Adw.ExpanderRow => widget instanceof Adw.ExpanderRow,
  );
  assert(editor instanceof Adw.ExpanderRow, "Catalog editor missing");
  const pair = deferred<unknown>();
  setCatalogFetcherForTests(() => pair.promise);
  const base = baseEntry(editor);
  const savedBefore = saved(settings);
  const quote = find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  editor.expanded = true;
  base.grab_focus();
  await waitFor(
    () => editor.get_mapped() && base.get_mapped(),
    "Pair editor fields did not map after expansion",
  );
  await settleCatalogPromises();
  pair.resolve({
    error: [],
    result: {
      BTCUSD: { altname: "BTCUSD", base: "BTC", quote: "USD", status: "online", wsname: "BTC/USD" },
      ETHEUR: { altname: "ETHEUR", base: "ETH", quote: "EUR", status: "online", wsname: "ETH/EUR" },
    },
  });
  await settleCatalogPromises();
  await checkIncompatibleQuoteAcrossBaseChanges(base, quote);
  quote.text = "E";
  quote.grab_focus();
  await settleCatalogPromises();
  const popover = find(
    quote,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "suggestions popover",
  );
  const show = [...descendants(quote)].find(
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.tooltip_text === "Show market suggestions",
  );
  assert(show instanceof Gtk.Button, "Quote suggestions action missing");
  show.emit("clicked");
  await settleCatalogPromises();
  assert(popover.get_visible(), "Populated pair suggestions did not open");
  const status = inlineStatus(popover, "inline catalog status");
  assert(
    status.label.includes("Partial provider catalog"),
    "Partial catalog status was not visible",
  );
  await checkQuoteKeyboard(quote, popover);
  const choices = [...descendants(popover)].filter(
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button,
  );
  const euro = choices.find((choice) => choice.label === "EUR");
  assert(euro instanceof Gtk.Button, "Expected base-conditioned EUR suggestion missing");
  euro.emit("clicked");
  assert(quote.text === "EUR", "Explicit candidate activation did not update the quote");
  assert(saved(settings) === savedBefore, "Suggestion selection persisted before Apply");
  await checkOfflineCachedStatus(editor, quote, settleCatalogPromises);
  quote.text = "JPY";
  assert(saved(settings) === savedBefore, "Manual edit persisted before Apply");
  assert(
    [...descendants(editor)].filter((widget) => widget instanceof Gtk.DropDown).length === 0,
    "Separate market dropdowns were rendered",
  );
  button(page, "Apply").emit("clicked");
  await settleCatalogPromises();
  assert(parseIndicator(saved(settings)).quote === "JPY", "Pair editor Apply lost manual edit");
  assert(parseIndicator(saved(settings)).base === "ETH", "Pair editor Apply lost base edit");
  print("PREFS_PAIR_BASE_EDIT_OK");
}

async function checkCexioEvidenceStatus(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  settings.set_strv("indicators", [
    JSON.stringify({ api: "cexio", base: "BTC", format: "{v}", quote: "USD" }),
    "invalid JSON",
  ]);
  button(page, "Discard and reload").emit("clicked");
  const editor = [...descendants(page)].find(
    (widget): widget is Adw.ExpanderRow => widget instanceof Adw.ExpanderRow,
  );
  assert(editor instanceof Adw.ExpanderRow, "CEX.IO catalog editor missing");
  setCatalogFetcherForTests(() =>
    Promise.resolve({
      data: { pairs: [{ symbol1: "BTC", symbol2: "USD" }] },
      e: "currency_limits",
      ok: "ok",
    }),
  );
  const quote = find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  editor.expanded = true;
  quote.text = "E";
  quote.grab_focus();
  await waitFor(
    () => editor.get_mapped() && quote.get_mapped() && quote.has_focus,
    "CEX.IO quote did not map/focus after expansion",
  );
  await settleCatalogPromises();
  const cexPopover = find(
    quote,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "CEX.IO suggestions popover",
  );
  await waitFor(
    () => cexPopover.get_mapped(),
    `CEX.IO suggestions did not map (${fieldDiagnostics(quote, cexPopover)})`,
  );
  const status = inlineStatus(quote, "CEX.IO inline catalog status");
  assert(
    status.label.includes("current trading status is unverified"),
    "CEX.IO status was not marked unverified",
  );
  quote.text = "EUR";
  button(page, "Apply").emit("clicked");
  await settleCatalogPromises();
  const applied = parseIndicator(saved(settings));
  assert(applied.api === "cexio" && applied.quote === "EUR", "CEX.IO manual Apply lost edits");
  setCatalogFetcherForTests(undefined);
  settings.set_strv("indicators", [initial, "invalid JSON"]);
  button(page, "Discard and reload").emit("clicked");
}

async function checkRateBaseEdit(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  settings.set_strv("indicators", [
    JSON.stringify({ api: "coinbase", base: "BTC", format: "{v}", quote: "JPY" }),
    "invalid JSON",
  ]);
  button(page, "Discard and reload").emit("clicked");
  const editor = [...descendants(page)].find(
    (widget): widget is Adw.ExpanderRow => widget instanceof Adw.ExpanderRow,
  );
  assert(editor instanceof Adw.ExpanderRow, "Rate catalog editor missing");
  const base = baseEntry(editor);
  const quote = find(
    editor,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  const lateRates = deferred<unknown>();
  setCatalogFetcherForTests(() => lateRates.promise);
  editor.expanded = true;
  base.grab_focus();
  await waitFor(
    () => editor.get_mapped() && base.get_mapped() && base.has_focus,
    "Rate editor base did not map/focus after expansion",
  );
  base.text = "ETH";
  lateRates.resolve({ data: { currency: "BTC", rates: { EUR: "0.9", USD: "1" } } });
  await settleCatalogPromises();
  assert(
    [...descendants(editor)].filter((widget) => widget instanceof Gtk.DropDown).length === 0,
    "Late rate completion replaced suggestions for the changed base",
  );
  assert(quote.text === "JPY", "Late rate completion changed the manual quote");
  button(page, "Apply").emit("clicked");
  await settleCatalogPromises();
  const applied = parseIndicator(saved(settings));
  assert(applied.base === "ETH" && applied.quote === "JPY", "Rate editor Apply lost manual edits");
  setCatalogFetcherForTests(undefined);
  settings.set_strv("indicators", [initial, "invalid JSON"]);
  button(page, "Discard and reload").emit("clicked");
}

export async function checkEditorCatalogBaseChanges(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  await checkPairBaseEdit(page, settings);
  await checkCexioEvidenceStatus(page, settings, initial);
  await checkRateBaseEdit(page, settings, initial);
}
