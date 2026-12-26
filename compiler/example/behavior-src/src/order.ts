export type OrderStatus = 'draft' | 'submitted' | 'paid' | 'cancelled';

export interface Order {
  id: string;
  status: OrderStatus;
  total: number;
  note?: string;
}

export class AlreadyPaidError extends Error {}
export class NotSubmittedError extends Error {}

/** 守卫：只有已提交的订单可以进入支付。 */
export function assertPayable(order: Order): void {
  switch (order.status) {
    case 'submitted':
      return;
    case 'paid':
      throw new AlreadyPaidError(order.id);
    case 'draft':
      throw new NotSubmittedError(order.id);
  }
}

export function describeOrder(order: Order): string {
  return `${order.id}:${order.status}`;
}
