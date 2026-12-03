import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { snapshotFrom } from './adapters.mjs';
import { publishSnapshot } from './feed.mjs';

const MAX_INPUT_BYTES = 4 * 1024 * 1024;
const usage = 'Usage: node <path-to-publish-snapshot.mjs> [--format snapshot|orca-items|orca-jira] [--profile absolute-path] [--feed workflow] [--scope label] file.json|-';

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      format: { type: 'string', default: 'snapshot' },
      profile: { type: 'string' },
      feed: { type: 'string' },
      scope: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(usage);
  } else {
    if (positionals.length !== 1 || !['snapshot', 'orca-items', 'orca-jira'].includes(values.format)) throw new Error(usage);
    const input = positionals[0] === '-' ? process.stdin : createReadStream(positionals[0]);
    const chunks = [];
    let length = 0;
    for await (const chunk of input) {
      length += chunk.length;
      if (length > MAX_INPUT_BYTES) throw new Error('命令输入超过 4 MiB。');
      chunks.push(chunk);
    }
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const snapshot = snapshotFrom(values.format, payload, { scope: values.scope });
    const result = await publishSnapshot(values.profile ?? process.env.ORCA_USER_DATA_PATH, snapshot, values.feed);
    console.log(JSON.stringify({ ok: true, ...result }));
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? '输入须是有效 JSON。' : error.message);
  process.exitCode = 1;
}
