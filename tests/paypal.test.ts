import { PayGateKit } from '../src/core/PayGateKit';
import { InvalidConfigError, PaymentFailedError, RefundError } from '../src/utils/errors';
import axios from 'axios';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('PayPal Provider', () => {
  let paygate: PayGateKit;

  beforeEach(() => {
    jest.clearAllMocks();
    paygate = new PayGateKit('paypal', { apiKey: 'client_id', secretKey: 'secret_123', sandbox: true });
  });

  test('throws InvalidConfigError if config missing', () => {
    expect(() => new PayGateKit('paypal', {} as any)).toThrow(InvalidConfigError);
  });

  test('createPayment success', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'token_123', expires_in: 3600 } });
    mockedAxios.post.mockResolvedValueOnce({ data: { id: 'order_123', status: 'CREATED' } });

    const result = await paygate.createPayment({ amount: 1000, currency: 'USD' });
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('order_123');
  });

  test('createPayment failure throws PaymentFailedError', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'token_123', expires_in: 3600 } });
    mockedAxios.post.mockRejectedValueOnce({ response: { data: { message: 'Failed' } } });

    await expect(paygate.createPayment({ amount: 1000, currency: 'USD' })).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment success', async () => {
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'token_123', expires_in: 3600 } });
    mockedAxios.post.mockResolvedValueOnce({ data: { id: 'refund_123', status: 'COMPLETED', amount: { value: '5.00', currency_code: 'USD' } } });

    const result = await paygate.refundPayment({ paymentId: 'cap_123', amount: 500 });
    expect(result.success).toBe(true);
  });
});
