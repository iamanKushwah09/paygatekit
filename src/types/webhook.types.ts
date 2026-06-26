export interface WebhookEvent {
  provider: string;
  event: string;
  data: unknown;
  verified: boolean;
}
