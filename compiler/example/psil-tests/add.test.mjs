// Simple test case for if:v/Add@1 — verifies independent case execution.
const input = JSON.parse(process.env.PSIL_CASE_INPUT || '{}');
const output = { sum: (input.a || 0) + (input.b || 0) };
process.stdout.write(JSON.stringify({ ok: output.sum === 5, output }) + String.fromCharCode(10));
