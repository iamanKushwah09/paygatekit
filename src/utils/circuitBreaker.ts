export type CircuitState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerConfig {
  /** Consecutive failures required to open the circuit. Default: 5 */
  failureThreshold?: number;
  /** Cooldown period in ms before allowing a probe request. Default: 30000 */
  resetTimeoutMs?: number;
  /** Optional callback fired when circuit state changes. */
  onStateChange?: (from: CircuitState, to: CircuitState) => void;
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt = 0;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly onStateChange?: (from: CircuitState, to: CircuitState) => void;

  constructor(config?: CircuitBreakerConfig) {
    this.failureThreshold = Math.max(1, Math.floor(config?.failureThreshold ?? 5));
    this.resetTimeoutMs = Math.max(100, Math.floor(config?.resetTimeoutMs ?? 30000));
    this.onStateChange = config?.onStateChange;
  }

  getState(): CircuitState {
    if (this.state === 'open' && Date.now() - this.openedAt >= this.resetTimeoutMs) {
      this.transition('half_open');
    }
    return this.state;
  }

  canExecute(): boolean {
    return this.getState() !== 'open';
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    if (this.state !== 'closed') {
      this.transition('closed');
    }
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.state === 'half_open' || this.consecutiveFailures >= this.failureThreshold) {
      this.openedAt = Date.now();
      this.transition('open');
    }
  }

  reset(): void {
    this.consecutiveFailures = 0;
    this.openedAt = 0;
    if (this.state !== 'closed') {
      this.transition('closed');
    }
  }

  private transition(next: CircuitState): void {
    if (this.state === next) {
      return;
    }
    const prev = this.state;
    this.state = next;
    try {
      this.onStateChange?.(prev, next);
    } catch {
      // Never allow state-change observer errors to disrupt payment execution.
    }
  }
}
