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
  const windowIds = windowSearch
    .trim()
    .split(/\s+/u)
    .filter((id) => /^\d+$/u.test(id));
  assert(
    windowIds.length === 1,
    `Expected one visible preferences window, found ${windowIds.length}`,
  );
  const [windowId] = windowIds;
  assert(windowId !== undefined, "Visible preferences window ID is missing");
  await xdotool("windowfocus", "--sync", windowId);

  const assertTypingState = async (expected: string): Promise<void> => {
    await waitFor(
      () => field.text === expected && popover.get_visible() && popover.get_mapped(),
      `Typing did not preserve query ${expected} and mapped suggestions`,
    );
    assert(
      field.get_root()?.get_focus() === text && text.has_focus,
      `Root focus left editable Gtk.Text after query ${expected}`,
    );
  };
  await assertTypingState("L");
  await xdotool("type", "--clearmodifiers", "LL");
  await assertTypingState("LLL");
  await xdotool("key", "BackSpace");
  await assertTypingState("LL");
  await xdotool("key", "Escape");
  await waitFor(
    () => field.text === "LL" && !popover.get_visible(),
    "Escape did not dismiss suggestions with the query unchanged",
  );
}

function assertPopupGeometry(popover: Gtk.Popover, field: Adw.EntryRow, window: Gtk.Window): void {
  const native = popover.get_native();
  const surface = native?.get_surface();
  assert(surface !== null && surface !== undefined, "Mapped popup has no native surface");
  const content = popover.get_child();
  assert(content !== null, "Popup content is missing");
  assert(
    popover.get_width() > 0 &&
      popover.get_width() <= field.get_width() &&
      content.get_width() <= field.get_width() &&
      surface.get_width() <= field.get_width() &&
      popover.get_width() <= window.get_width(),
    `Popup geometry exceeds field/window: widget=${popover.get_width()}, content=${content.get_width()}, surface=${surface.get_width()}, field=${field.get_width()}, window=${window.get_width()}`,
  );
}

async function runRealInputFixture(
  window: Gtk.Window,
  field: Adw.EntryRow,
  longSymbol: string,
): Promise<void> {
  field.text = "L";
  const text = find(
    field,
    (widget): widget is Gtk.Text => widget instanceof Gtk.Text,
    "editable Gtk.Text",
  );
  text.set_position(-1);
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
  assertPopupGeometry(popover, field, window);
  await typeAndDismiss(field, popover);
  print("PREFS_INLINE_REAL_INPUT_OK");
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
  const originalProvider = provider.selected;
  const base = find(
    page,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Base",
    "base currency",
  );
  const originalBase = base.text;
  const initialWidth = window.get_width();
  const initialHeight = window.get_height();
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  const originalSettings = settings.get_strv("indicators");
  const keys = Object.keys(Providers).filter(
    (key) => key === "kraken" || (key !== "huobi" && !getProvider(key).retired),
  );
  provider.selected = keys.indexOf("coinbase");
  const field = find(
    page,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  const originalQuote = field.text;
  const longSymbol = "L".repeat(64);
  setCatalogFetcherForTests(() =>
    Promise.resolve({
      data: { currency: "BTC", rates: { USD: "1", USDT: "1", [longSymbol]: "1" } },
    }),
  );
  try {
    window.set_default_size(330, initialHeight);
    await runRealInputFixture(window, field, longSymbol);
  } finally {
    setCatalogFetcherForTests(undefined);
    field.text = originalQuote;
    base.text = originalBase;
    provider.selected = originalProvider;
    window.set_default_size(initialWidth, initialHeight);
    assert(
      JSON.stringify(settings.get_strv("indicators")) === JSON.stringify(originalSettings),
      "Real input fixture changed saved indicator bytes",
    );
  }
}
