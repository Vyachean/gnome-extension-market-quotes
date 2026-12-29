import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type Clutter from "gi://Clutter";
import Gettext from "gettext";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { renderQuotePopup } from "../../src/market-indicator-popup.js";
import { assert } from "./assert.js";

const [localeDirectory, language] = ARGV;
assert(localeDirectory !== undefined && language !== undefined, "Locale arguments unavailable");
const domain = "gnome-shell-market-quotes";
Gettext.bindtextdomain(domain, localeDirectory);
const translate = (text: string): string => Gettext.dgettext(domain, text);
const settingsKey = "market-quotes-indicator-0";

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

async function inspectPopup(button: Clutter.Actor): Promise<void> {
  const menu: unknown = Reflect.get(button, "menu");
  assert(menu instanceof PopupMenu.PopupMenu, `${language}: native popup unavailable`);
  const status = findLabel(menu.actor, "Coinbase BTC/USD");
  assert(status !== undefined, `${language}: native status row unavailable`);
  const details = menu.box
    .get_children()
    .find(
      (child): child is PopupMenu.PopupSubMenuMenuItem =>
        child instanceof PopupMenu.PopupSubMenuMenuItem,
    );
  assert(details !== undefined, `${language}: native details row unavailable`);
  menu.open();
  for (let attempt = 0; attempt < 100 && (!menu.isOpen || !menu.actor.mapped); attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await sleep(50);
  }
  assert(menu.isOpen && menu.actor.mapped, `${language}: popup did not map`);
  const receipt = new Date(Date.now() - 20 * 60_000);
  renderQuotePopup({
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
  const lineCount = status.clutter_text.get_layout().get_line_count();
  const { height } = status;
  const { width } = menu.actor;
  const [x, y] = menu.actor.get_transformed_position();
  const [popupWidth, popupHeight] = menu.actor.get_transformed_size();
  assert(status.visible && status.mapped, `${language}: status row is not visible`);
  assert(
    lineCount <= 3 && height > 0 && height <= 72,
    `${language}: compact status allocation failed`,
  );
  assert(
    Main.layoutManager.monitors.some(
      (monitor) =>
        x >= monitor.x &&
        y >= monitor.y &&
        x + popupWidth <= monitor.x + monitor.width &&
        y + popupHeight <= monitor.y + monitor.height,
    ),
    `${language}: popup exceeds constrained monitor`,
  );
  const detailsText = translate("Reference rate date");
  assert(detailsText !== "Reference rate date", `${language}: popup catalog did not load`);
  console.info(
    `MARKET_QUOTES_LOCALE_POPUP ${JSON.stringify({ height, language, lineCount, popupHeight, popupWidth, status: status.text, width })}`,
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
    assert(button instanceof St.Widget, `${language}: native indicator missing`);
    await inspectPopup(button);
    settings.set_strv("indicators", original);
  } finally {
    settings.set_strv("indicators", original);
  }
}
