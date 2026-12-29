import type Clutter from "gi://Clutter";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import type { PopupRenderSeam } from "./fixture-transport.js";
import { capturePopup } from "./capture-screenshots.js";
import { assert } from "./assert.js";
import {
  assertActorsWithinMonitor,
  isCaptureMenu,
  sleep,
  waitUntil,
  type CaptureMenu,
} from "./capture-boundary.js";
import St from "gi://St";

export function findLabel(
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

export function matchingLabels(actor: Clutter.Actor, prefix: string): St.Label[] {
  const found = actor instanceof St.Label && actor.text.startsWith(prefix) ? [actor] : [];
  return [
    ...found,
    ...actor
      .get_children()
      .filter((child): child is St.Widget => child instanceof St.Widget)
      .flatMap((child) => matchingLabels(child, prefix)),
  ];
}

export function assertVisibleLabel(actor: Clutter.Actor, expected: string, message: string): void {
  const label = findLabel(actor, (candidate) => candidate.text.includes(expected));
  assert(label !== undefined && label.visible && label.mapped, message);
}

export function assertSingleDetail(
  actor: Clutter.Actor,
  prefix: string,
  context: string,
  expected?: string,
): void {
  const labels = matchingLabels(actor, prefix);
  assert(labels.length === 1, `${context}: expected one ${prefix} actor, found ${labels.length}`);
  assert(
    labels[0] !== undefined &&
      labels[0].visible &&
      labels[0].mapped &&
      (expected === undefined || labels[0].text === expected),
    `${context}: ${prefix} is not the single current visible detail`,
  );
}

function assertPersistentDetails(
  details: PopupMenu.PopupSubMenuMenuItem,
  receipt: Date,
  hasReferenceDate: boolean,
  hasDiagnostic: boolean,
  context: string,
): void {
  const rows = details.menu.box
    .get_children()
    .filter((child) => child instanceof PopupMenu.PopupMenuItem);
  assert(rows.length === 3, `${context}: expected three persistent detail row actors`);
  const expectedDetails = [
    `Receipt time: ${receipt.toLocaleString()}`,
    ...(hasReferenceDate ? ["Reference rate date: 2026-12-18"] : []),
    ...(hasDiagnostic ? ["fixture"] : []),
  ];
  const actualRows = rows.map((row) => ({ text: row.label.text, visible: row.actor.visible }));
  for (const [index, row] of actualRows.entries()) {
    const expectedText = expectedDetails[index] ?? "";
    assert(
      row.visible === (expectedText !== "") &&
        (expectedText === "fixture"
          ? row.text.startsWith(expectedText)
          : row.text === expectedText),
      `${context}: compact detail row ${index + 1} visibility or value is incorrect`,
    );
  }
  assert(
    actualRows.filter((row) => row.text.startsWith("Receipt time:")).length === 1 &&
      actualRows.filter((row) => row.text.startsWith("Reference rate date:")).length ===
        Number(hasReferenceDate) &&
      actualRows.filter((row) => row.text.startsWith("fixture")).length === Number(hasDiagnostic) &&
      actualRows.filter((row) => row.text === "").length === 3 - expectedDetails.length,
    `${context}: persistent detail content cardinality is incorrect`,
  );
}

export function assertExpandedError(
  details: PopupMenu.PopupSubMenuMenuItem,
  menu: CaptureMenu,
  receipt: Date,
): void {
  assertPersistentDetails(details, receipt, false, true, "diagnostic state");
  assertVisibleLabel(
    details.menu.actor,
    "fixture",
    "Expanded diagnostic content is not visibly mapped",
  );
  assertActorsWithinMonitor(
    [menu.actor, details.menu.actor],
    "Expanded 512-character diagnostic exceeds monitor bounds",
  );
}

export function assertRecoveredDetails(
  details: PopupMenu.PopupSubMenuMenuItem,
  receipt: Date,
  base: St.Entry,
): void {
  assertPersistentDetails(details, receipt, true, false, "recovered state");
  assert(base.text === "3", "Quote update changed the user's calculator input");
}

export function containsActor(root: Clutter.Actor, target: Clutter.Actor): boolean {
  return root === target || root.get_children().some((child) => containsActor(child, target));
}

interface TimingCase {
  readonly age: number;
  readonly button: Clutter.Actor;
  readonly due: number;
  readonly expected: string;
  readonly name: string;
  readonly nextTickExpected: string;
  readonly provider: string;
}

function renderTimingState(
  renderer: PopupRenderSeam,
  statusLabel: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
  item: TimingCase,
  age: number,
  due: number,
): Date {
  const receipt = new Date(Date.now() - age);
  renderer.renderQuotePopup({
    detailsMenu: details,
    error: undefined,
    gettext: (text) => text,
    label: statusLabel,
    observedAt: undefined,
    provider: item.provider,
    rate: 61_234.5,
    receipt,
    refresh: "idle",
    schedule: {
      cadence: age + due,
      cooldownIn: 0,
      deadlineIn: 0,
      dueIn: due,
      inFlight: false,
      online: true,
      queued: false,
      receiptAge: age,
      restored: false,
    },
    stale: false,
  });
  const detailRows = details.menu.box
    .get_children()
    .filter((child) => child instanceof PopupMenu.PopupMenuItem);
  const receiptRows = detailRows.filter(
    (child) =>
      child instanceof PopupMenu.PopupMenuItem && child.label.text.startsWith("Receipt time:"),
  );
  assert(detailRows.length === 3, `${item.name}: duplicate or missing detail row actors`);
  assert(receiptRows.length === 1, `${item.name}: receipt row count is not one`);
  assert(
    receiptRows[0] instanceof PopupMenu.PopupMenuItem &&
      receiptRows[0].label.text === `Receipt time: ${receipt.toLocaleString()}` &&
      receiptRows[0].actor.visible,
    `${item.name}: visible receipt does not match current synthetic receipt`,
  );
  return receipt;
}

async function assertMappedReceipt(
  details: PopupMenu.PopupSubMenuMenuItem,
  receipt: Date,
  name: string,
): Promise<void> {
  details.menu.open();
  await waitUntil(
    () => details.menu.isOpen && details.menu.actor.mapped,
    `${name} details mapping`,
  );
  const rows = matchingLabels(details.menu.actor, "Receipt time:");
  assert(rows.length === 1, `${name}: duplicate mapped receipt rows`);
  assert(
    rows[0] !== undefined &&
      rows[0].visible &&
      rows[0].mapped &&
      rows[0].text === `Receipt time: ${receipt.toLocaleString()}`,
    `${name}: mapped receipt does not match current synthetic receipt`,
  );
  details.menu.close();
  await waitUntil(() => !details.menu.isOpen, `${name} details close`);
}

async function captureTimingCase(item: TimingCase, renderer: PopupRenderSeam): Promise<void> {
  const candidate: unknown = Reflect.get(item.button, "menu");
  assert(isCaptureMenu(candidate), `${item.provider} native quote menu unavailable`);
  const menu = candidate;
  const statusLabel = findLabel(menu.actor, (label) => label.text.includes(item.provider));
  assert(statusLabel !== undefined, "Native quote status label unavailable for timing fixtures");
  const details = menu.box
    .get_children()
    .find((child) => child instanceof PopupMenu.PopupSubMenuMenuItem);
  assert(details instanceof PopupMenu.PopupSubMenuMenuItem, "Native details submenu unavailable");
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, `${item.provider} timing popup mapping`);
  const receipt = renderTimingState(renderer, statusLabel, details, item, item.age, item.due);
  await assertMappedReceipt(details, receipt, item.name);
  await sleep(500);
  assert(
    statusLabel.visible && statusLabel.mapped && statusLabel.text.includes(item.expected),
    `${item.name}: exact native timing text missing`,
  );
  const measuredWidth = menu.actor.width;
  const lineCount = statusLabel.clutter_text.get_layout().get_line_count();
  assert(lineCount <= 3, `${item.name}: status exceeds three lines`);
  assert(
    statusLabel.height > 0 && statusLabel.height <= 72,
    `${item.name}: status has invalid compact height`,
  );
  await capturePopup(menu, item.name);
  menu.open();
  await waitUntil(
    () => menu.isOpen && menu.actor.mapped,
    `${item.provider} ordinary timing tick popup mapping`,
  );
  const nextReceipt = renderTimingState(
    renderer,
    statusLabel,
    details,
    item,
    item.age + 60_000,
    item.due - 60_000,
  );
  await assertMappedReceipt(details, nextReceipt, `${item.name} tick`);
  await sleep(500);
  assert(
    statusLabel.text.includes(item.nextTickExpected),
    `${item.name}: ordinary timing tick missing`,
  );
  assert(
    Math.abs(menu.actor.width - measuredWidth) <= 1,
    `${item.name}: ordinary timing tick changed the same indicator's popup width`,
  );
  menu.close();
}

export async function checkScheduledLayout(
  cryptoButton: Clutter.Actor,
  usdGelButton: Clutter.Actor,
  renderer: PopupRenderSeam,
): Promise<void> {
  const cases: TimingCase[] = [
    {
      age: 20 * 60_000,
      button: cryptoButton,
      due: 40 * 60_000,
      expected: "Updated 20 min ago\nNext attempt ≈in 40 min",
      name: "popup-20m-40m.png",
      nextTickExpected: "Updated 21 min ago\nNext attempt ≈in 39 min",
      provider: "Coinbase BTC/USD",
    },
    {
      age: 19 * 60_000,
      button: usdGelButton,
      due: 5 * 60 * 60_000 + 41 * 60_000,
      expected: "Updated 19 min ago\nNext attempt ≈in 5 h 41 min",
      name: "popup-19m-5h41.png",
      nextTickExpected: "Updated 20 min ago\nNext attempt ≈in 5 h 40 min",
      provider: "Coinbase USD/GEL",
    },
  ];
  for (const item of cases) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    await captureTimingCase(item, renderer);
  }
}
