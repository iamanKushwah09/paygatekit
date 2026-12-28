import { PayGateEvent } from '../types';

export type EventCallback = (...args: unknown[]) => void;

export class EventEmitter {
  private listeners: Map<string, EventCallback[]> = new Map();

  on(event: PayGateEvent | string, handler: EventCallback): void {
    const existing = this.listeners.get(event) ?? [];
    existing.push(handler);
    this.listeners.set(event, existing);
  }

  off(event: PayGateEvent | string, handler: EventCallback): void {
    const existing = this.listeners.get(event);
    if (!existing) {
      return;
    }
    const filtered = existing.filter((listener) => listener !== handler);
    if (filtered.length === 0) {
      this.listeners.delete(event);
    } else {
      this.listeners.set(event, filtered);
    }
  }

  emit(event: PayGateEvent | string, ...args: unknown[]): void {
    const eventListeners = this.listeners.get(event);
    if (!eventListeners) {
      return;
    }
    for (const handler of [...eventListeners]) {
      try {
        handler(...args);
      } catch {
        // Isolate listener failures so a faulty callback never breaks a completed
        // payment flow or causes callers to mistakenly retry and double-charge.
      }
    }
  }
}
