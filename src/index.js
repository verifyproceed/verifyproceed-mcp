#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';

const server = createServer();
await server.connect(new StdioServerTransport());
console.error('VerifyProceed MCP server running on stdio' + (process.env.VERIFYPROCEED_API_KEY ? '' : ' (no API key: only get_coverage will work)'));
