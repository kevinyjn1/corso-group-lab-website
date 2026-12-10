/**
 * The one place the review and the request flow call the model: how it signs in, and that a
 * request sent through the real SDK comes back as an answer in the form asked for.
 *
 * Nothing here reaches the network. A stand-in `fetch` plays GitHub, the service's sign-in, and
 * the model.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { ask, canSignIn, explain, githubSignIn } from './ask.mjs';

const GITHUB = {
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://vouch.example/token?api-version=2',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'the-runner',
};
const RULE = { ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_1', ANTHROPIC_ORGANIZATION_ID: 'org-1' };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** GitHub, the sign-in, and the model, each counting what it was asked. */
function service({ github = 200, answer = { areas: ['robotics'] } } = {}) {
  const seen = { tokens: 0, exchanges: [], requests: [] };
  const fetcher = async (address, init = {}) => {
    const url = new URL(String(address));
    const headers = new Headers(init.headers);
    if (url.host === 'vouch.example') {
      assert.equal(headers.get('authorization'), 'Bearer the-runner');
      assert.equal(url.searchParams.get('audience'), 'https://api.anthropic.com');
      if (github !== 200) return json({ message: 'no' }, github);
      seen.tokens += 1;
      return json({ value: `github-token-${seen.tokens}` });
    }
    assert.equal(url.host, 'api.anthropic.com');
    if (url.pathname === '/v1/oauth/token') {
      const body = JSON.parse(init.body);
      seen.exchanges.push(body);
      return json({
        access_token: `pass-${seen.exchanges.length}`,
        expires_in: 600,
        token_type: 'Bearer',
      });
    }
    assert.equal(url.pathname, '/v1/messages');
    seen.requests.push({ headers, body: JSON.parse(init.body) });
    return json({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: JSON.stringify(answer) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 120, output_tokens: 9 },
    });
  };
  return { seen, fetcher };
}

const SCHEMA = {
  type: 'object',
  properties: { areas: { type: 'array', items: { type: 'string' } } },
  required: ['areas'],
  additionalProperties: false,
};

test('signing in needs a key, or a rule and someone to vouch for the run', () => {
  assert.equal(canSignIn({}), false);
  assert.equal(canSignIn({ ANTHROPIC_API_KEY: 'k' }), true);
  assert.equal(canSignIn({ ...RULE }), false);
  assert.equal(canSignIn({ ...GITHUB }), false);
  assert.equal(canSignIn({ ...RULE, ...GITHUB }), true);
  assert.equal(canSignIn({ ...RULE, ANTHROPIC_IDENTITY_TOKEN_FILE: '/tmp/token' }), true);
  assert.equal(canSignIn({ ...RULE, ANTHROPIC_IDENTITY_TOKEN: 'jwt' }), true);
  assert.equal(canSignIn({ ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_1', ...GITHUB }), false);
  assert.equal(canSignIn({ ...RULE, ACTIONS_ID_TOKEN_REQUEST_URL: 'https://x' }), false);

  // A workflow passes an unset variable as empty text. It is removed, not sent on.
  const env = { ...RULE, ...GITHUB, ANTHROPIC_WORKSPACE_ID: ' ', ANTHROPIC_API_KEY: '', OTHER: '' };
  assert.equal(canSignIn(env), true);
  assert.deepEqual(env, { ...RULE, ...GITHUB, OTHER: '' });
  const unset = { ANTHROPIC_FEDERATION_RULE_ID: '', ANTHROPIC_ORGANIZATION_ID: '', ...GITHUB };
  assert.equal(canSignIn(unset), false);
});

test('off GitHub, with a key, or without a rule, the SDK is left to its own rules', () => {
  assert.deepEqual(githubSignIn({}), {});
  assert.deepEqual(githubSignIn({ ...RULE }), {});
  assert.deepEqual(githubSignIn({ ...GITHUB }), {});
  assert.deepEqual(githubSignIn({ ...GITHUB, ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_1' }), {});
  assert.deepEqual(githubSignIn({ ...GITHUB, ...RULE, ANTHROPIC_API_KEY: 'k' }), {});
});

test('every sign-in asks GitHub for a new token, since each is good for one exchange', async () => {
  const { seen, fetcher } = service();
  const { credentials } = githubSignIn(
    {
      ...GITHUB,
      ...RULE,
      ANTHROPIC_SERVICE_ACCOUNT_ID: 'svac_1',
      ANTHROPIC_WORKSPACE_ID: 'wrkspc_1',
    },
    fetcher,
  );
  const first = await credentials();
  const second = await credentials();
  assert.equal(first.token, 'pass-1');
  assert.equal(second.token, 'pass-2');
  assert.ok(first.expiresAt > Date.now() / 1000);
  assert.deepEqual(
    seen.exchanges.map((body) => body.assertion),
    ['github-token-1', 'github-token-2'],
  );
  assert.deepEqual(seen.exchanges[0], {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: 'github-token-1',
    federation_rule_id: 'fdrl_1',
    organization_id: 'org-1',
    service_account_id: 'svac_1',
    workspace_id: 'wrkspc_1',
  });
});

test('when GitHub will not vouch for the run, that is what the failure says', async () => {
  const { fetcher } = service({ github: 403 });
  const { credentials } = githubSignIn({ ...GITHUB, ...RULE }, fetcher);
  await assert.rejects(credentials(), /GitHub did not vouch for this run \(it answered 403\)/);
});

test('a request through the SDK signs in once and returns the answer in its form', async () => {
  const { seen, fetcher } = service({ answer: { areas: ['robotics', 'medical-ai'] } });
  const client = new Anthropic({
    maxRetries: 0,
    fetch: fetcher,
    ...githubSignIn({ ...GITHUB, ...RULE }, fetcher),
  });
  const first = await ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client });
  const second = await ask({ guide: 'Answer.', prompt: 'Two.', schema: SCHEMA, client });

  assert.deepEqual(first, {
    answer: { areas: ['robotics', 'medical-ai'] },
    model: 'claude-opus-5-5',
    tokens: { read: 120, written: 9 },
  });
  assert.deepEqual(second.answer, first.answer);
  // Two questions, one sign-in.
  assert.equal(seen.exchanges.length, 1);
  assert.equal(seen.requests.length, 2);

  const { headers, body } = seen.requests[0];
  assert.equal(headers.get('authorization'), 'Bearer pass-1');
  assert.equal(headers.get('x-api-key'), null);
  assert.match(headers.get('anthropic-beta'), /oauth-2025-04-20/);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.system, 'Answer.');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'One.' }]);
  // The model is offered no tools: it can only answer.
  assert.equal(body.tools, undefined);
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.deepEqual(body.output_config.format.schema, SCHEMA);
});

test('an answer cut short, declined, or not in the form is a failure, not an entry', async () => {
  const reply = (over) => async () =>
    json({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-5',
      content: [{ type: 'text', text: '{"areas":["robot' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 1, output_tokens: 1 },
      ...over,
    });
  const client = (fetcher) => new Anthropic({ apiKey: 'test', maxRetries: 0, fetch: fetcher });
  const send = (fetcher) =>
    ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client: client(fetcher) });

  await assert.rejects(send(reply({})), /cut off before it was complete/);
  for (const content of [
    [],
    [{ type: 'text', text: 'Here you go.' }],
    [{ type: 'text', text: '"text"' }],
  ])
    await assert.rejects(
      send(reply({ stop_reason: 'end_turn', content })),
      /did not have the required form/,
    );
  await assert.rejects(
    send(reply({ stop_reason: 'refusal', content: [], stop_details: { category: 'cyber' } })),
    /declined to answer \(category: cyber\)/,
  );
});

test('a failure is explained in one sentence a maintainer can act on', async () => {
  const refuse = (status, type) => async () =>
    json({ type: 'error', error: { type, message: 'no' } }, status);
  const failure = async (fetcher) => {
    const client = new Anthropic({ apiKey: 'test', maxRetries: 0, fetch: fetcher });
    try {
      await ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client });
    } catch (error) {
      return explain(error);
    }
    return 'no failure';
  };
  assert.match(await failure(refuse(401, 'authentication_error')), /refused the sign-in/);
  assert.match(await failure(refuse(403, 'permission_error')), /not allowed to use the model/);
  assert.match(await failure(refuse(404, 'not_found_error')), /may have been retired/);
  assert.match(await failure(refuse(429, 'rate_limit_error')), /limiting requests/);
  assert.match(await failure(refuse(529, 'overloaded_error')), /answered with an error \(529\): /);

  // A sign-in the service does not accept names the place to look.
  const { fetcher } = service();
  const rejecting = async (address, init) =>
    String(address).endsWith('/v1/oauth/token')
      ? json({ error: 'invalid_grant', error_description: 'no rule matched' }, 401)
      : fetcher(address, init);
  const client = new Anthropic({
    maxRetries: 0,
    fetch: rejecting,
    ...githubSignIn({ ...GITHUB, ...RULE }, rejecting),
  });
  let said = 'no failure';
  try {
    await ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client });
  } catch (error) {
    said = explain(error);
  }
  assert.match(said, /did not accept this repository's sign-in \(401\)/);
  assert.match(said, /Workload identity page of the Claude Console/);
  assert.doesNotMatch(said, /github-token|the-runner/);
});

test('when the service refuses the fallback option, the request is sent again without it', async () => {
  const { seen, fetcher } = service();
  const picky = async (address, init = {}) => {
    const sent = String(address).endsWith('/v1/messages') ? JSON.parse(init.body) : {};
    if ('fallbacks' in sent) {
      seen.refused = (seen.refused ?? 0) + 1;
      return json(
        { type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: no' } },
        400,
      );
    }
    return fetcher(address, init);
  };
  const client = new Anthropic({ apiKey: 'test', maxRetries: 0, fetch: picky });
  const result = await ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client });
  assert.deepEqual(result.answer, { areas: ['robotics'] });
  assert.equal(seen.refused, 1);
  assert.equal(seen.requests.length, 1);
  assert.equal('fallbacks' in seen.requests[0].body, false);
  assert.equal(seen.requests[0].body.model, 'claude-opus-5-5');
});

test('a request the service refuses outright, or cannot be sent, fails with the reason', async () => {
  const failure = async (fetcher) => {
    const client = new Anthropic({ apiKey: 'test', maxRetries: 0, fetch: fetcher });
    try {
      await ask({ guide: 'Answer.', prompt: 'One.', schema: SCHEMA, client });
    } catch (error) {
      return explain(error);
    }
    return 'no failure';
  };
  // Refused with and without the fallback option: the second refusal is the one reported.
  const refused = await failure(async () =>
    json(
      {
        type: 'error',
        error: { type: 'invalid_request_error', message: 'prompt is\n  too   long' },
      },
      400,
    ),
  );
  assert.equal(refused, 'The AI service answered with an error (400): prompt is too long');

  const unreachable = await failure(async () => {
    throw new TypeError('fetch failed');
  });
  assert.equal(unreachable, 'The AI service could not be reached.');

  // Anything else is said in its own first line, kept short.
  assert.equal(explain(new Error('First line.\nSecond line.')), 'First line.');
  assert.equal(explain('x'.repeat(300)).length, 200);
});
