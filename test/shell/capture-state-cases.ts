import type Clutter from "gi://Clutter";
import type Gio from "gi://Gio";
import Shell from "gi://Shell";
import St from "gi://St";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import { liveIndicator } from "./indicator-access.js";
import { capturePanel, capturePopup } from "./capture-screenshots.js";
import { checkScheduledLayout, containsActor, findLabel } from "./capture-layout-cases.js";
import { checkNoValueError } from "./capture-no-rate-cases.js";
import { xdotool } from "./xdotool.js";
import {
  closePopup,
  containsLabel,
  assertActorsWithinMonitor,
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

function assertVisibleLabel(actor: Clutter.Actor, expected: string, message: string): void {
  const label = findLabel(actor, (candidate) => candidate.text.includes(expected));
  assert(label !== undefined && label.visible && label.mapped, message);
}

async function activateDetails(
  menu: CaptureMenu,
  expected: string,
): Promise<PopupMenu.PopupSubMenuMenuItem> {
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "native details popup");
  const disclosure = findLabel(menu.actor, (label) => label.text === "Quote details");
  assert(disclosure !== undefined, "Native details disclosure unavailable");
  const details = menu.box
    .get_children()
    .find(
      (child): child is PopupMenu.PopupSubMenuMenuItem =>
        child instanceof PopupMenu.PopupSubMenuMenuItem && containsActor(child.actor, disclosure),
    );
  assert(details !== undefined, "Native disclosure submenu unavailable");
  const { actor } = details;
  actor.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === actor,
    "native details keyboard focus",
  );
  await xdotool("key", "Return");
  await waitUntil(() => containsLabel(menu.actor, expected), "native keyboard details activation");
  assert(details.menu.isOpen, "Native details submenu did not open");
  return details;
}

async function checkAllDetailsDisappear(
  indicator: ReturnType<typeof liveIndicator>,
  details: PopupMenu.PopupSubMenuMenuItem,
): Promise<void> {
  const originalOptions = indicator.options;
  indicator.setOptions({
    api: originalOptions.api,
    attribute: originalOptions.attribute,
    base: originalOptions.base,
    format: originalOptions.format,
    quote: "EUR",
    show_change: originalOptions.show_change,
  });
  await waitUntil(
    () => !details.menu.isOpen && !details.actor.visible,
    "all-detail disappearance closes disclosure",
  );
  indicator.setOptions(originalOptions);
}

async function checkExpandedDetails(
  indicator: ReturnType<typeof liveIndicator>,
  menu: CaptureMenu,
  base: St.Entry,
  quote: St.Entry,
): Promise<void> {
  indicator.onUpdateError(new Error(`fixture${"x".repeat(505)}`));
  const detailsMenu = await activateDetails(menu, "fixture");
  await sleep(500);
  const diagnostic = findLabel(detailsMenu.menu.actor, (label) => label.text.includes("fixture"));
  assert(
    diagnostic !== undefined && diagnostic.visible && diagnostic.mapped,
    "Expanded diagnostic content is not visibly mapped",
  );
  assertActorsWithinMonitor(
    [menu.actor, detailsMenu.menu.actor],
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
  base.clutter_text.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === base.clutter_text,
    "calculator focus before recovery callback",
  );
  const recoveredReceipt = new Date("2026-12-18T12:20:00Z");
  indicator.onUpdatePriceData([
    {
      date: recoveredReceipt,
      observedAt: new Date("2026-12-18T00:00:00Z"),
      value: 2.72,
    },
  ]);
  await waitUntil(
    () =>
      expandedDetails.menu.isOpen &&
      expandedDetails.actor.visible &&
      !containsLabel(expandedDetails.menu.actor, "fixture"),
    "recovery clears diagnostic while retaining quote details",
  );
  assertVisibleLabel(
    expandedDetails.menu.actor,
    `Receipt time: ${recoveredReceipt.toLocaleString()}`,
    "Recovery removed the visible retained receipt",
  );
  assertVisibleLabel(
    expandedDetails.menu.actor,
    "Reference rate date: 2026-12-18",
    "Recovery removed the visible reference date",
  );
  assert(entryText(base) === "3", "Quote update changed the user's calculator input");
  assert(
    Shell.Global.get().stage.get_key_focus() === base.clutter_text,
    "Recovery changed calculator focus",
  );
  await capturePopup(menu, "popup-reference-date.png", false, [expandedDetails.menu.actor]);
  await activateDetails(menu, "Reference rate date: 2026-12-18");
  await checkAllDetailsDisappear(indicator, expandedDetails);
}

async function checkQuoteTransitions(
  button: Clutter.Actor,
  crypto: Clutter.Actor,
  menu: CaptureMenu,
  indicator: ReturnType<typeof liveIndicator>,
  icon: St.Icon,
  base: St.Entry,
  quote: St.Entry,
  healthyWidth: number,
): Promise<void> {
  base.text = "2";
  base.clutter_text.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === base.clutter_text,
    "calculator text child focus before stale callback",
  );
  const { stage } = Shell.Global.get();
  const before = calculatorState(base, quote, stage);
  indicator.onUpdateStale();
  await sleep(500);
  await waitUntil(() => menu.actor.width === healthyWidth, "stale popup relayout");
  assert(
    icon.visible && icon.icon_name === "document-open-recent-symbolic",
    "Retained quote icon is not visible",
  );
  assert(containsLabel(button, "USD/GEL 2.72"), "Stale callback removed panel quote");
  assertCalculatorUnchanged(before, calculatorState(base, quote, stage));
  await capturePanel("panel-stale.png", [button, crypto]);
  await closePopup(menu);
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "stale popup mapping");
  assertVisibleLabel(menu.actor, "update delayed", "Stale popup omits visible delayed status");
  assert(!containsLabel(menu.actor, "⚠"), "Retained stale popup shows an error marker");
  assertVisibleLabel(menu.actor, "Updated ", "Stale popup omits visible receipt age");
  assert(containsLabel(menu.actor, "Refresh now"), "Stale popup omits recovery action");
  assert(
    containsLabel(menu.actor, "Next attempt ≈in ") ||
      containsLabel(menu.actor, "updates resume when connected") ||
      containsLabel(menu.actor, "Waiting for"),
    "Stale popup omits schedule state",
  );
  assert(menu.actor.width === healthyWidth, "Stale timing update changed popup width");
  await capturePopup(menu, "popup-stale.png");
  indicator.onUpdateError(new Error("fixture retry failure"));
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "retained-error popup mapping");
  await sleep(500);
  assertVisibleLabel(
    menu.actor,
    "couldn't update; will retry automatically",
    "Retained error popup omits visible automatic retry state",
  );
  assert(!containsLabel(menu.actor, "⚠"), "Retained error lost neutral icon state");
  assert(menu.actor.width === healthyWidth, "Retained timing update changed popup width");
  await closePopup(menu);
  const amountBeforeRecovery = base.text;
  indicator.onUpdatePriceData([{ date: new Date("2026-12-18T12:20:00Z"), value: 2.72 }]);
  await sleep(100);
  assert(!icon.visible, "Recovery did not clear neutral icon");
  assert(
    base.text === amountBeforeRecovery && quote.text.startsWith("5.44"),
    "Recovery lost amount or calculator conversion",
  );
  await capturePanel("panel-recovered.png", [button, crypto]);
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "recovered popup mapping");
  await sleep(500);
  assert(menu.actor.width === healthyWidth, "Recovered timing update changed popup width");
  await capturePopup(menu, "popup-recovered.png");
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
  await checkScheduledLayout(crypto, button);
  await waitUntil(() => !menu.isOpen, "crypto timing popup closes before USD/GEL checks");
  menu.open();
  await waitUntil(
    () => menu.isOpen && menu.actor.mapped,
    "USD/GEL popup reopened after crypto timing capture",
  );
  await sleep(500);
  await checkQuoteTransitions(button, crypto, menu, indicator, icon, base, quote, healthyWidth);
  await checkExpandedDetails(indicator, menu, base, quote);
  await checkNoValueError(settings, demoRows);
}
