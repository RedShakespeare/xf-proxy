import assert from "node:assert/strict";
import test from "node:test";
import {
  parseTargetModels,
  rewriteClaudeCodeBody,
  rewriteCodexBody,
} from "../src/rewrite.js";

test("rewrites astron-code-latest requests", () => {
  const original = {
    model: "astron-code-latest",
    messages: [{ role: "user", content: "hello" }],
  };

  const result = rewriteClaudeCodeBody(original);

  assert.equal(result.changed, true);
  assert.deepEqual(result.body.thinking, {
    type: "enabled",
    budget_tokens: 32000,
  });
  assert.deepEqual(result.body.options, {
    enable_thinking: true,
  });
  assert.equal(result.body.reasoning_effort, "max");
  assert.equal(original.thinking, undefined);
});

test("rewrites xopglm52 requests with uppercase Model", () => {
  const result = rewriteClaudeCodeBody({
    Model: "xopglm52",
    options: { temperature: 0.2 },
  });

  assert.equal(result.changed, true);
  assert.deepEqual(result.body.options, {
    temperature: 0.2,
    enable_thinking: true,
  });
});

test("does not rewrite other models", () => {
  const original = { model: "claude-sonnet-4-20250514" };
  const result = rewriteClaudeCodeBody(original);

  assert.equal(result.changed, false);
  assert.equal(result.body, original);
});

test("supports custom target model env parsing", () => {
  const targetModels = parseTargetModels("foo, bar");
  const result = rewriteClaudeCodeBody(
    { model: "bar" },
    { targetModels, budgetTokens: 1234 },
  );

  assert.equal(result.changed, true);
  assert.deepEqual(result.body.thinking, {
    type: "enabled",
    budget_tokens: 1234,
  });
});

test("rewrites Codex Responses API bodies", () => {
  const original = {
    model: "gpt-5.5",
    input: "hello",
    reasoning: { summary: "auto" },
    options: { temperature: 0.1 },
  };

  const result = rewriteCodexBody(original);

  assert.equal(result.changed, true);
  assert.deepEqual(result.body.thinking, {
    type: "enabled",
    budget_tokens: 32000,
  });
  assert.deepEqual(result.body.options, {
    temperature: 0.1,
    enable_thinking: true,
  });
  assert.equal(result.body.reasoning_effort, "max");
  assert.deepEqual(result.body.reasoning, {
    summary: "auto",
    effort: "max",
  });
  assert.equal(original.reasoning.effort, undefined);
});

test("does not rewrite Codex bodies for non-target models", () => {
  const original = { model: "other-model", input: "hello" };
  const result = rewriteCodexBody(original);

  assert.equal(result.changed, false);
  assert.equal(result.body, original);
});
