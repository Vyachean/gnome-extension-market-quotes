import Gio from "gi://Gio";
import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import Shell from "gi://Shell";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";

interface ShellGlobal {
  stage: Clutter.Stage;
}

export interface CaptureMenu {
  readonly actor: St.Widget;
  readonly box: Clutter.Actor;
  close: () => void;
  isOpen: boolean;
  open: () => void;
}

export function isCaptureMenu(value: unknown): value is CaptureMenu {
  return (
    typeof value === "object" &&
    value !== null &&
    "actor" in value &&
    value.actor instanceof St.Widget &&
    "box" in value &&
    value.box instanceof Clutter.Actor &&
    "open" in value &&
    typeof value.open === "function" &&
    "close" in value &&
    typeof value.close === "function" &&
    "isOpen" in value &&
    typeof value.isOpen === "boolean"
  );
}

function isShellGlobal(value: unknown): value is ShellGlobal {
  if (typeof value !== "object" || value === null || !("stage" in value)) {
    return false;
  }
  const { stage } = value;
  return (
    typeof stage === "object" &&
    stage !== null &&
    "get_height" in stage &&
    typeof stage.get_height === "function" &&
    "get_width" in stage &&
    typeof stage.get_width === "function"
  );
}

function shellGlobal(): ShellGlobal {
  const value: unknown = Reflect.get(globalThis, "global");
  assert(isShellGlobal(value), "GNOME Shell compositor global is unavailable");
  return value;
}

const output = GLib.getenv("SCREENSHOT_CAPTURE_DIR");
assert(output !== null, "SCREENSHOT_CAPTURE_DIR is required");

let checkpointLog = "";

function requireOutput(): string {
  assert(output !== null, "SCREENSHOT_CAPTURE_DIR is required");
  return output;
}

export function checkpoint(message: string): void {
  checkpointLog += `${message}\n`;
  const path = GLib.build_filenamev([requireOutput(), "checkpoints.log"]);
  assert(GLib.file_set_contents(path, checkpointLog), "Could not write screenshot checkpoints");
  print(message);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}

export async function waitUntil(
  predicate: () => boolean,
  description: string,
  remaining = 150,
): Promise<void> {
  if (predicate()) {
    return;
  }
  if (remaining === 0) {
    throw new Error(`Timed out waiting for ${description}`);
  }
  await sleep(100);
  return waitUntil(predicate, description, remaining - 1);
}

export async function closePopup(menu: {
  close: (params?: { animate: boolean }) => void;
  isOpen: boolean;
  actor: { visible: boolean };
}): Promise<void> {
  menu.close({ animate: false });
  await waitUntil(() => !menu.isOpen && !menu.actor.visible, "quote popup close and actor hide");
  await sleep(100);
}

export function stageSize(): { height: number; width: number } {
  const { stage } = shellGlobal();
  return { height: stage.get_height(), width: stage.get_width() };
}

export function actorBounds(actor: Clutter.Actor): {
  height: number;
  width: number;
  x: number;
  y: number;
} {
  const [x, y] = actor.get_transformed_position();
  const [width, height] = actor.get_transformed_size();
  return { height, width, x, y };
}

export function assertActorsWithinMonitor(actors: Clutter.Actor[], message: string): void {
  const bounds = actors.map((actor) => actorBounds(actor));
  assert(
    Main.layoutManager.monitors.some((monitor) =>
      bounds.every(
        ({ x, y, width, height }) =>
          x >= monitor.x &&
          y >= monitor.y &&
          x + width <= monitor.x + monitor.width &&
          y + height <= monitor.y + monitor.height,
      ),
    ),
    message,
  );
}

export function containsLabel(actor: Clutter.Actor, text: string): boolean {
  if (actor instanceof St.Label && actor.text.includes(text)) {
    return true;
  }
  return actor
    .get_children()
    .some((child) => child instanceof St.Widget && containsLabel(child, text));
}

export function assertPopupTiming(actor: St.Widget): void {
  assert(
    containsLabel(actor, "Updated ") &&
      (containsLabel(actor, "Next attempt ≈in ") ||
        containsLabel(actor, "updates resume when connected")),
    "Popup omits elapsed age or the next-update estimate/action",
  );
}

export function countEntries(actor: Clutter.Actor): number {
  return (
    (actor instanceof St.Entry ? 1 : 0) +
    actor
      .get_children()
      .reduce((count, child) => count + (child instanceof St.Widget ? countEntries(child) : 0), 0)
  );
}

export function unionBounds(bounds: { height: number; width: number; x: number; y: number }[]): {
  height: number;
  width: number;
  x: number;
  y: number;
} {
  assert(bounds.length > 0, "At least one actor is required for screenshot bounds");
  const left = Math.min(...bounds.map((item) => item.x));
  const top = Math.min(...bounds.map((item) => item.y));
  const right = Math.max(...bounds.map((item) => item.x + item.width));
  const bottom = Math.max(...bounds.map((item) => item.y + item.height));
  return { height: bottom - top, width: right - left, x: left, y: top };
}

function assertTargetsContained(
  name: string,
  targets: { height: number; width: number; x: number; y: number }[],
  crop: { bottom: number; left: number; right: number; top: number },
): void {
  for (const target of targets) {
    assert(
      crop.left <= target.x &&
        crop.top <= target.y &&
        crop.right >= target.x + target.width &&
        crop.bottom >= target.y + target.height,
      `${name} crop does not fully contain a visible target`,
    );
  }
}

export async function captureRegion(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  anchor?: { height: number; width: number; x: number; y: number },
  containedTargets: { height: number; width: number; x: number; y: number }[] = [],
): Promise<void> {
  const compositor = shellGlobal();
  const screenWidth = compositor.stage.get_width();
  const screenHeight = compositor.stage.get_height();
  const { monitors } = Main.layoutManager;
  const monitor =
    monitors.find(
      (item) =>
        x + width / 2 >= item.x &&
        x + width / 2 < item.x + item.width &&
        y + height / 2 >= item.y &&
        y + height / 2 < item.y + item.height,
    ) ?? monitors[0];
  assert(monitor !== undefined, `No monitor available for ${name}`);
  const requested = { height, width, x, y };
  const left = Math.max(0, monitor.x, Math.floor(x));
  const top = Math.max(0, monitor.y, Math.floor(y));
  const right = Math.min(screenWidth, monitor.x + monitor.width, Math.ceil(x + width));
  const bottom = Math.min(screenHeight, monitor.y + monitor.height, Math.ceil(y + height));
  console.info(
    `${name} crop geometry ${JSON.stringify({
      clamped: { bottom, left, right, top },
      monitor,
      requested,
      stage: { height: screenHeight, width: screenWidth },
    })}`,
  );
  assert(right > left && bottom > top, `Invalid crop for ${name}`);
  if (anchor !== undefined) {
    assert(
      Math.min(right, anchor.x + anchor.width) > Math.max(left, anchor.x) &&
        Math.min(bottom, anchor.y + anchor.height) > Math.max(top, anchor.y),
      `${name} crop does not intersect its visible target`,
    );
  }
  assertTargetsContained(name, containedTargets, { bottom, left, right, top });

  const file = Gio.File.new_for_path(GLib.build_filenamev([requireOutput(), name]));
  const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
  try {
    await Shell.Screenshot.new().screenshot_area(left, top, right - left, bottom - top, stream);
    assert(stream.close(null), `Could not close ${name}`);
    assert(
      file.query_info("standard::size", Gio.FileQueryInfoFlags.NONE, null).get_size() > 1000,
      `${name} is empty`,
    );
    GLib.file_set_contents(
      GLib.build_filenamev([requireOutput(), name.replace(/\.png$/u, ".json")]),
      JSON.stringify({
        crop: { bottom, left, right, top },
        height: bottom - top,
        requested,
        target: anchor ?? null,
        width: right - left,
      }),
    );
    console.info(`Captured ${name} ${right - left}x${bottom - top}`);
  } catch (error) {
    stream.close(null);
    throw error;
  }
}

export async function captureActorGroup(
  name: string,
  actors: Clutter.Actor[],
  horizontalPadding: number,
  verticalPadding: number,
): Promise<void> {
  const targets = actors.map((actor) => actorBounds(actor));
  assert(
    actors.every((actor, index) => {
      const target = targets[index];
      return (
        actor.visible &&
        actor.mapped &&
        target !== undefined &&
        target.width > 0 &&
        target.height > 0
      );
    }),
    `${name} actors must be mapped with nonempty bounds`,
  );
  const bounds = unionBounds(targets);
  await captureRegion(
    name,
    bounds.x - horizontalPadding,
    bounds.y - verticalPadding,
    bounds.width + horizontalPadding * 2,
    bounds.height + verticalPadding * 2,
    bounds,
    targets,
  );
}
