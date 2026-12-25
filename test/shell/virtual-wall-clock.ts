/**
 * Test-only driver: production receipts read the global Date (`new Date()` in PollLoop), so a
 * virtual clock is installed for the duration of a run and the previous Date is restored after it.
 */
export function installVirtualWallClock(wall: () => number): () => void {
  const RealDate = Date;
  class VirtualDate extends RealDate {
    public constructor(value?: number | string | Date) {
      super(value ?? wall());
    }
    public static override now(): number {
      return wall();
    }
  }
  Reflect.set(globalThis, "Date", VirtualDate);
  return () => {
    Reflect.set(globalThis, "Date", RealDate);
  };
}
