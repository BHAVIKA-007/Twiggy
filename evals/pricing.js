const PRICE_PER_MILLION_TOKENS = {
  'gemini-3.8-flash': [
    {
      startsOn: null,
      endsOn: '2026-12-31',
      input: 0.75,
      cachedInput: 0.075,
      output: 3.75
    },
    {
      startsOn: '2027-01-01',
      endsOn: null,
      input: 1.5,
      cachedInput: 0.15,
      output: 7.5
    }
  ],
  'gemini-3.5-flash-lite': [
    {
      startsOn: null,
      endsOn: null,
      input: 0.3,
      cachedInput: 0.03,
      output: 2.5
    }
  ]
};

function getRates(modelName, pricingDate) {
  return PRICE_PER_MILLION_TOKENS[modelName]?.find(
    ({ startsOn, endsOn }) =>
      (startsOn === null || pricingDate >= startsOn) &&
      (endsOn === null || pricingDate <= endsOn)
  );
}

function safeTokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function estimateUsageCost(
  usage,
  { billingTier = 'unknown', pricingDate = new Date().toISOString().slice(0, 10) } = {}
) {
  if (!['free', 'paid', 'unknown'].includes(billingTier)) {
    throw new TypeError('billingTier must be free, paid, or unknown');
  }
  const inputTokens = safeTokenCount(usage.inputTokens);
  const outputTokens = safeTokenCount(usage.outputTokens);
  const totalTokens =
    inputTokens === null || outputTokens === null
      ? null
      : inputTokens + outputTokens;
  const rates = getRates(usage.modelName, pricingDate);
  let paidEstimateUsd = null;

  if (rates && inputTokens !== null && outputTokens !== null) {
    const details = usage.inputTokenDetails || {};
    const cacheReadTokens = safeTokenCount(details.cacheReadTokens) || 0;
    const cacheWriteTokens = safeTokenCount(details.cacheWriteTokens) || 0;
    const uncachedTokens =
      safeTokenCount(details.noCacheTokens) ??
      Math.max(0, inputTokens - cacheReadTokens - cacheWriteTokens);
    const estimated =
      (uncachedTokens * rates.input +
        cacheWriteTokens * rates.input +
        cacheReadTokens * rates.cachedInput +
        outputTokens * rates.output) /
      1_000_000;
    paidEstimateUsd = Math.round(estimated * 1e9) / 1e9;
  }

  return {
    modelName: usage.modelName,
    inputTokens,
    outputTokens,
    totalTokens,
    paidEstimateUsd,
    actualCostUsd:
      billingTier === 'free' && rates
        ? 0
        : billingTier === 'paid'
          ? paidEstimateUsd
          : null,
    actualCostInr: billingTier === 'free' && rates ? 0 : null,
    billingTier,
    pricingDate
  };
}

export function estimateRunUsageCost(usages, options = {}) {
  const estimates = usages.map((usage) => estimateUsageCost(usage, options));
  const expectedUsageRecords = options.expectedUsageRecords ?? usages.length;
  const missingUsageRecords =
    Math.max(0, expectedUsageRecords - estimates.length) +
    estimates.filter(
      (usage) => usage.inputTokens === null || usage.outputTokens === null
    ).length;
  const knownInputTokens = estimates.reduce(
    (sum, usage) => sum + (usage.inputTokens ?? 0),
    0
  );
  const knownOutputTokens = estimates.reduce(
    (sum, usage) => sum + (usage.outputTokens ?? 0),
    0
  );
  const knownPaidCosts = estimates
    .map((usage) => usage.paidEstimateUsd)
    .filter((cost) => cost !== null);
  const paidEstimateUsd =
    knownPaidCosts.length === expectedUsageRecords
      ? Math.round(knownPaidCosts.reduce((sum, cost) => sum + cost, 0) * 1e9) /
        1e9
      : null;
  const actualFreeTierCostKnown =
    options.billingTier === 'free' &&
    expectedUsageRecords > 0 &&
    estimates.length === expectedUsageRecords &&
    estimates.every((estimate) => estimate.actualCostInr === 0);

  return {
    inputTokens: knownInputTokens,
    outputTokens: knownOutputTokens,
    totalTokens: knownInputTokens + knownOutputTokens,
    usageRecords: estimates.length,
    missingUsageRecords,
    paidEstimateUsd,
    actualCostUsd:
      actualFreeTierCostKnown
        ? 0
        : options.billingTier === 'paid'
          ? paidEstimateUsd
          : null,
    actualCostInr: actualFreeTierCostKnown ? 0 : null,
    billingTier: options.billingTier || 'unknown',
    models: estimates
  };
}
