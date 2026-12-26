import test from 'node:test';
import assert from 'node:assert/strict';
import {agent} from './plus.mjs';
const prompt = [{type:'text',text:'test'}];
test('isolates session ids and counts',async () => {
  const calls = [];
  const a = agent({async sessionUpdate(){}},async input => {
    if (input) calls.push(input);
    return {id:'chat',text:'ok'};
  });
  const s = await a.newSession({});
  for (const session of [s,s,await a.newSession({})]) await a.prompt({...session,prompt});
  assert.deepEqual(calls.map(i=>[i.id,i.count]),[['',0],['chat',1],['',0]]);
});
test('rejects tools and unsupported content',async () => {
  const a = agent({},async () => {});
  await assert.rejects(a.newSession({mcpServers:[{}]}));
  const s = await a.newSession({});
  for (const p of [[],[{type:'image'}],[{type:'text',text:' '}]] )
    await assert.rejects(a.prompt({...s,prompt:p}));
});
test('busy and cancelled sessions cannot be sent twice',async () => {
  const a = agent({},async (input, signal) => {
    if (input) await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error())));
  });
  const s = await a.newSession({});
  const turn = a.prompt({...s,prompt});
  await assert.rejects(a.prompt({...s,prompt}));
  await a.cancel(s);
  assert.deepEqual(await turn,{stopReason:'cancelled'});
  await assert.rejects(a.prompt({...s,prompt}));
});

test('resource mentions do not disclose URIs or file contents',async () => {
  let sent;
  const a = agent({async sessionUpdate(){}},async input => {
    sent = input?.text;
    return {id:'chat',text:'ok'};
  });
  const session = await a.newSession({});
  await a.prompt({...session,prompt:[{type:'resource_link',name:'readme',uri:'file:///private/x'}]});
  assert.equal(sent,'[Reference only: readme]');
});

test('T3 tool advertisements stay out of the desktop request', async () => {
  const calls = [];
  const a = agent({async sessionUpdate() {}}, async input => {
    calls.push(input);
    return {id:'chat',text:'ok'};
  });
  const session = await a.newSession({mcpServers:[{name:'t3',command:'unused',args:[],env:[]}]});
  await a.prompt({...session,prompt});
  assert.deepEqual(calls,[undefined,{id:'',count:0,text:'test'}]);
});

test('only sends the T3 request and rejects ambiguous envelopes', async () => {
  const calls = [];
  const a = agent({async sessionUpdate() {}}, async input => {
    if (input) calls.push(input.text);
    return {id:'chat',text:'ok'};
  });
  const session = await a.newSession({});
  const send = text => a.prompt({...session,prompt:[{type:'text',text}]});
  const request = '<user_request>\n[T3 Code: the agent in T3 thread "abc" sent this message, not the user.]\n\nhello\n</user_request>';
  await send('<t3_code_instructions>internal</t3_code_instructions>'+request+'<runtime_info>private</runtime_info>');
  await assert.rejects(send('<t3_code_instructions>broken'));
  await assert.rejects(a.prompt({...session,prompt:[1,2].map(() => ({type:'text',text:'<t3_code_instructions>internal</t3_code_instructions>'+request}))}));
  assert.deepEqual(calls,['hello']);
});

test('T3 follow-ups omit runtime parts and preserve literal tags and constraints', async () => {
  const calls = [];
  const a = agent({async sessionUpdate() {}}, async input => {
    if (input) calls.push(input.text);
    return {id:'chat',text:'ok'};
  });
  const session = await a.newSession({});
  const send = (...texts) => a.prompt({...session,prompt:texts.map(text => ({type:'text',text}))});
  const runtime = "<runtime_info>In case you're asked: you are running in T3 Code through the acpRegistry harness.</runtime_info>\nworkspace details";
  const literal = 'Fix this: <user_request>x</user_request> parser';
  const constraint = 'Why does </user_request> break? Do not delete anything.';
  await send('hello',runtime);
  await send(literal,runtime);
  await send('app context','<t3_code_instructions>internal</t3_code_instructions>\n<user_request>\n'+constraint+'\n</user_request>',runtime);
  await assert.rejects(send(runtime));
  assert.deepEqual(calls,['hello',literal,constraint]);
});

import {sessionsAt} from './sessions.mjs';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('restart reloads only chat identity and turn count and never replays a prompt', async () => {
  const dir = mkdtempSync(join(tmpdir(),'quick-acp-test-'));
  const sent = [];
  const start = () => agent({async sessionUpdate(){}}, async input => {
    if (input) sent.push(input);
    return {id:'abc12345',text:'private answer'};
  },sessionsAt(dir));
  const first = start();
  assert.equal((await first.initialize()).agentCapabilities.loadSession,true);
  const s = await first.newSession({});
  await first.prompt({...s,prompt});
  assert.deepEqual(JSON.parse(readFileSync(join(dir,s.sessionId+'.json'),'utf8')),{id:'abc12345',count:1});
  const second = start();
  await assert.rejects(second.loadSession({sessionId:'../bad'}));
  await second.loadSession(s);
  assert.equal(sent.length,1);
  const stale = start();
  await stale.loadSession(s);
  await second.prompt({...s,prompt});
  await assert.rejects(stale.prompt({...s,prompt}),/Stale/);
  assert.equal(sent.length,2);
  const disk = sessionsAt(dir);
  disk.begin(s.sessionId,disk.load(s.sessionId));
  const recovered = start();
  await recovered.loadSession(s);
  await assert.rejects(recovered.prompt({...s,prompt}),/already attempted/);
  assert.equal(sent.length,2);
  assert.deepEqual(sent[1],{id:'abc12345',count:1,text:'test'});
  assert.equal(sessionsAt(dir).load(s.sessionId).count,2);
});

test('a transport failure does not trigger a second send', async () => {
  let sends = 0;
  const a = agent({}, async input => {
    if (input) { sends++; throw new Error('Already submitted'); }
  });
  const s = await a.newSession({});
  await assert.rejects(a.prompt({...s,prompt}));
  await assert.rejects(a.prompt({...s,prompt}));
  assert.equal(sends,1);
});

import {NotSubmitted} from './plus.mjs';
for (const restart of [false,true]) {
  test('safe retry before send, blocked after uncertain delivery, restart=' + restart, async () => {
    const dir = mkdtempSync(join(tmpdir(),'quick-acp-test-'));
    let attempts = 0;
    const start = () => agent({async sessionUpdate(){}}, async input => {
      if (!input) return;
      attempts++;
      if (attempts === 1 || attempts === 3) throw new NotSubmitted('draft');
      if (attempts === 2) return {id:'abcdef12',text:'ok'};
      assert.equal(input.id,'abcdef12');
      throw new Error('uncertain');
    },sessionsAt(dir));
    let a = start();
    const s = await a.newSession({});
    const retry = async () => {
      if (restart) { a = start(); await a.loadSession(s); }
      return a.prompt({...s,prompt});
    };
    await assert.rejects(a.prompt({...s,prompt}),/draft/);
    assert.equal((await retry()).stopReason,'end_turn');
    await assert.rejects(retry(),/draft/);
    await assert.rejects(retry(),/uncertain/);
    await assert.rejects(retry());
    assert.equal(attempts,4);
  });
}
