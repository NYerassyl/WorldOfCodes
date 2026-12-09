import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../../../server/app.js';
import { advancedLessons, advancedProblems } from '../prisma/learningPack.js';
import { judgeLearning } from '../src/problems/learningJudge.js';
import { runSqlQuery } from '../src/problems/sqlJudge.js';
import { getPublicProblemBank } from '../src/problems/service.js';
import { exercisesForLesson, exerciseRewards, pythonLessons, quizAnswers, quizRewards } from '../src/learning/pythonCourse.js';

const database=new URL(process.env.DATABASE_URL||'http://missing');
if(!['127.0.0.1','localhost'].includes(database.hostname)||!database.pathname.endsWith('_test'))throw new Error('A dedicated localhost *_test PostgreSQL database is required');
const prisma=new PrismaClient();
const casesFor=problem=>problem.cases.map(([args,expected])=>({argsJson:JSON.stringify(args),expectedJson:JSON.stringify(expected)}));

test('Python course and SQL lab: real isolated judge, shared history and saved lesson progress',{timeout:600000},async t=>{
  let server,user,token;
  try {
    await prisma.$connect();
    const app=createApp({prisma,staticDirectory:'/no-static-files'});
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
    const base=`http://127.0.0.1:${server.address().port}/api`;
    async function request(path,{method='GET',body,auth=token}={}){
      const response=await fetch(base+path,{method,headers:{...(auth?{Authorization:'Bearer '+auth}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
      return {status:response.status,body:response.status===204?null:await response.json()};
    }
    const suffix=Array.from(randomBytes(12),n=>String.fromCharCode(97+n%26)).join('');
    const account=await request('/auth/register',{method:'POST',auth:null,body:{email:suffix+'@example.com',nickname:'learn'+suffix,password:'test-password-123'}});
    assert.equal(account.status,201,JSON.stringify(account.body));user=account.body.user;token=account.body.token;

    await t.test('catalog exposes the Python course and keeps exercises out of the public bank',async()=>{
      assert.equal(await prisma.problem.count(),187);assert.equal(await prisma.lesson.count(),62);assert.equal(await prisma.course.count(),5);
      const catalog=await request('/problems',{auth:null});assert.equal(catalog.status,200);
      assert.equal(catalog.body.problems.length,22);
      assert.ok(catalog.body.problems.every(problem=>!problem.id.startsWith('pcc-')));
      assert.equal(pythonLessons.length,58);
      assert.equal(await prisma.lesson.count({where:{topic:{courseId:'python-course'}}}),58);
      const authoredExercises=pythonLessons.reduce((count,lesson)=>count+exercisesForLesson(lesson.id).length,0);
      assert.equal(authoredExercises,165);
      const course=(await request('/learning/courses',{auth:null})).body.courses.find(item=>item.id==='python-course');
      assert.equal(course.topics.length,10);
      assert.equal(course.topics.reduce((count,topic)=>count+topic.exerciseCount,0),authoredExercises);
      const arena=await getPublicProblemBank(prisma);assert.equal(arena.length,19);assert.ok(arena.every(problem=>['python','javascript','java','cpp'].includes(problem.language)));
      const publicLesson=await request('/learning/lessons/sql-lab-lesson',{auth:null});assert.equal(publicLesson.body.lesson.example.language,'sql');
      assert.equal(publicLesson.body.lesson.problems.length,3);
      const pythonLesson=await request('/learning/lessons/pcc-ch02-first-program',{auth:null});assert.equal(pythonLesson.body.lesson.quiz.questions.length,10);
      assert.equal(pythonLesson.body.lesson.exercises.length,3);
      for(const question of pythonLesson.body.lesson.quiz.questions){assert.equal(question.answer,undefined);assert.equal(question.why,undefined);assert.equal(question.options.length,4);}
      for(const exercise of pythonLesson.body.lesson.exercises){assert.equal(exercise.referenceCode,undefined);assert.equal(exercise.testCases,undefined);assert.equal(exercise.examples.length,1);}
    });
    await t.test('every authored reference passes its actual isolated worker and all fixtures',async()=>{
      for(const problem of advancedProblems){
        const result=await judgeLearning({language:problem.language,sourceCode:problem.referenceCode,functionName:problem.functionName,cases:casesFor(problem)});
        assert.equal(result.status,'ACCEPTED',`${problem.id}: ${JSON.stringify(result)}`);
        assert.equal(result.passedCases,problem.cases.length);
      }
    });
    await t.test('all six editable examples execute with their documented results',async()=>{
      for(const lesson of advancedLessons){
        const example=lesson.example;
        const result=await judgeLearning({kind:'example',language:example.language,sourceCode:example.code,functionName:example.functionName,args:example.args,fixture:example.fixture});
        assert.equal(result.status,'EXECUTED',lesson.id);assert.deepEqual(result.value,example.expected,lesson.id);
      }
    });
    await t.test('SQL executes as a read-only role, times out and has no canonical account access',async()=>{
      const fixture=advancedProblems.find(p=>p.id==='pack-quiet').cases[0][0][0];
      // runSqlQuery also reports measured timeMs; assert only the verdict data.
      const {status,value}=await runSqlQuery({sourceCode:'SELECT current_user AS role',fixture});
      assert.deepEqual({status,value},{status:'EXECUTED',value:[{role:'judge'}]});
      assert.equal((await runSqlQuery({sourceCode:'WITH erased AS (DELETE FROM learners RETURNING id) SELECT * FROM erased',fixture})).status,'RUNTIME_ERROR');
      assert.equal((await runSqlQuery({sourceCode:'SELECT * FROM "User"',fixture})).status,'RUNTIME_ERROR');
      assert.equal((await runSqlQuery({sourceCode:'SELECT pg_sleep(5)',fixture})).status,'TIME_LIMIT');
      assert.equal((await runSqlQuery({sourceCode:'SELECT 1; \\! echo not-a-query',fixture})).status,'RUNTIME_ERROR');
      await assert.rejects(runSqlQuery({sourceCode:'SELECT 1',fixture,image:'worldofcodes-missing-image:never-pull'}),error=>error.code==='JUDGE_UNAVAILABLE'&&error.status===503);
      const pythonTimeout=await judgeLearning({kind:'example',language:'python',sourceCode:'def experiment():\n    while True: pass',args:[]});
      assert.equal(pythonTimeout.status,'TIME_LIMIT');
    });
    await t.test('quiz grading unlocks topics, hides answers until passing and exercises award once',async()=>{
      const [intro0,intro1,intro2,firstProgram]=pythonLessons;
      const locked=await request(`/learning/lessons/${firstProgram.id}/start`,{method:'POST'});
      assert.equal(locked.status,409);assert.equal(locked.body.error.code,'LESSON_LOCKED');
      const failed=await request(`/learning/lessons/${intro0.id}/quiz`,{method:'POST',body:{answers:quizAnswers(intro0.id).map(answer=>(answer+1)%4)}});
      assert.equal(failed.status,200);assert.equal(failed.body.passed,false);assert.equal(failed.body.answers,undefined);assert.equal(failed.body.earnedXp,0);
      assert.ok(failed.body.results.every(result=>result.why===undefined));
      assert.equal((await prisma.user.findUnique({where:{id:user.id}})).xp,0);
      for(const lesson of [intro0,intro1,intro2]){
        const passed=await request(`/learning/lessons/${lesson.id}/quiz`,{method:'POST',body:{answers:quizAnswers(lesson.id)}});
        assert.equal(passed.status,200,JSON.stringify(passed.body));assert.equal(passed.body.passed,true);assert.equal(passed.body.rewarded,true);
      }
      const quizUser=await prisma.user.findUnique({where:{id:user.id}});assert.equal(quizUser.xp,3*quizRewards.xp);assert.equal(quizUser.coins,3*quizRewards.coins);
      assert.equal((await request(`/learning/lessons/${firstProgram.id}/start`,{method:'POST'})).status,200);
      const example=await request(`/learning/lessons/${firstProgram.id}/run-example`,{method:'POST',body:{code:'',args:[]}});
      assert.equal(example.status,404);assert.equal(example.body.error.code,'EXAMPLE_NOT_FOUND');
      const exercises=exercisesForLesson(firstProgram.id);
      let progress=await request('/learning/progress');
      let row=progress.body.lessons.find(lesson=>lesson.lessonId===firstProgram.id);
      assert.equal(row.state,'IN_PROGRESS');assert.equal(row.quizPassed,false);
      // The authored Python course completes a lesson only once its quiz is
      // passed and every exercise is accepted, so pass the quiz first.
      const quiz=await request(`/learning/lessons/${firstProgram.id}/quiz`,{method:'POST',body:{answers:quizAnswers(firstProgram.id)}});
      assert.equal(quiz.status,200,JSON.stringify(quiz.body));
      assert.equal(quiz.body.passed,true);assert.equal(quiz.body.rewarded,true);assert.equal(quiz.body.lessonCompleted,false);
      progress=await request('/learning/progress');
      row=progress.body.lessons.find(lesson=>lesson.lessonId===firstProgram.id);
      assert.equal(row.state,'IN_PROGRESS');assert.equal(row.quizPassed,true);
      assert.equal((await request(`/problems/${exercises[0].id}/submit`,{method:'POST',body:{code:'print("wrong")'}})).body.status,'WRONG_ANSWER');
      assert.equal((await request(`/problems/${exercises[0].id}/submit`,{method:'POST',body:{code:'raise ValueError()'}})).body.status,'RUNTIME_ERROR');
      assert.equal((await prisma.user.findUnique({where:{id:user.id}})).xp,4*quizRewards.xp);
      for(const [index,exercise] of exercises.entries()){
        const accepted=await request(`/problems/${exercise.id}/submit`,{method:'POST',body:{code:exercise.solution}});
        assert.equal(accepted.status,200,JSON.stringify(accepted.body));assert.equal(accepted.body.status,'ACCEPTED');assert.equal(accepted.body.rewarded,true);
        if(index===exercises.length-1)continue;
        const open=await request('/learning/progress');
        const openRow=open.body.lessons.find(lesson=>lesson.lessonId===firstProgram.id);
        assert.equal(openRow.state,'IN_PROGRESS');assert.equal(openRow.exercisesDone,index+1);
      }
      const repeat=await request(`/problems/${exercises[0].id}/submit`,{method:'POST',body:{code:exercises[0].solution}});
      assert.equal(repeat.body.rewarded,false);assert.equal(repeat.body.earnedXp,0);
      const after=await prisma.user.findUnique({where:{id:user.id}});assert.equal(after.xp,4*quizRewards.xp+3*exerciseRewards.xp);
      assert.equal(after.coins,4*quizRewards.coins+3*exerciseRewards.coins);
      const completed=await request('/learning/progress');
      const completedRow=completed.body.lessons.find(lesson=>lesson.lessonId===firstProgram.id);
      assert.equal(completedRow.state,'COMPLETED');assert.equal(completedRow.quizPassed,true);assert.equal(completedRow.exercisesDone,3);assert.equal(completedRow.exercisesTotal,3);
      const introRow=completed.body.lessons.find(lesson=>lesson.lessonId===intro0.id);
      assert.equal(introRow.state,'COMPLETED');assert.equal(introRow.exercisesTotal,0);
    });
    await t.test('SQL grades persist in canonical Submission, reward once and complete/reopen the lesson',async()=>{
      const sql=advancedProblems.filter(p=>p.language==='sql');
      const before=await prisma.user.findUnique({where:{id:user.id}});
      for(const problem of sql){
        const response=await request(`/problems/${problem.id}/submit`,{method:'POST',body:{code:problem.referenceCode}});
        assert.equal(response.status,200,JSON.stringify(response.body));assert.equal(response.body.status,'ACCEPTED');assert.equal(response.body.rewarded,true);
      }
      const repeat=await request('/problems/pack-quiet/submit',{method:'POST',body:{code:sql.find(p=>p.id==='pack-quiet').referenceCode}});
      assert.equal(repeat.body.status,'ACCEPTED');assert.equal(repeat.body.rewarded,false);assert.equal(repeat.body.earnedXp,0);
      const after=await prisma.user.findUnique({where:{id:user.id}});assert.equal(after.xp-before.xp,20+30+55);
      assert.equal(await prisma.submission.count({where:{userId:user.id,problem:{language:'sql'}}}),4);
      const progress=await request('/learning/progress');assert.equal(progress.body.lessons.find(l=>l.lessonId==='sql-lab-lesson').state,'COMPLETED');
      const canonical=await prisma.$queryRawUnsafe('SELECT sum(submissions)::int AS attempts FROM woc_profile_activity WHERE user_id=$1',user.id);
      assert.equal(canonical[0].attempts,await prisma.submission.count({where:{userId:user.id}}));
      const reopen=await request('/learning/lessons/sql-lab-lesson/start',{method:'POST'});assert.equal(reopen.body.state,'COMPLETED');
    });
  } finally {
    if(server)await new Promise(resolve=>server.close(resolve));
    if(user)await prisma.user.delete({where:{id:user.id}});
    await prisma.$disconnect();
  }
});
