import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import { MAX_ACTIVE_INDICATORS, parseIndicator } from "../../src/settings.js";
import { assert } from "./assert.js";

function* walk(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* walk(child);
  }
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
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
    await settle();
  }
  assert(condition(), message);
}

function buttonNamed(root: Gtk.Widget, label: string): Gtk.Button | undefined {
  // Icon-only order controls are matched by their translated tooltip.
  const widget = [...walk(root)].find(
    (candidate) =>
      candidate instanceof Gtk.Button &&
      (candidate.label === label || candidate.tooltip_text === label),
  );
  return widget instanceof Gtk.Button ? widget : undefined;
}

function button(root: Gtk.Widget, label: string): Gtk.Button {
  const widget = buttonNamed(root, label);
  assert(widget !== undefined, `${label} button missing`);
  return widget;
}

function addButton(page: Adw.PreferencesPage): Gtk.Button {
  const widget = [...walk(page)].find(
    (candidate) => candidate instanceof Gtk.Button && candidate.icon_name === "list-add-symbolic",
  );
  assert(widget instanceof Gtk.Button, "Add button missing");
  return widget;
}

/** Top-level indicator editors; the nested Format help disclosure is excluded by its name. */
function editorRows(page: Adw.PreferencesPage): Adw.ExpanderRow[] {
  return [...walk(page)].filter(
    (widget): widget is Adw.ExpanderRow =>
      widget instanceof Adw.ExpanderRow && widget.get_name() !== "format-help",
  );
}

function quoteEntry(row: Adw.ExpanderRow): Adw.EntryRow {
  const entry = [...walk(row)].find(
    (widget) => widget instanceof Adw.EntryRow && widget.title === "Quote",
  );
  assert(entry instanceof Adw.EntryRow, "Quote editor missing");
  return entry;
}

/**
 * Checks the active/overflow boundary against the persisted order: explicit removal of an active
 * row promotes the first inactive entry with its exact stored bytes, and explicit removal of the
 * remaining inactive entries keeps the promoted row. Add stays gated while the list is full.
 */
export async function checkOverflowPromotion(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  initial: string,
): Promise<void> {
  // Legacy spacing is deliberate: promotion must keep these bytes, not a re-serialized form.
  const promoted = ' {"api": "coinbase", "base":"ETH","quote":"GEL","format":"{v}"} ';
  const inactive =
    '{"api":"coinbase","base":"ETH","quote":"EUR","format":"{v}","marker":"inactive"}';
  const original = [
    ...Array.from({ length: MAX_ACTIVE_INDICATORS }, () => initial),
    promoted,
    inactive,
  ];
  settings.set_strv("indicators", original);
  button(page, "Discard and reload").emit("clicked");
  assert(editorRows(page).length === MAX_ACTIVE_INDICATORS, "Preferences exceeded the row cap");
  assert(!addButton(page).sensitive, "Adding indicators bypassed the overflow gate");

  const [first] = editorRows(page);
  assert(first !== undefined, "Missing first row");
  first.expanded = true;
  button(first, "Remove").emit("clicked");
  // Removal is a discrete change: the boundary moves at once, and the first inactive entry activates.
  const afterRemoval = settings.get_strv("indicators");
  assert(afterRemoval.length === original.length - 1, "Active removal dropped preserved overflow");
  assert(afterRemoval[MAX_ACTIVE_INDICATORS - 1] === promoted, "Promoted entry was not persisted");
  assert(afterRemoval.at(-1) === inactive, "Remaining inactive entry changed");
  assert(
    editorRows(page).length === MAX_ACTIVE_INDICATORS,
    "Promoted entry is not rendered as active",
  );
  const promotedRow = editorRows(page).at(-1);
  assert(promotedRow !== undefined, "Promoted editor missing");
  assert(quoteEntry(promotedRow).text === "GEL", "Promoted editor shows the wrong entry");
  assert(
    buttonNamed(page, "Remove inactive entries") !== undefined,
    "Remaining overflow row missing",
  );
  assert(!addButton(page).sensitive, "Add enabled while the active list is full");

  // Explicit overflow removal keeps the promoted row and its exact stored bytes.
  button(page, "Remove inactive entries").emit("clicked");
  const persisted = settings.get_strv("indicators");
  assert(persisted.length === MAX_ACTIVE_INDICATORS, "Overflow removal did not persist");
  assert(persisted.at(-1) === promoted, "Overflow removal rewrote the promoted entry");
  assert(editorRows(page).length === MAX_ACTIVE_INDICATORS, "Promoted row disappeared");
  assert(buttonNamed(page, "Remove inactive entries") === undefined, "Overflow row remained");

  // The promoted row is an ordinary active row: a valid edit saves after the quiet period.
  const editable = editorRows(page).at(-1);
  assert(editable !== undefined, "Promoted editor missing after overflow removal");
  editable.expanded = true;
  quoteEntry(editable).text = "USD";
  await waitFor(
    () => parseIndicator(settings.get_strv("indicators").at(-1) ?? "").quote === "USD",
    "Edit of the promoted row was not saved",
  );
  assert(
    settings.get_strv("indicators").length === MAX_ACTIVE_INDICATORS,
    "Edit changed the count",
  );
  assert(!addButton(page).sensitive, "Add enabled despite full configuration");

  settings.set_strv("indicators", [initial, "invalid JSON"]);
  button(page, "Discard and reload").emit("clicked");
}
