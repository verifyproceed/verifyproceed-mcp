// HTTP client for the VerifyProceed API. Fails closed: any error becomes a BLOCK result.

export const DEFAULT_BASE_URL = 'https://api.verifyproceed.com';
export const GET_KEY_URL = 'https://verifyproceed.com/get-api-key';

export const ACTIONS = [
  'swap', 'transfer', 'bridge', 'yield_deposit', 'generic',
  'approve', 'mint', 'stake', 'add_liquidity', 'contract_call',
];

export const VERDICTS = ['proceed', 'wait', 'block'];

function blocked(reason, detail, extra = {}) {
  return {
    verdict: 'block',
    verified: false,
    confidence: 0,
    risk: 'high',
    expires_in: 0,
    failure_modes: [reason],
    detail,
    ...extra,
  };
}

export class VerifyProceedClient {
  constructor({ apiKey, baseUrl = DEFAULT_BASE_URL, timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
    this.apiKey = apiKey || '';
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async call(method, path, body, { needsKey = true, expectVerdict = true } = {}) {
    if (needsKey && !this.apiKey) {
      return blocked('missing_api_key',
        `VERIFYPROCEED_API_KEY is not set. Get a free key (100 calls/month) at ${GET_KEY_URL} and add it to this MCP server's env.`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = { accept: 'application/json', 'user-agent': 'verifyproceed-mcp/0.1.0' };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
      const res = await this.fetch(this.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      let data = null;
      try { data = await res.json(); } catch { data = null; }

      if (res.status === 402) {
        return blocked('api_key_invalid_or_missing',
          `The API key was not accepted (HTTP 402). Check VERIFYPROCEED_API_KEY, or get a free key at ${GET_KEY_URL}.`,
          { status: 402 });
      }
      if (res.status === 429) {
        return blocked('free_calls_used_up', 'This key has used its free calls for the month (HTTP 429).', { status: 429 });
      }
      if (!res.ok) return blocked('verifyproceed_http_error', `HTTP ${res.status}`, { status: res.status });
      if (!data || typeof data !== 'object') return blocked('verifyproceed_bad_response', 'Response was not JSON');
      if (expectVerdict && !VERDICTS.includes(data.verdict)) {
        return blocked('verifyproceed_bad_response', 'Response had no valid verdict');
      }
      return expectVerdict ? { ...data, verified: true } : data;
    } catch (err) {
      const reason = err?.name === 'AbortError' ? 'verifyproceed_timeout' : 'verifyproceed_unreachable';
      return blocked(reason, String(err?.message || err));
    } finally {
      clearTimeout(timer);
    }
  }

  guard(input) {
    return this.call('POST', '/v1/acp/guard', { chain: 'base', strict_mode: true, ...input });
  }

  oracle(input) {
    return this.call('POST', '/v1/oracle', { chain: 'base', assets: ['USDC'], ...input });
  }

  decide(input) {
    return this.call('POST', '/v1/decide', input);
  }

  coverage() {
    return this.call('GET', '/v1/coverage', undefined, { needsKey: false, expectVerdict: false });
  }
}

const NEXT_STEP = {
  proceed: 'PROCEED: checks passed. Continue, still within your own limits and approvals.',
  wait: 'WAIT: do not execute now. Re-check later with a fresh call; never reuse this result.',
  block: 'BLOCK: do not execute.',
};

/** One readable line for the model, then the full JSON. */
export function summarize(result) {
  if (!VERDICTS.includes(result?.verdict)) return JSON.stringify(result, null, 2);
  let head = NEXT_STEP[result.verdict];
  if (result.verified === false) head += ` Could not verify (${result.failure_modes?.[0]}): ${result.detail}`;
  else if (result.failure_modes?.length) head += ` Failure modes: ${result.failure_modes.join(', ')}.`;
  if (result.verified && result.expires_in) head += ` Valid for ${result.expires_in}s.`;
  return `${head}\n\n${JSON.stringify(result, null, 2)}`;
}
