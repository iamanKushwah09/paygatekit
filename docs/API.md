# API Reference

Please refer to `src/types/index.ts` for detailed type definitions.

### `class PayGateKit`
The main entry point for the SDK.

#### Methods:
- `createPayment(options: PaymentOptions): Promise<PaymentResult>`
- `capturePayment(paymentId: string): Promise<PaymentResult>`
- `refundPayment(options: RefundOptions): Promise<PaymentResult>`
- `getPayment(paymentId: string): Promise<PaymentResult>`
- `verifyWebhook(payload: string, signature: string): WebhookEvent`
- `on(event: string, handler: Function): void`

### Errors
- `PayGateError`: Base error
- `PaymentFailedError`
- `InvalidConfigError`
- `WebhookVerificationError`
- `RefundError`
