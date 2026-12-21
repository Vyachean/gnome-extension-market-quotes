import type Clutter from "gi://Clutter";
import St from "gi://St";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";

function checkPopupAlignment(
  key: string,
  button: St.Widget,
  popup: Clutter.Actor,
): { centered: boolean; bounds: string } {
  const monitor = Main.layoutManager.findMonitorForActor(button);
  assert(monitor !== undefined, "Indicator monitor unavailable");
  const [indicatorX] = button.get_transformed_position();
  const [indicatorWidth] = button.get_transformed_size();
  const [popupX] = popup.get_transformed_position();
  const [popupWidth] = popup.get_transformed_size();
  const indicatorCenter = indicatorX + indicatorWidth / 2;
  const popupCenter = popupX + popupWidth / 2;
  const monitorRight = monitor.x + monitor.width;
  const popupRight = popupX + popupWidth;
  const expectedLeft = indicatorCenter - popupWidth / 2;
  const expectedRight = expectedLeft + popupWidth;
  const centered = expectedLeft >= monitor.x && expectedRight <= monitorRight;
  const bounds = `${key}: indicator=[${indicatorX}, ${indicatorX + indicatorWidth}], popup=[${popupX}, ${popupRight}], monitor=[${monitor.x}, ${monitorRight}], expected=[${expectedLeft}, ${expectedRight}], centers=${indicatorCenter}/${popupCenter}`;
  if (centered) {
    assert(Math.abs(popupCenter - indicatorCenter) <= 2, `Popup not centered: ${bounds}`);
  } else {
    assert(popupX >= monitor.x && popupRight <= monitorRight, `Popup outside monitor: ${bounds}`);
  }
  return { bounds, centered };
}

export async function checkPopupAlignments(wait: (ms: number) => Promise<void>): Promise<void> {
  const keys = Object.keys(Main.panel.statusArea).filter((key) =>
    key.startsWith("market-quotes-indicator-"),
  );
  const openMenus = keys.flatMap((key) => {
    const button: unknown = Main.panel.statusArea[key];
    if (!(button instanceof St.Widget) || !("menu" in button)) {
      return [];
    }
    const menu: unknown = button.menu;
    return menu instanceof PopupMenu.PopupMenu && menu.isOpen ? [menu] : [];
  });
  const results: { centered: boolean; bounds: string }[] = [];
  for (const key of keys) {
    const button: unknown = Main.panel.statusArea[key];
    assert(button instanceof St.Widget && "menu" in button, `Indicator menu unavailable: ${key}`);
    const menu: unknown = button.menu;
    assert(menu instanceof PopupMenu.PopupMenu, `Indicator uses a non-native popup menu: ${key}`);
    menu.open();
    // oxlint-disable-next-line eslint/no-await-in-loop -- menus must be measured sequentially
    await wait(200);
    results.push(checkPopupAlignment(key, button, menu.actor));
    menu.close();
  }
  for (const menu of openMenus) {
    menu.open();
  }
  assert(
    results.some((result) => result.centered),
    `No popup could be centered: ${results.map((result) => result.bounds).join("; ")}`,
  );
}
