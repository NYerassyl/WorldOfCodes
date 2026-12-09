import { judgePython, runPythonExample } from './dockerJudge.js';
import { judgeSql, runSqlQuery } from './sqlJudge.js';
import { judgeJavascript, runJavascriptExample } from './jsJudge.js';
import { judgeJava, runJavaExample } from './javaJudge.js';
import { judgeCpp, runCppExample } from './cppJudge.js';
import { AppError } from '../lib/errors.js';
import { sweepStaleJudgeContainers } from './dockerSandbox.js';
import { judgeStdio, runStdio } from './stdioJudge.js';
import { isStdioProblem } from './stdio.js';

// Containers are not started with --rm (their OOM flag must survive), so a
// crashed API process can leave woc-* containers behind. Sweep them once per
// process, in the background, without delaying or failing the first verdict.
let staleContainersSwept = false;
function sweepStaleContainersOnce() {
  if (staleContainersSwept) return;
  staleContainersSwept = true;
  sweepStaleJudgeContainers().catch(() => {});
}

export async function judgeLearning(job) {
  sweepStaleContainersOnce();
  const language = job.language || 'python';
  // Custom invocation of a whole program on the player's own input.
  if(job.kind==='run')return runStdio({language,sourceCode:job.sourceCode,input:job.input});
  if(job.kind==='example') {
    if(language==='sql')return runSqlQuery({sourceCode:job.sourceCode,fixture:job.fixture});
    if(language==='python')return runPythonExample(job);
    if(language==='javascript')return runJavascriptExample(job);
    if(language==='java')return runJavaExample(job);
    if(language==='cpp')return runCppExample(job);
  } else {
    // Whole programs (stdin/stdout) run in whichever language the player chose.
    if(isStdioProblem({language,functionName:job.functionName}))return judgeStdio({language,sourceCode:job.sourceCode,cases:job.cases});
    if(language==='python')return judgePython(job.language ? {...job,timeoutMs:12000,executionTimeoutMs:2000} : job);
    if(language==='sql')return judgeSql(job);
    if(language==='javascript')return judgeJavascript({...job,timeoutMs:12000,executionTimeoutMs:2000});
    if(language==='java')return judgeJava({...job,timeoutMs:20000,executionTimeoutMs:2000});
    if(language==='cpp')return judgeCpp({...job,timeoutMs:8000});
  }
  throw new AppError(503,'JUDGE_UNAVAILABLE','No isolated worker for this language');
}
