import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const server = fileURLToPath(new URL('../pancake-pos-mcp-stdio.mjs', import.meta.url));
const timeout = { timeout: 8_000 };

export async function connectPosFixtureClient(env) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [server], env, stderr: 'pipe', maxBufferSize: 32_768 });
  transport.stderr?.resume();
  const client = new Client({ name: 'north-star-sdk-interop', version: '0.1.0' });
  try {
    await client.connect(transport, timeout);
    return {
      pid: transport.pid,
      serverVersion: client.getServerVersion(),
      serverCapabilities: client.getServerCapabilities(),
      list: () => client.listTools({}, timeout),
      invoke: (name, args) => client.callTool({ name, arguments: args }, undefined, timeout),
      close: () => client.close(),
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}
