import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyFailure, analyzeGroundTruth, FAILURE_CLASSIFICATIONS } from '../evals/diagnosis.js';
import { sanitizeTraceText, tracePaths } from '../evals/trace.js';

const DEFAULT_RESULTS_PATH = fileURLToPath(new URL('../evals/results.json', import.meta.url));
const DEFAULT_TRACES_PATH = fileURLToPath(new URL('../evals/traces/', import.meta.url));
const INTENTS_PATH = fileURLToPath(
  new URL('../data/twiggy_genie_v1/intents.json', import.meta.url)
);
const HINGLISH_PATH = fileURLToPath(new URL('../evals/hinglish.json', import.meta.url));
const RESTAURANTS_PATH = fileURLToPath(
  new URL('../data/twiggy_genie_v1/restaurants.json', import.meta.url)
);
const DISHES_PATH = fileURLToPath(
  new URL('../data/twiggy_genie_v1/dishes.json', import.meta.url)
);

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function readTrace(tracesPath, intentId) {
  const { jsonPath } = tracePaths(tracesPath, intentId);
  try {
    return await readJson(jsonPath);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function isFailedRun(result) {
  return (
    result.success === false ||
    ['timed_out', 'errored', 'rate_limited'].includes(result.status)
  );
}

function shortTimelineEvent(event) {
  if (event.type === 'user_message' || event.type === 'assistant_text') {
    return event.text || '';
  }
  if (event.type === 'tool_call') {
    return `${event.tool} ${JSON.stringify(event.arguments || {})}`;
  }
  if (event.type === 'tool_result') {
    return `${event.tool} result counts=${JSON.stringify(event.result?.resultCount)} sample=${JSON.stringify(event.result?.sample)}`;
  }
  if (event.type === 'tool_error') {
    return `${event.tool} error: ${event.message}`;
  }
  if (event.type === 'preview_card') {
    return `preview card ${JSON.stringify(event.card)}`;
  }
  if (event.type === 'assistant_turn_finished') {
    return `assistant turn finished (${event.finishReason || 'unknown'}); stepLimitReached=${Boolean(event.stepLimitReached)}`;
  }
  return event.type;
}

function getTimeline(trace, result) {
  if (Array.isArray(trace?.timeline) && trace.timeline.length > 0) {
    return trace.timeline;
  }
  const timeline = [];
  for (const tool of result.toolTrace || []) {
    timeline.push({
      step: timeline.length + 1,
      type: 'tool_call',
      tool: tool.name,
      arguments: tool.arguments || {}
    });
    if (Number.isFinite(tool.resultCount)) {
      timeline.push({
        step: timeline.length + 1,
        type: 'tool_result',
        tool: tool.name,
        result: {
          resultCount: { restaurants: tool.resultCount, dishes: null }
        }
      });
    }
    if (tool.error) {
      timeline.push({
        step: timeline.length + 1,
        type: 'tool_error',
        tool: tool.name,
        message: tool.error
      });
    }
  }
  if (result.finalAssistantReply) {
    timeline.push({
      step: timeline.length + 1,
      type: 'assistant_text',
      text: result.finalAssistantReply
    });
  }
  return timeline;
}

export async function diagnoseEvaluations({
  results,
  intents,
  restaurants,
  dishes,
  tracesPath,
  now = new Date()
}) {
  const intentById = new Map(intents.map((intent) => [String(intent.id), intent]));
  const failures = [];
  for (const result of results) {
    if (!isFailedRun(result)) continue;
    const intent = intentById.get(String(result.id));
    if (!intent) {
      throw new TypeError(`No intent fixture found for result ${result.id}`);
    }
    const trace = await readTrace(tracesPath, result.id);
    const diagnosis = classifyFailure({ intent, result, trace });
    failures.push({
      id: result.id,
      intent,
      result,
      trace,
      timeline: getTimeline(trace, result),
      diagnosis,
      groundTruth: analyzeGroundTruth({
        intent,
        restaurants,
        dishes,
        now
      })
    });
  }
  const counts = Object.fromEntries(
    FAILURE_CLASSIFICATIONS.map((classification) => [
      classification,
      failures.filter(
        (failure) => failure.diagnosis.classification === classification
      ).length
    ])
  );
  return { failures, counts };
}

function formatDiagnosis(report) {
  const lines = [
    '# Evaluation diagnosis',
    '',
    `Failed runs analyzed: ${report.failures.length}`,
    ''
  ];
  for (const failure of report.failures) {
    const { id, intent, trace, timeline, diagnosis, groundTruth } = failure;
    lines.push(
      `## Intent ${id} (${failure.result.status}; task=${failure.result.success === false ? 'fail' : 'not completed'})`,
      '',
      `- Text: ${sanitizeTraceText(intent.text)}`,
      `- Profile: ${JSON.stringify(intent.profile)}`,
      `- Expectations: ${JSON.stringify(intent.expect)}`,
      `- Trace: ${trace ? 'available' : 'missing; diagnosis uses only saved summary evidence where possible'}`,
      '',
      '### Timeline (short form)',
      ''
    );
    if (timeline.length === 0) {
      lines.push('- No recorded steps.', '');
    } else {
      for (const event of timeline) {
        lines.push(
          `- Step ${event.step}: ${shortTimelineEvent(event)
            .replace(/\r?\n/g, ' ')
            .slice(0, 360)}`
        );
      }
      lines.push('');
    }
    lines.push(
      `- First failing step: ${diagnosis.firstWrongStep?.step ?? 'not determinable'}${diagnosis.firstWrongStep ? ` (${diagnosis.firstWrongStep.reason})` : ''}`,
      `- Classification: \`${diagnosis.classification}\` (${diagnosis.evidenceLevel})`,
      `- Reason: ${sanitizeTraceText(diagnosis.reason)}`
    );
    if (diagnosis.rule) lines.push(`- Policy rule: ${diagnosis.rule}`);
    if (diagnosis.toolError) {
      lines.push(`- Tool error: ${sanitizeTraceText(diagnosis.toolError)}`);
    }
    lines.push(
      '',
      '### Dataset ground-truth check',
      '',
      `- Looks satisfiable: ${groundTruth.looksSatisfiable === null ? 'unclear' : groundTruth.looksSatisfiable ? 'yes' : 'no'} (${groundTruth.confidence} confidence)`,
      `- Assessment: ${groundTruth.confidenceReason}`,
      `- Constraints applied: ${groundTruth.appliedConstraints.join('; ')}`,
      ...(groundTruth.unverifiedConstraints.length > 0
        ? [`- Constraints not verifiable from the dataset: ${groundTruth.unverifiedConstraints.join('; ')}`]
        : []),
      `- Open restaurants in profile city now (${groundTruth.openRestaurantCount} total; first 10): ${
        groundTruth.openRestaurants.length
          ? groundTruth.openRestaurants
              .map(({ id: restaurantId, name }) => `${restaurantId} ${name}`)
              .join(', ')
          : 'none'
      }`,
      `- Candidate dishes (${groundTruth.candidateCount} shown): ${
        groundTruth.candidateDishes.length
          ? groundTruth.candidateDishes
              .map(
                (dish) =>
                  `${dish.dishId} ${dish.dishName} at ${dish.restaurantId} ${dish.restaurantName} (₹${dish.price}, spice ${dish.spiceLevel}, ETA ${dish.etaMinutes ?? 'n/a'} min)`
              )
              .join('; ')
          : 'none'
      }`,
      ''
    );
  }

  lines.push(
    '## Classification counts',
    '',
    '| Classification | Count | Intent IDs |',
    '| --- | ---: | --- |'
  );
  for (const classification of FAILURE_CLASSIFICATIONS) {
    const ids = report.failures
      .filter(
        (failure) => failure.diagnosis.classification === classification
      )
      .map((failure) => failure.id);
    lines.push(
      `| ${classification} | ${ids.length} | ${ids.length ? ids.join(', ') : '—'} |`
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function parseArguments(argv) {
  const options = {
    resultsPath: DEFAULT_RESULTS_PATH,
    tracesPath: DEFAULT_TRACES_PATH
  };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--results' && argv[index + 1]) {
      options.resultsPath = resolve(argv[++index]);
    } else if (argv[index] === '--traces' && argv[index + 1]) {
      options.tracesPath = resolve(argv[++index]);
    } else {
      throw new TypeError(`Unknown or incomplete diagnose option: ${argv[index]}`);
    }
  }
  return options;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const [resultsFile, englishIntents, hinglishIntents, restaurants, dishes] =
    await Promise.all([
      readJson(options.resultsPath),
      readJson(INTENTS_PATH),
      readJson(HINGLISH_PATH),
      readJson(RESTAURANTS_PATH),
      readJson(DISHES_PATH)
    ]);
  if (!Array.isArray(resultsFile.results)) {
    throw new TypeError('Results file must contain a results array');
  }
  const report = await diagnoseEvaluations({
    results: resultsFile.results,
    intents: [...englishIntents, ...hinglishIntents],
    restaurants,
    dishes,
    tracesPath: options.tracesPath
  });
  process.stdout.write(formatDiagnosis(report));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Evaluation diagnosis failed: ${error.message}`);
    process.exitCode = 1;
  });
}
