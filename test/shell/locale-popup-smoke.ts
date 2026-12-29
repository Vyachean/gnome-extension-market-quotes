import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type Clutter from "gi://Clutter";
import Gettext from "gettext";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import { installedExtensionPath } from "./installed-extension.js";
import { loadInstalledPopupRenderer, type PopupRenderSeam } from "./fixture-transport.js";

const localeDirectory = GLib.getenv("MARKET_QUOTES_LOCALE_DIRECTORY");
const language = GLib.getenv("MARKET_QUOTES_TEST_LANGUAGE");
if (localeDirectory === null || language === null) {
  throw new Error("Locale environment unavailable");
}
const activeLanguage: string = language;
const domain = "gnome-shell-market-quotes";
Gettext.bindtextdomain(domain, localeDirectory);
const translate = (text: string): string => Gettext.dgettext(domain, text);
const settingsKey = "market-quotes-indicator-0";

function localizedTemplate(source: string, requireTranslation = true): string {
  const result = translate(source);
  assert(
    result.length > 0 && (!requireTranslation || result !== source),
    `${activeLanguage}: missing translation for ${source}`,
  );
  return result;
}

function checkShortTiming(status: St.Label): void {
  const shortAge = localizedTemplate("%d min", false).replace("%d", "20");
  const shortWait = localizedTemplate("%d min", false).replace("%d", "40");
  const expected = [
    "Coinbase BTC/USD",
    localizedTemplate("Updated %s ago").replace("%s", shortAge),
    localizedTemplate("Next attempt ≈in %s").replace("%s", shortWait),
  ].join("\n");
  assert(
    status.text === expected,
    `${activeLanguage}: localized short age/next text mismatch: ${status.text}`,
  );
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function findLabel(actor: Clutter.Actor, text: string): St.Label | undefined {
  if (actor instanceof St.Label && actor.text.includes(text)) {
    return actor;
  }
  for (const child of actor.get_children()) {
    if (child instanceof St.Widget) {
      const result = findLabel(child, text);
      if (result !== undefined) {
        return result;
      }
    }
  }
  return undefined;
}

function labelsStartingWith(actor: Clutter.Actor, text: string): St.Label[] {
  const matches = actor instanceof St.Label && actor.text.startsWith(text) ? [actor] : [];
  return [
    ...matches,
    ...actor
      .get_children()
      .filter((child): child is St.Widget => child instanceof St.Widget)
      .flatMap((child) => labelsStartingWith(child, text)),
  ];
}

function assertOneMappedDetail(actor: Clutter.Actor, prefix: string, exact: string): void {
  const matches = labelsStartingWith(actor, prefix);
  assert(matches.length === 1, `${activeLanguage}: duplicate ${prefix} actors`);
  assert(
    matches[0]?.text === exact && matches[0].visible && matches[0].mapped,
    `${activeLanguage}: ${prefix} does not match current mapped detail`,
  );
}

function assertLocalizedReceipt(details: PopupMenu.PopupSubMenuMenuItem, receipt: Date): void {
  const receiptLabel = translate("Receipt time");
  assertOneMappedDetail(
    details.menu.actor,
    `${receiptLabel}:`,
    `${receiptLabel}: ${receipt.toLocaleString()}`,
  );
}

async function inspectMappedDetails(
  details: PopupMenu.PopupSubMenuMenuItem,
  receipt: Date,
): Promise<void> {
  details.menu.open();
  await sleep(250);
  assertLocalizedReceipt(details, receipt);
  const label = translate("Reference rate date");
  assertOneMappedDetail(details.menu.actor, `${label}:`, `${label}: 2026-12-18`);
}

async function checkLongTiming(
  renderer: PopupRenderSeam,
  status: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
): Promise<{ height: number; lineCount: number; receipt: Date }> {
  const localizedMinute = (value: number): string =>
    localizedTemplate("%d min", false).replace("%d", String(value));
  const localizedHourMinute = localizedTemplate("%d h %d min", false)
    .replace("%d", "5")
    .replace("%d", "41");
  const longAge = localizedMinute(19);
  const receipt = new Date(Date.now() - 19 * 60_000);
  renderer.renderQuotePopup({
    detailsMenu: details,
    error: undefined,
    gettext: translate,
    label: status,
    observedAt: new Date("2026-12-18T00:00:00Z"),
    provider: "Coinbase BTC/USD",
    rate: 61_234.5,
    receipt,
    refresh: "idle",
    schedule: {
      cadence: 6 * 60 * 60_000,
      cooldownIn: 0,
      deadlineIn: 0,
      dueIn: 5 * 60 * 60_000 + 41 * 60_000,
      inFlight: false,
      online: true,
      queued: false,
      receiptAge: 19 * 60_000,
      restored: false,
    },
    stale: false,
  });
  await sleep(500);
  const expected = [
    "Coinbase BTC/USD",
    localizedTemplate("Updated %s ago").replace("%s", longAge),
    localizedTemplate("Next attempt ≈in %s").replace("%s", localizedHourMinute),
  ].join("\n");
  assert(
    status.text === expected,
    `${activeLanguage}: localized long age/next text mismatch: ${status.text}`,
  );
  return {
    height: status.height,
    lineCount: status.clutter_text.get_layout().get_line_count(),
    receipt,
  };
}

function assertMappedBounds(
  actor: Clutter.Actor,
  status: St.Label,
  languageCode: string,
): { height: number; lineCount: number; popupHeight: number; popupWidth: number; width: number } {
  const lineCount = status.clutter_text.get_layout().get_line_count();
  const { height } = status;
  const { width } = actor;
  const [popupWidth, popupHeight] = actor.get_transformed_size();
  const [x, y] = actor.get_transformed_position();
  assert(status.visible && status.mapped, `${languageCode}: status row is not visible`);
  assert(
    lineCount <= 3 && height > 0 && height <= 72,
    `${languageCode}: compact status allocation failed`,
  );
  assert(
    Main.layoutManager.monitors.some(
      (monitor) =>
        x >= monitor.x &&
        y >= monitor.y &&
        x + popupWidth <= monitor.x + monitor.width &&
        y + popupHeight <= monitor.y + monitor.height,
    ),
    `${languageCode}: popup exceeds constrained monitor`,
  );
  return { height, lineCount, popupHeight, popupWidth, width };
}

async function inspectPopup(button: Clutter.Actor, renderer: PopupRenderSeam): Promise<void> {
  const menu: unknown = Reflect.get(button, "menu");
  assert(menu instanceof PopupMenu.PopupMenu, `${activeLanguage}: native popup unavailable`);
  const status = findLabel(menu.actor, "Coinbase BTC/USD");
  assert(status !== undefined, `${activeLanguage}: native status row unavailable`);
  const details = menu.box
    .get_children()
    .find(
      (child): child is PopupMenu.PopupSubMenuMenuItem =>
        child instanceof PopupMenu.PopupSubMenuMenuItem,
    );
  assert(details !== undefined, `${activeLanguage}: native details row unavailable`);
  menu.open();
  for (let attempt = 0; attempt < 100 && (!menu.isOpen || !menu.actor.mapped); attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await sleep(50);
  }
  assert(menu.isOpen && menu.actor.mapped, `${activeLanguage}: popup did not map`);
  const receipt = new Date(Date.now() - 20 * 60_000);
  renderer.renderQuotePopup({
    detailsMenu: details,
    error: undefined,
    gettext: translate,
    label: status,
    observedAt: new Date("2026-12-18T00:00:00Z"),
    provider: "Coinbase BTC/USD",
    rate: 61_234.5,
    receipt,
    refresh: "idle",
    schedule: {
      cadence: 60 * 60_000,
      cooldownIn: 0,
      deadlineIn: 0,
      dueIn: 40 * 60_000,
      inFlight: false,
      online: true,
      queued: false,
      receiptAge: 20 * 60_000,
      restored: false,
    },
    stale: false,
  });
  await sleep(500);
  checkShortTiming(status);
  await inspectMappedDetails(details, receipt);
  const { height, lineCount, popupHeight, popupWidth, width } = assertMappedBounds(
    menu.actor,
    status,
    activeLanguage,
  );
  const {
    height: longHeight,
    lineCount: longLineCount,
    receipt: longReceipt,
  } = await checkLongTiming(renderer, status, details);
  assert(
    longLineCount <= 3 && longHeight > 0 && longHeight <= 72,
    `${activeLanguage}: long timing allocation failed`,
  );
  const longBounds = assertMappedBounds(menu.actor, status, activeLanguage);
  assertLocalizedReceipt(details, longReceipt);
  const detailsText = translate("Reference rate date");
  assert(detailsText !== "Reference rate date", `${activeLanguage}: popup catalog did not load`);
  console.info(
    `MARKET_QUOTES_LOCALE_POPUP ${JSON.stringify({ height, language: activeLanguage, lineCount, longHeight, longLineCount, longPopupHeight: longBounds.popupHeight, longPopupWidth: longBounds.popupWidth, longStatus: status.text, longWidth: longBounds.width, popupHeight, popupWidth, width })}`,
  );
  menu.close();
}

export async function run(): Promise<void> {
  const settings = new Gio.Settings({ schema_id: "org.gnome.shell.extensions.market-quotes" });
  const original = settings.get_strv("indicators");
  const rows = [
    JSON.stringify({ api: "coinbase", base: "BTC", format: "{b}/{q} {v}", quote: "USD" }),
  ];
  try {
    settings.set_boolean("first-run", false);
    settings.set_strv("indicators", rows);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (Main.panel.statusArea[settingsKey] instanceof St.Widget) {
        break;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop
      await sleep(50);
    }
    const button = Main.panel.statusArea[settingsKey];
    assert(button instanceof St.Widget, `${activeLanguage}: native indicator missing`);
    await inspectPopup(button, await loadInstalledPopupRenderer(installedExtensionPath()));
    settings.set_strv("indicators", original);
  } finally {
    settings.set_strv("indicators", original);
  }
}
