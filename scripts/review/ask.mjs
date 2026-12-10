/**
 * The one place the monthly review calls an AI model.
 *
 * One request, one answer. The model is offered no tools, so it cannot open a web page, read a
 * file, or run anything: it reads the message it is sent and returns an answer in a fixed form.
 * The instructions it works from are in guide.md, the form of its answer in draft.mjs.
 *
 * The key comes from the environment (ANTHROPIC_API_KEY), set as a secret on the repository
 * that runs the review. It is never written to a file, a log, or the proposal.
 */
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';

/**
 * The model asked, unless REVIEW_MODEL names another. Models are retired after a few years:
 * when this one is, the review says so in its proposal, and this is the line to change.
 */
export const MODEL = 'claude-opus-5-5';

/**
 * Lets the service answer with another of its models when the first declines a request for
 * policy reasons, so that one odd title does not cost the month. It is a beta option: if the
 * service refuses it, the request is sent again without it.
 */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * @param {object} options
 * @param {string} options.guide The instructions (the system prompt).
 * @param {string} options.prompt This month's data.
 * @param {object} options.schema The JSON schema the answer must follow.
 * @param {string} [options.model]
 * @param {Anthropic} [options.client] Tests pass their own.
 * @returns {Promise<{ answer: object, model: string, tokens: { read: number, written: number } }>}
 */
export async function ask({
  guide,
  prompt,
  schema,
  model = MODEL,
  client = new Anthropic({ maxRetries: 3 }),
}) {
  const request = {
    model,
    max_tokens: 16000,
    system: guide,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'medium', format: jsonSchemaOutputFormat(schema) },
  };

  let message;
  try {
    message = await client.beta.messages.parse({
      ...request,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
  } catch (error) {
    if (!(error instanceof Anthropic.BadRequestError)) throw error;
    message = await client.messages.parse(request);
  }

  if (message.stop_reason === 'refusal') {
    throw new Error(
      `The model declined to answer (category: ${message.stop_details?.category ?? 'not given'}).`,
    );
  }
  if (message.stop_reason === 'max_tokens')
    throw new Error('The answer was cut off before it was complete.');
  if (!message.parsed_output) throw new Error('The answer did not have the required form.');
  return {
    answer: message.parsed_output,
    model: message.model,
    tokens: { read: message.usage?.input_tokens ?? 0, written: message.usage?.output_tokens ?? 0 },
  };
}

/** Why a request failed, as one plain sentence a maintainer can act on. */
export function explain(error, model = MODEL) {
  if (error instanceof Anthropic.AuthenticationError)
    return 'The AI service refused the key. It may be mistyped, expired, or revoked.';
  if (error instanceof Anthropic.PermissionDeniedError)
    return `The key is not allowed to use the model ${model}.`;
  if (error instanceof Anthropic.NotFoundError)
    return `The AI service does not know the model ${model}. It may have been retired.`;
  if (error instanceof Anthropic.RateLimitError)
    return 'The AI service is limiting requests from this key. The next run will try again.';
  if (error instanceof Anthropic.APIConnectionError) return 'The AI service could not be reached.';
  if (error instanceof Anthropic.APIError) {
    const said = String(error.error?.error?.message ?? error.message ?? '')
      .replace(/\s+/g, ' ')
      .slice(0, 200);
    return `The AI service answered with an error (${error.status ?? 'no status'}): ${said}`;
  }
  return String(error?.message ?? error)
    .split('\n')[0]
    .slice(0, 200);
}
