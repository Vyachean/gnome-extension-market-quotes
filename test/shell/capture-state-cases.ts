import type Clutter from "gi://Clutter";
import type Gio from "gi://Gio";
import Shell from "gi://Shell";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import { liveIndicator } from "./indicator-access.js";
import { capturePanel, capturePopup } from "./capture-screenshots.js";
import { checkScheduledLayout } from "./capture-layout-cases.js";
import { checkNoValueError } from "./capture-no-rate-cases.js";
import { xdotool } from "./xdotool.js";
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

function findLabel(
  actor: Clutter.Actor,
  predicate: (label: St.Label) => boolean,
): St.Label | undefined {
  if (actor instanceof St.Label && predicate(actor)) {
    return actor;
  }
  for (const child of actor.get_children()) {
    if (child instanceof St.Widget) {
      const found = findLabel(child, predicate);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

function assertHealthyCompactLayout(menu: CaptureMenu): number {
  const { width } = menu.actor;
  const statusLabel = findLabel(menu.actor, (label) => label.text.includes("Coinbase USD/GEL"));
  assert(statusLabel !== undefined, "Healthy quote primary row is unavailable");
  assert(
    statusLabel.clutter_text.get_layout().get_line_count() <= 3,
    "Healthy primary quote exceeds three lines",
  );
  assert(statusLabel.height <= 72, "Healthy primary quote exceeds compact height bound");
  assert(containsLabel(menu.actor, "Quote details"), "Persistent quote details row is unavailable");
  return width;
}

function entryText(entry: St.Entry): string {
  return entry.text;
}

async function activateDetails(
  menu: CaptureMenu,
  expected: string,
): Promise<PopupMenu.PopupSubMenuMenuItem> {
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "native details popup");
  const disclosure = findLabel(menu.actor, (label) => label.text === "Quote details");
  assert(disclosure !== undefined, "Native details disclosure unavailable");
  const actor = disclosure.get_parent()?.get_parent();
  assert(actor instanceof St.Widget, "Native disclosure actor unavailable");
  actor.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === actor,
    "native details keyboard focus",
  );
  await xdotool("key", "Return");
  await waitUntil(() => containsLabel(menu.actor, expected), "native keyboard details activation");
  const details = menu.box
    .get_children()
    .find(
      (child): child is PopupMenu.PopupSubMenuMenuItem =>
        child instanceof PopupMenu.PopupSubMenuMenuItem,
    );
  assert(details !== undefined && details.menu.isOpen, "Native details submenu did not open");
  return details;
}

async function captureReferenceDate(menu: CaptureMenu): Promise<void> {
  const details = await activateDetails(menu, "Reference rate date: 2026-12-18");
  await capturePopup(menu, "popup-reference-date.png", false, [details.menu.actor]);
}

async function checkExpandedDetails(
  indicator: ReturnType<typeof liveIndicator>,
  menu: CaptureMenu,
  base: St.Entry,
  quote: St.Entry,
): Promise<void> {
  indicator.onUpdateError(new Error(`fixture${"x".repeat(505)}`));
  const detailsMenu = await activateDetails(menu, "fixture");
  const [popupX, popupY] = menu.actor.get_transformed_position();
  const [popupWidth, popupHeight] = menu.actor.get_transformed_size();
  const [detailsX, detailsY] = detailsMenu.menu.actor.get_transformed_position();
  const [detailsWidth, detailsHeight] = detailsMenu.menu.actor.get_transformed_size();
  assert(
    Main.layoutManager.monitors.some(
      (monitor) =>
        popupX >= monitor.x &&
        popupY >= monitor.y &&
        popupX + popupWidth <= monitor.x + monitor.width &&
        popupY + popupHeight <= monitor.y + monitor.height &&
        detailsX >= monitor.x &&
        detailsY >= monitor.y &&
        detailsX + detailsWidth <= monitor.x + monitor.width &&
        detailsY + detailsHeight <= monitor.y + monitor.height,
    ),
    "Expanded 512-character diagnostic exceeds monitor bounds",
  );
  base.text = "3";
  base.clutter_text.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === base.clutter_text,
    "calculator focus after details activation",
  );
  assert(
    base.text === "3" && quote.text.startsWith("8.16"),
    "Details activation changed calculator input",
  );
  await capturePopup(menu, "popup-details-diagnostic.png", false, [detailsMenu.menu.actor]);
  const expandedDetails = await activateDetails(menu, "fixture");
  indicator.onUpdatePriceData([
    {
      date: new Date("2026-12-18T12:20:00Z"),
      observedAt: new Date("2026-12-18T00:00:00Z"),
      value: 2.72,
    },
  ]);
  await waitUntil(
    () => !expandedDetails.menu.isOpen && !expandedDetails.actor.visible,
    "removed diagnostics close the expanded disclosure",
  );
  assert(
    Shell.Global.get().stage.get_key_focus() === expandedDetails.actor.get_parent(),
    "Removed details did not keep focus in the parent menu",
  );
  assert(entryText(base) === "3", "Quote update changed the user's calculator input");
  assert(!containsLabel(menu.actor, "fixture"), "Recovered details retained removed diagnostics");
  await captureReferenceDate(menu);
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
  const healthyWidth = assertHealthyCompactLayout(menu);
  await checkScheduledLayout(menu);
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
  assert(containsLabel(menu.actor, "Updated "), "Stale popup omits receipt age");
  assert(containsLabel(menu.actor, "Refresh now"), "Stale popup omits recovery action");
  assert(
    containsLabel(menu.actor, "Next attempt ≈in ") ||
      containsLabel(menu.actor, "updates resume when connected") ||
      containsLabel(menu.actor, "Waiting for"),
    "Stale popup omits schedule state",
  );
  indicator.onUpdateError(new Error("fixture retry failure"));
  assert(
    containsLabel(menu.actor, "couldn't update; will retry automatically"),
    "Retained error popup omits automatic retry state",
  );
  assert(!containsLabel(menu.actor, "⚠"), "Retained error lost neutral icon state");
  assert(menu.actor.width === healthyWidth, "Retained timing update changed popup width");
  const amountBeforeRecovery = base.text;
  indicator.onUpdatePriceData([{ date: new Date("2026-12-18T12:20:00Z"), value: 2.72 }]);
  await sleep(100);
  assert(!icon.visible, "Recovery did not clear neutral icon");
  assert(
    base.text === amountBeforeRecovery && quote.text.startsWith("5.44"),
    "Recovery lost amount or calculator conversion",
  );
  assert(menu.actor.width === healthyWidth, "Recovered timing update changed popup width");
  await capturePanel("panel-recovered.png", [button, crypto]);
  await capturePopup(menu, "popup-recovered.png");
  await checkExpandedDetails(indicator, menu, base, quote);
  await checkNoValueError(settings, demoRows);
}
