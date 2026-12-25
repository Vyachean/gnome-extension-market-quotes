// Minimal typings for the GdkX11 members the provider fixture uses; @girs/gdkx11-4.0 is not installed.
// Runtime is GDK_BACKEND=x11, so the popup surface really is an X11Surface with an XID.
declare module "gi://GdkX11" {
  export class X11Surface {
    /** The X11 window ID of this surface (gdk_x11_surface_get_xid). */
    public get_xid(): number;
  }

  const GdkX11: {
    X11Surface: typeof X11Surface;
  };
  export default GdkX11;
}
