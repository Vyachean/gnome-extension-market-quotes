import type Clutter from "gi://Clutter";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { renderQuotePopup } from "../../src/market-indicator-popup.js";
import { capturePopup } from "./capture-screenshots.js";
import { assert } from "./assert.js";
import { isCaptureMenu, sleep, waitUntil } from "./capture-boundary.js";
import St from "gi://St";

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

export async function checkScheduledLayout(button: Clutter.Actor): Promise<void> {
  const candidate: unknown = Reflect.get(button, "menu");
  assert(isCaptureMenu(candidate), "BTC/USD native quote menu unavailable");
  const menu = candidate;
  const statusLabel = findLabel(menu.actor, (label) => label.text.includes("Coinbase BTC/USD"));
  assert(statusLabel !== undefined, "Native quote status label unavailable for timing fixtures");
  const details = menu.box
    .get_children()
    .find((child) => child instanceof PopupMenu.PopupSubMenuMenuItem);
  assert(details instanceof PopupMenu.PopupSubMenuMenuItem, "Native details submenu unavailable");
  let stableWidth: number | undefined;
  const cases = [
    {
      age: 20 * 60_000,
      due: 40 * 60_000,
      expected: "Updated 20 min ago\nNext attempt ≈in 40 min",
      name: "popup-20m-40m.png",
    },
    {
      age: 19 * 60_000,
      due: 5 * 60 * 60_000 + 41 * 60_000,
      expected: "Updated 19 min ago\nNext attempt ≈in 5 h 41 min",
      name: "popup-19m-5h41.png",
    },
  ];
  for (const item of cases) {
    menu.open();
    // The second fixture starts after the first capture closes the menu.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await waitUntil(() => menu.isOpen && menu.actor.mapped, "BTC/USD timing popup mapping");
    renderQuotePopup({
      detailsMenu: details,
      error: undefined,
      gettext: (text) => text,
      label: statusLabel,
      observedAt: undefined,
      provider: "Coinbase BTC/USD",
      rate: 61_234.5,
      receipt: new Date(Date.now() - item.age),
      refresh: "idle",
      schedule: {
        cadence: item.age + item.due,
        cooldownIn: 0,
        deadlineIn: 0,
        dueIn: item.due,
        inFlight: false,
        online: true,
        queued: false,
        receiptAge: item.age,
        restored: false,
      },
      stale: false,
    });
    // Let the mapped St label and popup relayout settle before measuring.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await sleep(500);
    assert(
      statusLabel.visible && statusLabel.mapped && statusLabel.text.includes(item.expected),
      `${item.name}: exact native timing text missing`,
    );
    const measuredWidth = menu.actor.width;
    const lineCount = statusLabel.clutter_text.get_layout().get_line_count();
    const { height } = statusLabel;
    assert(lineCount <= 3, `${item.name}: status exceeds three lines`);
    assert(height > 0 && height <= 72, `${item.name}: status has invalid compact height`);
    assert(
      stableWidth === undefined || measuredWidth === stableWidth,
      `${item.name}: stable width changed`,
    );
    stableWidth = measuredWidth;
    // Each timing capture needs its own settled native layout.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await capturePopup(menu, item.name);
  }
}
