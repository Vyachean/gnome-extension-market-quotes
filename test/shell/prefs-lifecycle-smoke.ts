import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import { PreferencesController } from "../../src/prefs/controller.js";
import { parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";

/** Longer than the controller's text quiet period, so a debounced write has time to happen. */
const QUIET_MS = 700;

interface Mounted {
  readonly page: Adw.PreferencesPage;
  // oxlint-disable-next-line typescript/no-deprecated
  readonly window: Adw.PreferencesWindow;
}

function settle(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

async function waitFor(condition: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await settle(100);
  }
  assert(condition(), message);
}

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

/** Top-level indicator editors; the nested Format help disclosure is excluded by its name. */
function editorRows(page: Adw.PreferencesPage): Adw.ExpanderRow[] {
  return [...descendants(page)].filter(
    (widget): widget is Adw.ExpanderRow =>
      widget instanceof Adw.ExpanderRow && widget.get_name() !== "format-help",
  );
}

function quoteEntry(row: Adw.ExpanderRow): Adw.EntryRow {
  const entry = [...descendants(row)].find(
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
  );
  assert(entry !== undefined, "Quote editor missing");
  return entry;
}

function saved(settings: Gio.Settings): string[] {
  return settings.get_strv("indicators");
}

/** Maps a real preferences window with its own controller, as the extension does on open. */
async function mount(settings: Gio.Settings): Promise<Mounted> {
  const page = new Adw.PreferencesPage({ title: "Indicators" });
  const controller = new PreferencesController(settings, (text) => text, page);
  // oxlint-disable-next-line typescript/no-deprecated
  const window = new Adw.PreferencesWindow({ default_height: 700, default_width: 470 });
  window.title = "Market Quotes Prefs Lifecycle";
  // oxlint-disable-next-line typescript/no-deprecated
  window.add(page);
  window.connect("close-request", () => controller.close());
  window.present();
  await waitFor(() => window.get_mapped(), "Lifecycle preferences window was not mapped");
  return { page, window };
}

const VALID_FIRST = JSON.stringify({ api: "kraken", base: "BTC", format: "{q} {v}", quote: "USD" });
const VALID_SECOND = JSON.stringify({
  api: "kraken",
  base: "ETH",
  format: "{q} {v}",
  quote: "EUR",
});

/** Closing a mapped window flushes a valid pending edit, and reopening shows the stored value. */
async function checkValidCloseReopen(settings: Gio.Settings): Promise<void> {
  settings.set_strv("indicators", [VALID_FIRST, "invalid JSON"]);
  const first = await mount(settings);
  const [row] = editorRows(first.page);
  assert(row !== undefined, "Lifecycle editor missing");
  quoteEntry(row).text = "CHF";
  assert(saved(settings)[0] === VALID_FIRST, "Edit was written before close or the quiet period");
  first.window.close();
  assert(
    parseIndicator(saved(settings)[0] ?? "").quote === "CHF",
    "Window close did not flush the valid edit",
  );
  const reopened = await mount(settings);
  const [again] = editorRows(reopened.page);
  assert(again !== undefined, "Reopened editor missing");
  assert(quoteEntry(again).text === "CHF", "Reopened window did not show the stored edit");
  reopened.window.close();
}

/** Closing with an invalid draft keeps the exact stored raw; reopening shows the stored value. */
async function checkInvalidCloseKeepsStored(settings: Gio.Settings): Promise<void> {
  settings.set_strv("indicators", [VALID_FIRST, "invalid JSON"]);
  const mounted = await mount(settings);
  const [row] = editorRows(mounted.page);
  assert(row !== undefined, "Lifecycle editor missing");
  quoteEntry(row).text = "USD&bad=1";
  await settle(QUIET_MS);
  mounted.window.close();
  assert(
    JSON.stringify(saved(settings)) === JSON.stringify([VALID_FIRST, "invalid JSON"]),
    "Invalid draft was written on close",
  );
  const reopened = await mount(settings);
  const [again] = editorRows(reopened.page);
  assert(again !== undefined, "Reopened editor missing");
  assert(quoteEntry(again).text === "USD", "Reopened window showed the invalid draft");
  reopened.window.close();
}

/** An invalid first draft does not block a valid second row; the first row keeps its editor. */
async function checkTwoIndicatorSave(settings: Gio.Settings): Promise<void> {
  settings.set_strv("indicators", [VALID_FIRST, VALID_SECOND]);
  const mounted = await mount(settings);
  const [firstRow, secondRow] = editorRows(mounted.page);
  assert(firstRow !== undefined && secondRow !== undefined, "Two indicator editors expected");
  firstRow.expanded = true;
  secondRow.expanded = true;
  const firstEntry = quoteEntry(firstRow);
  const secondEntry = quoteEntry(secondRow);
  firstEntry.text = "US D";
  secondEntry.text = "TRY";
  await waitFor(
    () => parseIndicator(saved(settings)[1] ?? "").quote === "TRY",
    "Valid second indicator was not saved",
  );
  assert(saved(settings)[0] === VALID_FIRST, "Invalid first draft changed its stored raw");
  assert(quoteEntry(firstRow) === firstEntry, "Invalid first editor was replaced");
  assert(firstEntry.has_css_class("error"), "Invalid first editor lost its error feedback");
  firstEntry.text = "EUR";
  await waitFor(
    () => parseIndicator(saved(settings)[0] ?? "").quote === "EUR",
    "Corrected first indicator was not saved",
  );
  assert(quoteEntry(firstRow) === firstEntry, "Correction replaced the first editor");
  assert(parseIndicator(saved(settings)[1] ?? "").quote === "TRY", "Second indicator changed");
  mounted.window.close();
}

/** Show Change saves at once; re-entering the stored value does not write again. */
async function checkDiscreteWrites(settings: Gio.Settings): Promise<void> {
  settings.set_strv("indicators", [VALID_FIRST]);
  const mounted = await mount(settings);
  const writes: number[] = [];
  const countWrites = (): number => writes.length;
  const signal = settings.connect("changed::indicators", () => {
    writes.push(writes.length + 1);
  });
  const [row] = editorRows(mounted.page);
  assert(row !== undefined, "Lifecycle editor missing");
  row.expanded = true;
  const showChange = [...descendants(row)].find(
    (widget): widget is Adw.SwitchRow =>
      widget instanceof Adw.SwitchRow && widget.title === "Show Change",
  );
  assert(showChange !== undefined, "Show Change switch missing");
  showChange.active = !showChange.active;
  assert(writes.length === 1, "Show Change did not save immediately");
  assert(
    parseIndicator(saved(settings)[0] ?? "").show_change === showChange.active,
    "Show Change not stored",
  );
  const beforeEqual = countWrites();
  quoteEntry(row).text = "USD";
  await settle(QUIET_MS);
  assert(countWrites() === beforeEqual, "Re-entering the stored value caused a write");
  settings.disconnect(signal);
  mounted.window.close();
}

/** Reset on an invalid legacy row replaces its stored raw with a valid default structurally. */
async function checkLegacyReset(settings: Gio.Settings): Promise<void> {
  settings.set_strv("indicators", ["invalid JSON"]);
  const mounted = await mount(settings);
  const [row] = editorRows(mounted.page);
  assert(row !== undefined, "Legacy editor missing");
  row.expanded = true;
  const reset = [...descendants(row)].find(
    (widget): widget is Gtk.Button => widget instanceof Gtk.Button && widget.label === "Reset",
  );
  assert(reset !== undefined, "Reset action missing for the invalid row");
  reset.emit("clicked");
  const next = saved(settings);
  assert(next.length === 1 && next[0] !== "invalid JSON", "Reset did not replace the invalid row");
  const replaced = parseIndicator(next[0] ?? "");
  assert(
    replaced.api === "coinbase" && replaced.base === "USD" && replaced.quote === "EUR",
    "Reset did not store the default indicator",
  );
  mounted.window.close();
}

export async function checkWindowLifecycle(settings: Gio.Settings): Promise<void> {
  await checkValidCloseReopen(settings);
  await checkInvalidCloseKeepsStored(settings);
  await checkTwoIndicatorSave(settings);
  await checkDiscreteWrites(settings);
  await checkLegacyReset(settings);
}
