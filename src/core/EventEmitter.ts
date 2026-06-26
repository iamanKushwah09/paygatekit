export type EventCallback = (...args: any[]) => void;

export class EventEmitter {
  private listeners: Record<string, EventCallback[]> = {};

  on(event: string, handler: EventCallback): void {
    if (!this.listeners[event]) {
      this.listeners[event] = [];
    }
    this.listeners[event].push(handler);
  }

  emit(event: string, ...args: any[]): void {
    const eventListeners = this.listeners[event];
    if (eventListeners) {
      eventListeners.forEach((handler) => handler(...args));
    }
  }
}
