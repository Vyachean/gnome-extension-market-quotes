import type Gio from "gi://Gio";
import type Clutter from "gi://Clutter";
import St from "gi://St";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import type { PopupRenderSeam } from "./fixture-transport.js";
import { assert } from "./assert.js";
import { containsLabel, isCaptureMenu, waitUntil, type CaptureMenu } from "./capture-boundary.js";
import { liveIndicator } from "./indicator-access.js";
import { capturePopup } from "./capture-screenshots.js";

interface NoRateState {
  readonly expected: string;
  readonly refresh: "idle" | "offline" | "loading" | "queued" | "cooldown" | "waiting";
  readonly schedule?: {
    readonly cooldownIn: number;
    readonly inFlight: boolean;
    readonly online: boolean;
    readonly queued: boolean;
    readonly waiting: boolean;
  };
}

function findLabel(actor: Clutter.Actor, text: string): St.Label | undefined {
  if (actor instanceof St.Label && actor.text.includes(text)) {
    return actor;
  }
  for (const child of actor.get_children()) {
    if (child instanceof St.Widget) {
      const label = findLabel(child, text);
      if (label !== undefined) {
        return label;
      }
    }
  }
  return undefined;
}

function labelsWithText(actor: Clutter.Actor, text: string): St.Label[] {
  const matches = actor instanceof St.Label && actor.text.includes(text) ? [actor] : [];
  return [
    ...matches,
    ...actor
      .get_children()
      .filter((child): child is St.Widget => child instanceof St.Widget)
      .flatMap((child) => labelsWithText(child, text)),
  ];
}

function nativeStates(): NoRateState[] {
  return [
    { expected: "Waiting for first quote", refresh: "idle" },
    {
      expected: "Offline · resumes when connected",
      refresh: "offline",
      schedule: { cooldownIn: 0, inFlight: false, online: false, queued: false, waiting: false },
    },
    {
      expected: "Refreshing first quote",
      refresh: "loading",
      schedule: { cooldownIn: 0, inFlight: true, online: true, queued: false, waiting: false },
    },
    {
      expected: "First quote queued",
      refresh: "queued",
      schedule: { cooldownIn: 0, inFlight: false, online: true, queued: true, waiting: false },
    },
    {
      expected: "Waiting for provider cooldown",
      refresh: "cooldown",
      schedule: {
        cooldownIn: 120_000,
        inFlight: false,
        online: true,
        queued: false,
        waiting: false,
      },
    },
    {
      expected: "Waiting for first quote",
      refresh: "waiting",
      schedule: { cooldownIn: 0, inFlight: false, online: true, queued: false, waiting: true },
    },
  ];
}

function renderActualError(
  renderer: PopupRenderSeam,
  label: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
): void {
  renderer.renderQuotePopup({
    detailsMenu: details,
    error: new Error("fixture failure"),
    gettext: (text) => text,
    label,
    observedAt: undefined,
    provider: "Coinbase ETH/USD",
    rate: undefined,
    receipt: undefined,
    refresh: "idle",
    schedule: undefined,
    stale: false,
  });
  assert(
    label.text.includes("No valid rate; conversion unavailable"),
    "Actual no-rate error omitted the unavailable conversion state",
  );
  const rows = details.menu.box
    .get_children()
    .filter((child) => child instanceof PopupMenu.PopupMenuItem);
  assert(rows.length === 3, "Actual no-rate error created duplicate detail actors");
  assert(
    rows.filter(
      (child) =>
        child instanceof PopupMenu.PopupMenuItem && child.label.text.includes("fixture failure"),
    ).length === 1,
    "Actual no-rate error diagnostic row count is not one",
  );
}

function renderStates(
  renderer: PopupRenderSeam,
  label: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
): void {
  for (const state of nativeStates()) {
    const { schedule } = state;
    renderer.renderQuotePopup({
      detailsMenu: details,
      error: undefined,
      gettext: (text) => text,
      label,
      observedAt: undefined,
      provider: "Coinbase ETH/USD",
      rate: undefined,
      receipt: undefined,
      refresh: state.refresh,
      schedule:
        schedule === undefined
          ? undefined
          : {
              cadence: 3_600_000,
              cooldownIn: schedule.cooldownIn,
              deadlineIn: 0,
              dueIn: schedule.cooldownIn,
              inFlight: schedule.inFlight,
              online: schedule.online,
              queued: schedule.queued,
              restored: false,
              waiting: schedule.waiting,
            },
      stale: false,
    });
    assert(
      label.visible && label.mapped && label.text.includes(state.expected),
      `No-value ${state.refresh} action is not visible in the mapped popup`,
    );
    const rows = details.menu.box
      .get_children()
      .filter((child) => child instanceof PopupMenu.PopupMenuItem);
    assert(rows.length === 3, `No-value ${state.refresh} created duplicate detail actors`);
  }
}

function renderOffline(
  renderer: PopupRenderSeam,
  menu: CaptureMenu,
  label: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
): void {
  renderer.renderQuotePopup({
    detailsMenu: details,
    error: undefined,
    gettext: (text) => text,
    label,
    observedAt: undefined,
    provider: "Coinbase ETH/USD",
    rate: undefined,
    receipt: undefined,
    refresh: "offline",
    schedule: {
      cadence: 3_600_000,
      cooldownIn: 0,
      deadlineIn: 0,
      dueIn: 0,
      inFlight: false,
      online: false,
      queued: false,
      restored: false,
    },
    stale: false,
  });
  assert(
    containsLabel(menu.actor, "Offline · resumes when connected"),
    "Offline no-value status missing",
  );
}

export async function checkNoValueError(
  settings: Gio.Settings,
  demoRows: string[],
  renderer: PopupRenderSeam,
): Promise<void> {
  settings.set_strv("indicators", [
    ...demoRows,
    JSON.stringify({ api: "coinbase", base: "ETH", format: "{b}/{q} {v}", quote: "USD" }),
  ]);
  await waitUntil(
    () => Main.panel.statusArea["market-quotes-indicator-2"] instanceof St.Widget,
    "fresh no-value indicator",
  );
  liveIndicator(2).onUpdateError(new Error("fixture failure"));
  const button = Main.panel.statusArea["market-quotes-indicator-2"];
  assert(button instanceof St.Widget, "No-value indicator unavailable");
  assert(containsLabel(button, "⚠"), "No-value error is not distinct from retained quote");
  const candidate: unknown = Reflect.get(button, "menu");
  assert(isCaptureMenu(candidate), "No-value indicator popup unavailable");
  const menu = candidate;
  const label = findLabel(menu.actor, "Coinbase ETH/USD");
  assert(label !== undefined, "No-value native status label unavailable");
  const { box } = menu;
  const details = box
    .get_children()
    .find(
      (child): child is PopupMenu.PopupSubMenuMenuItem =>
        child instanceof PopupMenu.PopupSubMenuMenuItem,
    );
  assert(details !== undefined, "No-value native details submenu unavailable");
  menu.open();
  await waitUntil(() => menu.isOpen && menu.actor.mapped, "no-value popup mapping");
  renderStates(renderer, label, details);
  renderActualError(renderer, label, details);
  assert(
    labelsWithText(menu.actor, "No valid rate; conversion unavailable").length >= 2,
    "Actual error does not expose both status and calculator unavailable hint",
  );
  renderOffline(renderer, menu, label, details);
  assert(
    label.visible && label.mapped && label.text.includes("Offline · resumes when connected"),
    "Offline no-value status is not visibly mapped",
  );
  assert(
    containsLabel(menu.actor, "No valid rate; conversion unavailable"),
    "Calculator unavailable hint missing",
  );
  await capturePopup(menu, "popup-no-value-offline.png", false);
  settings.set_strv("indicators", demoRows);
  await waitUntil(
    () => Main.panel.statusArea["market-quotes-indicator-2"] === undefined,
    "no-value fixture removal",
  );
}
