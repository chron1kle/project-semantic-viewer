/**
 * @psil.stage stage:billing/import-statement/parse-file
 * @psil.scenario scenario:billing/import-statement/success
 * @psil.implements feature:billing/parse-statement
 * @psil.symbol parseStatement
 * @psil.input contract:billing/ImportCommand@1
 * @psil.explain 从文件存储读取账单文件并解析为行记录。
 */
export async function parseStatement(command: any, blob: any) { return blob.read(command.file); }

/**
 * @psil.stage stage:billing/import-statement/validate-rows
 * @psil.scenario scenario:billing/import-statement/success
 * @psil.implements feature:billing/validate-rows
 * @psil.symbol validateRows
 * @psil.explain 校验金额、日期与租户归属。
 */
export function validateRows(rows: any[]) { return rows.filter((r) => r.amount > 0 && r.date); }

/**
 * @psil.stage stage:billing/import-statement/import-rows
 * @psil.scenario scenario:billing/import-statement/success
 * @psil.implements feature:billing/persist-rows
 * @psil.symbol importRows
 * @psil.writes resource:db/statements
 * @psil.effect effect:billing/rows-imported
 * @psil.explain 批量写入账单行并生成导入报告。
 */
export async function importRows(rows: any[], repo: any) { return repo.insertMany(rows); }

/**
 * @psil.stage stage:billing/import-statement/reject-import
 * @psil.scenario scenario:billing/import-statement/invalid-row
 * @psil.implements feature:billing/reject-import
 * @psil.symbol rejectImport
 * @psil.effect effect:billing/import-rejected
 * @psil.explain 发现非法行时拒绝整个导入并返回错误报告。
 */
export function rejectImport(errors: any[]) { return { status: 422, rejected: errors.length }; }

/**
 * @psil.stage stage:billing/import-statement/parse-file-invalid
 * @psil.scenario scenario:billing/import-statement/invalid-row
 * @psil.implements feature:billing/parse-statement
 * @psil.symbol parseStatementInvalid
 * @psil.input contract:billing/ImportCommand@1
 * @psil.explain 非法导入场景的解析步骤。
 */
export async function parseStatementInvalid(command: any, blob: any) { return blob.read(command.file); }

/**
 * @psil.stage stage:billing/import-statement/validate-rows-invalid
 * @psil.scenario scenario:billing/import-statement/invalid-row
 * @psil.implements feature:billing/validate-rows
 * @psil.symbol validateRowsInvalid
 * @psil.failure InvalidAmount -> outcome:billing/import-rejected
 * @psil.explain 校验失败并生成错误行列表。
 */
export function validateRowsInvalid(rows: any[]) { return rows.filter((r) => !(r.amount > 0)); }
