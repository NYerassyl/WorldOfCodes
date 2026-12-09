import { Router } from 'express';
import { createCommentsBridge } from './commentsBridge.js';
import { asyncRoute,badRequest,ensureKeys,notFound,requireString } from '../lib/errors.js';
import { getPublicProblemBank,publicProblemSelect,submitProblem,runProblemCode } from './service.js';
import { STDIO_LIMITS,isStdioProblem,problemLanguages } from './stdio.js';
/**
 * Public shape of a problem. Whole-program problems show their samples as
 * input/output text and list every language they accept; function problems
 * keep their JSON arguments.
 */
function present(p){
  const {testCases,...safe}=p;
  const stdio=isStdioProblem(p);
  return {...safe,format:stdio?'stdio':p.language==='sql'?'sql':'function',languages:problemLanguages(p),
    ...(stdio?{limits:STDIO_LIMITS}:{}),
    examples:testCases.map(c=>{
      const args=JSON.parse(c.argsJson),expected=JSON.parse(c.expectedJson);
      return stdio?{args,expected,input:String(args),output:String(expected)}:{args,expected};
    })};
}
const LANGUAGE_IDS=['python','javascript','java','cpp','sql'];
function requireLanguage(value){
  if(typeof value!=='string'||!LANGUAGE_IDS.includes(value))throw badRequest(`language must be one of: ${LANGUAGE_IDS.join(', ')}`);
  return value;
}
export function createProblemsRouter(prisma,requireAuth,{judge,runner:customRunner}={}){
  const router=Router();
  // Runs share the judge (and its queue) when one is injected.
  const runner=customRunner??(judge?(job=>judge({kind:'run',...job})):undefined);
  router.get('/problems',asyncRoute(async(req,res)=>{
    const {topic,difficulty}=req.query;
    if(topic!==undefined&&(typeof topic!=='string'||!/^[a-z0-9-]{1,40}$/.test(topic)))throw badRequest('Invalid topic');
    if(difficulty!==undefined&&!['EASY','MEDIUM','HARD'].includes(difficulty))throw badRequest('Invalid difficulty');
    const problems=await getPublicProblemBank(prisma,{topic,difficulty,includeSql:true});
    res.json({problems:problems.map(present)});
  }));
  router.get('/problems/my-submissions',requireAuth,asyncRoute(async(req,res)=>{
    const submissions=await prisma.submission.findMany({where:{userId:req.auth.userId},orderBy:{createdAt:'desc'},
      take:50,select:{id:true,problemId:true,status:true,passedCases:true,totalCases:true,createdAt:true}});
    res.json({submissions});
  }));
  router.get('/problems/:id',asyncRoute(async(req,res)=>{
    const p=await prisma.problem.findFirst({where:{id:req.params.id,isPublished:true,OR:[{lessonId:null},{lesson:{topic:{course:{isPublished:true}}}}]},select:publicProblemSelect});
    if(!p)throw notFound();
    res.json({problem:present(p)});
  }));
  router.post('/problems/:id/submit',requireAuth,asyncRoute(async(req,res)=>{
    ensureKeys(req.body,['code','language']);
    const sourceCode=requireString(req.body.code,'code',20000);
    const language=req.body.language===undefined?undefined:requireLanguage(req.body.language);
    res.json(await submitProblem(prisma,{userId:req.auth.userId,problemId:req.params.id,sourceCode,language,...(judge?{judge}:{})}));
  }));
  router.post('/problems/:id/run',requireAuth,asyncRoute(async(req,res)=>{
    ensureKeys(req.body,['code','language','input']);
    const sourceCode=requireString(req.body.code,'code',20000);
    const language=requireLanguage(req.body.language);
    const input=req.body.input===undefined?'':req.body.input;
    if(typeof input!=='string'||input.length>64000)throw badRequest('input must be a string of up to 64000 characters');
    res.json(await runProblemCode(prisma,{userId:req.auth.userId,problemId:req.params.id,sourceCode,language,input,...(runner?{runner}:{})}));
  }));
  router.use(createCommentsBridge(requireAuth));
  return router;
}
