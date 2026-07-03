const DEFAULT_TARGET_MODELS = new Set(["astron-code-latest", "xopglm52"]);

export function parseTargetModels(value) {
  if (!value) {
    return DEFAULT_TARGET_MODELS;
  }

  const models = value
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);

  return new Set(models.length > 0 ? models : DEFAULT_TARGET_MODELS);
}

export function rewriteClaudeCodeBody(body, options = {}) {
  const targetModels = options.targetModels ?? DEFAULT_TARGET_MODELS;
  const budgetTokens = options.budgetTokens ?? 32000;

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
  rewritten.reasoning_effort = "max";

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
