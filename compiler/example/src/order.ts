/**
 * @psil.stage stage:ordering/submit-order/validate-cart
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:ordering/submit-order
 * @psil.symbol validateCart
 * @psil.input contract:ordering/SubmitOrderCommand@1
 * @psil.branch !order.lines?.length
 * @psil.explain 验证购物车非空并计算最终金额。
 */
export function validateCart(order: any) { if (!order.lines?.length) throw new Error('CartEmpty'); return order; }

/**
 * @psil.stage stage:ordering/submit-order/reserve-inventory
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:inventory/reserve
 * @psil.symbol reserveInventory
 * @psil.effect effect:inventory/reserved
 * @psil.explain 通过库存端口预留本次订单所需库存。
 */
export async function reserveInventory(order: any, inventory: any) { return inventory.reserve(order.lines); }

/**
 * @psil.stage stage:ordering/submit-order/authorize-payment
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:payment/authorize
 * @psil.symbol authorizePayment
 * @psil.input contract:ordering/SubmitOrderCommand@1
 * @psil.effect effect:payment/authorization-requested
 * @psil.failure PaymentDeclined -> outcome:ordering/payment-declined
 * @psil.failure Timeout -> outcome:ordering/payment-pending
 * @psil.explain 使用订单 ID 作为幂等键，不在本阶段捕获资金。
 */
export async function authorizePayment(order: any, payments: any) { return payments.authorize(order.id, order.total); }

/**
 * @psil.stage stage:ordering/submit-order/confirm-order
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:ordering/confirm-order
 * @psil.symbol confirmOrder
 * @psil.writes resource:db/orders
 * @psil.effect effect:ordering/order-confirmed
 * @psil.explain 将订单状态从 DRAFT 转换为 CONFIRMED，并写入持久化存储。
 */
export async function confirmOrder(order: any, repo: any) { order.confirm(); await repo.save(order); }

/**
 * @psil.stage stage:ordering/submit-order/return-accepted
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:http/return-order-accepted
 * @psil.symbol returnAccepted
 * @psil.output contract:ordering/SubmitOrderAccepted@1
 * @psil.explain 返回 HTTP 202 和订单 ID。
 */
export function returnAccepted(order: any) { return { status: 202, body: { orderId: order.id } }; }

/**
 * @psil.stage stage:ordering/payment-declined/map-error
 * @psil.scenario scenario:ordering/submit-order/payment-declined
 * @psil.implements feature:payment/map-decline
 * @psil.symbol mapPaymentDeclined
 * @psil.output contract:ordering/PaymentDeclined@1
 * @psil.explain 将支付拒绝映射为外部可区分的 422 错误。
 */
export function mapPaymentDeclined(error: any) { return { status: 422, errorCode: 'PAYMENT_DECLINED', reason: error?.code }; }

/**
 * @psil.stage stage:ordering/payment-timeout/record-pending
 * @psil.scenario scenario:ordering/submit-order/payment-timeout
 * @psil.implements feature:payment/record-pending
 * @psil.symbol recordPending
 * @psil.writes resource:db/outbox
 * @psil.effect effect:payment/retry-scheduled
 * @psil.explain 将支付重试任务写入 Outbox。
 */
export async function recordPending(order: any, outbox: any) { await outbox.append({ type: 'RetryPayment', orderId: order.id }); }

/**
 * @psil.stage stage:ordering/payment-timeout/return-deferred
 * @psil.scenario scenario:ordering/submit-order/payment-timeout
 * @psil.implements feature:http/return-payment-pending
 * @psil.symbol returnDeferred
 * @psil.output contract:ordering/PaymentPending@1
 * @psil.explain 返回 202，表示请求已接受但结果延迟。
 */
export function returnDeferred(order: any) { return { status: 202, body: { orderId: order.id, status: 'PAYMENT_PENDING' } }; }
