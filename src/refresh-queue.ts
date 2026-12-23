/** Bounded by the current target URL set; duplicate refreshes coalesce. */
export class RefreshQueue {
  private readonly urls = new Set<string>();
  private ordinaryNext = true;

  public enqueue(url: string): void {
    this.urls.add(url);
  }

  public retain(urls: ReadonlySet<string>): void {
    for (const url of this.urls) {
      if (!urls.has(url)) {
        this.urls.delete(url);
      }
    }
  }

  public delete(url: string): void {
    this.urls.delete(url);
  }

  public has(url: string): boolean {
    return this.urls.has(url);
  }

  public values(): readonly string[] {
    return [...this.urls];
  }

  public take(ordinaryUrl?: string): string | undefined {
    const queued = this.urls.values().next().value;
    if (queued === undefined) {
      return ordinaryUrl;
    }
    if (ordinaryUrl !== undefined && this.ordinaryNext) {
      this.ordinaryNext = false;
      if (this.urls.has(ordinaryUrl)) {
        this.urls.delete(ordinaryUrl);
        this.ordinaryNext = true;
      }
      return ordinaryUrl;
    }
    this.urls.delete(queued);
    this.ordinaryNext = true;
    return queued;
  }

  public clear(): void {
    this.urls.clear();
    this.ordinaryNext = true;
  }
}
