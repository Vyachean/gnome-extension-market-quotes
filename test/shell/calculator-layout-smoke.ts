import St from "gi://St";
import GLib from "gi://GLib";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";

const UUID = "market-quotes@vyachean.github.io";
const PREFIX = "market-quotes-indicator-";

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

interface RateUpdatableExtension {
  indicatorCollection: {
    indicators: (
      | { onUpdatePriceData: (data: { date: Date; value: number }[]) => void }
      | undefined
    )[];
  };
}

function hasRateUpdater(value: unknown): value is RateUpdatableExtension {
  if (typeof value !== "object" || value === null || !("indicatorCollection" in value)) {
    return false;
  }
  const collection: unknown = value.indicatorCollection;
  if (typeof collection !== "object" || collection === null || !("indicators" in collection)) {
    return false;
  }
  const indicators: unknown = collection.indicators;
  if (!Array.isArray(indicators)) {
    return false;
  }
  const first: unknown = indicators[0];
  return (
    typeof first === "object" &&
    first !== null &&
    "onUpdatePriceData" in first &&
    typeof first.onUpdatePriceData === "function"
  );
}

function extensionStateObject(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("stateObj" in value)) {
    return undefined;
  }
  return value.stateObj;
}

function assertWidths(
  menu: { actor: St.Widget },
  base: St.Entry,
  quote: St.Entry,
  menuWidth: number,
  baseWidth: number,
  quoteWidth: number,
  label: string,
): void {
  assert(menu.actor.width === menuWidth, `${label} resized calculator popup`);
  assert(
    base.width === baseWidth && quote.width === quoteWidth,
    `${label} resized a calculator entry`,
  );
}

async function waitForRateUpdater(extension: unknown): Promise<RateUpdatableExtension> {
  let stateObject = extensionStateObject(extension);
  for (let attempt = 0; attempt < 100 && !hasRateUpdater(stateObject); attempt += 1) {
    // Let a pending GSettings change finish rebuilding the collection before inspecting it.
    // oxlint-disable-next-line eslint/no-await-in-loop -- wait for real Shell initialization
    await wait(20);
    stateObject = extensionStateObject(extension);
  }
  assert(hasRateUpdater(stateObject), "Indicator rate update unavailable for layout regression");
  return stateObject;
}

function assertCenteredWhenUnclamped(button: St.Widget, menu: { actor: St.Widget }): void {
  const [buttonX] = button.get_transformed_position();
  const [popupX] = menu.actor.get_transformed_position();
  const popupCenter = popupX + menu.actor.width / 2;
  const buttonCenter = buttonX + button.width / 2;
  const monitor = Main.layoutManager.primaryMonitor;
  const idealPopupX = buttonCenter - menu.actor.width / 2;
  if (
    monitor !== null &&
    idealPopupX >= monitor.x &&
    idealPopupX + menu.actor.width <= monitor.x + monitor.width
  ) {
    assert(Math.abs(popupCenter - buttonCenter) < 1, "Popup is not centered on its indicator");
  }
}

export async function checkCalculatorLayout(): Promise<void> {
  const button: unknown = Main.panel.statusArea[`${PREFIX}0`];
  assert(button instanceof St.Widget && "menu" in button, "Calculator indicator unavailable");
  const menu: unknown = button.menu;
  assert(menu instanceof PopupMenu.PopupMenu, "Calculator popup unavailable");
  const rows = menu.box
    .get_children()
    .filter(
      (item) =>
        item instanceof PopupMenu.PopupBaseMenuItem &&
        item.get_children().some((child) => child instanceof St.Entry),
    );
  const entries = rows.flatMap((row) =>
    row.get_children().filter((child) => child instanceof St.Entry),
  );
  assert(entries.length === 2, "Calculator entries unavailable for layout check");
  const [base, quote] = entries;
  assert(base instanceof St.Entry && quote instanceof St.Entry, "Calculator entries unavailable");
  menu.open();
  await wait(300);
  const initialWidth = menu.actor.width;
  const initialBaseWidth = base.width;
  const initialQuoteWidth = quote.width;
  assertCenteredWhenUnclamped(button, menu);

  base.text = "1234567890123456789012345678901234567890";
  quote.text = "9876543210987654321098765432109876543210";
  await wait(300);
  assertWidths(
    menu,
    base,
    quote,
    initialWidth,
    initialBaseWidth,
    initialQuoteWidth,
    "long calculator input",
  );

  const extension = await waitForRateUpdater(Main.extensionManager.lookup(UUID));
  extension.indicatorCollection.indicators[0]?.onUpdatePriceData([
    { date: new Date(), value: 987_654_321.123 },
  ]);
  await wait(300);
  assertWidths(menu, base, quote, initialWidth, initialBaseWidth, initialQuoteWidth, "rate update");
  extension.indicatorCollection.indicators[0]?.onUpdatePriceData([
    { date: new Date(), value: 0.000000123456 },
  ]);
  await wait(300);
  assertWidths(
    menu,
    base,
    quote,
    initialWidth,
    initialBaseWidth,
    initialQuoteWidth,
    "second rate update",
  );

  base.text = "";
  quote.text = "0.123456789012345678901234567890";
  await wait(300);
  assertWidths(
    menu,
    base,
    quote,
    initialWidth,
    initialBaseWidth,
    initialQuoteWidth,
    "decimal calculator input",
  );
  menu.close();
}
