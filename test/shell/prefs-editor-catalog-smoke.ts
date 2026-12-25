import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import type Gio from "gi://Gio";
import { setCatalogFetcherForTests } from "../../src/prefs/provider-catalog.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";
import {
  checkOfflineCachedStatus,
  focusedInRow,
  inlineStatus,
  waitFor,
} from "./prefs-inline-status-smoke.js";
import {
  checkIncompatibleQuoteAcrossBaseChanges,
  checkQuoteKeyboard,
  openQuoteSuggestions,
} from "./prefs-editor-catalog-candidates-smoke.js";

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

function assertOnlyCadenceDropdown(editor: Gtk.Widget): void {
  const dropdowns = [...descendants(editor)].filter(
    (widget): widget is Gtk.DropDown => widget instanceof Gtk.DropDown,
  );
  assert(
    dropdowns.length === 1 && dropdowns[0]?.get_name() === "cadence-unit-selector",
    "Expected only the cadence unit dropdown; separate market dropdowns were rendered",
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
  await waitFor(
    () => editor.get_mapped() && base.get_mapped(),
    "Pair editor fields did not map after expansion",
  );
  base.grab_focus();
  await waitFor(() => focusedInRow(base), "Base entry did not receive focus");
  await settleCatalogPromises();
  pair.resolve({
    error: [],
    result: {
      BTCUSD: { altname: "BTCUSD", base: "BTC", quote: "USD", status: "online", wsname: "BTC/USD" },
      ETHEUR: { altname: "ETHEUR", base: "ETH", quote: "EUR", status: "online", wsname: "ETH/EUR" },
    },
  });
  await settleCatalogPromises();
  await checkIncompatibleQuoteAcrossBaseChanges(base, quote, settleCatalogPromises);
  quote.text = "E";
  await waitFor(() => quote.get_mapped(), "Quote row did not map before focus");
  quote.grab_focus();
  await waitFor(() => focusedInRow(quote), "Quote entry did not receive focus");
  await settleCatalogPromises();
  const popover = await openQuoteSuggestions(quote, settleCatalogPromises);
  const status = inlineStatus(popover, "inline catalog status");
  assert(
    status.label === "Partial catalog" &&
      status.tooltip_text?.includes("Partial provider catalog") === true,
    "Partial catalog status was not visible",
  );
  await checkQuoteKeyboard(quote, popover, settleCatalogPromises);
  const choices = [...descendants(popover)].filter(
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button,
  );
  const euro = choices.find((choice) => choice.tooltip_text === "EUR");
  assert(euro instanceof Gtk.Button, "Expected base-conditioned EUR suggestion missing");
  euro.emit("clicked");
  assert(quote.text === "EUR", "Explicit candidate activation did not update the quote");
  assert(
    saved(settings) === savedBefore,
    "Suggestion selection was written before the quiet period",
  );
  await checkOfflineCachedStatus(editor, quote, settleCatalogPromises);
  quote.text = "JPY";
  assertOnlyCadenceDropdown(editor);
  await waitFor(() => {
    const applied = parseIndicator(saved(settings));
    return applied.quote === "JPY" && applied.base === "ETH";
  }, "Pair editor manual quote and base edits were not saved after the quiet period");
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
  await waitFor(
    () => editor.get_mapped() && quote.get_mapped(),
    "CEX.IO quote did not map after expansion",
  );
  quote.grab_focus();
  await settleCatalogPromises();
  const cexPopover = find(
    quote,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "CEX.IO suggestions popover",
  );
  await waitFor(() => focusedInRow(quote), "CEX.IO quote entry did not receive focus");
  const status = inlineStatus(quote, "CEX.IO inline catalog status");
  assert(
    status.label === "No matches" &&
      status.tooltip_text?.includes("current trading status is unverified") === true &&
      status.tooltip_text.includes("No matching suggestions"),
    "CEX.IO status was not marked unverified",
  );
  assert(!cexPopover.get_visible(), "CEX.IO empty catalog opened an empty popup");
  quote.text = "U";
  await waitFor(() => cexPopover.get_visible(), "CEX.IO matched hint did not open");
  quote.text = "EUR";
  await waitFor(
    () => parseIndicator(saved(settings)).quote === "EUR",
    "CEX.IO manual quote edit was not saved after the quiet period",
  );
  const applied = parseIndicator(saved(settings));
  assert(applied.api === "cexio" && applied.quote === "EUR", "CEX.IO manual edit was lost");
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
  await waitFor(
    () => editor.get_mapped() && base.get_mapped(),
    "Rate editor base did not map after expansion",
  );
  base.grab_focus();
  await waitFor(() => focusedInRow(base), "Rate base entry did not receive focus");
  base.text = "ETH";
  lateRates.resolve({ data: { currency: "BTC", rates: { EUR: "0.9", USD: "1" } } });
  await settleCatalogPromises();
  assertOnlyCadenceDropdown(editor);
  assert(quote.text === "JPY", "Late rate completion changed the manual quote");
  await waitFor(
    () => parseIndicator(saved(settings)).base === "ETH",
    "Rate base edit was not saved after the quiet period",
  );
  const applied = parseIndicator(saved(settings));
  assert(applied.base === "ETH" && applied.quote === "JPY", "Rate editor lost manual edits");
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
