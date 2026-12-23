import type Adw from "gi://Adw";
import Gtk from "gi://Gtk";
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

export function inlineStatus(root: Gtk.Widget, description: string): Gtk.Label {
  const status = [...descendants(root)].find(
    (widget) => widget instanceof Gtk.Label && widget.get_name() === "market-suggestions-status",
  );
  assert(status instanceof Gtk.Label, `Missing widget: ${description}`);
  return status;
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
  quote.text = "EUR";
  quote.grab_focus();
  await settle();
  print("PREFS_OFFLINE_CACHE_STATUS_BEGIN");
  assert(
    inlineStatus(quote, "cached inline catalog status").label.includes("stale cached suggestions"),
    "Offline cached status was not shown",
  );
  print("PREFS_OFFLINE_CACHE_STATUS_OK");
  setCatalogFetcherForTests(undefined);
}
