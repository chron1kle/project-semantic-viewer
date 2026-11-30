/**
 * @psil.stage stage:identity/reset-password/normalize-email
 * @psil.scenario scenario:identity/reset-password/success
 * @psil.implements feature:identity/normalize-email
 * @psil.symbol normalizeEmail
 * @psil.input contract:identity/ResetRequest@1
 * @psil.explain 标准化邮箱，避免大小写与空格造成的重复查询。
 */
export function normalizeEmail(request: any) { return String(request.email || '').trim().toLowerCase(); }

/**
 * @psil.stage stage:identity/reset-password/find-account
 * @psil.scenario scenario:identity/reset-password/success
 * @psil.implements feature:identity/find-account
 * @psil.symbol findAccount
 * @psil.reads resource:db/accounts
 * @psil.explain 按标准化邮箱查找账号。
 */
export async function findAccount(email: string, accounts: any) { return accounts.findByEmail(email); }

/**
 * @psil.stage stage:identity/reset-password/issue-and-persist-token
 * @psil.scenario scenario:identity/reset-password/success
 * @psil.implements feature:identity/issue-reset-token
 * @psil.symbol issueAndPersistToken
 * @psil.writes resource:db/accounts
 * @psil.explain 生成一次性令牌并保存 Hash 与有效期。
 */
export async function issueAndPersistToken(account: any, tokens: any) { const token = tokens.create(account.id, 900); await tokens.saveHash(token); return token; }

/**
 * @psil.stage stage:identity/reset-password/send-reset-mail
 * @psil.scenario scenario:identity/reset-password/success
 * @psil.implements feature:identity/send-reset-mail
 * @psil.symbol sendResetMail
 * @psil.effect effect:identity/reset-mail-requested
 * @psil.explain 通过邮件端口发送重置链接。
 */
export async function sendResetMail(account: any, token: string, mailer: any) { return mailer.send(account.email, token); }

/**
 * @psil.stage stage:identity/reset-password/return-202
 * @psil.scenario scenario:identity/reset-password/success
 * @psil.implements feature:http/return-reset-accepted
 * @psil.symbol returnResetAccepted
 * @psil.output contract:identity/ResetAccepted@1
 * @psil.explain 无论账号是否存在都返回相同响应，避免账号枚举。
 */
export function returnResetAccepted() { return { status: 202, body: { status: 'ACCEPTED' } }; }

/**
 * @psil.stage stage:identity/reset-password/normalize-email-unknown
 * @psil.scenario scenario:identity/reset-password/account-not-found
 * @psil.implements feature:identity/normalize-email
 * @psil.symbol normalizeEmailUnknown
 * @psil.explain 未知账号场景的标准化步骤。
 */
export function normalizeEmailUnknown(request: any) { return String(request.email || '').trim().toLowerCase(); }

/**
 * @psil.stage stage:identity/reset-password/find-account-unknown
 * @psil.scenario scenario:identity/reset-password/account-not-found
 * @psil.implements feature:identity/find-account
 * @psil.symbol findAccountUnknown
 * @psil.reads resource:db/accounts
 * @psil.explain 查询不到账号时进入不枚举分支。
 */
export async function findAccountUnknown(email: string, accounts: any) { return accounts.findByEmail(email) || null; }

/**
 * @psil.stage stage:identity/reset-password/return-202-no-enumeration
 * @psil.scenario scenario:identity/reset-password/account-not-found
 * @psil.implements feature:http/return-reset-accepted
 * @psil.symbol returnResetIgnored
 * @psil.output contract:identity/ResetAccepted@1
 * @psil.explain 返回与账号存在时完全相同的响应。
 */
export function returnResetIgnored() { return { status: 202, body: { status: 'ACCEPTED' } }; }
