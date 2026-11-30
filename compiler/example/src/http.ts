import { validateCart, reserveInventory, authorizePayment, confirmOrder, returnAccepted, mapPaymentDeclined, recordPending, returnDeferred } from './order.js';
import { normalizeEmail, findAccount, issueAndPersistToken, sendResetMail, returnResetAccepted, normalizeEmailUnknown, findAccountUnknown, returnResetIgnored } from './password.js';
import { parseStatement, validateRows, importRows, parseStatementInvalid, validateRowsInvalid, rejectImport } from './billing.js';

/**
 * HTTP POST /api/orders
 * @psil.module runtime:commerce/CheckoutEntry
 * @psil.symbol submitOrderHandler
 * @psil.when user submits checkout form
 * @psil.from http:POST /api/orders
 * @psil.contract contract:ordering/SubmitOrderCommand@1
 * @psil.to stage:ordering/submit-order/validate-cart
 * @psil.consumer feature:ordering/submit-order
 * @psil.state resource:session/State read
 * @psil.explain Web 入口把请求转成订单提交流程并驱动后续 Stage。
 */
export async function submitOrderHandler(request: any, deps: any) {
  const cart = validateCart(request.order);
  await reserveInventory(cart, deps.inventory);
  const payment = await authorizePayment(cart, deps.payments);
  if (payment.declined) return mapPaymentDeclined(payment.error);
  if (payment.timedOut) { await recordPending(cart, deps.outbox); return returnDeferred(cart); }
  await confirmOrder(cart, deps.repo);
  return returnAccepted(cart);
}

/** HTTP POST /password-reset/request */
export async function resetPasswordHandler(request: any, deps: any) {
  const email = normalizeEmail(request);
  const account = await findAccount(email, deps.accounts);
  if (!account) { normalizeEmailUnknown(request); await findAccountUnknown(email, deps.accounts); return returnResetIgnored(); }
  const token = await issueAndPersistToken(account, deps.tokens);
  await sendResetMail(account, token, deps.mailer);
  return returnResetAccepted();
}

/** FILE billing.statement.uploaded */
export async function importStatementHandler(command: any, deps: any) {
  const rows = await parseStatement(command, deps.blob);
  const valid = validateRows(rows);
  if (!valid.length) {
    const raw = await parseStatementInvalid(command, deps.blob);
    const errors = validateRowsInvalid(raw);
    return rejectImport(errors);
  }
  await importRows(valid, deps.repo);
  return { status: 200, accepted: valid.length };
}
