// How the Mutant Enderman reads its opponents: our own bosses by their poses, any other mob by what it visibly does.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const helper=name=>require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,name)).find(f=>fs.existsSync(f)));
const create=helper("golem_harness.cjs"), strangers=helper("stranger_bosses.cjs");
const load=(file,names)=>Function(fs.readFileSync(path.join(dir,file),"utf8").replace(/^import .*;/gm,"").replaceAll("export ","")+"\nreturn {"+names+"};")();
const files=["enderman_clips.js","rival_tells.js","foe_sense.js","enderman.js"], names="states,READ,GUARD,habits,stings,run,start,ticks,worth,pickBlow,COMBOS,SIGNATURES,PICK,SWEEPS,WARP,SHOW,TOY,direct,offers,harm";

// The pose tables match the clip files: same numbers, names and lengths, and blows land when they say.
{ const {TELLS}=load("rival_tells.js","TELLS"), golem=load("golem_clips.js","ticks,POSES,CUES"), archer=load("archer_clips.js","ticks");
  for (const [type,poses,ticks] of [["infected:mutant_iron_golem",golem.POSES,golem.ticks],["infected:mutant_skeleton_archer",Object.keys(archer.ticks),archer.ticks]])
    for (const [i,t] of Object.entries(TELLS[type])) { assert.equal(poses[i],t.name); if (t.kind==="open") assert.equal(t.ticks,ticks[t.name],t.name); else assert(t.hit>0 && t.reach>0); }
  for (const t of Object.values(TELLS["infected:mutant_iron_golem"])) if (t.kind==="blow" && golem.CUES[t.name]) assert.equal(golem.CUES[t.name][0],t.hit,t.name); }

// The senses, on made-up movement.
{ const {meet,follow,feel,signs,incoming,SENSE}=load("foe_sense.js","meet,follow,feel,signs,incoming,SENSE"), me={x:0,y:0,z:0};
  const foe=(z,yaw=180)=>({typeId:"other:thing",id:"x",location:{x:0,y:0,z},isOnGround:true,rot:yaw,getRotation(){ return {x:0,y:this.rot}; }});
  const watch=(e,n,move,thrown=()=>false,habits=new Map(),m=meet(e,0))=>{ const all=new Set(); for (let t=1;t<=n;t++) { move(e,t); follow(m,me,t,thrown(t),habits); for (const s of signs(m,habits,me,t)) all.add(s.kind+":"+s.id.replace(/[0-9.]+$/,"")); } return [...all]; };
  assert.deepEqual(watch(foe(20),20,e=>e.location.z-=.6),["rush:rush"]); assert.deepEqual(watch(foe(20),20,e=>e.location.z-=.15),[],"walking up is no charge");
  assert.deepEqual(watch(foe(20),20,e=>e.location.z-=.6,()=>true),[],"neither is being thrown"); assert.deepEqual(watch(foe(6),20,e=>e.location.z+=.6),[],"nor running away");
  assert.deepEqual(watch(foe(14),8,(e,t)=>{ e.isOnGround=false; e.location.y+=.6-t*.05; e.location.z-=.3; }),["leap:leap"]);
  assert.deepEqual(watch(foe(5,0),10,(e,t)=>e.location.x=t%2*.2),["open:back"]); assert.deepEqual(watch(foe(12),40,()=>{}),["open:still"]);
  // Three blows with the same windup and recovery, and the fourth is foreseen. An erratic one stays a riddle.
  const lessons=wind=>{ const e=foe(4), habits=new Map(), m=meet(e,0), log=[]; let now=0;
    const act=(n,walk)=>{ for (let i=0;i<n;i++) { now++; if (walk) e.location.x=now%2*.2; follow(m,me,now,false,habits); for (const s of signs(m,habits,me,now)) log.push([now,s.kind,s.id.replace(/[0-9.]+$/,""),Math.round(s.left)]); } };
    for (let k=0;k<6;k++) { act(20+k*13%30,true); act(wind(k)); feel(habits,m,e.typeId,30,4,now); act(25); }
    return {log,h:habits.get(e.typeId)}; };
  const steady=lessons(()=>16); assert(Math.abs(steady.h.wind-16)<2 && Math.abs(steady.h.rest-26)<3,JSON.stringify(steady.h)); assert(steady.log.some(l=>l[2]==="wind" && l[3]>=8)); assert(steady.log.some(l=>l[2]==="rest" && l[1]==="open"));
  assert(!lessons(k=>[8,40,12,44,6,38][k]).log.some(l=>l[2]==="wind"),"does not guess");
  // Projectiles: only those that will hit, whatever moves them, and not the harmless ones.
  const fly=(x,power=new Map())=>{ const seen=new Map(), orb={id:"o",typeId:"other:orb",location:{x,y:2,z:20}}; let out=[]; for (let t=1;t<=6;t++) { orb.location={x,y:2,z:20-t*1.5}; out=incoming([orb],seen,me,t,power); } return out; };
  assert.equal(fly(0)[0].kind,"shot"); assert(fly(0)[0].left>4 && fly(0)[0].left<9); assert.equal(fly(5).length,0); assert.equal(fly(0,new Map([["other:orb",3]])).length,0); assert.equal(SENSE.hits,3);
  // Hits without looking mean a blast; and once it knows the windup, standing still for that long is no invitation.
  const habits=new Map(), m=meet(foe(5),0); let now=0; const kinds=[]; for (let k=0;k<5;k++) { for (let i=0;i<75;i++) { now++; if (i<30) m.e.location.x=now%2*.2; follow(m,me,now,false,habits); if (k>3) for (const g of signs(m,habits,me,now)) kinds.push(g.kind+":"+g.id.replace(/[0-9.]+$/,"")); if (i===70) feel(habits,m,"other:thing",30,5,now,true); } }
  assert(kinds.includes("blast:wind") && !kinds.includes("open:still"),[...new Set(kinds)].join()); }

const world=(seed,see=1)=>{ const sim=create(dir,{seed,arena:true,files,names}); sim.api.READ.notice=sim.api.READ.punish=[see,see,see]; return sim; };
const boss=(sim,at={x:.5,y:0,z:.5})=>{ const b=sim.spawn("infected:mutant_enderman",at,{hp:1600,tall:5.2,radius:.95,families:["mutant_enderman","mob"]}); b.props["infected:emerging"]=false; sim.tick(); return b; };
const calm=(sim,b,target)=>{ const s=sim.api.states.get(b.id); Object.assign(s,{target,engaged:true,voidReady:1e9,grabReady:1e9,blockReady:1e9,warpReady:1e9,dodgeReady:1e9}); sim.api.start(s,"combat_idle",400); return s; };
const dummy=(sim,at,type="other:beast",hp=600)=>{ const e=sim.spawn(type,at,{hp,tall:3,radius:.8,families:["other"]}); e.still=true; e.rot={x:0,y:180}; return e; };

// An orb from a stranger: gone before it arrives, and back in the thrower's face.
{ const sim=world(3), b=boss(sim), e=dummy(sim,{x:.5,y:0,z:22}), s=calm(sim,b,e), S=strangers(sim), orb=sim.spawn("other:orb",{x:.5,y:2,z:20},{hp:0,families:[],still:true}); orb.projectile={owner:e}; sim.orbs=[{p:orb,v:{x:0,z:-1.3},e,age:0}];
  const seen=new Set(); sim.steps(40,()=>{ S.fly(b); seen.add(s.action); }); assert(seen.has("teleport_dodge") || seen.has("guard_start"),[...seen].join()); assert(!sim.damage.some(d=>d.target===b && d.amount>=20),"not hit"); assert(sim.damage.some(d=>d.target===e),"strikes back"); }
// A charge, and the same charge for one that does not look.
for (const see of [1,0]) { const sim=world(5,see), b=boss(sim), e=dummy(sim,{x:.5,y:0,z:18}), s=calm(sim,b,e), seen=new Set(); sim.steps(22,()=>{ e.location.z-=.6; seen.add(s.action); }); assert.equal(seen.has("teleport_dodge"),!!see,[...seen].join()); }
// Our own bosses: it backs off from an overload, parries what is too fast to dodge, blinks into an opening from afar and hits as hard as it can up close.
const golem=(sim,at)=>{ const g=dummy(sim,at,"infected:mutant_iron_golem",1800); g.tall=4.9; return g; };
{ const sim=world(2), b=boss(sim), g=golem(sim,{x:.5,y:0,z:5}), s=calm(sim,b,g); g.props["infected:pose"]=77; sim.until(()=>s.action==="teleport_in",40); assert(Math.hypot(b.location.x-g.location.x,b.location.z-g.location.z)>9.5); }
{ const sim=world(2), b=boss(sim), g=golem(sim,{x:.5,y:0,z:5}), s=calm(sim,b,g); g.props["infected:pose"]=27; sim.until(()=>s.action==="guard_start",12); assert.equal(s.queue.filter(c=>c==="guard_loop").length,1); }
{ const sim=world(2), b=boss(sim), g=golem(sim,{x:.5,y:0,z:18}), s=calm(sim,b,g); g.props["infected:pose"]=79; sim.until(()=>s.action==="teleport_out",12); sim.steps(40); assert(sim.damage.some(d=>d.target===g)); }
{ const sim=world(2), b=boss(sim), g=golem(sim,{x:.5,y:0,z:4.5}), s=calm(sim,b,g); g.props["infected:pose"]=51; sim.until(()=>/slam|cross|clap|finisher|pummel|barrage|rising|lariat|punch|fist|uppercut|swipe|backhand|kick|jab|stomp|fakeout/.test(s.action),12); assert(!sim.api.COMBOS.slice(0,3).includes(s.combo),"no light blow: "+s.combo); }
// Turned away in the zombie boss's vortex: it leaves before the nova.
{ const sim=world(2), b=boss(sim), z=dummy(sim,{x:.5,y:0,z:6},"infected:mutant_zombie",640), s=calm(sim,b,z); s.evadeReady=0; z.props["infected:vortexing"]=true; const seen=[]; for (let t=0;t<37;t++) { if (t>=9 && t<=33) { const d=b.location.z-6; if (Math.abs(d)>2.2) b.location.z-=Math.sign(d)*1.2; b.location.x+=(.5-b.location.x)*.3; } sim.tick(); seen.push(s.action); }
  assert(seen.includes("teleport_dodge")); assert(Math.hypot(b.location.x-.5,b.location.z-6)>12,"out of the nova "+b.location.z); }
// Blind chance decides, not certainty; and in the first phase it is fooled more often.
{ const {READ}=create(dir,{seed:1,files,names}).api; assert(READ.notice.every((p,i,l)=>p<.9 && (!i || p>l[i-1])) && READ.punish.every(p=>p<1) && READ.late.every(n=>n>=2)); }
// Choosing blows: more damage per time is worth more, what keeps missing is dropped and later tried again, a crowd calls for sweeps.
{ const sim=world(4), {api}=sim, b=boss(sim), e=dummy(sim,{x:.5,y:0,z:5}), s=calm(sim,b,e), w=(c,left=0,crowd=1)=>api.worth(s,c,left,crowd), slam=["four_arm_slam"], cross=["cross_slash"];
  const before=w(cross); s.odds.set("cross_slash",.1); assert(w(cross)<before*.3); s.odds.clear(); assert(w(slam,0,4)>w(slam)*1.8); assert(w(slam,60)>w(slam)); s.recent=[slam]; assert(w(slam)<w(cross)); s.recent=[];
  for (let i=0;i<4;i++) { api.start(s,"kick"); s.tally=[false]; api.start(s,"combat_idle"); } const low=s.odds.get("kick"); assert(low<.35); for (let i=0;i<30;i++) { api.start(s,"cross_slash"); s.tally=[true]; api.start(s,"combat_idle"); } assert(s.odds.get("kick")>low+.2); assert(s.odds.get("cross_slash")>.95);
  e.health.currentValue=8; assert(w(["jab_lower_left","uppercut_right"])<w(["punch_upper_left"])*1.2,"no big combo for a sliver of health"); }

// The director, asked for a round from afar: it leaves, appears far away and lets go of what it has shown least. Asked for a close one: right next to its target.
for (let seed=1;seed<=6;seed++) for (const mode of ["ranged","melee"]) { const sim=world(seed), {api}=sim, b=boss(sim), e=dummy(sim,{x:.5,y:0,z:mode==="melee"?15:5}), s=calm(sim,b,e); Object.assign(s,{voidReady:0,blockReady:0,warpReady:0,mode,rounds:1,moves:2,until:1e9});
  for (const o of api.offers(s)) if (o.key!=="ender_barrage") for (let i=0;i<9;i++) s.shown.set(o.key.replace("_start",""),9); const gap=()=>Math.hypot(b.location.x-e.location.x,b.location.z-e.location.z);
  api.direct(s,gap()); assert.equal(s.action,"teleport_out"); assert.equal(s.moves,1); sim.until(()=>s.action!=="teleport_out",30); if (mode==="ranged") { assert.equal(s.action,"teleport_in"); assert(gap()>10,"far "+gap()); assert.equal(s.queue[s.queue.length-1],"ender_barrage"); sim.until(()=>s.shown.get("ender_barrage"),120); } else { assert(gap()<6,"near "+gap()); sim.until(()=>sim.damage.some(d=>d.target===e),120); } }
// Mercy: weaker blows for a rival boss it is clearly beating, never for a player or a small mob.
{ const sim=world(1), {api}=sim, b=boss(sim), hit=(e,share)=>{ e.health.currentValue=e.health.effectiveMax*share; const n=sim.damage.length; api.harm(b,e,10); return sim.damage[n].amount; };
  const e=dummy(sim,{x:.5,y:0,z:5},"other:beast",400), f=dummy(sim,{x:.5,y:0,z:9},"other:beast",400), z=dummy(sim,{x:3,y:0,z:5},"minecraft:zombie",20), p=dummy(sim,{x:-3,y:0,z:5},"minecraft:player",400); const full=hit(e,.95); assert(Math.abs(hit(f,.5)-full*api.TOY.power)<.01); assert.equal(hit(z,.6),10); assert.equal(hit(p,.5),10); }

// Whole fights against bosses it has never heard of. It learns them, uses it, and is better off than without looking.
const duel=(kind,seed,see)=>{ const sim=create(dir,{seed,arena:true,files,names}); if (!see) sim.api.READ.notice=sim.api.READ.punish=[0,0,0];
  const b=boss(sim,{x:.5,y:0,z:-6}), S=strangers(sim), e=S[kind]({x:.5,y:0,z:8}); let t=0; while (t++<6000 && !b.fallen && e.valid) { e.mind(b); S.fly(b); sim.tick(); }
  return {won:!e.valid,left:b.fallen?0:b.health.currentValue/1600,t,taken:sim.damage.filter(d=>d.target===b).reduce((n,d)=>n+d.amount,0),h:sim.api.habits.get(e.typeId),kinds:sim.api.states.get(b.id)?.shown.size ?? 0}; };
const N=+process.env.COUNTS || 8, line=[];
for (const kind of ["ogre","bull","mage","caster"]) { const [on,off]=[1,0].map(see=>Array.from({length:N},(_,i)=>duel(kind,i+1,see))), avg=(l,k)=>l.reduce((n,o)=>n+o[k],0)/N, rate=l=>avg(l,"taken")/avg(l,"t")*20;
  if (process.env.COUNTS) console.log(kind,"seeing",avg(on,"left").toFixed(2),rate(on).toFixed(1),"blind",avg(off,"left").toFixed(2),rate(off).toFixed(1));
  if (process.env.SHOW) console.log(kind,"kinds",avg(on,"kinds")); assert(avg(on,"kinds")>=17,kind+" sees few attacks "+avg(on,"kinds"));
  assert(on.filter(o=>o.won).length>=N*.8,kind); if (kind!=="mage") assert(on.some(o=>o.h.hits>=3 && o.h.power>30),"learned "+kind); if (kind==="bull") assert(rate(on)<rate(off),"dodges charges"); line.push(`${kind} ${Math.round(avg(on,"left")*100)}%`); }
console.log("PASS: Enderman AI: pose tables, charges, leaps, learned windups, projectiles, parries, openings, blow scoring; health left against unknown bosses: "+line.join(", "));
