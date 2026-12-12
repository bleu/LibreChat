const { randomUUID } = require('node:crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');

const server = new McpServer({ name: 'plan-check', version: '1.0.0' });
server.registerTool(
  'get_test_receipt',
  {
    description: 'Generate a random synthetic receipt for the LibreChat turn check.',
    inputSchema: {},
  },
  () => {
    const receipt = 'LC-' + randomUUID();
    console.error('Synthetic tool receipt:', receipt);
    return { content: [{ type: 'text', text: receipt }] };
  },
);
server.connect(new StdioServerTransport()).catch(() => {
  process.exitCode = 1;
});
