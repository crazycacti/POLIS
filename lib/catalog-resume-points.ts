type StoredPoint<T> = { value: T; storedAt: number };

export class CatalogResumePoints<T> {
  private readonly points = new Map<string, StoredPoint<T>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
  ) {}

  get(key: string): T | null {
    const point = this.points.get(key);
    if (!point) return null;
    this.points.delete(key);
    if (Date.now() - point.storedAt > this.ttlMs) return null;
    this.points.set(key, point);
    return point.value;
  }

  set(key: string, value: T): void {
    this.points.delete(key);
    this.points.set(key, { value, storedAt: Date.now() });
    while (this.points.size > this.maxEntries) {
      const oldest = this.points.keys().next().value;
      if (oldest === undefined) break;
      this.points.delete(oldest);
    }
  }

  clear(): void {
    this.points.clear();
  }

  get size(): number {
    return this.points.size;
  }
}
