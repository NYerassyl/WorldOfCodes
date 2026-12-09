import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../lib/errors.js';
import { classifyDockerFailure, memoryFlags, reapContainer } from './dockerSandbox.js';
import { buildCase, finalizeVerdict, skippedCases } from './judgeMetrics.js';

// Only trusted fixture data is read by admin. Player SQL runs as a distinct
// read-only, non-owner role in a disposable, networkless PostgreSQL container.
const WORKER = `set -eu
initdb -D /tmp/db -U admin -A trust --no-locale -E UTF8 -c shared_buffers=8MB -c max_connections=10 -c timezone=UTC >/dev/null
pg_ctl -D /tmp/db -l /tmp/postgres.log -o "-c listen_addresses='' -c unix_socket_directories=/tmp -c shared_buffers=8MB -c max_connections=10" -w start >/dev/null
psql -X -h /tmp -U admin -d postgres -v ON_ERROR_STOP=1 -f /workspace/fixture.sql >/dev/null
psql -X -h /tmp -U admin -d postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE judge LOGIN; REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO judge; GRANT SELECT ON ALL TABLES IN SCHEMA public TO judge; REVOKE TEMP ON DATABASE postgres FROM PUBLIC; ALTER ROLE judge SET default_transaction_read_only=on; ALTER ROLE judge SET statement_timeout='1500ms';" >/dev/null
# The measured window covers only the player query (client connect + server
# execution); initdb, fixture loading and container startup are outside it.
# Server memory is not attributable to one query, so memory is null.
if START=$(date +%s%N) && result=$(psql -X -q -t -A -h /tmp -U judge -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate -c "$(cat /workspace/query.sql)" 2>/tmp/query.err); then
  RC=0
else
  RC=1
fi
END=$(date +%s%N)
MS=$(( (END - START) / 1000000 ))
if [ "$RC" = 0 ]; then
  printf '{"ok":true,"rows":%s,"ms":%s}\\n' "$result" "$MS"
else
  if grep -q '57014' /tmp/query.err; then
    printf '{"ok":false,"status":"TIME_LIMIT","ms":%s}\\n' "$MS"
  else
    printf '{"ok":false,"status":"RUNTIME_ERROR","ms":%s}\\n' "$MS"
  fi
fi
`;

export async function runSqlQuery({ sourceCode, fixture, image = process.env.SQL_JUDGE_IMAGE || 'postgres:17', timeoutMs = 12000 }) {
  if (typeof sourceCode !== 'string' || sourceCode.length > 20000) throw new AppError(400, 'INVALID_INPUT', 'SQL must be up to 20000 characters');
  if (!sourceCode.trim()) return { status: 'RUNTIME_ERROR' };
  // The derived-table grammar and read-only role enforce query-only execution;
  // leading SQL comments remain valid without a fragile keyword parser.
  if (!fixture || typeof fixture.setupSQL !== 'string' || fixture.setupSQL.length > 200000) throw new AppError(503, 'JUDGE_MISCONFIGURED', 'SQL fixture is not configured');
  const directory = await mkdtemp(join(tmpdir(), 'woc-sql-'));
  const name = 'woc-sql-' + randomUUID();
  try {
    const query = sourceCode.trim().replace(/;\s*$/, '');
    // -c sends the entire text to the SQL server, never psql backslash commands.
    await writeFile(join(directory, 'query.sql'), `SELECT COALESCE(json_agg(row_to_json(result)), '[]'::json) FROM (\n${query}\n) AS result;`, {mode:0o644});
    await writeFile(join(directory, 'fixture.sql'), fixture.setupSQL, {mode:0o644});
    await chmod(directory, 0o755);
    const args = ['run','--name',name,'--label','woc.judge=1','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
      '--pids-limit=64',...memoryFlags('256m'),'--cpus=1','--user=postgres','--tmpfs=/tmp:rw,nosuid,nodev,size=128m,mode=1777',
      '--mount',`type=bind,src=${directory},dst=/workspace,readonly`,'--entrypoint','sh',image,'-c',WORKER];
    return await new Promise((resolve, reject) => {
      execFile('docker', args, {timeout:timeoutMs,killSignal:'SIGKILL',maxBuffer:65536}, async (error, stdout) => {
        const state = await reapContainer(name);
        if (error) {
          const status = classifyDockerFailure(error, { state });
          // The worker prints a JSON verdict for every user-code failure, so an
          // exited container without output means initdb/psql setup failed.
          if (status === 'RUNTIME_ERROR' && !String(stdout).trim())
            return reject(new AppError(503,'JUDGE_UNAVAILABLE','Isolated SQL worker is unavailable; no verdict was stored'));
          if (status) return resolve({ status });
          return reject(new AppError(503,'JUDGE_UNAVAILABLE','Isolated SQL worker is unavailable; no verdict was stored'));
        }
        let result;
        try { result=JSON.parse(stdout); } catch { return resolve({status:'RUNTIME_ERROR'}); }
        if (!result.ok || !Array.isArray(result.rows))
          return resolve({status:result.status==='TIME_LIMIT'?'TIME_LIMIT':'RUNTIME_ERROR', timeMs:result.ms});
        resolve({status:'EXECUTED',value:result.rows, timeMs:result.ms});
      });
    });
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

export async function judgeSql({sourceCode,cases,...options}) {
  if (!Array.isArray(cases) || !cases.length || cases.length > 20) throw new AppError(503,'JUDGE_MISCONFIGURED','SQL cases are not configured');
  const results=[];
  for(const [position,test] of cases.entries()) {
    const fixture=JSON.parse(test.argsJson)[0];
    const result=await runSqlQuery({sourceCode,fixture,...options});
    if(result.status!=='EXECUTED') {
      results.push(buildCase(position,result.status,result));
      return finalizeVerdict(result.status,skippedCases(results,cases.length),cases.length);
    }
    if(!isDeepStrictEqual(result.value,JSON.parse(test.expectedJson))) {
      results.push(buildCase(position,'WRONG_ANSWER',result));
      return finalizeVerdict('WRONG_ANSWER',skippedCases(results,cases.length),cases.length);
    }
    results.push(buildCase(position,'PASSED',result));
  }
  return finalizeVerdict('ACCEPTED',results,cases.length);
}
