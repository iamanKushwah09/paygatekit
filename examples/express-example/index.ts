import express from 'express';
import { PayGateKit } from 'paygatekit';

const app = express();

const paygate = new PayGateKit('stripe', {
  apiKey: 'pk_test_...',
  secretKey: 'sk_test_...',
  webhookSecret: 'whsec_...',
});

app.post('/create-payment', express.json(), async (req, res) => {
  try {
    const payment = await paygate.createPayment({
      amount: 1000,
      currency: 'usd',
    });
    res.json(payment);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  try {
    const event = paygate.verifyWebhook(req.body.toString(), sig as string);
    console.log('Verified Webhook:', event);
    res.send('Success');
  } catch (err: any) {
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});

app.listen(3000, () => console.log('Server running on port 3000'));
