import { Order, AlreadyPaidError } from './order';
import { Payment, PaymentStatus } from './payment';

export type Shape = { kind: 'circle'; r: number } | { kind: 'square'; side: number };

function track(name: string): void {
  console.log(name);
}
function refund(order: Order): void {
  void order;
}
function charge(order: Order): void {
  void order;
}
function cancel(order: Order): void {
  void order;
}

// 判别式写法：=== / !== / == / 反向 / 枚举成员
export function eqForms(order: Order, payment: Payment): string {
  if (order.status === 'paid') {
    refund(order);
  }
  if (order.status !== 'draft') {
    charge(order);
  }
  if (order.status == 'cancelled') {
    cancel(order);
  }
  if ('submitted' === order.status) {
    charge(order);
  }
  if (payment.status === PaymentStatus.Declined) {
    refund(order);
  }
  return 'x';
}

// switch + 枚举成员，并有一个取值域内没处理的状态
export function switchForms(payment: Payment): number {
  switch (payment.status) {
    case PaymentStatus.Authorized:
      return 1;
    case PaymentStatus.Declined:
      return 2;
  }
  return 0;
}

// 判别联合的 kind
export function shapeArea(shape: Shape): number {
  if (shape.kind === 'circle') {
    return shape.r * shape.r * 3;
  }
  return shape.side * shape.side;
}

// instanceof / typeof / in
export function guardForms(err: unknown, value: string | number, order: Order | { legacy: true }): string {
  if (err instanceof AlreadyPaidError) {
    return 'paid';
  }
  if (typeof value === 'string') {
    track('string');
    return value;
  }
  if ('legacy' in order) {
    refund(order as unknown as Order);
  }
  return 'other';
}

// nullish / present：x == null、x != null、x?.y、if (x)、if (x.opt)、!x
export function nullishForms(order: Order | undefined): string {
  if (order == null) {
    return 'none';
  }
  if (order.note != null) {
    track('note');
  }
  if (order.note) {
    charge(order);
  }
  if (!order.note) {
    cancel(order);
  }
  if (order?.note?.length) {
    refund(order);
  }
  return 'ok';
}

// && / || / ! 拆成原子
export function composite(order: Order, payment: Payment): string {
  if (order.status === 'paid' && payment.status === PaymentStatus.Declined) {
    refund(order);
  }
  if (!(order.status === 'draft') || order.total > 100) {
    charge(order);
  }
  return 'x';
}

// 一层 const 别名与解构
export function aliasForms(order: Order, payment: Payment): string {
  const s = order.status;
  if (s === 'paid') {
    refund(order);
  }
  const { status } = payment;
  if (status === PaymentStatus.TimedOut) {
    cancel(order);
  }
  return 'x';
}

// 无法识别的条件：不得编造判别式
export function opaque(order: Order, flag: boolean): string {
  if (order.total > 100) {
    charge(order);
  } else {
    cancel(order);
  }
  if (flag) {
    refund(order);
  }
  return 'x';
}

// 折叠：两个 arm 行为一致
export function sameBehavior(flag: boolean, order: Order): string {
  if (flag) {
    charge(order);
  } else {
    charge(order);
  }
  return 'x';
}

// 折叠：只有日志不同
export function logOnly(flag: boolean, order: Order): string {
  if (flag) {
    console.log('flag on');
  } else {
    track('flag off');
  }
  charge(order);
  return 'x';
}

// 折叠：纯守卫（无判别式，只 throw）
export function guardOnly(order: Order | null): string {
  if (!order) {
    throw new Error('order required');
  }
  charge(order);
  return 'x';
}

// 折叠：循环无关键内容
export function loopTrivial(orders: Order[]): number {
  let n = 0;
  for (const o of orders) {
    n += o.total;
  }
  return n;
}

// 保留：arm 行为不同（调用目标不同）但无判别式
export function differs(flag: boolean, order: Order): string {
  if (flag) {
    charge(order);
  } else {
    refund(order);
  }
  return 'x';
}

// 匿名闭包归并到最近的具名外层符号
export function closureRollup(orders: Order[]): number {
  return orders.filter((o) => o.status === 'paid').length;
}

// 状态写入
export function writes(order: Order, payment: Payment): void {
  if (payment.status === PaymentStatus.Authorized) {
    order.status = 'paid';
  } else {
    order.status = 'cancelled';
    order.note = 'declined';
  }
}

// 每方法预算：大量分支
export function bigSwitch(order: Order): number {
  let n = 0;
  if (order.status === 'draft') n++;
  if (order.status === 'submitted') n++;
  if (order.status === 'paid') n++;
  if (order.status === 'cancelled') n++;
  return n;
}

// 未声明接口，但判别了已声明类型 -> candidates
export class Reporter {
  report(order: Order): string {
    if (order.status === 'cancelled') {
      return 'gone';
    }
    return 'live';
  }
}
