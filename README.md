# PayGateKit

![npm](https://img.shields.io/npm/v/paygatekit)
![license](https://img.shields.io/npm/l/paygatekit)
![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue)

Universal payment gateway SDK — Stripe, Razorpay, and PayPal unified into a single elegant package.

## Features

- **Unified API**: One interface to rule them all (Stripe, Razorpay, PayPal)
- **TypeScript First**: Full type safety and intellisense
- **Framework Agnostic**: Works flawlessly with Express, NestJS, Next.js, and vanilla Node
- **Zero Required Dependencies**: Lightweight, tree-shakeable. Providers are peer dependencies.
- **Webhook Verification**: Built-in simple webhook verification

## Installation

```bash
npm install paygatekit
```

Then, install the peer dependency for the provider you want to use:

```bash
# For Stripe
npm install stripe

# For Razorpay
npm install razorpay
```
*(PayPal uses REST API and requires no extra SDK).*

## Quick Start

```typescript
import { PayGateKit } from 'paygatekit';

const paygate = new PayGateKit('stripe', {
  apiKey: 'pk_test_...',
  secretKey: 'sk_test_...',
});

const payment = await paygate.createPayment({
  amount: 2500, // $25.00
  currency: 'USD',
  description: 'Test Payment'
});
console.log(payment.paymentId);
```

## Providers

### Stripe
Uses the official `stripe` package. `createPayment` creates a PaymentIntent. `capturePayment` captures it.

### Razorpay
Uses the official `razorpay` package. `createPayment` creates an Order.

### PayPal
Uses PayPal's REST API. Ensure `sandbox: true` is passed for testing.

## API Reference

### `new PayGateKit(provider, config)`
Creates a new SDK instance.

### `createPayment(options)`
Creates a payment/order with the provider.

### `capturePayment(paymentId)`
Captures an authorized payment.

### `refundPayment(options)`
Initiates a refund.

### `verifyWebhook(payload, signature)`
Synchronously verifies an incoming webhook request and returns the normalized event. Supported for **Stripe** and **Razorpay** (uses constant-time HMAC-SHA256 verification).

### `verifyWebhookAsync(payload, signature, headers?)`
Asynchronously verifies an incoming webhook request. **Required for PayPal** — calls PayPal's `/v1/notifications/verify-webhook-signature` endpoint using `config.webhookSecret` (your PayPal Webhook ID) and PayPal transmission headers.

```typescript
const event = await paygate.verifyWebhookAsync(rawBody, req.headers['paypal-transmission-sig'] as string, req.headers);
```

### Events
```typescript
const onCreated = (result: unknown) => console.log(result);
paygate.on('payment.created', onCreated);
paygate.off('payment.created', onCreated);
```

## Framework Examples

### Express.js

```typescript
import express from 'express';
import { PayGateKit } from 'paygatekit';

const app = express();
const paygate = new PayGateKit('stripe', { secretKey: 'sk_test' });

app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = paygate.verifyWebhook(req.body.toString(), req.headers['stripe-signature'] as string);
    res.json({ success: true, event });
  } catch (err) {
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});
```

### Next.js (App Router)
See `examples/nextjs-example/route.ts`.

### NestJS
See `examples/nestjs-example/payment.service.ts`.

### Plain Node.js
Works out of the box in standard Node environments.

## Advanced Production Features

### Retry with Exponential Backoff & Circuit Breaker
Opt in via `ProviderConfig`. Write operations (`createPayment`, `refundPayment`) only retry when `idempotencyKey` is provided to guarantee zero double charges.

```typescript
import { PayGateKit, InMemoryIdempotencyStore } from 'paygatekit';

const paygate = new PayGateKit('stripe', {
  secretKey: process.env.STRIPE_SECRET_KEY!,
  webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
  retry: { maxRetries: 2, initialDelayMs: 250, maxDelayMs: 3000, jitter: true },
  circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 30000 },
  webhookIdempotencyStore: new InMemoryIdempotencyStore(), // Use Redis in multi-instance prod
  onRequest: (t) => console.log(t.provider, t.operation, t.durationMs, t.success),
});
```

### Webhook Dispatcher with Replay Protection
```typescript
paygate.onWebhook('payment_intent.succeeded', async (event) => {
  console.log('Payment succeeded:', event.data);
});

const { event, duplicate, handlersInvoked } = await paygate.handleWebhook(
  rawBody,
  signature,
  req.headers
);
```

### Multi-Provider Currency Routing & Safe Failover
```typescript
import { PayGateKit, PayGateRouter } from 'paygatekit';

const router = new PayGateRouter({
  providers: { stripe, razorpay, paypal },
  currencyRoutes: { INR: 'razorpay', USD: 'stripe' },
  defaultProvider: 'stripe',
  fallbackOrder: ['stripe', 'paypal'],
});

const payment = await router.createPayment({ amount: 5000, currency: 'INR' });
```

## Error Handling
Custom error classes exported: `PaymentFailedError`, `InvalidConfigError`, `ValidationError`, `WebhookVerificationError`, `RefundError`, `ProviderNotFoundError`, `CircuitOpenError`.

## TypeScript Types
Exports `PaymentOptions`, `PaymentResult`, `RefundOptions`, `WebhookEvent`.

## Contributing
See `CONTRIBUTING.md`.

## License
MIT License.
