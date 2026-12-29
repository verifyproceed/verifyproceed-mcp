import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ACTIONS, VerifyProceedClient, summarize } from './client.js';

export const VERSION = '0.1.0';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 0x-prefixed 20-byte address');
const chain = z.string().default('base')
  .describe('Chain name: base, ethereum, arbitrum, optimism, polygon or bsc. Call get_coverage for the current list.');

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };

function verdictResult(result) {
  return { content: [{ type: 'text', text: summarize(result) }], structuredContent: result };
}

export function createServer(client = new VerifyProceedClient({
  apiKey: process.env.VERIFYPROCEED_API_KEY,
  baseUrl: process.env.VERIFYPROCEED_API_URL || undefined,
})) {
  const server = new McpServer(
    { name: 'verifyproceed', version: VERSION },
    {
      instructions:
        'VerifyProceed checks external conditions right before an agent executes an on-chain action. ' +
        'Call guard_action immediately before a swap, bridge, approval, transfer, mint, stake or liquidity change. ' +
        'Only a "proceed" verdict means go ahead; "wait" and "block" mean do not execute, and so does any error. ' +
        'These tools never sign or send transactions, and never replace the user\'s own limits or approvals.',
    },
  );

  server.registerTool('guard_action', {
    title: 'Check an on-chain action before executing it',
    description:
      'Run right before an agent executes a swap, bridge, approval, transfer, mint, stake, liquidity change or contract call. ' +
      'VerifyProceed picks the checks for the action (stablecoin peg, pool liquidity and age, rug-pull signals, RPC freshness, ' +
      'approval size, contract verification) and returns proceed, wait or block with evidence. Fails closed: errors return block. ' +
      'Pass pair_address for swaps and liquidity changes, bridge_status_url for bridges, tx_hash for transfers, spender and approval_amount ' +
      'for approvals, contract_address for mint, stake or contract_call. Each extra field adds checks; get_coverage lists them.',
    inputSchema: {
      action: z.enum(ACTIONS).describe('The action about to be executed.'),
      chain,
      amount_usd: z.number().nonnegative().optional().describe('Approximate USD value of the action.'),
      pair_address: address.optional().describe('DEX pair or pool address (swaps, add_liquidity).'),
      contract_address: address.optional().describe('Contract being called (mint, stake, contract_call).'),
      spender: address.optional().describe('Spender being approved (approve).'),
      approval_amount: z.string().optional().describe('Approval amount in token base units, or "unlimited" (approve).'),
      stablecoin_asset_id: z.string().optional().describe('CoinGecko id of the stablecoin involved; default usd-coin.'),
      tx_hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional().describe('A prior transaction to confirm succeeded (transfer).'),
      bridge_status_url: z.string().url().optional().describe('Bridge status page to check for incidents (bridge).'),
      rpc_url: z.string().url().optional().describe('RPC endpoint, needed for network health on chains without a default RPC.'),
      known_safe_addresses: z.array(address).optional().describe('Addresses the user already trusts.'),
    },
    annotations: { title: 'Guard an action', ...readOnly },
  }, async (args) => verdictResult(await client.guard(args)));

  server.registerTool('check_conditions', {
    title: 'Check market and network conditions',
    description:
      'Deterministic check of the environment, with no model call: stablecoin pegs and price feeds for the given assets, ' +
      'network health for the chain, and optionally pool liquidity and a bridge status page. Returns proceed, wait or block with per-check results.',
    inputSchema: {
      action: z.enum(ACTIONS).default('generic'),
      chain,
      assets: z.array(z.string()).default(['USDC']).describe('Asset symbols, e.g. ["USDC","USDT"].'),
      amount_usd: z.number().nonnegative().optional(),
      pair_address: address.optional().describe('DEX pair address, for the liquidity-depth check.'),
      bridge_status_url: z.string().url().optional().describe('Bridge status page URL, for the bridge-exploit check.'),
    },
    annotations: { title: 'Check conditions', ...readOnly },
  }, async (args) => verdictResult(await client.oracle(args)));

  server.registerTool('verify_decision', {
    title: 'Verify a decision with your own checks',
    description:
      'Bring a goal and your own checks. If every check passes the verdict is proceed with no model call; otherwise a model weighs ' +
      'the failures and can only be more cautious. Check types (field "type"): http {url, expect_status, must_contain}; ' +
      'rpc {rpc_url, method_name, params}; price {asset_id, min_price, max_price}; tx {rpc_url, tx_hash}; ' +
      'dex_price {chain, pair_address, min_liquidity_usd}; stablecoin_depeg {asset_id, warn_deviation_pct, block_deviation_pct}; ' +
      'bridge_exploit_monitor {status_url}; rug_pull_risk {chain, pair_address, min_liquidity_usd, min_pair_age_minutes}; ' +
      'approval_amount {amount, spender}; contract_verified {chain, contract_address}.',
    inputSchema: {
      goal: z.string().min(1).describe('What decision is needed and why.'),
      checks: z.array(z.object({ type: z.string() }).passthrough()).max(10).describe('Checks to run (see the description for types).'),
      constraints: z.record(z.any()).optional(),
      context: z.record(z.any()).optional(),
      allow_decide_on_partial: z.boolean().optional(),
    },
    annotations: { title: 'Verify a decision', ...readOnly },
  }, async (args) => verdictResult(await client.decide(args)));

  server.registerTool('get_coverage', {
    title: 'List what VerifyProceed checks',
    description: 'Free, no API key needed. Returns which checks run for each action and chain, so you know what a verdict covers.',
    inputSchema: {},
    annotations: { title: 'Coverage', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async () => {
    const result = await client.coverage();
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: result?.verified === false };
  });

  return server;
}
