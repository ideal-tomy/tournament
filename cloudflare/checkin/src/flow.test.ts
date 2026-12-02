import { describe, expect, it, vi } from 'vitest';
import { Status } from 'brackets-model';
import { setup } from './testSupport';
import {WINNER_ADVANCE_SEC} from '../../../src/features/presentation/advanceTiming';
import {buildDoubleElimination,toStageData,type BracketSnapshot} from '../../../src/features/bracket/manager';
import {getChapterMatches,getCourtFillMatches,getMatchBracketKind,getMatchRoundLabel} from '../../../src/features/progression/progression';
import { firstBoardAutoFill } from '../../../src/checkin/firstBoardAutoFill';
import type { DrawState } from '../../../src/checkin/DrawControl';
import {hasUnfinishedCourtMatch} from './flow';
import type {AdvancePlacement} from '../../../src/features/bracket/resultAdvance';
interface View {scene:string;version:number;sceneSeq:number;participants:{id:string;rating:number|null}[];session:{id:string}|null;flow:{ceremony:string|null;placements:{first:string;second:string[];third:string[]}|null;phase:string;nextMatch:unknown|null;currentMatch:{id:number;teamA:string;teamB:string;kind:string;round:number}|null;championTeamId:string|null;canStart:boolean;canAdvance:boolean;canGameStart:boolean;completedMatches:number;revealedMatchIds?:number[]};bracket:unknown;teams:{id:string}[]}
async function prepared(count=8){const s=setup();await s.login();for(let i=0;i<count;i++)await s.create(`player ${i}`);const reception=await s.request('/api/checkin/state').then(r=>r.json()) as {revision:number};await s.request('/api/checkin/close','POST',{requestId:crypto.randomUUID(),expectedRevision:reception.revision});expect((await s.pair()).status).toBe(200);expect((await s.request('/api/draw/start','POST',{requestId:crypto.randomUUID(),expectedVersion:1})).status).toBe(200);
 const view=()=>s.request('/api/draw/state').then(r=>r.json()) as Promise<View>;
 const age=()=>s.db.exec("UPDATE event_state SET scene_started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 minutes')");
 async function command(action:string,extra:Record<string,unknown>={}){const current=await view();const body={requestId:crypto.randomUUID(),expectedVersion:current.version,...extra};const response=await s.request(`/api/tournament/${action}`,'POST',body);return {response,body};}
 async function advance(){age();const phase=await view();const r=await command(phase.scene==='bracket'&&phase.flow.phase!=='bracket_update'?'game-start':'advance');expect(r.response.status).toBe(200);let next=await view();if(next.flow.phase==='bracket_update'){age();expect((await command('advance')).response.status).toBe(200);next=await view();}return next;}
 return {...s,view,age,command,advance};}
describe('one continuous tournament with automatic scheduling',()=>{
 it('40人の２台開始時は画面切替と同時に１台目の対戦を準備する',async()=>{
  const s=await prepared(40);
  s.db.exec("UPDATE event_state SET scene_started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')");
  expect((await s.command('advance')).response.status).toBe(200);
  expect((await s.view()).scene).toBe('bracket');
  s.age();
  expect((await s.command('courts-open',{count:2})).response.status).toBe(200);
  const state=await s.view();
  const courts=(state.flow as unknown as {courts:{boards:{board:number;stage:string;matchId:number|null;match:{teamA:string;teamB:string}|null}[]}}).courts;
  expect(state.scene).toBe('interval');
  expect(courts.boards[0]).toMatchObject({board:1,stage:'call'});
  expect(courts.boards[0].matchId).not.toBeNull();
  expect(courts.boards[0].match?.teamA).toBeTruthy();
  expect(courts.boards[0].match?.teamB).toBeTruthy();
 });
 it('finishes four participants and recovers an older completed two-team final without changing its winner',async()=>{
  const s=await prepared(4);await s.advance();const first=await s.advance();s.age();await s.command('start');expect((await s.command('winner',{winnerSlot:1})).response.status).toBe(200);
  const result=await s.view();expect(result.flow.championTeamId).toBe(first.flow.currentMatch!.teamB);
  s.db.exec("UPDATE event_state SET scene='bracket',scene_payload=json_remove(scene_payload,'$.championTeamId'),scene_started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-5 minutes')");
  const restored=await s.advance();expect(restored.scene).toBe('award');expect(restored.flow.championTeamId).toBe(first.flow.currentMatch!.teamB);
  expect(restored.flow.ceremony).toBe('second');expect(restored.flow.placements).toEqual({first:first.flow.currentMatch!.teamB,second:[first.flow.currentMatch!.teamA],third:[]});
  expect((await s.advance()).flow.ceremony).toBe('champion');expect((await s.advance()).flow.ceremony).toBe('podium');expect((await s.advance()).scene).toBe('finished');
  expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='done'").get()!.n).toBe(1);expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='flow.winner'").get()!.n).toBe(1);
 });
 it('persists the winner and advancement before presenting result, then shows updated bracket and resolves the next match',async()=>{
  const s=await prepared();await s.advance();const first=await s.advance();s.age();const match=first.flow.currentMatch!;
  expect((await s.command('start')).response.status).toBe(200);
  const scored=await s.command('winner',{winnerSlot:0});expect(scored.response.status).toBe(200);
  const result=await s.view();expect(result.scene).toBe('result');expect(result.flow.currentMatch).toBeNull();
  const presentation=(result.flow as typeof result.flow&{resultPresentation:{beforeBracket:BracketSnapshot;match:{id:number};winnerTeamId:string}}).resultPresentation;
  expect(presentation.match.id).toBe(match.id);expect(presentation.winnerTeamId).toBe(match.teamA);expect(presentation.beforeBracket.match.find(m=>m.id===match.id)!.status).toBe(3);
  expect((result.bracket as BracketSnapshot).match.find(m=>m.id===match.id)!.status).toBe(4);
  const row=s.db.prepare('SELECT winner_team_id,status FROM matches WHERE id=?').get(`cf-rehearsal-001-bm-${match.id}`)!;
  expect(row.winner_team_id).toBe(match.teamA);expect(row.status).toBe('done');
  expect((await s.command('advance')).response.status).toBe(409);s.age();expect((await s.command('advance')).response.status).toBe(200);
  const bracket=await s.view();expect(bracket.scene).toBe('bracket');expect(bracket.flow.phase).toBe('bracket_update');expect(bracket.flow.canGameStart).toBe(false);expect(bracket.flow.canAdvance).toBe(false);expect(bracket.bracket).toEqual(result.bracket);
  expect((await s.command('game-start')).response.status).toBe(409);expect((await s.command('start')).response.status).toBe(409);s.age();expect((await s.command('advance')).response.status).toBe(200);
  const next=await s.view();expect(next.scene).toBe('vs_card');expect(next.flow.currentMatch!.id).not.toBe(match.id);expect(next.flow.completedMatches).toBe(1);
  s.age();expect((await s.view()).scene).toBe('vs_card');expect((await s.view()).flow.canStart).toBe(true);
  expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='flow.winner'").get()!.n).toBe(1);
  expect((await s.request('/api/tournament/winner','POST',scored.body)).status).toBe(200);expect((await s.view()).version).toBe(next.version);
  expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='flow.winner'").get()!.n).toBe(1);
 });
 it('starts the selected match once across two operators and safely replays a lost response',async()=>{
  const s=await prepared();await s.advance();await s.advance();s.age();const before=await s.view();
  const bodies=[0,1].map(()=>({requestId:crypto.randomUUID(),expectedVersion:before.version}));
  const responses=await Promise.all(bodies.map(b=>s.request('/api/tournament/start','POST',b)));expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  const winner=responses[0].status===200?bodies[0]:bodies[1];expect((await s.request('/api/tournament/start','POST',winner)).status).toBe(200);
  expect((await s.view()).version).toBe(before.version+1);expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='in_progress'").get()!.n).toBe(1);expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='flow.start'").get()!.n).toBe(1);
  s.faults.lostReply=true;const scored=await s.command('winner',{winnerSlot:1});expect(scored.response.status).toBe(200);s.faults.lostReply=false;
  expect((await s.request('/api/tournament/winner','POST',scored.body)).status).toBe(200);expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='flow.winner'").get()!.n).toBe(1);
 });
 it('runs four teams through results, losers bracket, grand final reset and champion without choosing a match',async()=>{
  const s=await prepared();expect((await s.command('winner',{winnerSlot:0})).response.status).toBe(409);
  expect((await s.advance()).scene).toBe('bracket');let state=await s.advance();expect(state.scene).toBe('vs_card');
  const selected:number[]=[];let guard=0,sawLoser=false,grandFinals=0;
  while(state.scene==='vs_card'&&guard++<20){
   const match=state.flow.currentMatch!;selected.push(match.id);sawLoser ||= match.kind==='loser';if(match.kind==='grand_final')grandFinals++;
   expect((await s.command('start')).response.status).toBe(409); // VS is still playing
   expect((await s.command('winner',{winnerSlot:0})).response.status).toBe(409);
   s.age();const started=await s.command('start');expect(started.response.status).toBe(200);state=await s.view();expect(state.scene).toBe('match_live');
   const before=state.version;const result=await s.command('winner',{winnerSlot:match.kind==='grand_final'?1:0});expect(result.response.status).toBe(200);
   const committed=await s.view();expect(committed.scene).toBe('result');expect(committed.flow.currentMatch).toBeNull();
   expect((await s.request('/api/tournament/winner','POST',result.body)).status).toBe(200);
   expect((await s.request('/api/tournament/winner','POST',{...result.body,winnerSlot:result.body.winnerSlot===1?0:1})).status).toBe(409);
   expect((await s.command('start')).response.status).toBe(409);
   const snapshot=s.db.prepare('SELECT bracket_snapshot FROM events').get()!;expect(JSON.parse(String(snapshot.bracket_snapshot))).toEqual(committed.bracket);
   expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='in_progress'").get()!.n).toBe(0);
   expect(committed.version).toBe(before+1);state=await s.advance();
  }
  expect(guard).toBeLessThan(20);expect(sawLoser).toBe(true);expect(grandFinals).toBe(2);expect(new Set(selected).size).toBe(selected.length);
  expect(state.scene).toBe('award');expect(state.teams.some(t=>t.id===state.flow.championTeamId)).toBe(true);expect(state.flow.nextMatch).toBeNull();
  const steps=[state.flow.ceremony];const placements=state.flow.placements!;
  expect(placements.first).toBe(state.flow.championTeamId);expect(placements.second).toHaveLength(1);expect(placements.third).toHaveLength(1);
  expect((await s.command('advance')).response.status).toBe(409); // the 3rd-place presentation is still playing
  while(state.scene==='award'&&steps.length<6){state=await s.advance();if(state.scene==='award')steps.push(state.flow.ceremony);}
  expect(steps).toEqual(['third','second','champion','podium']);
  expect(state.scene).toBe('finished');expect(s.db.prepare('SELECT status FROM events').get()!.status).toBe('finished');
  expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='done'").get()!.n).toBe(selected.length);
  expect((await s.command('start')).response.status).toBe(409);expect((await s.command('winner',{winnerSlot:0})).response.status).toBe(409);
 });
 it.each([17,18,19,20,21,22,31,32])('%iチームを2台で最後まで進め、W/Lの全試合終了後にグランドファイナルへ切り替える',async(teamCount)=>{
  const s=await prepared(teamCount*2);s.db.exec("UPDATE event_state SET scene_started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')");
  const opened=await s.command('advance');expect(opened.response.status).toBe(200);expect((await s.view()).scene).toBe('bracket');s.age();
  expect((await s.command('courts-open',{count:4})).response.status).toBe(400);
  expect((await s.command('court-start',{board:1})).response.status).toBe(409);
  expect((await s.command('courts-open',{count:2})).response.status).toBe(200);
  type Courts={count:number;showBracket:boolean;bracketSide:'winners'|'losers'|null;spotlight:{kind:string;board:number;elapsed:number;winnerSec:number;resultPresentation:{match:{id:number}}|null}|null;boards:{board:number;matchId:number|null;stage:string;showing:boolean;loserTeamId?:string;loserDrop?:AdvancePlacement|null;match:{id:number;kind:string;round:number;roundName:string}|null}[]};
  const courts=async()=>{const v=await s.view();return {v,c:(v.flow as typeof v.flow&{courts:Courts|null}).courts};};
  let {v,c}=await courts();expect(v.scene).toBe('interval');expect(c!.boards.map(b=>b.stage)).toEqual(['call','call']);
  const assigned=c!.boards.map(b=>b.matchId);
  expect((await s.command('courts-view',{show:true,bracketSide:'losers'})).response.status).toBe(200);
  ({v,c}=await courts());expect(c).toMatchObject({showBracket:true,bracketSide:'losers'});expect(c!.boards.map(b=>b.matchId)).toEqual(assigned);
  expect((await s.command('courts-view',{show:true,bracketSide:'invalid'})).response.status).toBe(400);
  expect((await s.command('courts-view',{show:false})).response.status).toBe(200);
  ({v,c}=await courts());expect(c).toMatchObject({showBracket:false,bracketSide:'losers'});
  expect((await s.command('courts-view',{show:true,bracketSide:'winners'})).response.status).toBe(200);
  ({v,c}=await courts());expect(c).toMatchObject({showBracket:true,bracketSide:'winners'});
  expect(c!.boards.every(b=>b.match?.kind==='winner')).toBe(true);
  expect(c!.boards.every(b=>b.matchId!=null&&b.match?.teamA&&b.match?.teamB)).toBe(true);
  expect(new Set(c!.boards.map(b=>b.matchId)).size).toBe(2);
  vi.useFakeTimers({toFake:['Date']});
  try{
  const later=(seconds:number)=>vi.setSystemTime(Date.now()+seconds*1000);
  expect((await s.command('court-start',{board:1})).response.status).toBe(200);expect((await s.command('court-start',{board:2})).response.status).toBe(200);
  ({v,c}=await courts());expect(c!.spotlight).toMatchObject({kind:'vs',board:1});expect(c!.boards.map(b=>b.showing)).toEqual([true,true]);
  const busy=await s.command('court-winner',{board:1,winnerSlot:0});expect(busy.response.status).toBe(409);expect((await busy.response.json() as {error:string}).error).toBe('SPOTLIGHT_PLAYING');
  later(9);({v,c}=await courts());expect(c!.spotlight).toMatchObject({kind:'vs',board:2});expect(c!.spotlight!.elapsed).toBeLessThan(1);expect(c!.boards.map(b=>b.showing)).toEqual([false,true]);
  const other=c!.boards[1].matchId;
  const firstWonMatchId=c!.boards[0].matchId!;
  const scored=await s.command('court-winner',{board:1,winnerSlot:0});expect(scored.response.status).toBe(200);
  ({v,c}=await courts());expect(c!.boards.map(b=>b.stage)).toEqual(['result','live']);expect(c!.boards[1].matchId).toBe(other);
  const {loserDrop,loserTeamId}=c!.boards[0];
  expect(loserDrop).toBeTruthy();
  const resultData=toStageData(v.bracket as BracketSnapshot);
  const landed=resultData.match.find(match=>match.id===loserDrop!.targetMatchId)!;
  expect(getMatchBracketKind(resultData,landed)).toBe('loser');
  const opponent=loserDrop!.targetSlot===0?landed.opponent1:landed.opponent2;
  expect(resultData.participant.find(person=>person.id===opponent?.id)?.name).toBe(loserTeamId);
  expect(v.flow.revealedMatchIds).not.toContain(firstWonMatchId);
  expect(c!.spotlight).toMatchObject({kind:'vs',board:2});expect((await s.command('court-next',{board:1})).response.status).toBe(409);
  later(9);({v,c}=await courts());expect(c!.spotlight).toMatchObject({kind:'winner',board:1,winnerSec:9});expect(c!.spotlight!.resultPresentation!.match.id).toBe(c!.boards[0].matchId);
  later(9);({v,c}=await courts());expect(c!.boards[1].stage).toBe('live');expect(c!.spotlight).toMatchObject({kind:'winner',board:1});expect(c!.spotlight!.elapsed).toBeGreaterThan(9);
  later(WINNER_ADVANCE_SEC);({v,c}=await courts());expect(c!.boards[1].stage).toBe('live');expect(c!.spotlight).toBeNull();
  expect(v.flow.revealedMatchIds).toContain(firstWonMatchId);
  expect(c!.boards[0].loserDrop).toEqual(loserDrop);
  expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='in_progress'").get()!.n).toBe(1);
  expect((await s.request('/api/tournament/court-winner','POST',scored.body)).status).toBe(200);expect((await s.view()).version).toBe(v.version);
  const fillIds=(view:View,courtsState:Courts,exceptBoard?:number)=>{
   const twenty=(view.flow as typeof view.flow&{twenty?:{choices:{board:number;matches:{id:number}[]}[]}}).twenty;
   if(twenty)return new Set(twenty.choices.find(row=>row.board===exceptBoard)?.matches.map(match=>match.id)??[]);
   const data=toStageData(view.bracket as BracketSnapshot);
   const taken=new Set(courtsState.boards.flatMap(b=>b.board===exceptBoard||b.matchId==null?[]:[b.matchId]));
   return new Set([
    ...getChapterMatches(data,taken).map(m=>m.id),
    ...getCourtFillMatches(data,taken).matches.map(m=>m.id),
   ]);
  };
  const wbFieldOpen=(view:View)=>{const data=toStageData(view.bracket as BracketSnapshot);return data.match.some(m=>getMatchBracketKind(data,m)==='winner'&&getMatchRoundLabel(data,m)<=1&&m.status<4&&m.opponent1!==null&&m.opponent2!==null);};
  let guard=0,sawLoser=false;
  while(v.scene==='interval'&&guard++<300){
   later(30);
   ({v,c}=await courts());if(v.scene!=='interval'||!c)break;
   const currentData=toStageData(v.bracket as BracketSnapshot);
   const readyGrandFinal=currentData.match.find(match=>getMatchBracketKind(currentData,match)==='grand_final'&&match.status===Status.Ready&&match.opponent1?.id!=null&&match.opponent2?.id!=null);
   const clearToMove=c.boards.every(board=>board.stage!=='call'&&board.stage!=='live'&&!board.showing)&&!c.spotlight;
   if(readyGrandFinal&&!hasUnfinishedCourtMatch(currentData)&&clearToMove){
    expect((v.flow as typeof v.flow&{canTransitionToFinal?:boolean}).canTransitionToFinal).toBe(true);
    const releaseBoard=firstBoardAutoFill(v as unknown as DrawState);
    expect(releaseBoard).not.toBeNull();
    const moved=await s.command('court-next',{board:releaseBoard});expect(moved.response.status).toBe(200);
    v=await s.view();expect(v.scene).toBe('vs_card');expect(v.flow.currentMatch?.id).toBe(readyGrandFinal.id);
    break;
   }
   if(c.spotlight?.kind==='losers-intro')continue;
   const board=c.boards.find(b=>b.stage==='call')??c.boards.find(b=>b.stage==='live')??c.boards.find(b=>b.stage==='result')??c.boards.find(b=>b.stage==='idle'&&b.matchId==null);
   if(!board)break;
   if(board.stage==='idle'){
    expect((await s.command('court-next',{board:board.board})).response.status).toBe(200);
   }else if(board.stage==='call'){
    const twenty=(v.flow as typeof v.flow&{twenty?:unknown}).twenty;
    if(!twenty)expect(fillIds(v,c,board.board).has(board.matchId!)).toBe(true);
    else{
     const assigned=toStageData(v.bracket as BracketSnapshot).match.find(match=>match.id===board.matchId);
     expect(assigned?.status).toBe(2);expect(board.match?.teamA).toBeTruthy();expect(board.match?.teamB).toBeTruthy();
    }
    if(board.match!.kind==='loser'){sawLoser=true;expect(wbFieldOpen(v)).toBe(false);}
    else if(board.match!.kind==='winner'&&board.match!.round<=1)expect(sawLoser).toBe(false);
    expect((await s.command('court-start',{board:board.board})).response.status).toBe(200);
   }else if(board.stage==='live')expect((await s.command('court-winner',{board:board.board,winnerSlot:0})).response.status).toBe(200);
   else {
    expect((await s.command('court-next',{board:board.board})).response.status).toBe(200);
    ({v,c}=await courts());
    expect(v.flow.revealedMatchIds).toContain(firstWonMatchId);
   }
   ({v,c}=await courts());
   if(v.flow.nextWaitReason==='決勝は1台に切り替えて行います'){
    const data=toStageData(v.bracket as BracketSnapshot);
    expect(data.match.filter(m=>getMatchBracketKind(data,m)!=='grand_final'&&m.status<4&&m.opponent1?.id!=null&&m.opponent2?.id!=null)).toHaveLength(0);
   }
  }
  expect(sawLoser).toBe(true);expect(v.scene).toBe('vs_card');expect(v.flow.currentMatch?.kind).toBe('grand_final');
  const finalData=toStageData(v.bracket as BracketSnapshot);
  expect(finalData.match.filter(match=>getMatchBracketKind(finalData,match)!=='grand_final'&&match.status<4&&match.opponent1?.id!=null&&match.opponent2?.id!=null)).toHaveLength(0);
  if(teamCount===20){
   const finalIds:number[]=[];let finalState=v;
   for(let round=0;round<2;round++){
    expect(finalState.scene).toBe('vs_card');expect(finalState.flow.currentMatch?.kind).toBe('grand_final');
    const match=finalState.flow.currentMatch!;finalIds.push(match.id);s.age();
    expect((await s.command('start')).response.status).toBe(200);
    const scored=await s.command('winner',{winnerSlot:round===0?1:0});expect(scored.response.status).toBe(200);
    expect((await s.view()).scene).toBe('result');finalState=await s.advance();
   }
   expect(new Set(finalIds).size).toBe(2);expect(finalState.scene).toBe('award');
   expect(finalState.flow.championTeamId).toBeTruthy();
   const finalRows=finalIds.map(id=>s.db.prepare('SELECT status,winner_team_id,team_a_id,team_b_id FROM matches WHERE id=?').get(`cf-rehearsal-001-bm-${id}`) as {status:string;winner_team_id:string;team_a_id:string;team_b_id:string});
   expect(finalRows).toHaveLength(2);expect(finalRows.every(row=>row.status==='done'&&row.winner_team_id)).toBe(true);
   expect(finalRows.every(row=>row.team_a_id&&row.team_b_id)).toBe(true);
   expect(finalRows.some(row=>row.winner_team_id===finalState.flow.championTeamId)).toBe(true);
   let ceremony=finalState;const steps=[ceremony.flow.ceremony];
   while(ceremony.scene==='award'&&steps.length<6){ceremony=await s.advance();if(ceremony.scene==='award')steps.push(ceremony.flow.ceremony);}
   expect(steps).toEqual(['third','second','champion','podium']);expect(ceremony.scene).toBe('finished');
  }
  }finally{vi.useRealTimers();}
  expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='in_progress'").get()!.n).toBe(0);
 },120000);
 it('replays a finished tournament from the announcement with the same participants and pairs',async()=>{
  const s=await prepared(4);
  await s.advance();await s.advance();s.age();await s.command('start');await s.command('winner',{winnerSlot:0});
  let state=await s.advance();while(state.scene!=='finished')state=await s.advance();
  const before={participants:s.db.prepare('SELECT COUNT(*) n FROM participants').get()!.n,teams:s.db.prepare('SELECT id FROM teams ORDER BY seed').all(),session:state.session!.id};
  const stale={requestId:crypto.randomUUID(),expectedVersion:state.version-1};
  expect((await s.request('/api/tournament/replay','POST',stale)).status).toBe(409);
  const replayed=await s.command('replay');expect(replayed.response.status).toBe(200);
  expect((await s.request('/api/tournament/replay','POST',replayed.body)).status).toBe(200);
  const reset=await s.view();
  expect(reset.scene).toBe('idle');expect(reset.session!.id).toBe(before.session);expect(reset.flow.completedMatches).toBe(0);expect(reset.flow.currentMatch).toBeNull();expect(reset.flow.championTeamId).toBeNull();
  expect(s.db.prepare('SELECT COUNT(*) n FROM participants').get()!.n).toBe(before.participants);
  expect(s.db.prepare('SELECT id FROM teams ORDER BY seed').all()).toEqual(before.teams);
  expect(s.db.prepare("SELECT COUNT(*) n FROM matches WHERE status='done'").get()!.n).toBe(0);
  expect(s.db.prepare('SELECT status,bm_current_match_id FROM events').get()).toEqual({status:'drawn',bm_current_match_id:null});
  expect(s.db.prepare("SELECT COUNT(*) n FROM operation_log WHERE action='tournament.replay'").get()!.n).toBe(1);
  expect((await s.command('replay')).response.status).toBe(409);
  expect((await s.request('/api/draw/start','POST',{requestId:crypto.randomUUID(),expectedVersion:reset.version})).status).toBe(200);
  expect((await s.view()).scene).toBe('draw');
  state=await s.advance();expect(state.scene).toBe('bracket');state=await s.advance();expect(state.scene).toBe('vs_card');
 });
 it('allows only one winner for a live match across concurrent operators and rolls back partial writes',async()=>{
  const s=await prepared(4);await s.advance();await s.advance();s.age();expect((await s.command('start')).response.status).toBe(200);
  const state=await s.view();const commands=[0,1].map(winnerSlot=>({requestId:crypto.randomUUID(),expectedVersion:state.version,winnerSlot}));
  s.faults.failAt=2;expect((await s.request('/api/tournament/winner','POST',commands[0])).status).toBe(503);expect((await s.view()).scene).toBe('match_live');s.faults.failAt=-1;
  const responses=await Promise.all(commands.map(b=>s.request('/api/tournament/winner','POST',b)));expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  const result=await s.view();expect(result.scene).toBe('result');expect(result.version).toBe(state.version+1);
 });
 it('opens award when a twenty-team champion is set while boards remain in result',async()=>{
  const s=setup();await s.login();s.env.REHEARSAL_ENABLED='1';s.env.ALLOW_INSTANT_TIMING='1';
  const preparedRun=await s.request('/api/rehearsal/prepare-progression','POST',{requestId:crypto.randomUUID(),format:'double_elimination',title:'終端確認',teams:20,courts:2});
  expect(preparedRun.status).toBe(200);
  const started=await preparedRun.json() as {eventId:string};
  const suffix=`?run=${started.eventId}`;
  const before=await s.request('/api/draw/state'+suffix).then(r=>r.json()) as View&{teams:{id:string}[];flow:{courts:{boards:unknown[]}|null;nextWaitReason:string|null}};
  expect(before.scene).toBe('interval');
  expect(before.teams.length).toBe(20);
  expect(before.flow.nextWaitReason).not.toBe('大会終了');
  const champion=before.teams[0].id;
  const loser=before.teams[1].id;
  const row=s.db.prepare('SELECT scene_payload FROM event_state WHERE event_id=?').get(started.eventId) as {scene_payload:string};
  const payload=JSON.parse(row.scene_payload) as {championTeamId?:string|null;courts:{boards:{board:number;matchId:number|null;stage:string;startedAt:string|null;winnerTeamId?:string|null;loserTeamId?:string|null}[];spotlights?:unknown[];showBracket?:boolean;count:number}};
  payload.championTeamId=champion;
  payload.courts={
   count:2,
   showBracket:false,
   spotlights:[],
   boards:[
    {board:1,matchId:63,stage:'result',startedAt:new Date().toISOString(),winnerTeamId:champion,loserTeamId:loser},
    {board:2,matchId:62,stage:'result',startedAt:new Date().toISOString(),winnerTeamId:champion,loserTeamId:loser},
   ],
  };
  s.db.prepare("UPDATE event_state SET scene='interval',scene_payload=? WHERE event_id=?").run(JSON.stringify(payload),started.eventId);
  const stuck=await s.request('/api/draw/state'+suffix).then(r=>r.json()) as View&{flow:{nextWaitReason:string|null;courts:{boards:{stage:string}[]}|null}};
  expect(stuck.flow.championTeamId).toBe(champion);
  expect(stuck.flow.nextWaitReason).toBe('大会終了');
  expect(stuck.flow.courts?.boards.map(b=>b.stage)).toEqual(['result','result']);
  expect((await s.request('/api/tournament/courts-view'+suffix,'POST',{requestId:crypto.randomUUID(),expectedVersion:stuck.version,show:true})).status).toBe(200);
  const waiting=await s.request('/api/draw/state'+suffix).then(r=>r.json()) as View;
  expect(waiting.scene).toBe('interval');
  expect((await s.request('/api/tournament/court-next'+suffix,'POST',{requestId:crypto.randomUUID(),expectedVersion:waiting.version,board:1})).status).toBe(200);
  const awarded=await s.request('/api/draw/state'+suffix).then(r=>r.json()) as View;
  expect(awarded.scene).toBe('award');
  expect(awarded.flow.championTeamId).toBe(champion);
  expect(awarded.flow.courts).toBeNull();
  expect(awarded.flow.ceremony).toBeTruthy();
 });
});

it('21組ではグランドファイナル候補があってもW/Lの実カードが残る間は2台進行を終えない',async()=>{
 const snapshot=await buildDoubleElimination(Array.from({length:21},(_,index)=>`team-${index+1}`));
 const data=toStageData(snapshot);
 expect(hasUnfinishedCourtMatch(data)).toBe(true);
 for(const match of data.match){
  if(getMatchBracketKind(data,match)!=='grand_final')match.status=4;
 }
 expect(hasUnfinishedCourtMatch(data)).toBe(false);
});
