import { AppError, isUniqueError, notFound } from '../lib/errors.js';
import { judgeLearning } from './learningJudge.js';
import { ensurePrerequisite } from '../learning/prerequisites.js';
import { PYTHON_COURSE_ID } from '../learning/pythonCourse.js';
import { logLimitViolation } from './limitAudit.js';
import { isStdioProblem, problemLanguages } from './stdio.js';
import { runStdio } from './stdioJudge.js';

// MEMORY_LIMIT and OUTPUT_LIMIT are faults of the submitted code, so they count
// as an attempt; the database enum only stores RUNTIME_ERROR for them, and the
// precise limit is audit-logged instead.
const JUDGE_VERDICTS = ['ACCEPTED', 'WRONG_ANSWER', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'OUTPUT_LIMIT'];
const STORED_VERDICT = { MEMORY_LIMIT: 'RUNTIME_ERROR', OUTPUT_LIMIT: 'RUNTIME_ERROR' };

export const publicProblemSelect = {
  id:true, lessonId:true, title:true, statement:true, language:true, topicSlug:true, difficulty:true, practiceLevel:true,
  functionName:true, starterCode:true, rewardXp:true, rewardCoins:true,
  testCases:{where:{isSample:true},orderBy:{position:'asc'},select:{argsJson:true,expectedJson:true}}
};
export async function getPublicProblemBank(prisma,{topic,difficulty,includeSql=false}={}) {
  return prisma.problem.findMany({
    where:{isPublished:true,isLessonExercise:false,...(!includeSql?{language:{in:['python','javascript','java','cpp']}}:{}),OR:[{lessonId:null},{lesson:{topic:{course:{isPublished:true}}}}],
      ...(topic?{topicSlug:topic}:{}),...(difficulty?{difficulty}:{})},
    orderBy:[{difficulty:'asc'},{id:'asc'}],select:publicProblemSelect
  });
}
/** Server-only: includes hidden cases. Never expose on client/Socket.IO. */
export async function getJudgableProblem(prisma,problemId) {
  const p=await prisma.problem.findFirst({
    where:{id:problemId,isPublished:true,OR:[{lessonId:null},{lesson:{topic:{course:{isPublished:true}}}}]},
    select:{id:true,language:true,topicSlug:true,difficulty:true,functionName:true,isLessonExercise:true,
      testCases:{orderBy:{position:'asc'},select:{argsJson:true,expectedJson:true}}}
  });
  if(!p)throw notFound();return p;
}
// Same-code cooldown for practice submissions. It is enforced against stored
// Submission rows (not process memory), so it holds across instances and
// restarts. Judged-but-identical code never reaches the judge again; the stored
// result is returned instead, preserving the successful prior response.
const PRACTICE_COOLDOWN_MS = (() => {
  const raw = Number(process.env.PRACTICE_SUBMISSION_COOLDOWN_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 5000;
})();
async function recentPracticeSubmission(prisma, { userId, problemId, sourceCode }) {
  if (!PRACTICE_COOLDOWN_MS) return null;
  return prisma.submission.findFirst({
    where: { userId, problemId, sourceCode, createdAt: { gte: new Date(Date.now() - PRACTICE_COOLDOWN_MS) } },
    select: { id: true, status: true, passedCases: true, totalCases: true }
  });
}

export async function submitProblem(prisma,{userId,problemId,sourceCode,language,judge=judgeLearning}) {
  const problem=await prisma.problem.findFirst({where:{id:problemId,isPublished:true},
    include:{testCases:{orderBy:{position:'asc'}},lesson:{include:{topic:{include:{course:true}}}}}});
  if(!problem || (problem.lesson && !problem.lesson.topic.course.isPublished))throw notFound();
  if(!['python','sql','javascript','java','cpp'].includes(problem.language))throw new AppError(503,'JUDGE_UNAVAILABLE','No judge for language');
  // Whole-program problems accept every supported language; the rest only their own.
  const chosen=language??problem.language;
  if(!problemLanguages(problem).includes(chosen))throw new AppError(400,'UNSUPPORTED_LANGUAGE',`Submit this problem in: ${problemLanguages(problem).join(', ')}`);
  // A repeated identical submission returns the stored result, so the client
  // still sees the same 200 response without another judge run or a second row.
  const recent = await recentPracticeSubmission(prisma,{userId,problemId,sourceCode});
  if (recent) return {submissionId:recent.id,status:recent.status,passedCases:recent.passedCases,
    totalCases:recent.totalCases,rewarded:false,earnedXp:0,earnedCoins:0,
    ...(recent.status==='ACCEPTED'&&problem.editorial?{explanation:problem.editorial}:{})};
  await ensurePrerequisite(prisma,userId,problem.lesson);
  const verdict=await judge({language:chosen,sourceCode,functionName:problem.functionName,cases:problem.testCases});
  if(!JUDGE_VERDICTS.includes(verdict?.status))
    throw new AppError(503,'JUDGE_UNAVAILABLE','Judge did not return a trustworthy verdict');
  logLimitViolation(verdict.status,{userId,problemId,language:chosen});
  const status=STORED_VERDICT[verdict.status]??verdict.status;
  const record=async(tx,rewarding)=>{
    const submission=await tx.submission.create({data:{userId,problemId,sourceCode,status,
      passedCases:verdict.passedCases,totalCases:verdict.totalCases}});
    if(rewarding) {
      await tx.problemCompletion.create({data:{userId,problemId}});
      await tx.rewardLedger.create({data:{userId,kind:'PROBLEM',sourceId:problemId,xp:problem.rewardXp,coins:problem.rewardCoins}});
      await tx.user.update({where:{id:userId},data:{xp:{increment:problem.rewardXp},coins:{increment:problem.rewardCoins}}});
      if(problem.lessonId){
        if(problem.lesson.topic.course.id===PYTHON_COURSE_ID){
          const total=await tx.problem.count({where:{lessonId:problem.lessonId,isPublished:true,isLessonExercise:true}});
          const completed=await tx.problemCompletion.count({where:{userId,problem:{lessonId:problem.lessonId,isPublished:true,isLessonExercise:true}}});
          const quiz=await tx.quizResult.findUnique({where:{userId_lessonId:{userId,lessonId:problem.lessonId}},select:{passedAt:true}});
          const done=Boolean(quiz?.passedAt)&&completed>=total;
          await tx.lessonProgress.upsert({where:{userId_lessonId:{userId,lessonId:problem.lessonId}},
            create:{userId,lessonId:problem.lessonId,completedAt:done?new Date():null},
            update:done?{completedAt:new Date()}:{}});
        } else {
          const total=await tx.problem.count({where:{lessonId:problem.lessonId,isPublished:true}});
          const completed=await tx.problemCompletion.count({where:{userId,problem:{lessonId:problem.lessonId,isPublished:true}}});
          if(total<1)throw new AppError(503,'LESSON_MISCONFIGURED','Lesson has no published problems');
          await tx.lessonProgress.upsert({where:{userId_lessonId:{userId,lessonId:problem.lessonId}},
            create:{userId,lessonId:problem.lessonId,completedAt:completed===total?new Date():null},
            update:completed===total?{completedAt:new Date()}:{}});
        }
      }
    }
    return {submissionId:submission.id,status,passedCases:verdict.passedCases,
      totalCases:verdict.totalCases,rewarded:rewarding,earnedXp:rewarding?problem.rewardXp:0,
      earnedCoins:rewarding?problem.rewardCoins:0,
      ...(typeof verdict.compileError==='string'?{compileError:verdict.compileError.slice(0,4000)}:{}),
      ...(verdict.status==='ACCEPTED'&&problem.editorial?{explanation:problem.editorial}:{})};
  };
  if(verdict.status!=='ACCEPTED')return prisma.$transaction(tx=>record(tx,false));
  for(let retry=0;retry<3;retry++){
    try{return await prisma.$transaction(tx=>record(tx,true),{isolationLevel:'Serializable'});}
    catch(e){
      if(e?.code==='P2034'&&retry<2)continue;
      if(!isUniqueError(e))throw e;
      const completion=await prisma.problemCompletion.findUnique({where:{userId_problemId:{userId,problemId}}});
      if(!completion)throw e;
      return prisma.$transaction(tx=>record(tx,false));
    }
  }
}

// Custom invocation for whole-program problems: one run on the player's own
// input. Nothing is stored and nothing is rewarded. One run per player at a
// time, with a short pause between runs, keeps the judge fair to everyone.
const RUN_PAUSE_MS=(()=>{const raw=Number(process.env.PRACTICE_RUN_PAUSE_MS);return Number.isFinite(raw)&&raw>=0?raw:1500;})();
const running=new Map();
export async function runProblemCode(prisma,{userId,problemId,sourceCode,language,input,runner=runStdio}) {
  const problem=await prisma.problem.findFirst({where:{id:problemId,isPublished:true},select:{id:true,language:true,functionName:true}});
  if(!problem)throw notFound();
  if(!isStdioProblem(problem))throw new AppError(400,'RUN_UNSUPPORTED','Custom runs are available for whole-program problems only');
  if(!problemLanguages(problem).includes(language))throw new AppError(400,'UNSUPPORTED_LANGUAGE',`Run this problem in: ${problemLanguages(problem).join(', ')}`);
  const last=running.get(userId);
  if(last==='busy'||(typeof last==='number'&&Date.now()-last<RUN_PAUSE_MS))throw new AppError(429,'RUN_COOLDOWN','Wait a moment before running again');
  running.set(userId,'busy');
  try{
    return await runner({language,sourceCode,input});
  }finally{
    running.set(userId,Date.now());
  }
}
