import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { setCatalogFetcherForTests } from "../../src/prefs/provider-catalog.js";
import { getProvider, Providers } from "../../src/providers/index.js";
import { assert } from "./assert.js";
import { waitFor } from "./prefs-inline-status-smoke.js";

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

function xdotool(...args: string[]): Promise<string> {
  const process = Gio.Subprocess.new(
    ["timeout", "5s", "xdotool", ...args],
    Gio.SubprocessFlags.STDOUT_PIPE,
  );
  return new Promise<string>((resolve, reject) => {
    process.communicate_utf8_async(null, null, (completed, result) => {
      try {
        assert(completed !== null, "xdotool process disappeared");
        const [ok, stdout, stderr] = completed.communicate_utf8_finish(result);
        if (!ok || !completed.get_successful()) {
          reject(new Error(`xdotool failed: ${stderr}`));
          return;
        }
        resolve(stdout);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}

async function typeAndDismiss(field: Adw.EntryRow, popover: Gtk.Popover): Promise<void> {
  const text = find(
    field,
    (widget): widget is Gtk.Text => widget instanceof Gtk.Text,
    "editable Gtk.Text",
  );
  assert(
    field.get_root()?.get_focus() === text && text.has_focus,
    "Root focus is not the editable Gtk.Text",
  );
  const windowSearch = await xdotool(
    "search",
    "--onlyvisible",
    "--name",
    "Market Quotes Prefs Fixture",
  );
  const windowId = windowSearch.trim();
  assert(windowId.length > 0, "Visible preferences window not found by xdotool");
  await xdotool(
    "windowactivate",
    "--sync",
    windowId,
    "key",
    "ctrl+a",
    "type",
    "--clearmodifiers",
    "LLL",
    "key",
    "BackSpace",
  );
  await waitFor(
    () => field.text === "LL",
    "Real typing and BackSpace did not edit the quote field",
  );
  assert(popover.get_visible(), "Typing closed matching suggestions");
  await xdotool("key", "Escape");
  await waitFor(() => !popover.get_visible(), "Escape did not dismiss suggestions");
}

export async function checkRealInlineInput(
  window: Gtk.Window,
  page: Adw.PreferencesPage,
): Promise<void> {
  const provider = find(
    page,
    (widget): widget is Adw.ComboRow =>
      widget instanceof Adw.ComboRow && widget.title === "Provider",
    "Provider",
  );
  const keys = Object.keys(Providers).filter(
    (key) => key === "kraken" || (key !== "huobi" && !getProvider(key).retired),
  );
  provider.selected = keys.indexOf("coinbase");
  const field = find(
    page,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  const longSymbol = "L".repeat(64);
  setCatalogFetcherForTests(() =>
    Promise.resolve({
      data: { currency: "BTC", rates: { USD: "1", USDT: "1", [longSymbol]: "1" } },
    }),
  );
  field.text = "L";
  field.grab_focus();
  const popover = find(
    field,
    (widget): widget is Gtk.Popover => widget instanceof Gtk.Popover,
    "quote popup",
  );
  const list = find(
    popover,
    (widget): widget is Gtk.ListBox => widget instanceof Gtk.ListBox,
    "quote list",
  );
  await waitFor(
    () => popover.get_mapped() && list.get_first_child() !== null,
    "Matching suggestions did not map",
  );
  assert(popover.get_parent() === field, "Suggestion popup is not anchored to the quote field");
  assert(
    [...descendants(list)].some(
      (widget) => widget instanceof Gtk.Label && widget.label === longSymbol,
    ),
    "64-character matching fixture was not rendered",
  );
  assert(window.get_width() <= 360, `Fixture window is not narrow (${window.get_width()}px)`);
  assert(
    popover.get_width() > 0 && popover.get_width() <= field.get_width(),
    `Popup width ${popover.get_width()} exceeds field ${field.get_width()}`,
  );
  await typeAndDismiss(field, popover);
  setCatalogFetcherForTests(undefined);
}
