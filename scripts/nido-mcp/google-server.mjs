import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFirenzeMcpServer } from './firenze.mjs';
import { createGoogleDevClient, readDevConfig } from './google-dev.mjs';

try {
  const client = createGoogleDevClient(await readDevConfig());
  await client.check();
  if (process.argv.includes('--check')) {
    console.log('Nido Dev: authenticated Google/Firebase admin; read-only authorization check passed.');
  } else {
    const server = createFirenzeMcpServer(client);
    await server.connect(new StdioServerTransport());
  }
} catch (e) {
  // Only fixed messages, never provider response bodies or tokens.
  console.error(e instanceof Error ? e.message : 'Nido Google authentication failed.');
  process.exitCode = 1;
}
