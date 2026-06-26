export * from './payment.types';
export * from './webhook.types';

export interface ProviderConfig {
  apiKey: string;
  secretKey?: string;
  webhookSecret?: string;
  sandbox?: boolean;
}
