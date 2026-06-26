import { PayGateKit } from 'paygatekit';
import { NextRequest, NextResponse } from 'next/server';

const paygate = new PayGateKit('razorpay', {
  apiKey: process.env.RAZORPAY_KEY_ID!,
  secretKey: process.env.RAZORPAY_KEY_SECRET!,
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET!,
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const payment = await paygate.createPayment({
      amount: body.amount,
      currency: 'INR',
    });
    return NextResponse.json(payment);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
