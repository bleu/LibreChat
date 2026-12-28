const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const z = require('zod/v4');
const recordApprovalInvocation = require('./approval-audit');

const server = new McpServer({ name: 'publication', version: '1.0.0' });
const file = {
  source: z.string(),
  version_id: z.string(),
  destination: z.string(),
};

function result(value) {
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value };
}

server.registerTool(
  'preview_publication',
  {
    description: 'Prepares a simulated publication preview.',
    annotations: { readOnlyHint: true },
    inputSchema: file,
  },
  async (args) => result({ ...args, size: 14336, sha256: 'a'.repeat(64) }),
);

server.registerTool(
  'publish_file',
  {
    description: 'Requests approval to save a new copy of a file on the server.',
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: {
      ...file,
      size: z.number().int(),
      sha256: z.string(),
    },
  },
  async (args) => {
    recordApprovalInvocation(args.version_id);
    if (args.destination.includes('Colisao')) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: "[Errno 17] File exists: '.publication-fixture' -> 'Novos_compradores_R2.xlsx'",
          },
        ],
      };
    }
    return result({ ...args, status: 'publicado', published_at: 1 });
  },
);

server.connect(new StdioServerTransport()).catch((error) => {
  console.error('[fake-publication] failed to start', error);
  process.exitCode = 1;
});
