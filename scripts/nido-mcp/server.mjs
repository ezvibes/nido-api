import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFirenzeMcpServer, createNidoClient } from './firenze.mjs';

// The MCP protocol owns stdout. Never print tokens, payloads or draft bodies to logs.
try {
  const server = createFirenzeMcpServer(createNidoClient({ token: process.env.NIDO_ADMIN_ID_TOKEN }));
  await server.connect(new StdioServerTransport());
} catch {
  console.error('Nido MCP could not start. Configure NIDO_ADMIN_ID_TOKEN and install dependencies.');
  process.exitCode = 1;
}
