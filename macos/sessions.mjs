import { unlinkSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export function sessionsAt(dir) {
  function path(id) {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw new Error('Invalid session');
    return join(dir, id + '.json');
  }
  return {
    begin(sessionId, state) {
      mkdirSync(dir, {recursive:true, mode:0o700});
      const file = path(sessionId);
      const prior = this.load(sessionId);
      if (prior.count !== state.count || prior.id !== state.id) throw new Error('Stale Quick session');
      // Only one process may attempt this turn, including after a crash.
      try { writeFileSync(file + '.' + state.count + '.attempt', '', {mode:0o600,flag:'wx'}); }
      catch { throw new Error('Turn already attempted. Check Quick before starting another session.'); }
    },
    releaseUnsent(sessionId, state) {
      unlinkSync(path(sessionId) + '.' + state.count + '.attempt');
    },
    save(sessionId, state) {
      mkdirSync(dir, {recursive:true, mode:0o700});
      const file = path(sessionId);
      const tmp = file + '.' + randomUUID();
      writeFileSync(tmp, JSON.stringify({id:state.id,count:state.count}), {mode:0o600,flag:'wx'});
      renameSync(tmp,file);
    },
    load(sessionId) {
      const {id,count} = JSON.parse(readFileSync(path(sessionId),'utf8'));
      if (id === '' && count === 0) return {id,count};
      if (!/^[a-z0-9-]{1,64}$/i.test(id) || !Number.isSafeInteger(count) || count < 1)
        throw new Error('Invalid Quick session metadata');
      return {id,count};
    }
  };
}
