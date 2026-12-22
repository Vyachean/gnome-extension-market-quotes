import type Gtk from "gi://Gtk";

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
