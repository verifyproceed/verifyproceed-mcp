# VerifyProceed MCP server

[![verifyproceed/verifyproceed-mcp MCP server](https://glama.ai/mcp/servers/verifyproceed/verifyproceed-mcp/badges/score.svg)](https://glama.ai/mcp/servers/verifyproceed/verifyproceed-mcp)

Let your AI agent check the world before it moves money on-chain.

Right before a swap, bridge, approval or transfer, the agent calls `guard_action`. [VerifyProceed](https://verifyproceed.com) checks stablecoin pegs, pool liquidity and age, rug-pull signals and RPC freshness, and answers **proceed**, **wait** or **block** with evidence. Anything other than proceed, including a timeout or an error, means don't execute.

The server never signs or sends transactions and never sees a wallet key. It doesn't replace your own limits or approvals; it adds a check in front of them.

## Tools

| Tool | What it does | Key needed |
| --- | --- | --- |
| `guard_action` | Name the action you're about to take; VerifyProceed picks the checks. Start here. | Yes |
| `check_conditions` | Deterministic check of pegs, price feeds, network health, liquidity and bridge status. No model call. | Yes |
| `verify_decision` | Bring a goal and your own checks (up to 10). | Yes |
| `get_coverage` | Which checks run for each action and chain. | No |

Chains: Base, Ethereum, Arbitrum, Optimism, Polygon and BNB Smart Chain. `get_coverage` returns the live list.

## Setup

1. Get a free API key (100 calls a month): https://verifyproceed.com/get-api-key
2. Add the server to your MCP client.

**Claude Desktop** (`claude_desktop_config.json`), **Cursor** (`.cursor/mcp.json`) and most other clients:

```json
{
  "mcpServers": {
    "verifyproceed": {
      "command": "npx",
      "args": ["-y", "@verifyproceed/mcp"],
      "env": { "VERIFYPROCEED_API_KEY": "vp_your_key" }
    }
  }
}
```

**Claude Code:**

```sh
claude mcp add verifyproceed --env VERIFYPROCEED_API_KEY=vp_your_key -- npx -y @verifyproceed/mcp
```

Requires Node.js 18 or newer.

## Try it on Glama

The server is listed on [Glama](https://glama.ai/mcp/servers/verifyproceed/verifyproceed-mcp). There you can browse its tools, check its quality score, and test it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing.

Also listed in the [official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=verifyproceed) as `io.github.verifyproceed/verifyproceed`.

## How an agent should use it

```
Agent: about to swap $50 USDC → TOKEN on Base, pool 0xabc…
  → guard_action { action: "swap", chain: "base", amount_usd: 50, pair_address: "0xabc…" }
  ← "BLOCK: do not execute. Failure modes: one_or_more_checks_failed, hard_failure."
     (the evidence in the result shows which check failed, e.g. the rug-pull check on that pool)
Agent: tells the user and doesn't trade.
```

- **proceed**: continue, still within the user's own limits and approvals.
- **wait**: don't trade now; check again later with a fresh call.
- **block**: don't trade.
- **Could not verify** (missing key, timeout, API error): treated as block.

## Configuration

| Variable | Default |
| --- | --- |
| `VERIFYPROCEED_API_KEY` | none (required for every tool but `get_coverage`) |
| `VERIFYPROCEED_API_URL` | `https://api.verifyproceed.com` |

Each tool call that uses the API is one call against your key. Without a key, agents can also pay per call with x402 on Base ($0.001 USDC) using [`@verifyproceed/sdk`](https://www.npmjs.com/package/@verifyproceed/sdk) directly.

## Development

```sh
npm install
npm test     # 10 tests, no network
```

## License

MIT
