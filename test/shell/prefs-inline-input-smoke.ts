// oxlint-disable eslint/max-lines
import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";
import { setCatalogFetcherForTests } from "../../src/prefs/provider-catalog.js";
import { PreferencesController } from "../../src/prefs/controller.js";
import { parseIndicator } from "../../src/settings.js";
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

async function typeAndDismiss(
  field: Adw.EntryRow,
  popover: Gtk.Popover,
  title: string,
  settings: Gio.Settings,
): Promise<void> {
  const text = find(
    field,
    (widget): widget is Gtk.Text => widget instanceof Gtk.Text,
    "editable Gtk.Text",
  );
  assert(
    field.get_root()?.get_focus() === text && text.has_focus,
    "Root focus is not the editable Gtk.Text",
  );
  const windowSearch = await xdotool("search", "--onlyvisible", "--name", title);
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
  // Every keystroke is a text edit; the controller must coalesce the burst into one aggregate write.
  let writes = 0;
  const watcher = settings.connect("changed::indicators", () => {
    writes += 1;
  });
  try {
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
    assert(text.get_position() === field.text.length, "Typing moved the caret");
    await waitFor(
      () => parseIndicator(settings.get_strv("indicators")[0] ?? "").quote === "LL",
      "Typed quote was not saved after the quiet period",
    );
  } finally {
    settings.disconnect(watcher);
  }
  assert(writes === 1, `Typing burst wrote ${writes} times; expected one debounced save`);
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

function assertCompactSuggestionsButton(field: Adw.EntryRow): void {
  const button = find(
    field,
    (widget): widget is Gtk.Button =>
      widget instanceof Gtk.Button && widget.get_name() === "market-suggestions-button",
    "icon-only market suggestions button",
  );
  assert(
    button.label === null && button.get_width() > 0 && button.get_width() <= 48,
    `Suggestions button is not compact and icon-only: label=${button.label}, width=${button.get_width()}`,
  );
}

async function runRealInputFixture(
  window: Gtk.Window,
  field: Adw.EntryRow,
  longSymbol: string,
  requestCount: () => number,
  requestedUrl: () => string,
  requestedBase: () => string,
  settings: Gio.Settings,
): Promise<void> {
  field.text = "L";
  const text = find(
    field,
    (widget): widget is Gtk.Text => widget instanceof Gtk.Text,
    "editable Gtk.Text",
  );
  text.set_position(-1);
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
  const root = field.get_root();
  await waitFor(
    () => popover.get_mapped() && list.get_first_child() !== null,
    "Matching suggestions did not map",
  ).catch(() => null);
  assert(
    popover.get_mapped() && list.get_first_child() !== null,
    `Matching suggestions did not map: rootFocus=${root?.get_focus() === text}, textFocus=${text.has_focus}, requests=${requestCount()}, url=${requestedUrl()}, base=${requestedBase()}, field=${field.text}, status=${find(popover, (widget): widget is Gtk.Label => widget instanceof Gtk.Label, "status label").label}, tooltip=${field.tooltip_text}, window=${window.get_width()}x${window.get_height()}, field=${field.get_width()}x${field.get_height()}, list=${[...descendants(list)].length - 1}`,
  );
  assert(popover.get_parent() === field, "Suggestion popup is not anchored to the quote field");
  assertCompactSuggestionsButton(field);
  assert(
    [...descendants(list)].some(
      (widget) => widget instanceof Gtk.Label && widget.label === longSymbol,
    ),
    "64-character matching fixture was not rendered",
  );
  assert(window.get_width() <= 360, `Fixture window is not narrow (${window.get_width()}px)`);
  assertPopupGeometry(popover, field, window);
  field.text = "ZZZ";
  await waitFor(() => list.get_first_child() === null, "No-match query did not filter suggestions");
  assert(
    find(popover, (widget): widget is Gtk.Label => widget instanceof Gtk.Label, "status label")
      .label === "No matches",
    "No-match query did not show compact status",
  );
  field.text = "L";
  await waitFor(
    () => list.get_first_child() !== null,
    "Matching query did not restore suggestions",
  );
  assert(
    find(popover, (widget): widget is Gtk.Label => widget instanceof Gtk.Label, "status label")
      .label !== "No matches",
    "No-match status remained after matching suggestions returned",
  );
  text.set_position(-1);
  await typeAndDismiss(field, popover, window.title ?? "Market Quotes Inline Fixture", settings);
  print("PREFS_INLINE_REAL_INPUT_OK");
}

// oxlint-disable-next-line eslint/max-lines-per-function
export async function checkRealInlineInput(
  window: Gtk.Window,
  _page: Adw.PreferencesPage,
): Promise<void> {
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  const originalSettings = settings.get_strv("indicators");
  const originalWindowSearch = await xdotool(
    "search",
    "--onlyvisible",
    "--name",
    window.title ?? "",
  );
  const originalWindowIds = originalWindowSearch
    .trim()
    .split(/\s+/u)
    .filter((id) => /^\d+$/u.test(id));
  assert(
    originalWindowIds.length === 1,
    `Expected one original mapped window, found ${originalWindowIds.length}`,
  );
  const [originalWindowId] = originalWindowIds;
  assert(originalWindowId !== undefined, "Original mapped window ID is missing");
  const longSymbol = "L".repeat(64);
  let requestCount = 0;
  let requestedUrl = "<not requested>";
  let requestedBase = "<not requested>";
  let resolveRequest: ((value: unknown) => void) | null = null;
  const deferred = new Promise<unknown>((resolve) => {
    resolveRequest = resolve;
  });
  let requested = false;
  const indicator = JSON.stringify({ api: "coinbase", base: "BTC", format: "{q} {v}", quote: "L" });
  settings.set_strv("indicators", [indicator]);
  setCatalogFetcherForTests((url) => {
    requestCount += 1;
    requested = true;
    requestedUrl = url;
    requestedBase = "BTC";
    return deferred;
  });
  // oxlint-disable-next-line typescript/no-deprecated
  const fixtureWindow = new Adw.PreferencesWindow({ default_height: 650, default_width: 330 });
  fixtureWindow.title = "Market Quotes Inline Fixture";
  const fixturePage = new Adw.PreferencesPage({ title: "Inline input" });
  const controller = new PreferencesController(settings, (value) => value, fixturePage);
  // oxlint-disable-next-line typescript/no-deprecated
  fixtureWindow.add(fixturePage);
  const editor = [...descendants(fixturePage)].find((widget) => widget instanceof Adw.ExpanderRow);
  assert(editor instanceof Adw.ExpanderRow, "Fresh inline editor missing");
  editor.expanded = true;
  const field = find(
    fixturePage,
    (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Quote",
    "Quote",
  );
  try {
    fixtureWindow.present();
    await waitFor(
      () => fixtureWindow.get_mapped() && field.get_width() > 0,
      "Fresh fixture window did not allocate",
    );
    const other = find(
      fixturePage,
      (widget): widget is Adw.EntryRow => widget instanceof Adw.EntryRow && widget.title === "Base",
      "Base",
    );
    other.grab_focus();
    field.grab_focus();
    await waitFor(
      () =>
        field.get_root()?.get_focus() ===
        find(
          field,
          (widget): widget is Gtk.Text => widget instanceof Gtk.Text,
          "editable Gtk.Text",
        ),
      "Fresh quote Gtk.Text did not receive focus",
    );
    await waitFor(
      () => requestCount === 1 && requested,
      "Catalog request was not issued for Coinbase BTC",
    );
    const resolveCatalog = resolveRequest as ((value: unknown) => void) | null;
    assert(resolveCatalog !== null, "Deferred catalog resolver was not initialized");
    resolveCatalog({
      data: { currency: "BTC", rates: { USD: "1", USDT: "1", [longSymbol]: "1" } },
    });
    await runRealInputFixture(
      fixtureWindow,
      field,
      longSymbol,
      () => requestCount,
      () => requestedUrl,
      () => requestedBase,
      settings,
    );
    const typed = parseIndicator(settings.get_strv("indicators")[0] ?? "");
    assert(typed.quote === "LL", "Typed quote was not the saved value");
    assert(
      typed.api === "coinbase" && typed.base === "BTC" && typed.format === "{q} {v}",
      "Typing changed fields other than the quote",
    );
  } finally {
    setCatalogFetcherForTests(undefined);
    settings.set_strv("indicators", originalSettings);
    // Closing flushes any valid pending edit before the fixture window is destroyed.
    controller.close();
    fixtureWindow.destroy();
    await xdotool("windowfocus", "--sync", originalWindowId);
    await waitFor(
      () => window.is_active && window.get_mapped() && window.get_root()?.get_focus() !== null,
      "Original preferences window did not regain root focus after fixture teardown",
    );
  }
}
