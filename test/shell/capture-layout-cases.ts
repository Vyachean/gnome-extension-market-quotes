import type Clutter from "gi://Clutter";
import { formatQuotePopup } from "../../src/indicator-display.js";
import { liveIndicator } from "./indicator-access.js";
import { capturePopup } from "./capture-screenshots.js";
import { assert } from "./assert.js";
import type { CaptureMenu } from "./capture-boundary.js";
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

export async function checkScheduledLayout(menu: CaptureMenu): Promise<void> {
  const statusLabel = findLabel(menu.actor, (label) => label.text.includes("Coinbase USD/GEL"));
  assert(statusLabel !== undefined, "Native quote status label unavailable for timing fixtures");
  const { width } = menu.actor;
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
    statusLabel.text = formatQuotePopup(
      "Coinbase USD/GEL",
      { hasError: false, hasRate: true, refresh: "idle", stale: false },
      new Date(1_200_000 - item.age),
      undefined,
      undefined,
      (text) => text,
      {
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
      1_200_000,
    );
    assert(
      statusLabel.text.includes(item.expected),
      `${item.name}: exact native timing text missing`,
    );
    // Each timing capture needs its own settled native layout.
    // oxlint-disable-next-line eslint/no-await-in-loop
    await capturePopup(menu, item.name);
    assert(
      statusLabel.clutter_text.get_layout().get_line_count() <= 3,
      `${item.name}: status exceeds three lines`,
    );
    assert(statusLabel.height <= 72, `${item.name}: status exceeds compact height bound`);
    assert(menu.actor.width === width, `${item.name}: ordinary timing update changed popup width`);
  }
  liveIndicator(0).onScheduleChanged();
}
