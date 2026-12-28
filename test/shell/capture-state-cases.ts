import type Clutter from "gi://Clutter";
import type Gio from "gi://Gio";
import Shell from "gi://Shell";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import { liveIndicator } from "./indicator-access.js";
import { capturePanel, capturePopup } from "./capture-screenshots.js";
import {
  closePopup,
  containsLabel,
  sleep,
  waitUntil,
  type CaptureMenu,
} from "./capture-boundary.js";

function focusedActorDescription(actor: Clutter.Actor | null): string {
  if (actor === null) {
    return "none";
  }
  return `${actor.constructor.name}${actor instanceof St.Widget ? `(${actor.get_name()})` : ""}`;
}

function assertCalculatorUnchanged(
  before: { edited: string; derived: string; focus: Clutter.Actor | null },
  after: { edited: string; derived: string; focus: Clutter.Actor | null },
): void {
  assert(
    after.edited === before.edited &&
      after.derived === before.derived &&
      after.focus === before.focus,
    `Stale callback changed calculator state: expected edited=${JSON.stringify(before.edited)} derived=${JSON.stringify(before.derived)} focus=${focusedActorDescription(before.focus)}; actual edited=${JSON.stringify(after.edited)} derived=${JSON.stringify(after.derived)} focus=${focusedActorDescription(after.focus)}`,
  );
}

function calculatorState(
  base: St.Entry,
  quote: St.Entry,
  stage: Clutter.Stage,
): { derived: string; edited: string; focus: Clutter.Actor | null } {
  return { derived: quote.text, edited: base.text, focus: stage.get_key_focus() };
}

function panelIcon(button: Clutter.Actor): St.Icon {
  const layout = button.get_first_child();
  assert(layout instanceof St.BoxLayout, "Panel layout unavailable");
  const icon = layout.get_children().find((child) => child instanceof St.Icon);
  assert(icon instanceof St.Icon, "Native stale icon unavailable");
  return icon;
}

async function checkNoValueError(settings: Gio.Settings, demoRows: string[]): Promise<void> {
  settings.set_strv("indicators", [
    ...demoRows,
    JSON.stringify({ api: "coinbase", base: "ETH", format: "{b}/{q} {v}", quote: "USD" }),
  ]);
  await waitUntil(
    () => Main.panel.statusArea["market-quotes-indicator-2"] instanceof St.Widget,
    "fresh no-value indicator",
  );
  const empty = liveIndicator(2);
  empty.onUpdateError(new Error("fixture failure"));
  const emptyButton = Main.panel.statusArea["market-quotes-indicator-2"];
  assert(
    emptyButton instanceof St.Widget && !panelIcon(emptyButton).visible,
    "No-value error did not use warning state",
  );
  assert(containsLabel(emptyButton, "⚠"), "No-value error is not distinct from retained quote");
  settings.set_strv("indicators", demoRows);
  await waitUntil(
    () => Main.panel.statusArea["market-quotes-indicator-2"] === undefined,
    "no-value fixture removal",
  );
}

export async function captureStateCases(
  button: Clutter.Actor,
  crypto: Clutter.Actor,
  menu: CaptureMenu,
  settings: Gio.Settings,
): Promise<void> {
  const demoRows = settings.get_strv("indicators");
  const indicator = liveIndicator(0);
  const icon = panelIcon(button);
  const entries = menu.box
    .get_children()
    .flatMap((item) => (item instanceof St.Widget ? item.get_children() : []))
    .filter((child) => child instanceof St.Entry);
  const [base, quote] = entries;
  assert(base instanceof St.Entry && quote instanceof St.Entry, "Calculator fields unavailable");
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "calculator popup before stale callback");
  base.text = "2";
  base.clutter_text.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === base.clutter_text,
    "calculator text child focus before stale callback",
  );
  const { stage } = Shell.Global.get();
  const before = calculatorState(base, quote, stage);
  indicator.onUpdateStale();
  await sleep(100);
  assert(
    icon.visible && icon.icon_name === "document-open-recent-symbolic",
    "Retained quote icon is not visible",
  );
  assert(containsLabel(button, "USD/GEL 2.72"), "Stale callback removed panel quote");
  assertCalculatorUnchanged(before, calculatorState(base, quote, stage));
  await capturePanel("panel-stale.png", [button, crypto]);
  await closePopup(menu);
  await capturePopup(menu, "popup-stale.png");
  assert(containsLabel(menu.actor, "update delayed"), "Stale popup omits delayed status");
  assert(!containsLabel(menu.actor, "⚠"), "Retained stale popup shows an error marker");
  assert(containsLabel(menu.actor, "Last successful update"), "Stale popup omits receipt age");
  assert(containsLabel(menu.actor, "Refresh now"), "Stale popup omits recovery action");
  assert(
    containsLabel(menu.actor, "Estimated earliest next attempt") ||
      containsLabel(menu.actor, "Next update") ||
      containsLabel(menu.actor, "Waiting for"),
    "Stale popup omits schedule state",
  );
  indicator.onUpdateError(new Error("fixture retry failure"));
  assert(
    containsLabel(menu.actor, "couldn't update; will retry automatically"),
    "Retained error popup omits automatic retry state",
  );
  assert(!containsLabel(menu.actor, "⚠"), "Retained error lost neutral icon state");
  const amountBeforeRecovery = base.text;
  indicator.onUpdatePriceData([{ date: new Date("2026-12-18T12:20:00Z"), value: 2.72 }]);
  await sleep(100);
  assert(!icon.visible, "Recovery did not clear neutral icon");
  assert(
    base.text === amountBeforeRecovery && quote.text.startsWith("5.44"),
    "Recovery lost amount or calculator conversion",
  );
  await capturePanel("panel-recovered.png", [button, crypto]);
  await capturePopup(menu, "popup-recovered.png");
  await checkNoValueError(settings, demoRows);
}
