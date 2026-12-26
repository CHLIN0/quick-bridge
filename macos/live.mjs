// Explicit live smoke test. Sends three messages to the current Quick account.
import { ClientSideConnection, ndJsonStream } from '@zed-industries/agent-client-protocol';
import { spawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const p = spawn(process.execPath,[fileURLToPath(new URL('./plus.mjs', import.meta.url))],{stdio:['pipe','pipe','inherit']});
let answer = '';
const client = new ClientSideConnection(() => ({
  async sessionUpdate({update}) { answer += update.content.text; }
}), ndJsonStream(Writable.toWeb(p.stdin), Readable.toWeb(p.stdout)));
try {
  const init = await client.initialize({protocolVersion:1,clientCapabilities:{}});
  assert.equal(init.protocolVersion,1);
  await client.authenticate({methodId:'desktop'});
  const {sessionId} = await client.newSession({cwd:process.cwd(),mcpServers:[]});
  for (const [text, expected] of [
    ['Use no tools. Multiply 53 by 23. Reply with only the decimal digits.', '1219'],
    ['Use no tools. Add 14 to your previous answer. Reply with only the decimal digits.', '1233'],
    ['Use no tools. Reply exactly with the sentence Run **tests** first. Use the indicated Markdown bold formatting.', 'Run tests first.']
  ]) {
    answer = '';
    const start = Date.now();
    const result = await client.prompt({sessionId,prompt:[{type:'text',text}]});
    assert.equal(result.stopReason,'end_turn');
    assert.ok(answer.trim() === expected, 'Unexpected answer, withheld');
    console.log('ACP received', expected, Date.now()-start, 'ms');
  }
} finally { p.stdin.end(); }
