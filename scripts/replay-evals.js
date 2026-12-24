import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import {
  createMongoEvaluationStore,
  loadIntents,
  runEvaluation
} from '../evals/run.js';
import { sanitizeReplayPayload } from '../src/services/chat-diagnostics.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function parseReplayArguments(argv) {
  const args = argv.filter((argument) => argument !== '--');
  const options = { id: null, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
      continue;
    }
    if (argument !== '--id' || options.id !== null) {
      throw new TypeError('Unknown or duplicate replay option');
    }
    const id = args[index + 1];
    if (!id || id.startsWith('--') || !/^[A-Za-z0-9_-]+$/.test(id)) {
      throw new TypeError('--id must be followed by an intent ID');
    }
    options.id = id;
    index += 1;
  }
  if (!options.help && options.id === null) {
    throw new TypeError('--id is required');
  }
  return options;
}

function formatStep(step) {
  const lines = [
    `### Step ${step.stepNumber}`,
    '',
    `- Finish reason: \`${step.finishReason ?? 'unknown'}\``,
    `- Raw provider finish reason: \`${step.rawProviderFinishReason ?? 'unknown'}\``,
    `- Provider metadata keys: \`${JSON.stringify(step.providerMetadataKeys)}\``,
    `- Provider safety/block information: \`${JSON.stringify(step.providerSafety)}\``,
    `- Warnings: \`${JSON.stringify(step.warnings)}\``,
    `- Usage: \`${JSON.stringify(step.usage)}\``,
    `- Prompt sizes: system ${step.promptSizes.systemPrompt.characters} chars / ${step.promptSizes.systemPrompt.approximateTokens} approx tokens; tools ${step.promptSizes.toolDefinitions.characters} chars / ${step.promptSizes.toolDefinitions.approximateTokens} approx tokens.`
  ];
  lines.push('', '| Message | Role | Characters | Approx tokens |', '| ---: | --- | ---: | ---: |');
  for (const message of step.promptSizes.messages) {
    lines.push(
      `| ${message.index} | ${message.role} | ${message.characters} | ${message.approximateTokens} |`
    );
  }
  lines.push('', 'Tool calls:');
  if (step.toolCalls.length === 0) lines.push('- None');
  for (const call of step.toolCalls) {
    lines.push(`- \`${call.tool}\`: \`${JSON.stringify(call.arguments)}\``);
  }
  lines.push('', 'Tool results:');
  if (step.toolResults.length === 0) lines.push('- None');
  for (const result of step.toolResults) {
    lines.push(
      `- \`${result.tool}\`: ${result.size.characters} chars / ${result.size.approximateTokens} approx tokens`
    );
    if (typeof result.modelFacingText === 'string') {
      const safeText = result.modelFacingText.replace(/```/g, '` ` `');
      lines.push(
        '  Model-facing text:',
        '  ```text',
        ...safeText.split('\n').map((line) => `  ${line}`),
        '  ```'
      );
    }
  }
  return lines;
}

export function formatReplaySummary(replay) {
  const lines = [
    `# Model replay: intent ${replay.intent.id}`,
    '',
    `Generated: ${replay.generatedAt}`,
    '',
    `Intent: ${replay.intent.text}`,
    '',
    `Result: ${replay.outcome.status}; success=${replay.outcome.success}; fallback_reply=${replay.outcome.fallback_reply}`,
    '',
    '## Model steps',
    ''
  ];
  if (replay.steps.length === 0) lines.push('No model-step diagnostics were returned.', '');
  for (const step of replay.steps) lines.push(...formatStep(step), '');
  lines.push(
    '## Final step message list',
    '',
    `The sanitized exact message list is stored in the JSON file (${replay.finalStepMessages.length} messages).`,
    ''
  );
  return `${lines.join('\n')}\n`;
}

async function writeAtomic(filePath, contents) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, 'utf8');
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export async function writeReplayArtifacts(replay, outputDirectory) {
  const safeReplay = sanitizeReplayPayload(replay);
  const stem = join(outputDirectory, `intent-${encodeURIComponent(String(replay.intent.id))}`);
  const jsonPath = `${stem}.json`;
  const markdownPath = `${stem}.md`;
  await Promise.all([
    writeAtomic(jsonPath, `${JSON.stringify(safeReplay, null, 2)}\n`),
    writeAtomic(markdownPath, formatReplaySummary(safeReplay))
  ]);
  return { jsonPath, markdownPath };
}

async function runReplay(id) {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI_required');
  const intents = await loadIntents();
  const intent = intents.find((candidate) => String(candidate.id) === id);
  if (!intent) throw new Error('intent_not_found');

  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'twiggy-replay-'));
  try {
    const report = await runEvaluation({
      intents: [intent],
      ids: [id],
      baseUrl: process.env.EVAL_BASE_URL,
      billingTier: process.env.EVAL_BILLING_TIER || 'unknown',
      database: createMongoEvaluationStore(),
      resultsPath: join(temporaryDirectory, 'results.json'),
      summaryPath: join(temporaryDirectory, 'summary.md'),
      tracesPath: join(temporaryDirectory, 'traces'),
      replayMetricsRequested: true,
      requestIntervalMs: 0,
      intentDelayMs: 0
    });
    const result = report.results.find(
      (candidate) => String(candidate.id) === id
    );
    if (!result) throw new Error('intent_replay_not_written');

    return writeReplayArtifacts(
      {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        intent: {
          id: intent.id,
          text: intent.text,
          profile: intent.profile,
          expectations: intent.expect
        },
        outcome: {
          status: result.status,
          success: result.success,
          fallback_reply: result.fallback_reply === true
        },
        steps: result.replay?.steps || [],
        finalStepMessages: result.replay?.finalStepMessages || []
      },
      join(ROOT, 'evals', 'replay')
    );
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function main(argv = process.argv.slice(2)) {
  try {
    const options = parseReplayArguments(argv);
    if (options.help) {
      console.log(
        'Usage: npm run eval:replay -- -- --id N\n' +
          'Requires a running Twiggy server, MONGODB_URI, and EVAL_BASE_URL.'
      );
      return;
    }
    await mongoose.connect(process.env.MONGODB_URI);
    const paths = await runReplay(options.id);
    console.log(`Replay written: ${paths.jsonPath}`);
    console.log(`Summary written: ${paths.markdownPath}`);
  } catch (error) {
    const category =
      typeof error?.message === 'string' &&
      /^[A-Za-z0-9_-]+$/.test(error.message)
        ? error.message
        : error?.code
          ? `${error.name || 'Error'} (${error.code})`
          : error?.name || 'unexpected_error';
    console.error(`Replay failed: ${category}`);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
