import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import {
  expireProviderCatalogForTests,
  setCatalogFetcherForTests,
} from "../../src/prefs/provider-catalog.js";
import { assert } from "./assert.js";

function* descendants(widget: Gtk.Widget): Generator<Gtk.Widget> {
  yield widget;
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    yield* descendants(child);
  }
}

export function focusedInRow(row: Adw.EntryRow): boolean {
  const focus = row.get_root()?.get_focus();
  return focus === row || (focus?.is_ancestor(row) ?? false);
}

export function inlineStatus(root: Gtk.Widget, description: string): Gtk.Label {
  const status = [...descendants(root)].find(
    (widget) => widget instanceof Gtk.Label && widget.get_name() === "market-suggestions-status",
  );
  assert(status instanceof Gtk.Label, `Missing widget: ${description}`);
  return status;
}

export async function waitFor(condition: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    await new Promise<void>((resolve) => {
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
      });
    });
  }
  assert(condition(), message);
}

export function fieldDiagnostics(row: Adw.EntryRow, popover: Gtk.Popover): string {
  let count = 0;
  const list = [...descendants(popover)].find((widget) => widget instanceof Gtk.ListBox);
  if (list instanceof Gtk.ListBox) {
    for (let child = list.get_first_child(); child !== null; child = child.get_next_sibling()) {
      count += 1;
    }
  }
  const rowFocused = focusedInRow(row);
  return `row mapped=${row.get_mapped()} focused=${rowFocused} popover mapped=${popover.get_mapped()} visible=${popover.get_visible()} list count=${count}`;
}

export async function checkOfflineCachedStatus(
  editor: Adw.ExpanderRow,
  quote: Adw.EntryRow,
  settle: () => Promise<void>,
): Promise<void> {
  editor.expanded = false;
  expireProviderCatalogForTests("kraken", "BTC");
  setCatalogFetcherForTests(() => Promise.reject(new Error("offline")), true);
  editor.expanded = true;
  await waitFor(() => quote.get_mapped(), "Offline quote did not map after expansion");
  quote.text = "EUR";
  await waitFor(() => quote.get_mapped(), "Offline quote did not map before focus");
  quote.grab_focus();
  await waitFor(() => focusedInRow(quote), "Offline quote entry did not receive focus");
  await settle();
  const popover = [...descendants(quote)].find((widget) => widget instanceof Gtk.Popover);
  assert(popover instanceof Gtk.Popover, "Missing offline suggestions popover");
  await waitFor(() => popover.get_mapped(), "Offline suggestions popup did not map");
  assert(
    editor.get_mapped() &&
      quote.get_mapped() &&
      fieldDiagnostics(quote, popover).includes("focused=true") &&
      popover.get_mapped(),
    `Offline suggestions did not map/focus (${fieldDiagnostics(quote, popover)})`,
  );
  print("PREFS_OFFLINE_CACHE_STATUS_BEGIN");
  const status = inlineStatus(quote, "cached inline catalog status");
  assert(
    status.label === "Cached · offline" &&
      (status.tooltip_text ?? "").includes("stale cached suggestions"),
    "Offline cached status was not shown",
  );
  quote.text = "NO_SUCH_MARKET";
  await waitFor(
    () => status.label === "No matches",
    "Offline catalog no-match status did not render",
  );
  assert(
    (status.tooltip_text ?? "").includes("stale cached suggestions"),
    "No-match status discarded cached offline details",
  );
  quote.text = "EUR";
  await waitFor(
    () => status.label === "Cached · offline",
    "Offline cached match status did not return",
  );
  assert(
    (status.tooltip_text ?? "").includes("stale cached suggestions") &&
      [...descendants(quote)].some(
        (widget) =>
          widget instanceof Gtk.Button &&
          (widget.get_tooltip_text() ?? "").includes("stale cached suggestions"),
      ),
    "Re-filtering to a cached match discarded offline details",
  );
  quote.text = "INVALID/PAIR";
  await waitFor(() => quote.has_css_class("error"), "Invalid symbol feedback did not render");
  assert(
    (quote.get_tooltip_text() ?? "").includes("Use letters, numbers") &&
      (status.tooltip_text ?? "").includes("stale cached suggestions"),
    "Catalog status overwrote invalid-symbol validation feedback",
  );
  print("PREFS_OFFLINE_CACHE_STATUS_OK");
  setCatalogFetcherForTests(undefined);
}
