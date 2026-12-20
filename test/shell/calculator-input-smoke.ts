import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import type Shell from "gi://Shell";
import St from "gi://St";
import { assert } from "./assert.js";

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

function isShellGlobal(value: unknown): value is Shell.Global {
  return typeof value === "object" && value !== null && "stage" in value;
}

function currentText(entry: St.Entry): string {
  return entry.text;
}

function keyDevice(): Clutter.VirtualInputDevice {
  const shellGlobal = Reflect.get(globalThis, "global") as unknown;
  if (!isShellGlobal(shellGlobal)) {
    throw new Error("GNOME Shell global is unavailable");
  }
  return shellGlobal.stage.context
    .get_backend()
    .get_default_seat()
    .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
}

async function sendKeys(device: Clutter.VirtualInputDevice, ...keyvals: number[]): Promise<void> {
  for (const keyval of keyvals) {
    device.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.PRESSED);
    device.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.RELEASED);
  }
  // Virtual device events are delivered by the Shell main loop asynchronously.
  await wait(80);
}

async function sendShortcut(
  device: Clutter.VirtualInputDevice,
  modifier: number,
  keyval: number,
): Promise<void> {
  device.notify_keyval(GLib.get_monotonic_time(), modifier, Clutter.KeyState.PRESSED);
  device.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.PRESSED);
  device.notify_keyval(GLib.get_monotonic_time(), keyval, Clutter.KeyState.RELEASED);
  device.notify_keyval(GLib.get_monotonic_time(), modifier, Clutter.KeyState.RELEASED);
  await wait(80);
}

async function setClipboardText(text: string): Promise<void> {
  const clipboard = St.Clipboard.get_default();
  clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
  await new Promise<void>((resolve, reject) => {
    clipboard.get_text(St.ClipboardType.CLIPBOARD, (_clipboard, result) => {
      if (result !== text) {
        reject(new Error("Clipboard did not return the text just set"));
        return;
      }
      resolve();
    });
  });
}

async function checkEntryInput(
  device: Clutter.VirtualInputDevice,
  entry: St.Entry,
  conversionEntry: St.Entry,
  decimalSeparator: string,
): Promise<void> {
  assert(entry.is_mapped(), "Calculator entry is not mapped for native input");
  const decimalKey = decimalSeparator === "," ? Clutter.KEY_comma : Clutter.KEY_period;
  entry.grab_key_focus();
  entry.text = "12";
  await wait(40);
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_a);
  assert(entry.clutter_text.get_selection() === "12", "Ctrl+A did not select the full amount");
  await sendKeys(device, Clutter.KEY_1, decimalKey, Clutter.KEY_5);
  const expected = `1${decimalSeparator}5`;
  assert(entry.text === expected, "Numeric key input did not replace selected text");

  entry.text = "12";
  entry.grab_key_focus();
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_a);
  const beforePaste = entry.text;
  const conversionBeforePaste = conversionEntry.text;
  await setClipboardText("oops");
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_v);
  assert(entry.text === beforePaste, "Malformed pasted input changed the amount");
  assert(conversionEntry.text === conversionBeforePaste, "Malformed paste changed the conversion");
  assert(
    entry.clutter_text.get_selection() === beforePaste,
    `Rejected paste did not preserve the selection (text=${entry.text}, cursor=${entry.clutter_text.get_cursor_position()}, bound=${entry.clutter_text.get_selection_bound()}, selection=${entry.clutter_text.get_selection()})`,
  );

  await setClipboardText(`0${decimalSeparator}75`);
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_v);
  assert(entry.text === `0${decimalSeparator}75`, "Valid numeric paste was rejected");

  entry.text = "12";
  entry.grab_key_focus();
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_a);
  await setClipboardText("1oops");
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_v);
  assert(entry.text === "12", "Malformed paste replaced selected amount");
  assert(entry.clutter_text.get_selection() === "12", "Rejected paste lost selection");

  // A standalone deletion must retire the native replacement snapshot before
  // The next key is inserted.
  await sendKeys(device, Clutter.KEY_BackSpace);
  assert(currentText(entry) === "", "Backspace did not delete the selected amount");
  await sendKeys(device, Clutter.KEY_3, Clutter.KEY_4);
  assert(
    currentText(entry) === "34",
    "Typing after standalone deletion used stale replacement state",
  );

  entry.text = beforePaste;
  entry.grab_key_focus();
  entry.clutter_text.set_cursor_position(entry.text.length);
  await sendKeys(device, Clutter.KEY_e, Clutter.KEY_plus, Clutter.KEY_2);
  assert(entry.text === `${beforePaste}e+2`, "Valid scientific notation was rejected");
  entry.grab_key_focus();
  await sendShortcut(device, Clutter.KEY_Control_L, Clutter.KEY_a);
  await sendKeys(device, Clutter.KEY_0, decimalKey, Clutter.KEY_2, Clutter.KEY_5);
  assert(entry.text === `0${decimalSeparator}25`, "Ctrl+A numeric replacement failed");
}

export async function checkCalculatorInput(
  entries: readonly [St.Entry, St.Entry],
  decimalSeparator: string,
): Promise<void> {
  const device = keyDevice();
  await checkEntryInput(device, entries[0], entries[1], decimalSeparator);
  await checkEntryInput(device, entries[1], entries[0], decimalSeparator);
  device.run_dispose();
}
