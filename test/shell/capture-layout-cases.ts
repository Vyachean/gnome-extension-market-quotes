import type Clutter from "gi://Clutter";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { renderQuotePopup } from "../../src/market-indicator-popup.js";
import { capturePopup } from "./capture-screenshots.js";
import { assert } from "./assert.js";
import { isCaptureMenu, sleep, waitUntil } from "./capture-boundary.js";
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
  statusLabel: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
  item: TimingCase,
  age: number,
  due: number,
): void {
  renderQuotePopup({
    detailsMenu: details,
    error: undefined,
    gettext: (text) => text,
    label: statusLabel,
    observedAt: undefined,
    provider: item.provider,
    rate: 61_234.5,
    receipt: new Date(Date.now() - age),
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
}

async function captureTimingCase(item: TimingCase): Promise<void> {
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
  renderTimingState(statusLabel, details, item, item.age, item.due);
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
  renderTimingState(statusLabel, details, item, item.age + 60_000, item.due - 60_000);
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
    await captureTimingCase(item);
  }
}
