import { PrismaClient } from '@prisma/client';
import { algorithms, copyExercises } from './seedData.js';
import { advancedLessons } from './learningPack.js';
import { javascriptLessons } from './seedDataJs.js';
import { javaLessons } from './seedDataJava.js';
import { cppLessons } from './seedDataCpp.js';
import { toStdio } from './stdioFormat.js';
import { pythonLessons, pythonModules } from '../src/learning/pythonCourse.js';
import { retireOldPythonLessons, seedPythonCourse } from './seedPython.js';
const prisma = new PrismaClient();
function reward(d) { return d==='EASY' ? {rewardXp:20,rewardCoins:5} : d==='MEDIUM' ? {rewardXp:35,rewardCoins:9} : {rewardXp:60,rewardCoins:15}; }
async function addProblem(source,lessonId,topicSlug) {
  // Practice problems are seeded in Codeforces style: whole programs, any language.
  const p=toStdio(source);
  const data={lessonId,title:p.title,statement:p.statement,language:p.language||'python',topicSlug,practiceLevel:p.practiceLevel||null,editorial:p.explanation?p.explanation+"\n\n"+p.complexity:null,difficulty:p.difficulty,functionName:p.functionName,starterCode:p.starterCode,...(p.practiceLevel?{rewardXp:[20,30,40,55,75][p.practiceLevel-1],rewardCoins:[5,7,10,14,20][p.practiceLevel-1]}:reward(p.difficulty)),isPublished:true};
  await prisma.problem.upsert({where:{id:p.id},create:{id:p.id,...data},update:data});
  for(let i=0;i<p.cases.length;i++){
    const [args,expected]=p.cases[i],id=p.id+'-t'+(i+1);
    const item={problemId:p.id,position:i+1,argsJson:JSON.stringify(args),expectedJson:JSON.stringify(expected),isSample:i<(p.sampleCount||1)};
    await prisma.testCase.upsert({where:{id},create:{id,...item},update:item});
  }
}
async function main(){
  await seedPythonCourse(prisma);
  for(const p of algorithms)await addProblem(p,null,p.topicSlug);
  await prisma.course.upsert({where:{id:'sql-practice'},create:{id:'sql-practice',title:'SQL: relational query workshop',language:'sql',description:'Joins, aggregation and consecutive-day window queries with isolated PostgreSQL practice',isPublished:true},update:{}});
  // Only the SQL lesson of the old pack stays in the seed; its Python lessons
  // are retired below without deleting existing rows.
  for(const lesson of advancedLessons.filter(lesson => lesson.example.language === 'sql')){
    const topicId='sql-lab', lessonId=topicId+'-lesson';
    await prisma.topic.upsert({where:{id:topicId},create:{id:topicId,courseId:'sql-practice',title:lesson.title,position:1},update:{title:lesson.title,position:1}});
    const data={title:lesson.title,theoryMd:lesson.theory,prerequisiteId:lesson.prerequisiteLessonId,exampleJson:JSON.stringify(lesson.example)};
    await prisma.lesson.upsert({where:{id:lessonId},create:{id:lessonId,topicId,position:1,...data},update:data});
    for(const problem of lesson.problems)await addProblem(problem,lessonId,lesson.id);
  }
  await retireOldPythonLessons(prisma);
  await prisma.course.upsert({where:{id:'javascript-foundations'},create:{id:'javascript-foundations',title:'JavaScript basics',language:'javascript',description:'Pure-function practice judged in an isolated Node sandbox',isPublished:true},update:{}});
  for(let i=0;i<javascriptLessons.length;i++){
    const s=javascriptLessons[i],topicId='js-'+s.id,lessonId=topicId+'-lesson';
    await prisma.topic.upsert({where:{id:topicId},create:{id:topicId,courseId:'javascript-foundations',title:s.title,position:i+1},update:{title:s.title,position:i+1}});
    await prisma.lesson.upsert({where:{id:lessonId},create:{id:lessonId,topicId,title:s.title,position:1,theoryMd:s.theory},update:{title:s.title,theoryMd:s.theory}});
    for(const p of s.problems)await addProblem(p,lessonId,s.id);
  }
  await prisma.course.upsert({where:{id:'java-foundations'},create:{id:'java-foundations',title:'Java basics',language:'java',description:'Pure-method practice judged in an isolated JDK sandbox',isPublished:true},update:{}});
  for(let i=0;i<javaLessons.length;i++){
    const s=javaLessons[i],topicId='java-'+s.id,lessonId=topicId+'-lesson';
    await prisma.topic.upsert({where:{id:topicId},create:{id:topicId,courseId:'java-foundations',title:s.title,position:i+1},update:{title:s.title,position:i+1}});
    await prisma.lesson.upsert({where:{id:lessonId},create:{id:lessonId,topicId,title:s.title,position:1,theoryMd:s.theory},update:{title:s.title,theoryMd:s.theory}});
    for(const p of s.problems)await addProblem(p,lessonId,s.id);
  }
  await prisma.course.upsert({where:{id:'cpp-foundations'},create:{id:'cpp-foundations',title:'C++ basics',language:'cpp',description:'Classic stdin/stdout practice compiled and run in an isolated g++ sandbox',isPublished:true},update:{}});
  for(let i=0;i<cppLessons.length;i++){
    const s=cppLessons[i],topicId='cpp-'+s.id,lessonId=topicId+'-lesson';
    await prisma.topic.upsert({where:{id:topicId},create:{id:topicId,courseId:'cpp-foundations',title:s.title,position:i+1},update:{title:s.title,position:i+1}});
    await prisma.lesson.upsert({where:{id:lessonId},create:{id:lessonId,topicId,title:s.title,position:1,theoryMd:s.theory},update:{title:s.title,theoryMd:s.theory}});
    for(const p of s.problems)await addProblem(p,lessonId,s.id);
  }
  for(const e of copyExercises)await prisma.copyExercise.upsert({where:{id:e.id},create:{...e,language:'python',rewardXp:5,rewardCoins:1,isPublished:true},update:{title:e.title,description:e.description,templateCode:e.templateCode}});
  const jsProblems=javascriptLessons.flatMap(l=>l.problems).length,javaProblems=javaLessons.flatMap(l=>l.problems).length,cppProblems=cppLessons.flatMap(l=>l.problems).length;
  const sqlLessons=advancedLessons.filter(lesson => lesson.example.language === 'sql');
  const pythonExercises=pythonLessons.reduce((count,lesson)=>count+lesson.topic.exercises.length,0);
  console.log(`Seed: 5 courses, ${pythonLessons.length+sqlLessons.length+javascriptLessons.length+javaLessons.length+cppLessons.length} lessons (${pythonLessons.length} Python), ${pythonExercises+algorithms.length+sqlLessons.flatMap(l=>l.problems).length+jsProblems+javaProblems+cppProblems} problems (${pythonExercises} Python exercises, ${jsProblems} JavaScript, ${javaProblems} Java, ${cppProblems} C++), ${pythonModules.length} Python modules, 3 copy exercises.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await prisma.$disconnect();});
