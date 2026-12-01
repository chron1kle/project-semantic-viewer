import { Order } from './order';

export enum PaymentStatus {
  Authorized = 'authorized',
  Declined = 'declined',
  TimedOut = 'timedOut',
}

export interface Payment {
  status: PaymentStatus;
  providerRef?: string;
}

export interface Gateway {
  charge(order: Order): Payment;
}

export function mapPaymentDeclined(payment: Payment) {
  return { declined: true, ref: payment.providerRef };
}

function save(order: Order): void {
  void order;
}

function audit(message: string): void {
  console.log(message);
}

export function authorizePayment(order: Order, gateway: Gateway) {
  const payment = gateway.charge(order);
  if (payment.status === PaymentStatus.Declined) {
    audit('declined');
    return mapPaymentDeclined(payment);
  } else if (payment.status === PaymentStatus.TimedOut) {
    return { pending: true };
  } else if (payment.status === PaymentStatus.Authorized) {
    order.status = 'paid';
    save(order);
    return payment;
  }
  console.log('unexpected', payment);
  return payment;
}
