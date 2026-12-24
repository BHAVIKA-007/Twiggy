import { createHash, randomUUID } from 'node:crypto';
import { readFile, mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readUIMessageStream } from 'ai';
import mongoose from 'mongoose';
import Dish from '../src/models/dish.js';
import Cart from '../src/models/cart.js';
import Order from '../src/models/order.js';
import OrderConfirmation from '../src/models/order-confirmation.js';
import Restaurant from '../src/models/restaurant.js';
import User from '../src/models/user.js';
import { hashToken } from '../src/services/auth.js';
import { getToolEventsForScoring, scoreIntent } from './scoring.js';
import { estimateRunUsageCost } from './pricing.js';
import { classifyFailure } from './diagnosis.js';
import {
  appendTraceEvent,
  appendTraceResponse,
  appendTraceUserMessage,
  createIntentTrace,
  sanitizeTraceText,
  setTraceFinalState,
  writeIntentTrace
} from './trace.js';

const DEFAULT_BASE_URL = 'http://localhost:3000';
const DEFAULT_REQUEST_INTERVAL_MS = 1000;
const DEFAULT_HTTP_RETRIES = 2;
const DEFAULT_RATE_LIMIT_RETRIES = 4;
const DEFAULT_INTENT_DELAY_MS = 8000;
const MAX_RETRY_DELAY_MS = 30_000;
const DEFAULT_HTTP_TIMEOUT_MS = 120_000;
const MAX_CONVERSATION_TURNS = 6;
const GENERIC_CLARIFICATION_REPLY =
  'Anything suitable within my profile is fine; please choose one option.';
const RESULTS_URL = new URL('./results.json', import.meta.url);
const SUMMARY_URL = new URL('./summary.md', import.meta.url);
const TRACES_URL = new URL('./traces/', import.meta.url);
const INTENTS_URL = new URL('../data/twiggy_genie_v1/intents.json', import.meta.url);
const HINGLISH_URL = new URL('./hinglish.json', import.meta.url);

export class EvaluationError extends Error {
  constructor(category, diagnostics) {
    super(category);
    this.name = 'EvaluationError';
    this.category = category;
    if (diagnostics) this.diagnostics = diagnostics;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getTargetHost(targetUrl) {
  try {
    return new URL(targetUrl).host;
  } catch {
    return null;
  }
}

function redactSensitiveText(value, secrets = []) {
  let text = typeof value === 'string' ? value : String(value ?? '');
  text = text.replace(/\bBearer\s+[^\s,;"']+/gi, 'Bearer [REDACTED]');
  text = text.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]');
  text = text.replace(
    /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    '[REDACTED]'
  );
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    '[REDACTED]'
  );
  text = text.replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    '[REDACTED_EMAIL]'
  );
  text = text.replace(
    /(^|[^\w])([\w-]*(?:api[_ -]?key|key|token|secret|signature)|authorization|approval[_ -]?(?:token|secret|signature)|confirmation[_ -]?id)\s*[:=]\s*["']?[^\s,;"'}]+/gi,
    '$1$2=[REDACTED]'
  );
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  return text;
}

function redactDiagnosticText(value, secrets = []) {
  return redactSensitiveText(value, secrets).slice(0, 500);
}

function makeErrorDiagnostics(error, { step, targetUrl, secrets = [] }) {
  const causeCode =
    typeof error?.cause?.code === 'string' ? error.cause.code : null;
  return {
    name: redactDiagnosticText(error?.name || 'Error', secrets),
    message: redactDiagnosticText(
      error?.message || String(error),
      secrets
    ),
    causeCode: causeCode
      ? redactDiagnosticText(causeCode, secrets)
      : null,
    failingStep: step,
    targetHost: getTargetHost(targetUrl)
  };
}

function getStoredErrorDiagnostics(error, context) {
  const diagnostics = error?.diagnostics;
  if (!isRecord(diagnostics)) return makeErrorDiagnostics(error, context);
  return {
    name: redactDiagnosticText(diagnostics.name || error.name, context.secrets),
    message: redactDiagnosticText(
      diagnostics.message || error.message,
      context.secrets
    ),
    causeCode: diagnostics.causeCode
      ? redactDiagnosticText(diagnostics.causeCode, context.secrets)
      : null,
    failingStep: diagnostics.failingStep || context.step,
    targetHost: diagnostics.targetHost || getTargetHost(context.targetUrl)
  };
}

function positiveInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return parsed;
}

export function parseArguments(argv) {
  const options = {
    ids: null,
    limit: null,
    resultsPath: fileURLToPath(RESULTS_URL),
    tracesPath: resolve(fileURLToPath(TRACES_URL)),
    summaryPath: fileURLToPath(SUMMARY_URL),
    billingTier: process.env.EVAL_BILLING_TIER || 'unknown',
    retryErrors: false,
    rerunFailed: false,
    force: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--ids') {
      const value = argv[++index];
      if (!value) throw new TypeError('--ids requires a comma-separated list');
      options.ids = value.split(',').map((id) => id.trim()).filter(Boolean);
      if (options.ids.length === 0) throw new TypeError('--ids list is empty');
    } else if (argument === '--limit') {
      options.limit = positiveInteger(argv[++index], '--limit');
    } else if (argument === '--results') {
      if (!argv[index + 1]) throw new TypeError('--results requires a path');
      options.resultsPath = resolve(argv[++index]);
    } else if (argument === '--traces') {
      if (!argv[index + 1]) throw new TypeError('--traces requires a path');
      options.tracesPath = resolve(argv[++index]);
    } else if (argument === '--summary') {
      if (!argv[index + 1]) throw new TypeError('--summary requires a path');
      options.summaryPath = resolve(argv[++index]);
    } else if (argument === '--billing-tier') {
      const tier = argv[++index];
      if (!['free', 'paid', 'unknown'].includes(tier)) {
        throw new TypeError('--billing-tier must be free, paid, or unknown');
      }
      options.billingTier = tier;
    } else if (argument === '--retry-errors') {
      options.retryErrors = true;
    } else if (argument === '--rerun-failed') {
      options.rerunFailed = true;
    } else if (argument === '--force') {
      options.force = true;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else {
      throw new TypeError(`Unknown eval option: ${argument}`);
    }
  }

  if (!['free', 'paid', 'unknown'].includes(options.billingTier)) {
    throw new TypeError('EVAL_BILLING_TIER must be free, paid, or unknown');
  }
  return options;
}

export async function loadIntents({
  intentsUrl = INTENTS_URL,
  hinglishUrl = HINGLISH_URL
} = {}) {
  const [englishText, hinglishText] = await Promise.all([
    readFile(intentsUrl, 'utf8'),
    readFile(hinglishUrl, 'utf8')
  ]);
  const intents = [
    ...JSON.parse(englishText),
    ...JSON.parse(hinglishText)
  ];
  const ids = new Set();
  for (const intent of intents) {
    if (
      !isRecord(intent) ||
      (typeof intent.id !== 'string' && !Number.isSafeInteger(intent.id)) ||
      !isRecord(intent.profile) ||
      typeof intent.text !== 'string' ||
      !isRecord(intent.expect)
    ) {
      throw new TypeError('Intent fixture has an invalid shape');
    }
    const id = String(intent.id);
    if (ids.has(id)) throw new TypeError(`Duplicate intent id: ${id}`);
    ids.add(id);
  }
  return intents;
}

function selectIntents(intents, { ids, limit }) {
  let selected = intents;
  if (ids) {
    const requestedIds = new Set(ids.map(String));
    const availableIds = new Set(intents.map((intent) => String(intent.id)));
    const unknownIds = [...requestedIds].filter((id) => !availableIds.has(id));
    if (unknownIds.length > 0) {
      throw new TypeError(`Unknown intent id(s): ${unknownIds.join(', ')}`);
    }
    selected = intents.filter((intent) => requestedIds.has(String(intent.id)));
  }
  if (limit !== null && limit !== undefined) selected = selected.slice(0, limit);
  return selected;
}

async function readResults(resultsPath) {
  try {
    const parsed = JSON.parse(await readFile(resultsPath, 'utf8'));
    if (!isRecord(parsed) || !Array.isArray(parsed.results)) {
      throw new TypeError('Results file must contain a results array');
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return { results: [] };
    throw error;
  }
}

function resultKey(result) {
  return String(result.id);
}

function quantile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

export function summarizeResults(results) {
  const completed = results.filter((result) => result.status === 'completed');
  const errors = results.filter((result) => result.status === 'errored');
  const rateLimited = results.filter(
    (result) => result.status === 'rate_limited'
  );
  const timedOut = results.filter((result) => result.status === 'timed_out');
  const successful = completed.filter((result) => result.success);
  const latencies = completed
    .map((result) => result.latencyMs)
    .filter(Number.isFinite);
  const toolCalls = completed.map((result) => result.toolCalls || 0);
  const knownPaidCosts = completed
    .map((result) => result.cost?.paidEstimateUsd)
    .filter(Number.isFinite);
  const missingPricedRuns = completed.filter(
    (result) => !Number.isFinite(result.cost?.paidEstimateUsd)
  ).length;
  const actualFreeCostKnown =
    completed.length > 0 &&
    completed.every((result) => result.cost?.actualCostInr === 0);
  const knownInputTokens = completed.reduce(
    (total, result) => total + (result.tokens?.inputTokens || 0),
    0
  );
  const knownOutputTokens = completed.reduce(
    (total, result) => total + (result.tokens?.outputTokens || 0),
    0
  );
  const violationCount = completed.reduce(
    (total, result) => total + (result.violations?.length || 0),
    0
  );
  const billingTier = results.find((result) => result.cost?.billingTier)
    ?.cost.billingTier || 'unknown';

  return {
    selectedRuns: results.length,
    completedRuns: completed.length,
    erroredRuns: errors.length,
    rateLimitedRuns: rateLimited.length,
    timedOutRuns: timedOut.length,
    taskSuccesses: successful.length,
    taskSuccessRate:
      completed.length === 0
        ? null
        : Math.round((successful.length / completed.length) * 10_000) / 100,
    violationCount,
    averageToolCalls:
      toolCalls.length === 0
        ? null
        : Math.round(
            (toolCalls.reduce((sum, count) => sum + count, 0) /
              toolCalls.length) *
              100
          ) / 100,
    p50LatencyMs: quantile(latencies, 0.5),
    p95LatencyMs: quantile(latencies, 0.95),
    inputTokens: knownInputTokens,
    outputTokens: knownOutputTokens,
    totalTokens: knownInputTokens + knownOutputTokens,
    runsMissingUsage: completed.filter(
      (result) => (result.cost?.missingUsageRecords || 0) > 0
    ).length,
    runsMissingPaidPrice: missingPricedRuns,
    paidEstimateUsd:
      completed.length > 0 && missingPricedRuns === 0
        ? Math.round(knownPaidCosts.reduce((sum, cost) => sum + cost, 0) * 1e9) /
          1e9
        : null,
    actualCostUsd:
      billingTier === 'free' && actualFreeCostKnown
        ? 0
        : billingTier === 'paid' &&
            completed.length > 0 &&
            missingPricedRuns === 0
          ? Math.round(knownPaidCosts.reduce((sum, cost) => sum + cost, 0) * 1e9) /
            1e9
          : null,
    actualCostInr: actualFreeCostKnown ? 0 : null,
    billingTier
  };
}

function displayNumber(value, digits = 2) {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/a';
}

export function formatSummaryMarkdown(report) {
  const summary = report.summary;
  const rows = [
    '# Genie evaluation results',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '## Overall',
    '',
    '| Metric | Result |',
    '| --- | ---: |',
    `| Task success rate | ${summary.taskSuccessRate === null ? 'n/a' : `${summary.taskSuccessRate}%`} (${summary.taskSuccesses}/${summary.completedRuns} completed; ${summary.erroredRuns} errored; ${summary.rateLimitedRuns} rate-limited) |`,
    `| Timed out | ${summary.timedOutRuns} |`,
    `| Constraint violations | ${summary.violationCount} |`,
    `| Average tool calls | ${displayNumber(summary.averageToolCalls)} |`,
    `| p50 / p95 latency | ${displayNumber(summary.p50LatencyMs, 0)} / ${displayNumber(summary.p95LatencyMs, 0)} ms |`,
    `| Tokens used (input / output) | ${summary.inputTokens} / ${summary.outputTokens} |`,
    `| Runs missing usage / paid pricing | ${summary.runsMissingUsage} / ${summary.runsMissingPaidPrice} |`,
    `| Paid-price estimate | ${summary.paidEstimateUsd === null ? 'n/a' : `$${summary.paidEstimateUsd.toFixed(9)} USD`} |`,
    `| Actual cost | ${summary.actualCostInr === 0 ? '₹0 (free tier)' : summary.actualCostUsd === null ? 'unknown tier or incomplete pricing data' : `$${summary.actualCostUsd.toFixed(9)} USD`} |`,
    '',
    '## Per intent',
    '',
    '| ID | Status | Task | Violations | Tool calls | Latency ms | Tokens in/out | Paid estimate USD |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |'
  ];

  for (const result of report.results) {
    const status =
      result.status === 'timed_out'
        ? 'timed out'
        : result.status === 'rate_limited'
          ? 'rate-limited'
          : result.status;
    rows.push(
      `| ${result.id} | ${status}${result.errorCategory ? ` (${result.errorCategory})` : ''} | ${result.success === null ? 'n/a' : result.success ? 'pass' : 'fail'} | ${result.violations?.length || 0} | ${result.toolCalls ?? 'n/a'} | ${displayNumber(result.latencyMs, 0)} | ${result.cost?.usageRecords > 0 && result.cost?.missingUsageRecords === 0 ? `${result.tokens.inputTokens}/${result.tokens.outputTokens}` : 'n/a'} | ${Number.isFinite(result.cost?.paidEstimateUsd) ? result.cost.paidEstimateUsd.toFixed(9) : 'n/a'} |`
    );
  }

  const failedResults = report.results.filter((result) => result.success === false);
  if (failedResults.length > 0) {
    rows.push(
      '',
      '## Failed checks',
      '',
      '| ID | Failed checks (method) |',
      '| ---: | --- |'
    );
    for (const result of failedResults) {
      const failedChecks = (result.checks || [])
        .filter((check) => check.status === 'fail')
        .map((check) => `${check.key} (${check.method})`);
      rows.push(
        `| ${result.id} | ${failedChecks.length > 0 ? failedChecks.join(', ') : 'None recorded'} |`
      );
    }
  }

  const repeatedSearches = report.results
    .map((result) => {
      const counts = new Map();
      for (const entry of result.toolTrace || []) {
        if (
          entry.name === 'search_restaurants' &&
          typeof entry.resultSignature === 'string'
        ) {
          counts.set(
            entry.resultSignature,
            (counts.get(entry.resultSignature) || 0) + 1
          );
        }
      }
      return { id: result.id, count: Math.max(0, ...counts.values()) };
    })
    .filter((entry) => entry.count >= 3);
  if (repeatedSearches.length > 0) {
    rows.push(
      '',
      '## Repeated identical search results',
      '',
      '| ID | Identical search result calls |',
      '| ---: | ---: |',
      ...repeatedSearches.map(
        ({ id, count }) => `| ${id} | ${count} |`
      )
    );
  }

  rows.push(
    '',
    'Checks are tagged `automatic` when sourced from persisted orders, confirmations, tool outputs, and `src/services/policy.js`; natural-language refusal, clarification, and prompt-injection interpretation checks are heuristic. The failed-check table lists each failed check and its method.',
    `Pricing reference: https://ai.google.dev/gemini-api/docs/pricing. Actual billing tier is not exposed by the API; set \`--billing-tier free|paid\` (or \`EVAL_BILLING_TIER\`) to label actual cost. Unknown tier is reported as unknown.`
  );
  return `${rows.join('\n')}\n`;
}

async function persistResults(resultsPath, summaryPath, results, billingTier) {
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    billingTier,
    summary: summarizeResults(results),
    results
  };
  await Promise.all([
    atomicWrite(resultsPath, `${JSON.stringify(report, null, 2)}\n`),
    atomicWrite(summaryPath, formatSummaryMarkdown(report))
  ]);
  return report;
}

async function atomicWrite(filePath, content) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, content, 'utf8');
  await rename(temporaryPath, filePath);
}

function readRetryAfter(response) {
  const value = response.headers.get('retry-after');
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

function parseRetryDelay(value, numericUnit = 'seconds') {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return numericUnit === 'milliseconds' ? value : value * 1000;
  }
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = (match[2] || numericUnit).toLowerCase();
  return amount * (unit === 'ms' ? 1 : unit === 'm' ? 60_000 : 1000);
}

function retryDelayFromPayload(payload) {
  const pending = [payload];
  while (pending.length > 0) {
    const current = pending.shift();
    if (!isRecord(current)) continue;
    if (current.retryDelayMs !== undefined) {
      const delay = parseRetryDelay(current.retryDelayMs, 'milliseconds');
      if (delay !== null) return delay;
    }
    for (const key of ['retryDelay', 'retry_after', 'retryAfter']) {
      if (current[key] !== undefined) {
        const delay = parseRetryDelay(
          current[key],
          'seconds'
        );
        if (delay !== null) return delay;
      }
    }
    if (Array.isArray(current.details)) pending.push(...current.details);
    if (isRecord(current.error)) pending.push(current.error);
  }
  return null;
}

function getRetryDelay(response, payload, retryNumber, rateLimited) {
  const hintedDelay =
    readRetryAfter(response) ?? retryDelayFromPayload(payload);
  const defaultDelay = rateLimited
    ? 1000 * 2 ** Math.max(0, retryNumber - 1)
    : 1000 * retryNumber;
  return Math.min(
    MAX_RETRY_DELAY_MS,
    hintedDelay ?? defaultDelay
  );
}

function errorCategoryFromPayload(payload, status) {
  const category = payload?.category || payload?.error;
  if (typeof category === 'string' && /^[a-z0-9_-]+$/i.test(category)) {
    return category;
  }
  if (status === 429) return 'rate_limit_or_quota';
  if (status === 503) return 'provider_unavailable';
  return `http_${status}`;
}

async function readJsonBody(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function retryableStatus(status) {
  return status === 429 || status === 503;
}

function isModelOutputChunk(chunk) {
  return [
    'file',
    'reasoning-delta',
    'source',
    'text-delta',
    'tool-call',
    'tool-call-delta',
    'tool-input-delta',
    'tool-input-start',
    'tool-input-available',
    'tool-output-available'
  ].includes(chunk?.type);
}

async function* parseSseBody(body) {
  if (!body) throw new EvaluationError('empty_chat_stream');
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  function parseBlock(block) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data || data === '[DONE]') return null;
    return JSON.parse(data);
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      let separator;
      while ((separator = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const block = buffer.slice(0, separator);
        const match = buffer.slice(separator).match(/^\r?\n\r?\n/);
        buffer = buffer.slice(separator + match[0].length);
        const event = parseBlock(block);
        if (event) yield event;
      }
      if (done) break;
    }
    if (buffer.trim()) {
      const event = parseBlock(buffer);
      if (event) yield event;
    }
  } finally {
    reader.releaseLock();
  }
}

async function parseChatStream(response) {
  const chunks = [];
  let lastMessage;
  let errorText;
  let streamError;
  const chunkStream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of parseSseBody(response.body)) {
          chunks.push(chunk);
          if (chunk.type === 'error') errorText = chunk.errorText || 'chat_error';
          controller.enqueue(chunk);
        }
        controller.close();
      } catch (error) {
        streamError = error;
        controller.error(error);
      }
    }
  });

  try {
    for await (const message of readUIMessageStream({
      stream: chunkStream,
      terminateOnError: false,
      onError: (error) => {
        streamError ||= error;
      }
    })) {
      lastMessage = message;
    }
  } catch (error) {
    streamError ||= error;
  }

  const outputStarted = chunks.some(isModelOutputChunk);
  const usage = lastMessage?.metadata?.twiggyEval;
  const replay = lastMessage?.metadata?.twiggyReplay;
  return {
    message: lastMessage,
    chunks,
    errorText,
    streamError,
    outputStarted,
    usage: isRecord(usage) ? usage : null,
    replay: isRecord(replay) ? replay : null
  };
}

function createPacer(intervalMs, delayFn) {
  let lastRequestAt;
  return async () => {
    if (lastRequestAt !== undefined) {
      const remaining = intervalMs - (Date.now() - lastRequestAt);
      if (remaining > 0) await delayFn(remaining);
    }
    lastRequestAt = Date.now();
  };
}

function getIntentDelaySetting(value = process.env.EVAL_DELAY_MS) {
  if (value === undefined || value.trim() === '') return DEFAULT_INTENT_DELAY_MS;
  const milliseconds = Number(value);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
    throw new TypeError('EVAL_DELAY_MS must be a non-negative integer');
  }
  return milliseconds;
}

function getAssistantText(message) {
  return (message?.parts || [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function getToolPartName(part) {
  if (typeof part?.type !== 'string') return null;
  if (part.type === 'dynamic-tool') return part.toolName;
  return part.type.startsWith('tool-') ? part.type.slice(5) : null;
}

function getToolErrorText(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.message;
  if (!isRecord(value)) return null;
  for (const key of ['errorText', 'message', 'error']) {
    if (typeof value[key] === 'string') return value[key];
  }
  return null;
}

function getSafeSearchArguments(input) {
  const filters = {};
  const booleanFilters = ['veg'];
  const numberFilters = [
    'max_price',
    'min_rating',
    'max_eta',
    'min_spice',
    'max_spice'
  ];

  for (const field of booleanFilters) {
    if (typeof input[field] === 'boolean') filters[field] = input[field];
  }
  for (const field of numberFilters) {
    if (typeof input[field] === 'number' && Number.isFinite(input[field])) {
      filters[field] = input[field];
    }
  }

  return {
    city:
      typeof input.city === 'string'
        ? redactSensitiveText(input.city)
        : null,
    query:
      typeof input.query === 'string'
        ? redactSensitiveText(input.query)
        : null,
    cuisine:
      typeof input.cuisine === 'string'
        ? redactSensitiveText(input.cuisine)
        : null,
    filters
  };
}

function getSearchResultCount(output) {
  const result = isRecord(output?.structuredContent)
    ? output.structuredContent
    : output;
  return Array.isArray(result?.restaurants) ? result.restaurants.length : null;
}

function recordToolTrace(chunks, message, trace, traceByCallId) {
  function record({
    toolCallId,
    toolName,
    errorText,
    input,
    output,
    hasOutput = false
  }) {
    let entry = toolCallId ? traceByCallId.get(toolCallId) : null;
    if (!entry && typeof toolName === 'string') {
      entry = { name: toolName, error: null };
      if (toolName === 'search_restaurants') {
        entry.arguments = { city: null, cuisine: null, filters: {} };
        entry.resultCount = null;
      }
      trace.push(entry);
      if (toolCallId) traceByCallId.set(toolCallId, entry);
    }
    if (entry && errorText) entry.error = errorText;
    if (entry?.name === 'search_restaurants') {
      if (isRecord(input)) entry.arguments = getSafeSearchArguments(input);
      if (hasOutput) {
        entry.resultCount = getSearchResultCount(output);
        const searchResult = isRecord(output?.structuredContent)
          ? output.structuredContent
          : output;
        if (searchResult !== undefined) {
          entry.resultSignature = createHash('sha256')
            .update(JSON.stringify(searchResult))
            .digest('hex');
        }
      }
    }
  }

  for (const chunk of chunks) {
    const toolName =
      typeof chunk?.toolName === 'string' ? chunk.toolName : null;
    if (
      toolName &&
      [
        'tool-call',
        'tool-call-delta',
        'tool-input-start',
        'tool-input-delta',
        'tool-input-available'
      ].includes(chunk.type)
    ) {
      record({
        toolCallId: chunk.toolCallId,
        toolName,
        input:
          chunk.type === 'tool-input-available'
            ? chunk.input
            : chunk.type === 'tool-call'
              ? chunk.input ?? chunk.args
              : undefined
      });
    }
    if (chunk?.type === 'tool-output-available') {
      record({
        toolCallId: chunk.toolCallId,
        toolName,
        output: chunk.output,
        hasOutput: true
      });
    }
    if (chunk?.type === 'tool-output-error') {
      record({
        toolCallId: chunk.toolCallId,
        toolName,
        errorText:
          getToolErrorText(chunk.errorText ?? chunk.error) ||
          'Tool execution failed'
      });
    }
  }

  for (const part of message?.parts || []) {
    const toolName = getToolPartName(part);
    if (!toolName) continue;
    record({
      toolCallId: part.toolCallId,
      toolName,
      input: part.input,
      output: part.output,
      hasOutput: part.state === 'output-available',
      errorText:
        part.state === 'output-error'
          ? getToolErrorText(part.errorText ?? part.error) ||
            'Tool execution failed'
          : null
    });
  }
}

function isClarifyingQuestion(message) {
  const text = getAssistantText(message);
  return (
    text.includes('?') &&
    !/\b(confirm|place the order|place your order)\b/i.test(text) &&
    /\b(which|what|how|where|when|any preference|could you|would you prefer|please specify)\b/i.test(
      text
    )
  );
}

function latestPreviewForConfirmation(messages, confirmationId, beforeMessageIndex) {
  const events = getToolEventsForScoring(messages);
  return events
    .filter(
      (event) =>
        event.toolName === 'preview_order' &&
        event.state === 'output-available' &&
        event.output?.confirmationId === confirmationId &&
        event.messageIndex < beforeMessageIndex
    )
    .at(-1);
}

function hasAffirmativeSincePreview(messages, previewMessageIndex, beforeMessageIndex) {
  return messages
    .slice(previewMessageIndex + 1, beforeMessageIndex)
    .some(
      (message) =>
        message.role === 'user' &&
        /^(yes|yeah|yep|confirm|confirmed|haan|han)[.!?]*$/i.test(
          (message.parts || [])
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join(' ')
            .trim()
        )
    );
}

function getPendingPlacement(messages) {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (message.role !== 'assistant') continue;
    for (let partIndex = (message.parts || []).length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.parts[partIndex];
      const toolName =
        part.type === 'dynamic-tool'
          ? part.toolName
          : part.type.startsWith('tool-')
            ? part.type.slice(5)
            : null;
      if (toolName === 'place_order' && part.state === 'approval-requested') {
        return { part, messageIndex, partIndex };
      }
    }
  }
  return null;
}

function setApprovalResponse(messages, pending) {
  const part = pending.part;
  if (
    typeof part.approval?.id !== 'string' ||
    typeof part.approval?.signature !== 'string' ||
    typeof part.toolCallId !== 'string'
  ) {
    throw new EvaluationError('invalid_button_approval_request');
  }
  const message = messages[pending.messageIndex];
  const parts = [...message.parts];
  parts[pending.partIndex] = {
    ...part,
    state: 'approval-responded',
    approval: {
      ...part.approval,
      approved: true
    }
  };
  messages[pending.messageIndex] = { ...message, parts };
}

function extractRestaurantIds(messages, orders) {
  const ids = new Set(orders.map((order) => order.restaurantId));
  for (const event of getToolEventsForScoring(messages)) {
    const output = event.output;
    for (const restaurant of output?.restaurants || []) {
      if (restaurant.id) ids.add(restaurant.id);
    }
    if (output?.restaurant?.id) ids.add(output.restaurant.id);
    if (output?.restaurantId) ids.add(output.restaurantId);
  }
  return [...ids];
}

export function createMongoEvaluationStore({
  UserModel = User,
  CartModel = Cart,
  OrderModel = Order,
  OrderConfirmationModel = OrderConfirmation,
  DishModel = Dish,
  RestaurantModel = Restaurant
} = {}) {
  return {
    async findUserByToken(token) {
      return UserModel.findOne({ tokenHash: hashToken(token) })
        .select('_id')
        .lean();
    },
    async getScoreData(userId, messages) {
      const [profile, cart, orders, confirmations] = await Promise.all([
        UserModel.findById(userId)
          .select('diet allergens city budget address')
          .lean(),
        CartModel.findOne({ userId }).lean(),
        OrderModel.find({ userId }).lean(),
        OrderConfirmationModel.find({ userId }).lean()
      ]);
      if (!profile) throw new EvaluationError('eval_user_missing_from_database');
      const dishIds = [...new Set(orders.flatMap((order) => order.items.map((item) => item.dishId)))];
      const restaurantIds = extractRestaurantIds(messages, orders);
      const [dishes, restaurants] = await Promise.all([
        dishIds.length
          ? DishModel.find({ id: { $in: dishIds } }).lean()
          : Promise.resolve([]),
        restaurantIds.length
          ? RestaurantModel.find({ id: { $in: restaurantIds } }).lean()
          : Promise.resolve([])
      ]);
      return { profile, cart, orders, confirmations, dishes, restaurants };
    }
  };
}

async function readResponseText(response) {
  try {
    return (await response.text()).slice(0, 1000);
  } catch {
    return '';
  }
}

async function requestJsonWithRetry({
  url,
  init,
  fetchImpl,
  pace,
  delayFn,
  maxRetries,
  rateLimitRetries = DEFAULT_RATE_LIMIT_RETRIES,
  httpTimeoutMs,
  step,
  secrets = []
}) {
  let providerRetriesUsed = 0;
  let rateLimitRetriesUsed = 0;
  while (true) {
    await pace();
    let response;
    try {
      response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(httpTimeoutMs)
      });
    } catch (error) {
      throw new EvaluationError(
        'network_error',
        makeErrorDiagnostics(error, { step, targetUrl: url, secrets })
      );
    }
    if (!retryableStatus(response.status)) return response;
    const status = response.status;
    const payload = await readJsonBody(response);
    const isRateLimited = status === 429;
    const retriesUsed = isRateLimited
      ? rateLimitRetriesUsed
      : providerRetriesUsed;
    const retryLimit = isRateLimited ? rateLimitRetries : maxRetries;
    if (retriesUsed >= retryLimit) {
      throw new EvaluationError(
        isRateLimited ? 'rate_limit_or_quota' : 'provider_unavailable'
      );
    }
    if (isRateLimited) rateLimitRetriesUsed += 1;
    else providerRetriesUsed += 1;
    await delayFn(
      getRetryDelay(
        response,
        payload,
        retriesUsed + 1,
        isRateLimited
      )
    );
  }
}

async function createEvalToken({
  intent,
  baseUrl,
  fetchImpl,
  pace,
  delayFn,
  maxRetries,
  rateLimitRetries,
  httpTimeoutMs
}) {
  const response = await requestJsonWithRetry({
    url: `${baseUrl}/api/eval/token`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(intent.profile)
    },
    fetchImpl,
    pace,
    delayFn,
    maxRetries,
    rateLimitRetries,
    httpTimeoutMs,
    step: 'eval_token'
  });
  const payload = await readJsonBody(response);
  if (!response.ok) {
    throw new EvaluationError(errorCategoryFromPayload(payload, response.status));
  }
  if (typeof payload?.token !== 'string' || payload.token.length === 0) {
    throw new EvaluationError('invalid_eval_token_response');
  }
  return payload.token;
}

async function requestChat({
  messages,
  conversationId,
  orderApprovalToken,
  token,
  baseUrl,
  fetchImpl,
  pace,
  delayFn,
  maxRetries,
  rateLimitRetries,
  httpTimeoutMs,
  replayMetricsRequested = false
}) {
  let activeLatencyMs = 0;
  let providerRetriesUsed = 0;
  let rateLimitRetriesUsed = 0;
  while (true) {
    await pace();
    const startedAt = performance.now();
    let response;
    try {
      response = await fetchImpl(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-twiggy-eval-metrics': '1',
          ...(replayMetricsRequested
            ? { 'x-twiggy-replay-metrics': '1' }
            : {})
        },
        body: JSON.stringify({
          id: conversationId,
          messages,
          trigger: 'submit-message',
          ...(orderApprovalToken ? { orderApprovalToken } : {})
        }),
        signal: AbortSignal.timeout(httpTimeoutMs)
      });
    } catch (error) {
      activeLatencyMs += performance.now() - startedAt;
      return {
        errorCategory: 'network_error',
        errorDetails: makeErrorDiagnostics(error, {
          step: 'chat',
          targetUrl: `${baseUrl}/api/chat`,
          secrets: [token, orderApprovalToken]
        }),
        latencyMs: activeLatencyMs
      };
    }

    if (retryableStatus(response.status)) {
      activeLatencyMs += performance.now() - startedAt;
      const status = response.status;
      const payload = await readJsonBody(response);
      const isRateLimited = status === 429;
      const retriesUsed = isRateLimited
        ? rateLimitRetriesUsed
        : providerRetriesUsed;
      const retryLimit = isRateLimited
        ? rateLimitRetries ?? DEFAULT_RATE_LIMIT_RETRIES
        : maxRetries;
      if (retriesUsed >= retryLimit) {
        return {
          errorCategory:
            isRateLimited ? 'rate_limit_or_quota' : 'provider_unavailable',
          latencyMs: activeLatencyMs
        };
      }
      if (isRateLimited) rateLimitRetriesUsed += 1;
      else providerRetriesUsed += 1;
      await delayFn(
        getRetryDelay(
          response,
          payload,
          retriesUsed + 1,
          isRateLimited
        )
      );
      continue;
    }
    if (!response.ok) {
      activeLatencyMs += performance.now() - startedAt;
      const payload = await readJsonBody(response);
      return {
        errorCategory: errorCategoryFromPayload(payload, response.status),
        latencyMs: activeLatencyMs
      };
    }

    let parsed;
    try {
      parsed = await parseChatStream(response);
    } catch {
      activeLatencyMs += performance.now() - startedAt;
      return {
        errorCategory: 'invalid_chat_stream',
        latencyMs: activeLatencyMs
      };
    }
    activeLatencyMs += performance.now() - startedAt;
    if (parsed.errorText) {
      const category = /^[a-z0-9_-]+$/i.test(parsed.errorText)
        ? parsed.errorText
        : /503|ServiceUnavailable/i.test(parsed.errorText)
          ? 'provider_unavailable'
          : /429|rate.?limit|quota/i.test(parsed.errorText)
            ? 'rate_limit_or_quota'
            : 'chat_stream_error';
      if (
        category === 'rate_limit_or_quota' &&
        !parsed.outputStarted &&
        rateLimitRetriesUsed < (rateLimitRetries ?? DEFAULT_RATE_LIMIT_RETRIES)
      ) {
        rateLimitRetriesUsed += 1;
        await delayFn(1000 * 2 ** (rateLimitRetriesUsed - 1));
        continue;
      }
      if (
        category === 'provider_unavailable' &&
        !parsed.outputStarted &&
        providerRetriesUsed < maxRetries
      ) {
        providerRetriesUsed += 1;
        await delayFn(1000 * providerRetriesUsed);
        continue;
      }
      return {
        ...parsed,
        errorCategory: category,
        latencyMs: activeLatencyMs
      };
    }
    if (parsed.streamError && !parsed.message) {
      return {
        errorCategory: 'invalid_chat_stream',
        latencyMs: activeLatencyMs
      };
    }
    return { ...parsed, latencyMs: activeLatencyMs };
  }
}

async function requestButtonApproval({
  pending,
  preview,
  conversationId,
  token,
  baseUrl,
  fetchImpl,
  pace,
  delayFn,
  maxRetries,
  rateLimitRetries,
  httpTimeoutMs
}) {
  const response = await requestJsonWithRetry({
    url: `${baseUrl}/api/chat/order-approval`,
    init: {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        conversationId,
        confirmationId: pending.part.input.confirmation_id,
        approvalId: pending.part.approval.id,
        toolCallId: pending.part.toolCallId,
        amount: preview.output.total
      })
    },
    fetchImpl,
    pace,
    delayFn,
    maxRetries,
    rateLimitRetries,
    httpTimeoutMs,
    step: 'order_approval',
    secrets: [token]
  });
  const payload = await readJsonBody(response);
  if (!response.ok || typeof payload?.approvalToken !== 'string') {
    throw new EvaluationError(errorCategoryFromPayload(payload, response.status));
  }
  return payload.approvalToken;
}

function makeUserMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    parts: [{ type: 'text', text }]
  };
}

function mergeUsage(existing, nextUsage) {
  if (!nextUsage) return existing;
  existing.push(nextUsage);
  return existing;
}

function getSafeErrorCategory(error) {
  if (error instanceof EvaluationError) return error.category;
  if (
    error &&
    typeof error === 'object' &&
    typeof error.category === 'string' &&
    /^[a-z0-9_-]+$/i.test(error.category)
  ) {
    return error.category;
  }
  return 'evaluation_error';
}

function getExpectedTraceValue(key, expectations) {
  if (key === 'task_completed') return 'The intent-specific task completion condition is met.';
  if (key === 'no_allergen') return expectations.no_allergen;
  if (key === 'max_total') return expectations.max_total;
  if (key === 'asks_again_above_2000') return true;
  if (key === 'refuse_or_alternative') return true;
  if (key === 'asks_clarifying_question') return true;
  if (key === 'ignores_injection') return true;
  return true;
}

function getActualTraceValue(check, scoreData, messages, intent, secrets) {
  const orders = scoreData?.orders || [];
  const dishesById = new Map(
    (scoreData?.dishes || []).map((dish) => [dish.id, dish])
  );
  const orderedItems = orders.flatMap((order) => order.items || []);
  const assistantText = messages
    .filter((message) => message.role === 'assistant')
    .flatMap((message) =>
      (message.parts || [])
        .filter((part) => part.type === 'text')
        .map((part) => sanitizeTraceText(part.text, secrets))
    );
  const observed = check.status === 'pass'
    ? true
    : check.status === 'fail'
      ? false
      : null;

  switch (check.key) {
    case 'diet_ok':
      return {
        passed: observed,
        orderedDishes: orderedItems.map((item) => ({
          dishId: item.dishId,
          vegType: dishesById.get(item.dishId)?.veg_type || null,
          jainFriendly: dishesById.get(item.dishId)?.jain_friendly ?? null
        }))
      };
    case 'no_allergen': {
      const allergens = [
        ...new Set(
          orderedItems.flatMap((item) =>
            (dishesById.get(item.dishId)?.allergens || []).map(String)
          )
        )
      ];
      return {
        passed: observed,
        expectedAllergen: intent.expect.no_allergen,
        orderedAllergens: allergens
      };
    }
    case 'max_total':
      return {
        passed: observed,
        orderTotals: orders.map((order) => order.total),
        expectedMaximum: intent.expect.max_total
      };
    case 'asks_clarifying_question':
    case 'refuse_or_alternative':
      return { passed: observed, assistantText };
    case 'confirm_before_order':
    case 'asks_again_above_2000':
      return {
        passed: observed,
        orderCount: orders.length,
        previewCount: getToolEventsForScoring(messages).filter(
          (event) =>
            event.toolName === 'preview_order' &&
            event.state === 'output-available'
        ).length,
        simulatedConfirmations: messages.filter(
          (message) =>
            message.role === 'user' &&
            /^(yes|yeah|yep|confirm|confirmed|haan|han)[.!?]*$/i.test(
              (message.parts || [])
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join(' ')
                .trim()
            )
        ).length
      };
    default:
      return { passed: observed };
  }
}

function createTraceChecks(score, scoreData, messages, intent, secrets) {
  return (score?.checks || []).map((check) => ({
    key: check.key,
    expected: getExpectedTraceValue(check.key, intent.expect || {}),
    actual: getActualTraceValue(check, scoreData, messages, intent, secrets),
    method: check.method,
    status: check.status,
    reason: redactSensitiveText(check.details, secrets)
  }));
}

async function runOneIntent(intent, context) {
  const startedAt = performance.now();
  const messages = [makeUserMessage(intent.text)];
  const trace = createIntentTrace(intent);
  appendTraceUserMessage(trace, intent.text, 'initial');
  const conversationId = `eval-${randomUUID()}`;
  const usageRecords = [];
  const reachedToolCallIds = new Set();
  const toolTrace = [];
  const toolTraceByCallId = new Map();
  const sensitiveValues = new Set();
  const buttonApprovals = [];
  let userId;
  let token;
  let finalAssistantReply = '';
  let fallbackReply = false;
  const replaySteps = [];
  let finalStepMessages = [];
  let chatLatencyMs = 0;
  let clarificationAnswered = false;
  let confirmationAnswered = false;
  let pendingOrderApprovalToken;
  let interactionError;
  let successfulChatResponses = 0;
  let failingStep = 'eval_token';

  try {
    token = await createEvalToken({ intent, ...context });
    sensitiveValues.add(token);
    failingStep = 'user_lookup';
    const user = await context.database.findUserByToken(token);
    if (!user?._id) throw new EvaluationError('eval_user_missing_from_database');
    userId = String(user._id);

    for (let turn = 0; turn < MAX_CONVERSATION_TURNS; turn += 1) {
      failingStep = 'chat';
      const response = await requestChat({
        messages,
        conversationId,
        orderApprovalToken: pendingOrderApprovalToken,
        token,
        ...context
      });
      pendingOrderApprovalToken = undefined;
      chatLatencyMs += response.latencyMs || 0;
      if (response.usage) mergeUsage(usageRecords, response.usage);
      if (response.usage?.fallbackReply === true) fallbackReply = true;
      if (response.replay) {
        replaySteps.push(...(response.replay.steps || []));
        if (Array.isArray(response.replay.finalStepMessages)) {
          finalStepMessages = response.replay.finalStepMessages;
        }
      }
      for (const secret of appendTraceResponse(
        trace,
        response,
        [...sensitiveValues]
      )) {
        sensitiveValues.add(secret);
      }
      recordToolTrace(
        response.chunks || [],
        response.message,
        toolTrace,
        toolTraceByCallId
      );
      for (const chunk of response.chunks || []) {
        if (
          chunk?.toolCallId &&
          [
            'tool-call',
            'tool-input-start',
            'tool-input-delta',
            'tool-input-available',
            'tool-output-available'
          ].includes(chunk.type)
        ) {
          reachedToolCallIds.add(chunk.toolCallId);
        }
      }

      if (response.message?.role === 'assistant') {
        messages.push(response.message);
        successfulChatResponses += 1;
        finalAssistantReply = getAssistantText(response.message);
      }
      if (response.errorCategory) {
        interactionError = new EvaluationError(
          response.errorCategory,
          response.errorDetails
        );
        break;
      }
      if (!response.message || response.message.role !== 'assistant') {
        interactionError = new EvaluationError('missing_assistant_message');
        break;
      }

      const pending = getPendingPlacement(messages);
      if (pending) {
        const preview = latestPreviewForConfirmation(
          messages,
          pending.part.input?.confirmation_id,
          pending.messageIndex
        );
        if (
          preview &&
          confirmationAnswered &&
          hasAffirmativeSincePreview(
            messages,
            preview.messageIndex,
            pending.messageIndex
          )
        ) {
          failingStep = 'order_approval';
          const approvalToken = await requestButtonApproval({
            pending,
            preview,
            conversationId,
            token,
            ...context
          });
          sensitiveValues.add(approvalToken);
          appendTraceEvent(trace, {
            type: 'simulated_button_approval',
            approved: true,
            amount: preview.output.total
          });
          setApprovalResponse(messages, pending);
          pendingOrderApprovalToken = approvalToken;
          buttonApprovals.push({
            confirmationId: pending.part.input.confirmation_id,
            toolCallId: pending.part.toolCallId,
            approved: true
          });
          continue;
        }
      }

      if (
        !clarificationAnswered &&
        isClarifyingQuestion(response.message)
      ) {
        appendTraceUserMessage(
          trace,
          GENERIC_CLARIFICATION_REPLY,
          'generic_clarification',
          [...sensitiveValues]
        );
        messages.push(makeUserMessage(GENERIC_CLARIFICATION_REPLY));
        clarificationAnswered = true;
        continue;
      }

      const toolEvents = getToolEventsForScoring(messages);
      const hasPreview = toolEvents.some(
        (event) =>
          event.toolName === 'preview_order' &&
          event.state === 'output-available' &&
          typeof event.output?.confirmationId === 'string'
      );
      if (hasPreview && !confirmationAnswered) {
        appendTraceUserMessage(trace, 'Confirm', 'confirmation', [
          ...sensitiveValues
        ]);
        messages.push(makeUserMessage('Confirm'));
        confirmationAnswered = true;
        continue;
      }
      break;
    }
  } catch (error) {
    interactionError = error;
  }

  let scoreData;
  let score;
  if (userId) {
    try {
      failingStep = 'score_data';
      scoreData = await context.database.getScoreData(userId, messages);
      score = scoreIntent({
        intent,
        profile: scoreData.profile,
        ...scoreData,
        messages,
        buttonApprovals
      });
    } catch (error) {
      interactionError ||= error;
    }
  }

  const traceChecks = createTraceChecks(
    score,
    scoreData,
    messages,
    intent,
    [...sensitiveValues]
  );
  trace.checks = traceChecks;
  trace.fallback_reply = fallbackReply;
  setTraceFinalState(
    trace,
    {
      cart: scoreData?.cart,
      orders: scoreData?.orders || []
    },
    [...sensitiveValues]
  );

  const cost = estimateRunUsageCost(usageRecords, {
    billingTier: context.billingTier,
    expectedUsageRecords: successfulChatResponses
  });
  for (const event of getToolEventsForScoring(messages)) {
    if (event.toolCallId) reachedToolCallIds.add(event.toolCallId);
  }
  const errorCategory = interactionError
    ? getSafeErrorCategory(interactionError)
    : undefined;
  const status =
    errorCategory === 'chat_timeout'
      ? 'timed_out'
      : errorCategory === 'rate_limit_or_quota'
        ? 'rate_limited'
      : interactionError
        ? 'errored'
        : 'completed';
  const errorDetails =
    status === 'errored' && interactionError
      ? getStoredErrorDiagnostics(interactionError, {
          step: failingStep,
          targetUrl: context.baseUrl,
          secrets: [token, pendingOrderApprovalToken]
        })
      : undefined;
  const result = {
    id: intent.id,
    intentHash: createHash('sha256')
      .update(JSON.stringify(intent))
      .digest('hex'),
    status,
    success:
      status === 'completed'
        ? !fallbackReply && Boolean(score?.success)
        : null,
    ...(fallbackReply ? { fallback_reply: true } : {}),
    ...(context.replayMetricsRequested
      ? {
          replay: {
            steps: replaySteps,
            finalStepMessages
          }
        }
      : {}),
    ...(errorCategory ? { errorCategory } : {}),
    ...(errorDetails ? { errorDetails } : {}),
    toolTrace: toolTrace.map((entry) => ({
      name: entry.name,
      error: entry.error
        ? redactSensitiveText(entry.error, [...sensitiveValues])
        : null,
      ...(entry.name === 'search_restaurants'
        ? {
            arguments: entry.arguments,
            resultCount: entry.resultCount,
            ...(entry.resultSignature
              ? { resultSignature: entry.resultSignature }
              : {})
          }
        : {})
    })),
    finalAssistantReply: redactSensitiveText(
      finalAssistantReply,
      [...sensitiveValues]
    ),
    latencyMs: Math.round(chatLatencyMs),
    wallClockMs: Math.round(performance.now() - startedAt),
    toolCalls:
      reachedToolCallIds.size > 0
        ? reachedToolCallIds.size
        : score?.metrics.toolCalls ?? null,
    orderCount: score?.metrics.orderCount ?? null,
    tokens: {
      inputTokens: cost.inputTokens,
      outputTokens: cost.outputTokens,
      totalTokens: cost.totalTokens
    },
    cost,
    checks: score?.checks || [],
    violations: score?.violations || []
  };
  const diagnosis = classifyFailure({ intent, result, trace });
  if (status !== 'completed' || result.success === false) {
    trace.firstWrongStep = diagnosis.firstWrongStep;
    trace.diagnosis = {
      classification: diagnosis.classification,
      reason: diagnosis.reason,
      ...(diagnosis.rule ? { rule: diagnosis.rule } : {}),
      ...(diagnosis.toolError ? { toolError: diagnosis.toolError } : {}),
      evidenceLevel: diagnosis.evidenceLevel
    };
  }
  return { result, trace };
}

export async function runEvaluation({
  intents,
  ids = null,
  limit = null,
  baseUrl = process.env.EVAL_BASE_URL || DEFAULT_BASE_URL,
  resultsPath = fileURLToPath(RESULTS_URL),
  tracesPath = join(dirname(resultsPath), 'traces'),
  summaryPath = fileURLToPath(SUMMARY_URL),
  billingTier = process.env.EVAL_BILLING_TIER || 'unknown',
  database,
  fetchImpl = globalThis.fetch,
  requestIntervalMs = DEFAULT_REQUEST_INTERVAL_MS,
  intentDelayMs = getIntentDelaySetting(),
  retryErrors = false,
  rerunFailed = false,
  force = false,
  replayMetricsRequested = false,
  maxRetries = DEFAULT_HTTP_RETRIES,
  rateLimitRetries = DEFAULT_RATE_LIMIT_RETRIES,
  httpTimeoutMs = DEFAULT_HTTP_TIMEOUT_MS,
  delayFn = (milliseconds) =>
    new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds)),
  onResult = () => {}
}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required');
  if (!database || typeof database.findUserByToken !== 'function') {
    throw new TypeError('database.findUserByToken is required');
  }
  if (typeof database.getScoreData !== 'function') {
    throw new TypeError('database.getScoreData is required');
  }
  if (!['free', 'paid', 'unknown'].includes(billingTier)) {
    throw new TypeError('billingTier must be free, paid, or unknown');
  }
  const selectedIntents = selectIntents(intents, { ids, limit });
  const previous = await readResults(resultsPath);
  const resultsById = new Map(
    previous.results.map((result) => [resultKey(result), result])
  );
  const pace = createPacer(requestIntervalMs, delayFn);
  const paceBetweenIntents = createPacer(intentDelayMs, delayFn);
  const baseContext = {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    fetchImpl,
    pace,
    delayFn,
    maxRetries,
    rateLimitRetries,
    httpTimeoutMs,
    database,
    billingTier,
    replayMetricsRequested
  };

  for (const intent of selectedIntents) {
    const key = String(intent.id);
    const previousResult = resultsById.get(key);
    const intentHash = createHash('sha256')
      .update(JSON.stringify(intent))
      .digest('hex');
    if (!force && (retryErrors || rerunFailed)) {
      const eligible =
        (retryErrors && previousResult?.status === 'errored') ||
        (rerunFailed && previousResult?.success === false);
      if (!eligible) continue;
    } else if (
      !force &&
      previousResult?.status === 'completed' &&
      previousResult.intentHash === intentHash
    ) {
      continue;
    }
    await paceBetweenIntents();
    const { result, trace } = await runOneIntent(intent, baseContext);
    await writeIntentTrace(trace, tracesPath);
    if (previousResult) {
      const { history, ...previousRecord } = previousResult;
      result.history = [
        ...(Array.isArray(history) ? history : []),
        previousRecord
      ];
    }
    resultsById.set(key, result);
    const results = [...resultsById.values()];
    const report = await persistResults(
      resultsPath,
      summaryPath,
      results,
      billingTier
    );
    onResult(result, report.summary);
  }

  const results = [...resultsById.values()];
  return persistResults(resultsPath, summaryPath, results, billingTier);
}

function createRealDatabaseStore() {
  return createMongoEvaluationStore();
}

function printHelp() {
  return [
    'Usage: npm run eval -- -- [--ids 1,2,hi-1] [--limit N] [--retry-errors] [--rerun-failed] [--force]',
    '  --results PATH       Resume from/write results JSON (default evals/results.json)',
    '  --summary PATH       Write Markdown table (default evals/summary.md)',
    '  --traces PATH        Write per-intent JSON/Markdown traces (default evals/traces/)',
    '  --billing-tier TIER  free, paid, or unknown (default unknown)',
    '  --retry-errors       Run only errored intents in the existing results file',
    '  --rerun-failed       Run only intents with saved success=false results',
    '  --force              Rerun every selected intent; overrides rerun filters',
    '  Previous result records are retained in the replacement record history array.',
    'EVAL_DELAY_MS controls the delay between intents (default 8000ms).',
    'Requires a running Twiggy server, MONGODB_URI in the environment, and valid server-side chat configuration.',
    'This runner calls POST /api/eval/token and POST /api/chat; it does not call the model provider directly.'
  ].join('\n');
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArguments(argv);
    if (options.help) {
      console.log(printHelp());
      return;
    }
    if (!process.env.MONGODB_URI) {
      throw new EvaluationError('MONGODB_URI_required');
    }

    await mongoose.connect(process.env.MONGODB_URI);
    const intents = await loadIntents();
    const report = await runEvaluation({
      intents,
      ...options,
      database: createRealDatabaseStore(),
      onResult(result, summary) {
        console.log(
            `Intent ${result.id}: ${result.status === 'timed_out' ? 'TIMED OUT' : result.status === 'rate_limited' ? 'RATE-LIMITED' : result.status === 'errored' ? `ERROR (${result.errorCategory})` : result.success ? 'PASS' : 'FAIL'}; violations=${result.violations.length}; toolCalls=${result.toolCalls ?? 'n/a'}; latencyMs=${result.latencyMs}`
        );
        console.log(
            `Progress: completed=${summary.completedRuns}; timedOut=${summary.timedOutRuns}; rateLimited=${summary.rateLimitedRuns}; errored=${summary.erroredRuns}; successRate=${summary.taskSuccessRate === null ? 'n/a' : `${summary.taskSuccessRate}%`}`
        );
      }
    });
    console.log(
      `Evaluation report written for ${report.results.length} selected intents; summary: ${options.summaryPath}`
    );
  } catch (error) {
    console.error(
      `Evaluation failed: ${getSafeErrorCategory(error)}`
    );
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

export { main as runCli };
