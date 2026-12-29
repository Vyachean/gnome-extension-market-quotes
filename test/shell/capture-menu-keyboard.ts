import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import St from "gi://St";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { assert } from "./assert.js";
import { containsActor, findLabel } from "./capture-layout-cases.js";
import { sleep, waitUntil, type CaptureMenu } from "./capture-boundary.js";

function focusDescription(actor: Clutter.Actor | null): string {
  return actor === null
    ? "none"
    : `${actor.constructor.name}${actor instanceof St.Widget ? `(${actor.get_name()})` : ""}`;
}

export async function activateDetails(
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
  details.actor.grab_key_focus();
  await waitUntil(
    () => Shell.Global.get().stage.get_key_focus() === details.actor,
    "native details keyboard focus",
  );
  const keyboard = Shell.Global.get()
    .stage.context.get_backend()
    .get_default_seat()
    .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Return, Clutter.KeyState.PRESSED);
  keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Return, Clutter.KeyState.RELEASED);
  const expectedLabel = (): St.Label | undefined =>
    findLabel(details.menu.actor, (label) => label.text.includes(expected));
  try {
    await waitUntil(() => {
      const label = expectedLabel();
      return (
        details.menu.isOpen &&
        details.menu.actor.mapped &&
        details.actor.visible &&
        details.actor.mapped &&
        label !== undefined &&
        label.visible &&
        label.mapped
      );
    }, "native keyboard details activation and mapped content");
  } catch (error) {
    const label = expectedLabel();
    const focus = focusDescription(Shell.Global.get().stage.get_key_focus());
    throw new Error(
      `Native details keyboard activation failed: open=${details.menu.isOpen}, submenuMapped=${details.menu.actor.mapped}, disclosureVisible=${details.actor.visible}, disclosureMapped=${details.actor.mapped}, expectedLabel=${label?.text ?? "missing"}, labelVisible=${label?.visible ?? false}, labelMapped=${label?.mapped ?? false}, focus=${focus}`,
      { cause: error },
    );
  }
  await sleep(250);
  return details;
}
