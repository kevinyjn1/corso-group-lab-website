/**
 * The one place the monthly review calls an AI model.
 *
 * One request, one answer. The model is offered no tools, so it cannot open a web page, read a
 * file, or run anything: it reads the message it is sent and returns an answer in a fixed form.
 * The instructions it works from are in guide.md, the form of its answer in draft.mjs.
 *
 * It signs in without a stored key. On GitHub, a job that is allowed to (`id-token: write`) asks
 * GitHub for a short-lived token that says which repository and branch is running, and the
 * service exchanges it for a pass that lasts minutes (workload identity federation). The rule
 * that allows the exchange is made once in the Claude Console; its IDs are not secrets and reach
 * this code as ANTHROPIC_FEDERATION_RULE_ID and ANTHROPIC_ORGANIZATION_ID. On a developer's
 * machine an ANTHROPIC_API_KEY in the environment works too. Nothing that signs in is ever
 * written to a file, a log, or a proposal.
 */
import Anthropic from '@anthropic-ai/sdk';
import { oidcFederationProvider } from '@anthropic-ai/sdk/lib/credentials/oidc-federation';
import { WorkloadIdentityError } from '@anthropic-ai/sdk/lib/credentials/types';

/** Where the service's passes are asked for, and whom GitHub's token is addressed to. */
const SERVICE = 'https://api.anthropic.com';

/** The settings the SDK reads to sign in. A workflow passes unset ones as empty text. */
const SIGN_IN = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_FEDERATION_RULE_ID',
  'ANTHROPIC_ORGANIZATION_ID',
  'ANTHROPIC_SERVICE_ACCOUNT_ID',
  'ANTHROPIC_WORKSPACE_ID',
  'ANTHROPIC_IDENTITY_TOKEN',
  'ANTHROPIC_IDENTITY_TOKEN_FILE',
];

/**
 * Whether there is a way to sign in to the service: a key, or everything federation needs.
 * Settings that are present but empty are removed first, so that an unset repository variable
 * is not sent to the service as an empty value.
 */
export function canSignIn(env = process.env) {
  for (const name of SIGN_IN)
    if (env[name] !== undefined && env[name].trim() === '') delete env[name];
  const vouchedFor =
    onGitHub(env) || env.ANTHROPIC_IDENTITY_TOKEN_FILE || env.ANTHROPIC_IDENTITY_TOKEN;
  const federation =
    env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID && vouchedFor;
  return Boolean(env.ANTHROPIC_API_KEY || federation);
}

/** Whether this is a GitHub job that may ask GitHub to vouch for it. */
const onGitHub = (env) =>
  Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);

/**
 * How the client signs in on GitHub, as options for the SDK's client. Empty anywhere else, and
 * when a key is set, so that the SDK's own rules apply there.
 *
 * GitHub's token is good for one exchange and for about five minutes. The service's pass lasts
 * ten, and the SDK asks for a new one before it runs out. So a token is never kept: each time
 * the SDK needs a pass, a new token is asked of GitHub. A run may then take as long as it needs
 * and ask the model as many times as it needs.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {typeof fetch} [fetcher]
 */
export function githubSignIn(env = process.env, fetcher = fetch) {
  if (env.ANTHROPIC_API_KEY || !onGitHub(env)) return {};
  if (!env.ANTHROPIC_FEDERATION_RULE_ID || !env.ANTHROPIC_ORGANIZATION_ID) return {};

  const identityTokenProvider = async () => {
    const address = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
    address.searchParams.set('audience', SERVICE);
    const response = await fetcher(address, {
      headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok)
      throw new Error(`GitHub did not vouch for this run (it answered ${response.status}).`);
    const { value } = await response.json();
    if (typeof value !== 'string' || value === '')
      throw new Error('GitHub answered without a token for this run.');
    return value;
  };

  return {
    credentials: oidcFederationProvider({
      identityTokenProvider,
      federationRuleId: env.ANTHROPIC_FEDERATION_RULE_ID,
      organizationId: env.ANTHROPIC_ORGANIZATION_ID,
      serviceAccountId: env.ANTHROPIC_SERVICE_ACCOUNT_ID,
      workspaceId: env.ANTHROPIC_WORKSPACE_ID,
      baseURL: SERVICE,
      fetch: fetcher,
    }),
  };
}

/** One client for the life of a run, so that a run which asks twice signs in once. */
let signedIn;
const client = () => (signedIn ??= new Anthropic({ maxRetries: 3, ...githubSignIn() }));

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
export async function ask({ guide, prompt, schema, model = MODEL, client: sender = client() }) {
  const request = {
    model,
    max_tokens: 16000,
    system: guide,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
  };

  let message;
  try {
    message = await sender.beta.messages.create({
      ...request,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
  } catch (error) {
    if (!(error instanceof Anthropic.BadRequestError)) throw error;
    message = await sender.messages.create(request);
  }

  if (message.stop_reason === 'refusal') {
    throw new Error(
      `The model declined to answer (category: ${message.stop_details?.category ?? 'not given'}).`,
    );
  }
  if (message.stop_reason === 'max_tokens')
    throw new Error('The answer was cut off before it was complete.');
  return {
    answer: readAnswer(message),
    model: message.model,
    tokens: { read: message.usage?.input_tokens ?? 0, written: message.usage?.output_tokens ?? 0 },
  };
}

/** The answer, which the service holds to the form asked for, read from the message's text. */
function readAnswer(message) {
  const text = (message.content ?? []).find((block) => block.type === 'text')?.text;
  try {
    const answer = JSON.parse(text);
    if (answer !== null && typeof answer === 'object') return answer;
  } catch {
    // Falls through: text that is not JSON is the same failure as no text.
  }
  throw new Error('The answer did not have the required form.');
}

/** Why a request failed, as one plain sentence a maintainer can act on. */
export function explain(error, model = MODEL) {
  if (error instanceof WorkloadIdentityError)
    return `The Claude API did not accept this repository's sign-in (${error.statusCode ?? 'no answer'}). Its rule, on the Workload identity page of the Claude Console, has to name this repository and its main branch, and the two IDs in this repository's variables have to be that rule's.`;
  if (error instanceof Anthropic.AuthenticationError)
    return 'The Claude API refused the sign-in. The rule or the key may have been removed, or may have expired.';
  if (error instanceof Anthropic.PermissionDeniedError)
    return `This sign-in is not allowed to use the model ${model}.`;
  if (error instanceof Anthropic.NotFoundError)
    return `The AI service does not know the model ${model}. It may have been retired.`;
  if (error instanceof Anthropic.RateLimitError)
    return 'The AI service is limiting requests from this account. The next run will try again.';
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
