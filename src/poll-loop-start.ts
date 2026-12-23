export function startPoll(
  isCurrent: () => boolean,
  run: () => Promise<void>,
  report: (error: unknown) => void,
): void {
  run().catch((error: unknown) => {
    if (isCurrent()) {
      report(error);
    }
  });
}
