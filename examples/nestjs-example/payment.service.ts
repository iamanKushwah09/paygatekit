import { Injectable } from '@nestjs/common';
import { PayGateKit } from 'paygatekit';

@Injectable()
export class PaymentService {
  private paygate: PayGateKit;

  constructor() {
    this.paygate = PayGateKit.create('paypal', {
      apiKey: process.env.PAYPAL_CLIENT_ID!,
      secretKey: process.env.PAYPAL_SECRET!,
      sandbox: true,
    });
  }

  async createOrder(amount: number) {
    return this.paygate.createPayment({
      amount,
      currency: 'USD',
    });
  }
  
  async captureOrder(orderId: string) {
    return this.paygate.capturePayment(orderId);
  }
}
