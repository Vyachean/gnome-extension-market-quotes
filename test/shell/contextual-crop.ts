import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { assert } from "./assert.js";
import { stageSize } from "./capture-boundary.js";

export function contextualCrop(
  target: { height: number; width: number; x: number; y: number },
  horizontalPadding: number,
  verticalPadding: number,
): {
  crop: { bottom: number; left: number; right: number; top: number };
  visibleTarget: { height: number; width: number; x: number; y: number };
} {
  const { height, width } = stageSize();
  const visibleTarget = {
    height: Math.min(height, target.y + target.height) - Math.max(0, target.y),
    width: Math.min(width, target.x + target.width) - Math.max(0, target.x),
    x: Math.max(0, target.x),
    y: Math.max(0, target.y),
  };
  assert(
    visibleTarget.width > 0 && visibleTarget.height > 0,
    "Target does not intersect the stage",
  );
  const centerX = target.x + target.width / 2;
  const centerY = target.y + target.height / 2;
  const monitor =
    Main.layoutManager.monitors.find(
      (item) =>
        centerX >= item.x &&
        centerX < item.x + item.width &&
        centerY >= item.y &&
        centerY < item.y + item.height,
    ) ?? Main.layoutManager.monitors[0];
  assert(monitor !== undefined, "No monitor available for screenshot target");
  const crop = {
    bottom: Math.min(
      height,
      monitor.y + monitor.height,
      target.y + target.height + verticalPadding,
    ),
    left: Math.max(0, monitor.x, target.x - horizontalPadding),
    right: Math.min(width, monitor.x + monitor.width, target.x + target.width + horizontalPadding),
    top: Math.max(0, monitor.y, target.y - verticalPadding),
  };
  console.info(
    `contextual crop geometry ${JSON.stringify({ crop, monitor, stage: { height, width }, target, visibleTarget })}`,
  );
  assert(crop.right > crop.left && crop.bottom > crop.top, "Contextual crop is empty");
  assert(
    crop.left <= visibleTarget.x &&
      crop.top <= visibleTarget.y &&
      crop.right >= visibleTarget.x + visibleTarget.width &&
      crop.bottom >= visibleTarget.y + visibleTarget.height,
    "Contextual crop does not contain the visible target",
  );
  return { crop, visibleTarget };
}
