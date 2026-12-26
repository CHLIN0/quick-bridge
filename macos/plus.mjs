#!/usr/bin/env node
import { AgentSideConnection, ndJsonStream, RequestError } from '@zed-industries/agent-client-protocol';
import { spawn } from 'node:child_process';
import { sessionsAt } from './sessions.mjs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./desktop.swift', import.meta.url));
export class NotSubmitted extends Error {}

function desktop(input, signal) {
  return new Promise((resolve, reject) => {
    const args = [script];
    if (!input) args.push(process.argv.includes('--plan') ? '--plan' : '--doctor');
    if (process.argv.includes('--require-plus')) args.push('--require-plus');
    const proc = spawn('/usr/bin/swift', args);
    let output = '', error = '';
    proc.stdout.on('data', chunk => output += chunk);
    proc.stderr.on('data', chunk => error += chunk);
    proc.stdout.setEncoding('utf8');
    proc.on('error', reject);
    proc.stdin.on('error', () => {});
    const cancel = () => proc.stdin.end();
    signal?.addEventListener('abort', cancel);
    if (input) proc.stdin.write(JSON.stringify(input) + '\n');
    proc.on('close', code => {
      signal?.removeEventListener('abort', cancel);
      if (code === 75) return reject(new NotSubmitted(error.trim() || 'Not sent'));
      if (code !== 0) return reject(new Error(error.trim() || 'Quick unavailable'));
      try { resolve(input ? JSON.parse(output) : output.trim()); }
      catch { reject(new Error('Invalid Quick response')); }
    });
  });
}

export function agent(conn, run = desktop, store) {
  const sessions = new Map();
  let active;
  return {
    async initialize() {
      return {protocolVersion: 1, agentCapabilities: {loadSession: !!store},
        authMethods: [{id: 'desktop', name: 'Sign in inside Amazon Quick Desktop'}]};
    },
    async authenticate({methodId}) {
      if (methodId !== 'desktop') throw RequestError.invalidParams();

      try { await run(); } catch (e) { throw RequestError.authRequired({message:e.message}); }
      return {};
    },
    async newSession({mcpServers}) {
      // T3 advertises tools on every session. Never pass their configuration to Desktop.
      if (mcpServers?.some(server => !server?.name)) throw RequestError.invalidParams();
      try { await run(); } catch (e) { throw RequestError.authRequired({message:e.message}); }
      const sessionId = randomUUID();
      const state = {id:'', count:0};
      store?.save(sessionId,state);
      sessions.set(sessionId,state);
      return {sessionId};
    },
    async loadSession({sessionId}) {
      if (!store || active) throw RequestError.invalidParams();
      try { sessions.set(sessionId, store.load(sessionId)); }
      catch { throw new RequestError(-32002, 'Quick session unavailable. Check the original chat before starting over.'); }
      return {};
    },
    async prompt({sessionId, prompt}) {
      const state = sessions.get(sessionId);
      if (!state || active || !prompt.length || prompt.some(p => !['text','resource_link'].includes(p.type)))
        throw RequestError.invalidParams({message:'Requires an idle, valid text session'});
      const parts = prompt.filter(p => p.type !== 'text' ||
        !/^\s*<runtime_info>In case you're asked: you are running in T3 Code/.test(p.text));
      const wrapped = parts.filter(p => p.type === 'text' && /^<t3_code(?:_orchestration)?_instructions>/.test(p.text));
      let text;
      if (wrapped.length) {
        // T3 can prepend app context. Only forward the request inside its instruction block.
        const match = wrapped[0].text.match(/^<t3_code(_orchestration)?_instructions>[\s\S]*?<\/t3_code\1_instructions>\s*<user_request>([\s\S]*)<\/user_request>\s*(?:<runtime_info>[\s\S]*<\/runtime_info>)?\s*$/);
        if (wrapped.length !== 1 || !match) throw RequestError.invalidParams({message:'Ambiguous T3 request'});
        text = match[2].trim();
      } else {
        text = parts.map(p => p.type === 'text' ? p.text : '[Reference only: ' + p.name + ']').join('\n');
      }
      text = text.replace(/^\[T3 Code: the agent in T3 thread "[^"\n]+" sent this message, not the user\.\]\s*/, '');
      if (!text.trim()) throw RequestError.invalidParams();
      const controller = new AbortController();
      active = {sessionId, controller};
      try {
        store?.begin(sessionId,state);
        const result = await run({...state, text}, controller.signal);
        if (controller.signal.aborted) { sessions.delete(sessionId); return {stopReason:'cancelled'}; }
        state.id = result.id;
        state.count++;
        store?.save(sessionId,state);
        await conn.sessionUpdate({sessionId, update:{sessionUpdate:'agent_message_chunk',
          content:{type:'text', text:result.text}}});
        return {stopReason:'end_turn'};
      } catch (e) {
        if (e instanceof NotSubmitted) store?.releaseUnsent(sessionId,state);
        else sessions.delete(sessionId);
        if (controller.signal.aborted) return {stopReason:'cancelled'};
        throw new RequestError(-32603, e.message.split('\n')[0].slice(0,150));
      } finally { active = undefined; }
    },
    async cancel({sessionId}) {
      if (active?.sessionId === sessionId) active.controller.abort();
    },
    disconnect() { active?.controller.abort(); }
  };
}
if (process.argv[1] && (await import('node:fs')).realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.platform !== 'darwin') throw new Error('Quick Desktop requires macOS');
  if (process.argv.includes('--doctor') || process.argv.includes('--plan')) {
    try { console.log(await desktop()); }
    catch (e) { console.error(e.message); process.exitCode = 1; }
  }
  else new AgentSideConnection(conn => {
    const handler = agent(conn, desktop, sessionsAt(join(homedir(),'Library','Application Support','Quick-acp','sessions')));
    process.stdin.once('end', handler.disconnect);
    return handler;
  }, ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
}
