const DEFAULT_CLAUDE_TARGET_MODEL_NAMES = ["astron-code-latest", "xopglm52"];
export const DEFAULT_CODEX_TARGET_MODEL_NAMES = [
  ...DEFAULT_CLAUDE_TARGET_MODEL_NAMES,
  "gpt-5.5",
];

export function parseTargetModels(
  value,
  fallbackModels = DEFAULT_CLAUDE_TARGET_MODEL_NAMES,
) {
  if (!value) {
    return new Set(fallbackModels);
  }

  const models = value
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);

  return new Set(models.length > 0 ? models : fallbackModels);
}

export function rewriteClaudeCodeBody(body, options = {}) {
  return rewriteThinkingBody(body, options);
}

export function rewriteCodexBody(body, options = {}) {
  const result = rewriteThinkingBody(body, {
    ...options,
    targetModels:
      options.targetModels ?? new Set(DEFAULT_CODEX_TARGET_MODEL_NAMES),
  });

  if (!result.changed) {
    return result;
  }

  const reasoningEffort = options.reasoningEffort ?? "max";
  if (!isPlainObject(result.body.reasoning)) {
    result.body.reasoning = {};
  }
  result.body.reasoning.effort = reasoningEffort;

  return result;
}

function rewriteThinkingBody(body, options = {}) {
  const targetModels = options.targetModels ??
    new Set(DEFAULT_CLAUDE_TARGET_MODEL_NAMES);
  const budgetTokens = options.budgetTokens ?? 32000;
  const reasoningEffort = options.reasoningEffort ?? "max";

  if (!isPlainObject(body)) {
    return { body, changed: false };
  }

  const model = body.model ?? body.Model;
  if (!targetModels.has(model)) {
    return { body, changed: false };
  }

  const rewritten = structuredClone(body);
  rewritten.thinking = {
    type: "enabled",
    budget_tokens: budgetTokens,
  };

  if (!isPlainObject(rewritten.options)) {
    rewritten.options = {};
  }
  rewritten.options.enable_thinking = true;
  rewritten.reasoning_effort = reasoningEffort;

  return { body: rewritten, changed: true };
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
