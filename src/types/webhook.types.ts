export interface WebhookEvent {
  provider: string;
  event: string;
  data: unknown;
  verified: boolean;
}

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export type WebhookHandler = (event: WebhookEvent) => Promise<void> | void;

export interface WebhookHandleResult {
  event: WebhookEvent;
  duplicate: boolean;
  handlersInvoked: number;
}
