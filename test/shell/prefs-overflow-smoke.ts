import Adw from "gi://Adw";
import type Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { MAX_ACTIVE_INDICATORS } from "../../src/settings.js";
import { assert } from "./assert.js";

function* walk(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* walk(child);
  }
}

export async function checkExplicitOverflowRemoval(
  page: Adw.PreferencesPage,
  settings: Gio.Settings,
  original: string[],
  initial: string,
): Promise<void> {
  await Promise.resolve();
  settings.set_strv("indicators", original);
  const reload = [...walk(page)].find(
    (widget) => widget instanceof Gtk.Button && widget.label === "Discard and reload",
  );
  assert(reload instanceof Gtk.Button, "Reload button missing");
  reload.emit("clicked");
  const remove = [...walk(page)].find(
    (widget) => widget instanceof Gtk.Button && widget.label === "Remove inactive entries",
  );
  assert(remove instanceof Gtk.Button, "Explicit inactive removal missing");
  remove.emit("clicked");
  assert(
    settings.get_strv("indicators").at(-1) === original.at(-1),
    "Inactive entries changed before Apply",
  );
  const apply = [...walk(page)].find(
    (widget) => widget instanceof Gtk.Button && widget.label === "Apply",
  );
  assert(apply instanceof Gtk.Button, "Apply button missing");
  apply.emit("clicked");
  assert(
    settings.get_strv("indicators").length === MAX_ACTIVE_INDICATORS,
    "Explicit inactive removal was not applied",
  );
  const first = [...walk(page)].find((widget) => widget instanceof Adw.ExpanderRow);
  assert(first instanceof Adw.ExpanderRow, "Active row missing after overflow removal");
  first.expanded = true;
  const quote = [...walk(first)].find(
    (widget) => widget instanceof Adw.EntryRow && widget.title === "Quote",
  );
  assert(quote instanceof Adw.EntryRow, "Quote editor missing after overflow removal");
  quote.text = "EUR";
  apply.emit("clicked");
  const persisted = settings.get_strv("indicators");
  assert(persisted.length === MAX_ACTIVE_INDICATORS, "Removed overflow returned on the next Apply");
  assert(!persisted.includes(original.at(-1) ?? ""), "Removed overflow entry was restored");
  const savedFirst = [...walk(page)].find((widget) => widget instanceof Adw.ExpanderRow);
  assert(savedFirst instanceof Adw.ExpanderRow, "Active row missing after second Apply");
  const savedQuote = [...walk(savedFirst)].find(
    (widget) => widget instanceof Adw.EntryRow && widget.title === "Quote",
  );
  assert(savedQuote instanceof Adw.EntryRow, "Quote editor missing after second Apply");
  assert(savedQuote.text === "EUR", "UI did not reflect the persisted edit");
  settings.set_strv("indicators", [initial, "invalid JSON"]);
  reload.emit("clicked");
}
