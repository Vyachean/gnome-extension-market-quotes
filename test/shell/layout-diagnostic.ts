import Adw from "gi://Adw";
import Gtk from "gi://Gtk";

const horizontalMeasure = (widget: Gtk.Widget, window: Gtk.Widget): string => {
  const [minimum, natural] = widget.measure(Gtk.Orientation.HORIZONTAL, -1);
  const [ok, bounds] = widget.compute_bounds(window);
  const horizontal = ok ? `${bounds.get_x()}-${bounds.get_x() + bounds.get_width()}` : "unmapped";
  return `min=${minimum} natural=${natural} allocated=${widget.get_width()} bounds=${horizontal}`;
};

export function logLayoutDiagnostic(
  phase: string,
  locale: string,
  page: Adw.PreferencesPage,
  window: Gtk.Widget,
  widgets: Gtk.Widget[],
): void {
  const ancestors: string[] = [];
  for (let current: Gtk.Widget | null = page; current !== null; current = current.get_parent()) {
    if (
      current === page ||
      current instanceof Gtk.ScrolledWindow ||
      current instanceof Gtk.Viewport ||
      current.get_name().toLowerCase().includes("clamp")
    ) {
      ancestors.push(
        `${current.constructor.name}[${current.get_name()}]{${horizontalMeasure(current, window)}}`,
      );
    }
  }
  const rows = widgets.filter(
    (widget) =>
      widget instanceof Adw.PreferencesGroup ||
      widget instanceof Adw.ActionRow ||
      widget instanceof Adw.ExpanderRow,
  );
  const controls = widgets.filter(
    (widget) =>
      widget instanceof Gtk.Button || widget instanceof Gtk.Entry || widget instanceof Adw.EntryRow,
  );
  const rowLog = rows.map(
    (widget) => `${widget.constructor.name}[${widget.title}]{${horizontalMeasure(widget, window)}}`,
  );
  const controlLog = controls.map((widget) => {
    let label = "";
    if (widget instanceof Gtk.Button) {
      label = widget.label ?? "";
    } else if (widget instanceof Adw.EntryRow) {
      label = widget.title;
    }
    return `${widget.constructor.name}[${label}]{${horizontalMeasure(widget, window)}}`;
  });
  print(
    `LOCALE_LAYOUT_DIAGNOSTIC ${phase} ${locale} ancestors=${ancestors.join(" ")} rows=${rowLog.join(" ")} controls=${controlLog.join(" ")}`,
  );
}

export async function compareHidden(
  hidden: Gtk.Widget,
  additionalHidden: Gtk.Widget[],
  phase: string,
  locale: string,
  page: Adw.PreferencesPage,
  window: Gtk.Widget,
  widgets: Gtk.Widget[],
  settle: () => Promise<void>,
): Promise<void> {
  const visibility = [hidden, ...additionalHidden].map((widget) => widget.visible);
  try {
    for (const widget of [hidden, ...additionalHidden]) {
      widget.visible = false;
    }
    await settle();
    logLayoutDiagnostic(phase, locale, page, window, widgets);
  } finally {
    for (const [index, widget] of [hidden, ...additionalHidden].entries()) {
      widget.visible = visibility[index] ?? true;
    }
  }
}

export function horizontalBounds(
  widget: Gtk.Widget,
  relativeTo: Gtk.Widget,
): { left: number; right: number } {
  const [ok, bounds] = widget.compute_bounds(relativeTo);
  if (!ok) {
    throw new Error("Essential control has no bounds relative to preferences window");
  }
  return { left: bounds.get_x(), right: bounds.get_x() + bounds.get_width() };
}

export function logDraftGeometry(
  phase: string,
  locale: string,
  content: Gtk.Widget,
  window: Gtk.Widget,
  widgets: { name: string; widget: Gtk.Widget }[],
): void {
  const describe = (widget: Gtk.Widget | null): string => {
    if (widget === null) {
      return "unavailable";
    }
    const [ok, bounds] = widget.compute_bounds(content);
    return ok
      ? `${bounds.get_x()}-${bounds.get_x() + bounds.get_width()} (width=${bounds.get_width()}, allocated=${widget.get_width()})`
      : `unmapped (allocated=${widget.get_width()})`;
  };
  print(
    `LOCALE_GEOMETRY ${phase} ${locale} window=${window.get_width()}x${window.get_height()} content=${describe(content)} ${widgets.map(({ name, widget }) => `${name}=${describe(widget)}`).join(" ")}`,
  );
}
