const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Infected Mutants BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
const names="states,start,run,decide,ticks,POSES,LOOPS,CONTACTS,BLOWS,MELEE,REACH,COMBOS,SIGNATURES,BLINKS,WARP,WARPS,landing,FIDGETS,statsOf,GRAB,THROW,GRIPS,PALM,BLOCK,TOSSES,LOOKS,rocks,holes,thrown,snatch,clutch,endermen,endermanLabel,VOID,CASTS,bolts,POISE,WEAK,GUARD,WATER,BEATS,RAGE";
// The million-health dummies would all count as giants (see test_enderman_balance.cjs), and choreography is tested without
// reactions to openings and attacks (see test_enderman_ai.cjs).
const world=seed=>{ const sim=create(dir,{seed,files:["enderman_clips.js","rival_tells.js","foe_sense.js","enderman.js"],names:"GIANT,READ,RAGE,"+names.replace(/,?\bRAGE\b/,"")}); sim.api.GIANT.bonus=0; sim.api.READ.notice=sim.api.READ.punish=[0,0,0]; return sim; };
const boss=(sim,at={x:.5,y:0,z:.5})=>{
    const b=sim.spawn("infected:mutant_enderman",at,{hp:1000,tall:5.2,radius:.95,families:["mutant_enderman","mob"]});
    Object.assign(b.props,{"infected:emerging":true,"infected:reset":false});
    return b;
};
// Skip the entrance and start fighting.
const ready=(sim,b,target)=>{ b.props["infected:emerging"]=false; sim.tick(); const s=sim.api.states.get(b.id); Object.assign(s,{target,engaged:!!target,warpReady:Infinity,dodgeReady:Infinity,grabReady:Infinity,blockReady:Infinity,voidReady:Infinity,guardReady:Infinity}); return s; }; // teleports are switched on where they are tested

// Entrance, idle life, then a rival behind it: turn exactly with the clip, roar, fight.
{ const sim=world(3), {api}=sim, b=boss(sim); sim.tick(); const s=api.states.get(b.id);
  assert.equal(s.action,"spawn"); assert.deepEqual(sim.scaled,[b.id]);
  sim.steps(api.ticks.spawn); assert.equal(s.action,"spawn_roar"); assert.equal(b.props["infected:emerging"],false);
  sim.steps(api.ticks.spawn_roar); assert.equal(s.action,"idle");
  const seen=new Set(); sim.steps(9000,()=>seen.add(s.action));
  for (const a of [...api.FIDGETS,"walk_start","walk","walk_stop"]) assert(seen.has(a),a);
  api.start(s,"idle"); b.rot={x:0,y:0}; sim.spawn("minecraft:player",{x:b.location.x-12,y:0,z:b.location.z+.01},{hp:1e6}).still=true;
  sim.until(()=>s.action==="turn_right"); const from=b.rot.y; sim.until(()=>s.action!=="turn_right"); assert(Math.abs(b.rot.y-from-90)<.01); assert.equal(s.action,"aggro");
  api.start(s,"turn_180"); const y0=b.rot.y; sim.until(()=>s.action!=="turn_180"); assert(Math.abs(Math.abs(b.rot.y-y0)-180)<.01); }

const powers=(api,clip)=>{ const s=api.statsOf(clip); return Array.isArray(s[0])?s.map(x=>x[0]):api.BLOWS[clip].map(()=>s[0]); }, sum=l=>l.reduce((a,b)=>a+b,0);
// Every blow of every clip lands once, exactly in its contact window, on a player standing in front.
for (const clip of Object.keys(world(1).api.CONTACTS)) for (const z of [2,3.6,5]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:player",{x:.5,y:0,z:.5+z},{hp:1e6}), s=ready(sim,b,v);
  v.still=true; b.rot={x:0,y:0}; api.run(s,clip); const t0=sim.system.currentTick; sim.steps(api.ticks[clip]);
  const hits=sim.damage.filter(d=>d.target===v), rows=api.CONTACTS[clip];
  if (clip==="quad_barrage_loop") { sim.steps(10); assert.equal(sum(hits.map(h=>h.amount))+sum(sim.damage.slice(hits.length).map(h=>h.amount)),sum(powers(api,clip))); assert(sim.damage.every((h,i,l)=>!i || h.tick-l[i-1].tick>=10),"jabs respect the hurt cooldown"); continue; }
  const blows=api.BLOWS[clip]; assert.equal(hits.length,blows.length,`${clip} at ${z}`);
  hits.forEach((h,i)=>{ const t=h.tick-t0, last=rows.filter(r=>r[0]<(blows[i+1] ?? 1e9)).at(-1)[0]; assert(t>=blows[i] && t<=last,`${clip} blow ${i} at ${t}`); assert.equal(h.amount,powers(api,clip)[i]); });
}
// Every combo plays through and lands each swing on a victim that gets knocked around.
for (const combo of world(1).api.COMBOS.filter(c=>c.length>1)) for (const type of ["minecraft:player","minecraft:zombie"]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn(type,{x:.5,y:0,z:4.9},{hp:1e6}), s=ready(sim,b,v), landed=[];
  api.run(s,...combo); let n=0;
  sim.steps(combo.reduce((k,c)=>k+api.ticks[c],0),()=>{ if (sim.damage.length>n) { n=sim.damage.length; landed.push(s.action); } });
  assert.deepEqual(landed,combo,type);
}
// Signature moves land every single blow on a victim that is being knocked around.
for (const move of world(1).api.SIGNATURES) for (const type of ["minecraft:player","minecraft:zombie"]) for (const z of [2.5,4.9]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn(type,{x:.5,y:0,z:.5+z},{hp:1e6}), s=ready(sim,b,v), list=move.flatMap(c=>c==="quad_barrage_loop"?[c,c,c]:[c]);
  api.run(s,...list); sim.steps(list.reduce((k,c)=>k+api.ticks[c],0));
  assert.equal(sum(sim.damage.map(d=>d.amount)),sum(list.flatMap(c=>powers(api,c))),`${move} on ${type} at ${z}`);
  assert(sim.damage.every((h,i,l)=>!i || h.tick-l[i-1].tick>=8 || h.amount>l[i-1].amount),"only a heavier blow lands inside the hurt cooldown: "+move);
}
// A lariat hits all around it. A barrage with nobody left winds down through its finish.
{ const sim=world(1), {api}=sim, b=boss(sim), ring=[[0,4],[4,0],[0,-4],[-4,0]].map(([x,z])=>sim.spawn("minecraft:zombie",{x:.5+x,y:0,z:.5+z},{hp:1e6})), s=ready(sim,b,ring[0]);
  ring.forEach(v=>v.still=true); api.run(s,"spinning_lariat"); sim.steps(api.ticks.spinning_lariat); for (const v of ring) assert.equal(sim.damage.filter(d=>d.target===v).length,2); }
{ const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:player",{x:.5,y:0,z:4},{hp:1e6}), s=ready(sim,b,v), seen=[];
  api.run(s,"quad_barrage_start","quad_barrage_loop","quad_barrage_loop","quad_barrage_loop","quad_barrage_finish","combo_recover"); sim.until(()=>s.action==="quad_barrage_loop" && s.age===5); v.valid=false;
  sim.until(()=>{ if (seen.at(-1)!==s.action) seen.push(s.action); return s.action==="disengage"; }); assert.deepEqual(seen.slice(0,2),["quad_barrage_loop","quad_barrage_finish"]); assert.equal(b.props["infected:pose"],api.POSES.indexOf("disengage")); }

// Teleports: every arrival appears next to the target, facing it, and lands its blow, on small mobs and rival bosses alike.
for (const move of world(1).api.BLINKS) for (const type of ["minecraft:zombie","infected:mutant_iron_golem"]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn(type,{x:8.5,y:0,z:14.5},{hp:1e6}), s=ready(sim,b,v); v.rot={x:0,y:40};
  api.run(s,"teleport_out",...move); sim.steps(api.ticks.teleport_out);
  assert.equal(s.action,move[0]); const d=Math.hypot(b.location.x-v.location.x,b.location.z-v.location.z); assert(d>2.9 && d<5.2,"arrives at "+d);
  assert(sim.particles.some(p=>p.name==="infected:ender_warp")); sim.steps(move.reduce((k,c)=>k+api.ticks[c],0));
  assert.equal(sum(sim.damage.map(h=>h.amount)),sum(move.flatMap(c=>api.CONTACTS[c]?powers(api,c):[])),`${move} on ${type}`);
}
// The chain visits three different enemies; the slam lands on the thickest group.
{ const sim=world(1), {api}=sim, b=boss(sim), foes=[[0,9],[10,0],[-10,-6]].map(([x,z])=>sim.spawn("minecraft:zombie",{x:x+.5,y:0,z:z+.5},{hp:1e6})), s=ready(sim,b,foes[0]);
  sim.spawn("minecraft:cow",{x:2,y:0,z:2},{hp:10,families:["cow","mob"]}); foes.forEach(v=>{ v.still=true; v.families=["zombie","monster","mob"]; });
  api.run(s,"teleport_out","teleport_chain"); sim.steps(api.ticks.teleport_out+api.ticks.teleport_chain-1);
  for (const v of foes) assert.equal(sim.damage.filter(d=>d.target===v).length,1); }
{ const sim=world(1), {api}=sim, b=boss(sim), mob=(x,z)=>Object.assign(sim.spawn("minecraft:zombie",{x,y:0,z},{hp:1e6,families:["monster","mob"]}),{still:true}), lone=mob(.5,6.5), group=[[12,0],[13,1],[12,2]].map(p=>mob(...p)), s=ready(sim,b,lone);
  api.run(s,"teleport_out","teleport_slam"); sim.steps(api.ticks.teleport_out+20); assert(group.every(v=>sim.damage.some(d=>d.target===v)),"slams the group"); assert(!sim.damage.some(d=>d.target===lone)); }
// Bystanders are left alone: an idle player next to a boss fight, and everyone outside a duel.
for (const duel of [false,true]) for (const clip of ["teleport_chain","teleport_slam"]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:9.5},{hp:1e6}), s=ready(sim,b,v); v.still=true;
  const others=(duel?[[14,0],[15,1],[14,2]]:[[14,0]]).map(([x,z])=>sim.spawn(duel?"minecraft:zombie":"minecraft:player",{x,y:0,z},{hp:1e6,families:["monster","mob"]})); others.forEach(o=>o.still=true);
  if (duel) sim.duels.set(b.id,v.id);
  api.run(s,"teleport_out",clip); sim.steps(api.ticks.teleport_out+api.ticks[clip]-1);
  assert.equal(sim.damage.length,api.BLOWS[clip].length); assert(sim.damage.every(d=>d.target===v),"stays on its opponent"); }
{ const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:9.5},{hp:1e6}), s=ready(sim,b,v); sim.solid=(x,y,z)=>y===9;
  assert(api.landing(s,v,"teleport_strike")); assert.equal(api.landing(s,v,"teleport_slam"),null,"no slam under a roof"); }
// Never into walls, pits, low ceilings or lava; boxed in or out-climbed, it blinks to its target.
{ const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:12.5},{hp:1e6}), s=ready(sim,b,v); v.still=true;
  sim.solid=(x,y,z)=>y===3 && Math.hypot(x,z-12)>1.5; assert.equal(api.landing(s,v,"teleport_strike"),null,"low ceiling");
  sim.solid=(x,y,z)=>y<6 && Math.max(Math.abs(x),Math.abs(z-12))===2; assert.equal(api.landing(s,v,"teleport_strike"),null,"walled off");
  sim.solid=()=>false; sim.pit=(x,z)=>Math.max(Math.abs(x),Math.abs(z-12))>1; assert.equal(api.landing(s,v,"teleport_strike"),null,"pit");
  sim.pit=undefined; assert(api.landing(s,v,"teleport_strike"));
  api.run(s,"teleport_out","teleport_strike"); sim.solid=(x,y,z)=>y===3 && Math.hypot(x,z)>3; const at={...b.location}; sim.steps(api.ticks.teleport_out); assert.deepEqual([b.location.x,b.location.z],[at.x,at.z],"no spot: stays"); }
{ const sim=world(5), b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:5,z:14.5},{hp:1e6}), s=ready(sim,b,v); v.still=true; s.warpReady=0;
  sim.solid=(x,y,z)=>z>8 && y<5; sim.until(()=>b.location.y===5 && /^teleport/.test(s.action),400); }
// Dodges a hit between attacks, then stays put for a while. Losing the target mid-blink just reappears.
{ const sim=world(4), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:5},{hp:1e6}), s=ready(sim,b,v); s.dodgeReady=0;
  for (let i=0;i<60 && s.action!=="teleport_dodge";i++) { api.start(s,"combat_idle"); sim.hurt(b,1,v); } assert.equal(s.action,"teleport_dodge"); assert(s.dodgeReady>sim.system.currentTick);
  api.start(s,"combo_recover"); s.dodgeReady=0; for (let i=0;i<60;i++) sim.hurt(b,1,v); assert.equal(s.action,"combo_recover","openings stay open");
  api.run(s,"teleport_out","teleport_strike"); sim.tick(); v.valid=false; sim.until(()=>s.action==="teleport_in",20); sim.steps(api.ticks.teleport_in+1); assert.equal(s.action,"disengage"); }
// Surrounded by mobs it favours sweeping moves.
{ const n={}; for (let seed=1;seed<=6;seed++) { const sim=world(seed), {api}=sim, b=boss(sim), ring=[0,1,2,3].map(i=>Object.assign(sim.spawn("minecraft:zombie",{x:.5+3.4*Math.cos(i*1.57),y:0,z:.5+3.4*Math.sin(i*1.57)},{hp:1e6,families:["monster","mob"]}),{still:true})), s=ready(sim,b,ring[0]); let last;
  sim.steps(2500,()=>{ if (s.combo!==last) { last=s.combo; const k=/^(spinning|four|ground|cross|crusher)/.test(last?.[0])?"sweep":"other"; n[k]=(n[k]??0)+1; } }); } assert(n.sweep>n.other*.5,JSON.stringify(n)); }

// Grabs. The mob is the ammunition: a zombie is caught, held alive in the hand and thrown into a rival boss.
const caught=(sim,s,...queue)=>{ sim.api.run(s,"grab_reach"); sim.until(()=>s.action==="grab_lift" || s.action==="grab_miss",20); assert.equal(s.action,"grab_lift"); s.queue=[...queue]; return s.grab.victim; };
const grabbed=new Set(), mob=(sim,x,z,hp=20,still=false)=>Object.assign(sim.spawn("minecraft:zombie",{x,y:0,z},{hp,families:["zombie","monster","mob"]}),{still});
for (const near of [2,3.6,5.8]) for (const prelude of ["grab_crush","grab_punch"]) {
  const sim=world(1), {api}=sim, b=boss(sim), z=mob(sim,.5,.5+near), g=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:18},{hp:1800,tall:4.9}), s=ready(sim,b,g); g.still=true; s.prey=z;
  assert.equal(caught(sim,s,"grab_hold",prelude,"grab_throw"),z); assert.equal(sim.held.get(z.id),b.id); let top=0, last;
  sim.until(()=>{ grabbed.add(s.action); if (s.grab) { top=Math.max(top,z.location.y); assert(z.valid && z.health.currentValue>=1); } if (last && api.thrown.size) assert(Math.hypot(z.location.x-last.x,z.location.z-last.z)<2.2,"flies without jumps"); last=api.thrown.size?{...z.location}:null; return sim.damage.some(d=>d.target===g); },160);
  assert(top>2.5,"held up: "+top); assert.equal(sim.damage.find(d=>d.target===g).amount,api.THROW.hit); assert.equal(sim.held.size,0); assert.equal(api.thrown.size,0); assert(!z.valid,"the impact kills it"); }
// Every finisher ends with an empty hand and a hurt victim, players included; slams also hurt whoever stands close.
for (const type of ["minecraft:zombie","minecraft:player"]) for (const end of ["grab_slam","grab_throw","grab_throw_up","grab_release"]) {
  const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn(type,{x:.5,y:0,z:5},{hp:100}), s=ready(sim,b,v), by=mob(sim,2.8,4.6,1e6,true); s.prey=v; assert.equal(caught(sim,s,"grab_hold",end),v);
  let high=0, begun=false; sim.until(()=>{ grabbed.add(s.action); high=Math.max(high,v.location.y); begun||=s.action===end; return begun && s.action!==end && !api.thrown.size; },250); assert.equal(sim.held.size+api.thrown.size,0,end); assert(end==="grab_release"?v.health.currentValue===100:v.health.currentValue<=100-api.THROW.self,end+" "+v.health.currentValue);
  if (end==="grab_slam") assert(sim.damage.some(d=>d.target===by)); if (end==="grab_throw_up") assert(high>9,"goes up: "+high); }
// Walls stop a throw, ceilings and walls never swallow the victim.
{ const sim=world(1), {api}=sim, b=boss(sim), z=mob(sim,.5,5,100), g=mob(sim,.5,20,1e6,true), s=ready(sim,b,g); s.prey=z; caught(sim,s,"grab_hold","grab_throw"); sim.solid=(x,y,k)=>k===12 && y<9; sim.steps(100); assert(z.location.z<12); assert(!sim.damage.some(d=>d.target===g)); assert(z.health.currentValue<100); }
for (const end of ["grab_slam","grab_throw_up","grab_throw"]) { const sim=world(1), b=boss(sim), z=mob(sim,.5,4,100), s=ready(sim,b,z); s.prey=z; caught(sim,s,"grab_hold",end); sim.solid=(x,y,k)=>y===6 || k===5; sim.steps(120,()=>{ const p=z.location; assert(!sim.solid(Math.floor(p.x),Math.floor(p.y+.01),Math.floor(p.z)),end+" inside a block"); }); assert.equal(sim.held.size,0); }
// Enough damage frees the victim. Death of either side, a reset or a removed boss never leaves anyone held.
for (const how of ["hurt","victim","boss","reset","gone","demo"]) { const sim=world(1), {api}=sim, b=boss(sim), z=mob(sim,.5,5,100), s=ready(sim,b,z); s.prey=z; caught(sim,s,"grab_hold","grab_hold","grab_hold"); sim.until(()=>s.action==="grab_hold");
  if (how==="hurt") { sim.hurt(b,api.GRAB.burden,z); sim.tick(); assert.equal(s.action,"grab_escape"); } if (how==="victim") { z.valid=false; sim.tick(); assert.equal(s.action,"grab_release"); }
  if (how==="boss") { sim.die(b); b.valid=false; } if (how==="gone") b.valid=false; if (how==="reset") b.props["infected:reset"]=true; if (how==="demo") sim.script("infected:enderman_play","kick");
  grabbed.add(s.action); sim.steps(2); assert.equal(sim.held.size,0,how); }
// Out of reach it closes on air. Rival bosses, and mobs another boss is holding, cannot be grabbed; duels and bystanders stay clean.
{ const sim=world(1), {api}=sim, b=boss(sim), z=mob(sim,.5,9), s=ready(sim,b,z); z.still=b.still=true; api.run(s,"grab_reach"); sim.until(()=>s.action==="grab_miss",20); grabbed.add("grab_miss");
  const g=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:4.5},{hp:100}), p=sim.spawn("minecraft:player",{x:1,y:0,z:4.5},{hp:20}); s.target=g; s.grabReady=0; assert.equal(api.snatch(s),false,"nobody to grab");
  z.location={x:-1,y:0,z:4.5}; sim.held.set(z.id,"other"); assert.equal(api.snatch(s),false); sim.held.clear(); sim.duels.set(b.id,g.id); assert.equal(api.snatch(s),false,"duel"); sim.duels.clear(); assert.equal(api.snatch(s),true); assert.equal(s.prey,z); }
// Trading blows with one rival: the victim is swung round and beaten into it, wherever it was picked up.
for (const side of [-1,1]) for (let seed=1;seed<=5;seed++) { const sim=world(seed*17), {api}=sim, b=boss(sim), g=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:4.1},{hp:1e6,tall:4.9}), z=mob(sim,.5+side*3.4,1.2,60), s=ready(sim,b,g); g.still=b.still=true; s.grabReady=0;
  assert(api.snatch(s)); assert.equal(s.prey,z); sim.until(()=>s.action==="grab_slam",130); sim.steps(30); assert(sim.damage.filter(d=>d.target===g && d.amount===api.GRAB.dirt).length===2,"both slams reach the rival"); }
// A mark that charges in during the hold is still hit, and a throw never flies backwards.
for (const late of [0,1]) for (let seed=1;seed<=5;seed++) { const sim=world(seed*23), {api}=sim, b=boss(sim), g=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:12.5},{hp:1e6,tall:4.9}), z=mob(sim,.5,4.5,60), s=ready(sim,b,g); g.still=b.still=true; s.prey=z;
  caught(sim,s,"grab_hold",late?"grab_throw":"finish"); s.mark=g; let far=0; sim.until(()=>{ if (s.action===(late?"grab_throw":"grab_hold")) g.location.z=Math.max(4.5,g.location.z-(late?.8:.6)); if (api.thrown.size) { assert(z.location.z>=far-.01,"backwards"); far=z.location.z; } return sim.damage.some(d=>d.target===g); },160); }
// Another boss may pluck it out of the air.
{ const sim=world(1), {api}=sim, b=boss(sim), g=mob(sim,.5,24,1e6,true), z=mob(sim,.5,5,60), s=ready(sim,b,g); s.prey=z; caught(sim,s,"grab_hold","grab_throw"); sim.until(()=>api.thrown.size,80); sim.steps(3); sim.held.set(z.id,"other"); z.still=true; const at={...z.location}; sim.steps(6); assert.deepEqual(z.location,at); assert.equal(api.thrown.size,0); assert.equal(sim.held.get(z.id),"other"); }
// In a real brawl with a rival boss it throws the small fry at it.
{ let hits=0; for (let seed=1;seed<=6;seed++) { const sim=world(seed*31), {api}=sim, b=boss(sim), g=sim.spawn("infected:mutant_iron_golem",{x:.5,y:0,z:14},{hp:1e6,tall:4.9}), s=ready(sim,b,g); g.still=true; s.grabReady=0;
  sim.steps(2500,()=>{ if (sim.system.currentTick%80===0) mob(sim,b.location.x+3,b.location.z+3); if (sim.system.currentTick%200===0) b.location={x:.5,y:0,z:.5}; }); hits+=sim.damage.filter(d=>d.target===g && d.amount===api.THROW.hit).length; } assert(hits>=3,"throws in play: "+hits); }

// Blocks. A real piece of ground is torn out, thrown at a distant rival, and the hole closes again.
const giant=(sim,x,z)=>Object.assign(sim.spawn("infected:mutant_iron_golem",{x,y:0,z},{hp:1e6,tall:4.9}),{still:true}), holes=sim=>[...sim.cells.values()].filter(v=>!v).length;
for (const grief of [true,false]) for (const z of [9,16,26]) { const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,z), s=ready(sim,b,g); sim.arena.griefingEnabled=grief; sim.ground="minecraft:grass_block"; b.still=true;
  api.run(s,"block_pickup","block_hold","volley"); sim.until(()=>{ grabbed.add(s.action); return s.blocks===1; },40); assert.equal(s.action,"block_pickup"); assert.equal(b.props["infected:blocks"],1); assert.equal(api.LOOKS[b.props["infected:block_look"]][0],"grass"); assert.equal(holes(sim),grief?1:0);
  sim.until(()=>{ grabbed.add(s.action); return api.rocks.size; },80); assert.equal(s.action,"block_throw"); assert.equal(b.props["infected:blocks"],0); sim.until(()=>!api.rocks.size,60); assert.deepEqual(sim.damage.map(d=>[d.target.id,d.amount]),[[g.id,api.BLOCK.single]],"hits at "+z);
  assert(!sim.entities.some(e=>e.valid && e.typeId==="infected:mutant_enderman_block")); g.valid=false; sim.steps(api.BLOCK.heal+5); assert.equal(holes(sim),0); assert.equal(api.holes.size,0); }
// Player builds and ground under somebody's feet stay whole.
for (const ground of ["minecraft:oak_planks","minecraft:bedrock","minecraft:stone_bricks"]) { const sim=world(1), {api}=sim, b=boss(sim), s=ready(sim,b,giant(sim,.5,16)); sim.ground=ground; api.run(s,"block_pickup_quad"); sim.until(()=>s.blocks===15,40); assert.equal(sim.cells.size,0,ground); }
{ const sim=world(1), {api}=sim, b=boss(sim), s=ready(sim,b,giant(sim,.5,16)); b.still=true; b.rot={x:0,y:0}; for (let x=-4;x<=4;x++) for (let z=2;z<7;z++) mob(sim,x+.5,z+.5,1e6,true); api.run(s,"block_pickup_quad"); sim.until(()=>s.blocks===15,40); assert.equal(sim.cells.size,0,"nobody falls in"); }
// Four blocks: spread over a crowd one by one, or all at once into a single rival.
{ const sim=world(1), {api}=sim, b=boss(sim), foes=[[-7,12],[0,15],[7,12],[12,7]].map(p=>mob(sim,p[0],p[1],1e6,true)), s=ready(sim,b,foes[0]); b.still=true; api.run(s,"block_pickup_quad","block_hold_quad","volley"); sim.until(()=>{ grabbed.add(s.action); return s.action==="block_throw_barrage"; },80);
  sim.steps(80,()=>{ assert(Number.isFinite(b.rot.y)); }); assert.equal(new Set(sim.damage.filter(d=>d.amount===api.BLOCK.volley).map(d=>d.target.id)).size,4,"one block for each"); }
{ const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,12), s=ready(sim,b,g); b.still=true; api.run(s,"block_pickup_quad","block_hold_quad","volley"); sim.until(()=>s.action==="block_throw_all",80); grabbed.add(s.action); sim.steps(45); assert.equal(sum(sim.damage.map(d=>d.amount)),4*api.BLOCK.volley); }
// Shot at while loading, it hides behind its blocks and then throws them. Too much damage breaks the shield, and dropped blocks hurt nobody.
for (const broken of [false,true]) { const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,12), s=ready(sim,b,g); b.still=true; api.run(s,"block_pickup_quad","block_hold_quad","volley"); sim.until(()=>s.action==="block_hold_quad",60); sim.hurt(b,api.BLOCK.sore,g); sim.until(()=>s.action==="block_shield",40); grabbed.add(s.action); sim.steps(6); assert(b.effects.includes("resistance"));
  if (broken) { sim.hurt(b,api.BLOCK.shatter,g); sim.tick(); assert.equal(s.action,"block_release"); grabbed.add(s.action); sim.steps(28); assert.equal(sim.damage.length,0); } else sim.until(()=>/^block_throw/.test(s.action),60);
  sim.until(()=>!s.blocks && !api.rocks.size,90); }
{ const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,12), s=ready(sim,b,g); b.still=true; api.run(s,"block_pickup_quad","block_hold_quad","volley"); sim.until(()=>s.action==="block_hold_quad",60); sim.hurt(b,api.BLOCK.shatter+15,g); sim.until(()=>s.action==="block_shield",40); sim.until(()=>/^block_throw/.test(s.action),60); }
// The piece comes from under the hand, also below plants, which stay where they are. Blocks leave from the hand.
for (const [plant,dug] of [[null,4],["minecraft:short_grass",0]]) { const sim=world(1), {api}=sim, b=boss(sim), s=ready(sim,b,giant(sim,.5,16)); b.still=true; sim.ground="minecraft:grass_block"; sim.plant=(x,y,z)=>y===0 && plant; api.run(s,"block_pickup_quad"); sim.until(()=>s.blocks===15,40); assert.equal(api.LOOKS[s.look][0],"grass"); assert.equal(holes(sim),dug); }
{ const {TOSSES,PALM}=world(1).api, [[,[,one]]]=TOSSES.block_throw; assert(one[0]<20 && one[2]>85,"thrown from the outstretched hand: "+one); for (const [,...hands] of TOSSES.block_pickup_quad) for (const [h,p] of hands) assert((h%2?-p[0]:p[0])>0,"right hands on the right"); }
// With its target behind a wall it throws at a rival it can see.
{ const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,16), z=mob(sim,12,3,1e6,true), s=ready(sim,b,g); b.still=true; sim.solid=(x,y,k)=>k===11 && Math.abs(x)<6 && y<9; api.run(s,"block_pickup","block_hold","volley"); sim.until(()=>s.action==="block_throw",80); sim.steps(45); assert(sim.damage.length && sim.damage.every(d=>d.target===z)); }
// Crushed into a shotgun blast: only what stands in front. Walls stop thrown blocks.
{ const sim=world(1), {api}=sim, b=boss(sim), v=mob(sim,.5,5,1e6,true), back=mob(sim,.5,-4,1e6,true), far=mob(sim,1.5,12,1e6,true), s=ready(sim,b,v); b.still=true; b.rot={x:0,y:0}; api.run(s,"block_pickup","block_hold","volley"); sim.until(()=>s.action==="block_crush",80); grabbed.add(s.action); sim.steps(20); assert.deepEqual([...new Set(sim.damage.map(d=>d.target.id))],[v.id]); }
{ const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,18), s=ready(sim,b,g); b.still=true; api.run(s,"block_pickup","block_hold","block_throw"); sim.until(()=>s.action==="block_throw",80); sim.solid=(x,y,z)=>z===11 && y<20; sim.steps(50); assert.equal(sim.damage.length,0); assert.equal(api.rocks.size,0); }
// Empty hands after losing the target, a reset, an interruption or death; duels and bystanders stay clean.
for (const how of ["lost","reset","fall","die"]) { const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,16), s=ready(sim,b,g); api.run(s,"block_pickup_quad","block_hold_quad","volley"); sim.until(()=>s.action==="block_hold_quad",60);
  if (how==="lost") g.valid=false; if (how==="reset") b.props["infected:reset"]=true; if (how==="fall") api.start(s,"fall"); if (how==="die") { sim.die(b); b.valid=false; } sim.steps(70); if (how!=="die") assert.equal(b.props["infected:blocks"],0,how); assert.equal(sim.damage.length,0,how); assert.equal(api.rocks.size,0,how); }
{ const sim=world(1), {api}=sim, b=boss(sim), g=giant(sim,.5,14), p=sim.spawn("minecraft:player",{x:3,y:0,z:10},{hp:20}), z=mob(sim,-3,10,1e6,true), s=ready(sim,b,g); p.still=true; sim.duels.set(b.id,g.id); api.run(s,"block_pickup_quad","block_hold_quad","block_throw_barrage"); sim.steps(130); assert(sim.damage.length>2 && sim.damage.every(d=>d.target===g)); }
// Previews come with loaded hands and end with empty ones.
{ const sim=world(1), {api}=sim, b=boss(sim), s=ready(sim,b,null); for (const [clip,mask] of [["block_hold",1],["block_hold_quad",15],["block_throw_all",15],["block_pickup",0]]) { sim.script("infected:enderman_play",clip); assert.equal(s.blocks,mask,clip); sim.steps(200); } sim.script("infected:enderman_play","off"); sim.steps(80); assert.equal(s.blocks+api.rocks.size,0); }
// It reaches for them on its own.
{ let n=0; for (let seed=1;seed<=4;seed++) { const sim=world(seed*41), b=boss(sim), g=giant(sim,.5,15), s=ready(sim,b,g); s.blockReady=0; let was; sim.steps(1500,()=>{ if (sim.system.currentTick%120===0) b.location={x:.5,y:0,z:.5}; if (s.action!==was) { was=s.action; if (/^block_pickup/.test(was)) n++; } }); } assert(n>=6,"block throws in play: "+n); }

// Spells. Every one is aimed at mobs: crowds, or a rival boss out of reach.
const spell=(sim,s,...clips)=>{ sim.api.run(s,...clips); const last=clips[clips.length-1]; sim.until(()=>{ grabbed.add(s.action); return s.action===last && s.age>=sim.api.ticks[last]-1; },400); };
const hitsOn=(sim,e)=>sim.damage.filter(d=>d.target===e), total=(sim,e)=>hitsOn(sim,e).reduce((n,d)=>n+d.amount,0);
const CHARGE=["ender_charge_start","ender_charge_loop"], BEAM=["void_beam_start","void_beam_loop","void_beam_loop","void_beam_loop","void_beam_end"], VORTEX=["void_vortex_start","void_vortex_loop","void_vortex_loop","void_vortex_loop","void_vortex_end"];
{ const sim=world(1), b=boss(sim), g=giant(sim,.5,18), by=mob(sim,2.6,18,1e6,true), s=ready(sim,b,g); spell(sim,s,...CHARGE,"ender_blast");
  assert.equal(hitsOn(sim,g).length,1,"one orb, one hit"); assert(total(sim,g)>=30); assert(total(sim,by)>0,"splash"); assert.equal(sim.api.bolts.size,0); }
{ const sim=world(1), b=boss(sim), foes=[-6,0,6].map(x=>mob(sim,x,14,1e6,true)), s=ready(sim,b,foes[1]); spell(sim,s,...CHARGE,"ender_barrage"); sim.steps(20);
  for (const e of foes) assert(total(sim,e)>0,"the barrage spreads"); }
{ const sim=world(1), b=boss(sim), row=[8,14,20].map(z=>mob(sim,.5,z,1e6,true)), off=mob(sim,7,14,1e6,true), s=ready(sim,b,row[0]); spell(sim,s,...BEAM);
  for (const e of row) assert(total(sim,e)>=18,"pierces the whole line: "+total(sim,e)); assert.equal(total(sim,off),0); }
{ const sim=world(1), b=boss(sim), g=giant(sim,.5,20), s=ready(sim,b,g); sim.solid=(x,y,z)=>z===10 && y<9; spell(sim,s,...BEAM); spell(sim,s,...CHARGE,"ender_blast"); sim.steps(40);
  assert.equal(total(sim,g),0,"walls stop beam and orb"); assert.equal(sim.api.bolts.size,0); }
{ const sim=world(1), b=boss(sim), a=mob(sim,.5,13,140), g=giant(sim,4,13), back=mob(sim,.5,-10,1e6), s=ready(sim,b,a); g.typeId="infected:mutant_iron_golem"; g.still=false;
  const was=g.location.z; spell(sim,s,"gravity_pull"); assert(a.location.z<6,"dragged in: "+a.location.z); assert(g.location.z<was-1 && g.location.z>a.location.z+1,"bosses resist"); assert.equal(back.location.z,-10); assert.equal(sim.damage.length,0); }
for (const clip of ["gravity_push","ender_scream","void_explosion"]) {
  const sim=world(1), b=boss(sim), ring=[0,1,2,3].map(i=>mob(sim,.5+4.5*Math.cos(i*1.57),.5+4.5*Math.sin(i*1.57),1e6)), s=ready(sim,b,ring[0]), pal=sim.spawn("infected:ender_minion",{x:3,y:0,z:3},{families:["mutant_enderman","monster"],hp:30}); spell(sim,s,clip);
  for (const e of ring) { assert(total(sim,e)>0,clip+" hits all around"); assert(Math.hypot(e.location.x-.5,e.location.z-.5)>6,clip+" throws them back"); }
  assert.equal(total(sim,pal),0,"never its own side"); }
{ const sim=world(1), b=boss(sim), pack=[[-4,14],[4,14],[0,18],[0,10]].map(([x,z])=>mob(sim,x,z,1e6)), s=ready(sim,b,pack[0]); sim.api.run(s,...VORTEX);
  sim.until(()=>s.action==="void_vortex_end",200); const well=s.well; for (const e of pack) assert(Math.hypot(e.location.x-well.x,e.location.z-well.z)<2,"gathered"); const before=pack.map(e=>total(sim,e)); let top=0; sim.steps(20,()=>top=Math.max(top,...pack.map(e=>e.location.y)));
  pack.forEach((e,i)=>assert(total(sim,e)-before[i]>=14,"collapse")); assert(top>1.5,"tossed up"); VORTEX.forEach(c=>grabbed.add(c)); }
// Summoned Endermen: a handful, never doubled past the cap, gone with their master, none in duels.
{ const sim=world(1), b=boss(sim), g=giant(sim,.5,15), s=ready(sim,b,g), count=()=>sim.entities.filter(e=>e.valid && e.typeId==="infected:ender_minion").length;
  spell(sim,s,"summon_minions"); assert.equal(count(),3); spell(sim,s,"combat_idle","summon_minions"); assert.equal(count(),4); sim.die(b); assert.equal(count(),0); }
{ const sim=world(1), b=boss(sim), g=giant(sim,.5,15), by=sim.spawn("minecraft:player",{x:3,y:0,z:3},{hp:1e6}), s=ready(sim,b,g); sim.duels.set(b.id,g.id); spell(sim,s,"summon_minions"); assert(!sim.entities.some(e=>e.typeId==="infected:ender_minion"));
  for (const c of ["gravity_push","ender_scream","void_explosion"]) spell(sim,s,c); assert.equal(total(sim,by),0,"bystanders are safe in duels"); }
// A lost target or an interrupted cast leaves nothing behind.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,14,20), s=ready(sim,b,v); sim.api.run(s,...VORTEX); sim.until(()=>s.action==="void_vortex_loop"); v.valid=false; sim.until(()=>s.action==="disengage",400); assert.equal(s.well,null); }
// Killing the first victim does not end a spell the others are still caught in.
{ const sim=world(1), b=boss(sim), weak=mob(sim,.5,8,6,true), tough=mob(sim,.5,15,1e6,true), s=ready(sim,b,weak); let n=0; sim.api.run(s,...BEAM); sim.until(()=>{ if (s.action==="void_beam_loop") n++; return s.action==="void_beam_end"; },200);
  assert(!weak.valid); assert(n>=3*sim.api.ticks.void_beam_loop-1,"beam ran "+n); assert(total(sim,tough)>=18); }
{ const sim=world(1), b=boss(sim), weak=mob(sim,.5,14,4), tough=mob(sim,4,14,1e6), s=ready(sim,b,weak); let n=0; sim.api.run(s,...VORTEX); sim.until(()=>{ if (s.action==="void_vortex_loop") n++; return s.action==="void_vortex_end"; },200);
  assert(!weak.valid); assert(n>=3*sim.api.ticks.void_vortex_loop-1,"vortex ran "+n); sim.steps(20); assert(total(sim,tough)>=20); }
// On a hill the summoned Endermen stand on the ground next to it.
{ const sim=world(1); sim.solid=(x,y,z)=>y<5 || x>1 && y<6; const b=boss(sim,{x:.5,y:5,z:.5}), g=giant(sim,.5,15), s=ready(sim,b,g); g.location.y=5; spell(sim,s,"summon_minions"); const list=sim.entities.filter(e=>e.typeId==="infected:ender_minion");
  assert.equal(list.length,3); for (const e of list) assert.equal(e.location.y,e.location.x>=2?6:5); }
// Left alone in a real brawl (packs of zombies walking in, sometimes a rival boss) it uses all of them.
{ const used={}; for (let seed=1;seed<=12;seed++) { const sim=world(seed*53), b=boss(sim), rival=seed%3===0, pack=[]; let g;
  const wave=()=>{ for (let i=0;i<4;i++) { const a=sim.random()*6.28; pack.push(mob(sim,b.location.x+20*Math.cos(a),b.location.z+20*Math.sin(a),20)); } };
  if (rival) { g=giant(sim,.5,22); g.typeId="infected:mutant_iron_golem"; g.still=false; pack.push(g); } else wave();
  const s=ready(sim,b,pack[0]); Object.assign(s,{voidReady:0,warpReady:0,grabReady:0,blockReady:0,dodgeReady:0}); let was;
  sim.steps(3000,()=>{ for (const e of pack) { const x=b.location.x-e.location.x, z=b.location.z-e.location.z, n=Math.hypot(x,z); if (e.valid && !sim.held.has(e.id) && n>3) { e.location.x+=x/n*.1; e.location.z+=z/n*.1; } }
    if (sim.system.currentTick%(rival?400:160)===0 && pack.filter(e=>e.valid).length<8) wave();
    if (s.action!==was) { was=s.action; used[was]=(used[was]??0)+1; } }); assert(s.minions.length<=4); }
  for (const c of ["ender_blast","ender_barrage","void_beam_start","void_vortex_start","gravity_pull","gravity_push","ender_scream","void_explosion","summon_minions"]) assert(used[c]>=3,c+" "+JSON.stringify(used)); if (process.env.COUNTS) console.log(used); }

// Damage reactions.
const CHANGING=/^(enrage|awaken)$/;
const hdist2=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const idle=(sim,s)=>{ sim.api.start(s,"combat_idle",40); }, note=s=>{ grabbed.add(s.action); return s.action; };
{ const at={front:[0,5],back:[0,-5],right:[-5,0],left:[5,0]}; for (const [side,[x,z]] of Object.entries(at)) { const sim=world(1), b=boss(sim), v=mob(sim,.5+x,.5+z,1e6,true), s=ready(sim,b,v); idle(sim,s); b.rot={x:0,y:0};
  sim.hurt(b,4,v); assert.equal(s.action,"combat_idle","small hits do not interrupt"); sim.hurt(b,12,v); assert.equal(note(s),"hurt_"+side); const from={...b.location}; sim.steps(8); assert((b.location.x-from.x)*x+(b.location.z-from.z)*z<=0,"pushed away from the hit"); idle(sim,s); sim.hurt(b,12,v); assert.equal(s.action,"combat_idle","not every hit"); } }
{ const sim=world(1), {api}=sim, b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); idle(sim,s); s.flinchReady=Infinity; b.health.currentValue=1e5;
  sim.hurt(b,30,v); assert.equal(s.action,"combat_idle"); sim.hurt(b,30,v); assert.equal(note(s),"stagger_light"); sim.hurt(b,200,v); assert.equal(s.action,"stagger_light","no chain staggers");
  s.steady=0; idle(sim,s); sim.hurt(b,120,v); assert.equal(note(s),"stagger_heavy"); const hp=b.health.currentValue; sim.hurt(b,20,v); assert.equal(b.health.currentValue,hp-20*api.WEAK.stagger_heavy);
  s.steady=0; idle(sim,s); sim.hurt(b,120,v); assert.equal(note(s),"stun_start"); let n=0; sim.until(()=>{ note(s); if (s.action==="stun_loop") n++; return s.action==="stun_end"; },300); assert(n>=api.ticks.stun_loop*2-1); sim.until(()=>s.action==="combat_idle",60);
  s.steady=0; s.felled=sim.system.currentTick; sim.hurt(b,120,v); assert.equal(s.action,"stagger_heavy","no second stun right away"); }
// A stun outlasts its victim; a pack of zombies cannot lock it down; started blows go through.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); s.felled=sim.system.currentTick; s.level=2; idle(sim,s); sim.hurt(b,120,v); v.valid=false; let n=0; sim.until(()=>{ n++; return s.action==="stun_end"; },300); assert(n>=95,"stun ran "+n); }
{ const sim=world(6), b=boss(sim), pack=[0,1,2,3].map(i=>mob(sim,.5+3*Math.cos(i*1.57),.5+3*Math.sin(i*1.57),1e6,true)), s=ready(sim,b,pack[0]); s.guardReady=0; let open=0; sim.steps(3000,()=>{ if (sim.system.currentTick%10===0) for (const e of pack) sim.hurt(b,3,e); b.health.currentValue=1000; if (/^(stagger|stun|hurt|knock)/.test(s.action)) open++; }); assert(open<600,"helpless for "+open); assert(sim.damage.length>40); }
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,4,1e6,true), s=ready(sim,b,v); sim.api.run(s,"hammer_fist"); sim.steps(5); sim.hurt(b,150,v); assert.equal(s.action,"hammer_fist"); sim.steps(20); assert(total(sim,v)>0); }
// Ordinary pressure escalates by itself: light, heavy, stun. While stunned it stays where it fell.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v), seen=[]; let at; s.flinchReady=Infinity;
  for (let i=0;i<1500 && s.action!=="stun_end";i++) { if (i%20===0) { if (/^(combat_idle|[a-z_]*walk|strafe)/.test(s.action)) idle(sim,s); sim.hurt(b,25,v); b.health.currentValue=1000; } if (/^(stagger|stun)/.test(s.action) && seen[seen.length-1]!==s.action) seen.push(s.action); if (s.action==="stun_loop") at??={...b.location}; sim.tick(); }
  assert.deepEqual(seen.slice(0,4),["stagger_light","stagger_heavy","stun_start","stun_loop"]); sim.steps(20); assert(Math.hypot(b.location.x-at.x,b.location.z-at.z)<.05,"slides while stunned"); }
// Whole fights with everything switched on: a rival boss up close, then archers. All reactions come up, it is never helpless for long and keeps hitting.
{ const used={}, share=[]; for (let seed=1;seed<=12;seed++) { const sim=world(seed*97), b=boss(sim), far=seed%3===0, g=giant(sim,.5,far?14:6); g.typeId="infected:mutant_iron_golem"; g.still=false; const s=ready(sim,b,g); Object.assign(s,{voidReady:0,warpReady:0,grabReady:0,blockReady:0,dodgeReady:0,guardReady:0}); let was, open=0, next=20;
  sim.steps(3000,()=>{ b.health.currentValue=1000; const x=b.location.x-g.location.x, z=b.location.z-g.location.z, n=Math.hypot(x,z), stop=far?12:4; if (n>stop) { g.location.x+=x/n*.15; g.location.z+=z/n*.15; }
    if (--next<=0 && (far || n<7) && !/^teleport_(out|dodge)/.test(s.action)) { next=25+sim.random()*10; sim.hurt(b,far?10+sim.random()*5:20+sim.random()*20,g); }
    if (/^(hurt|stagger|knockback|stun|spell_break|guard_break)/.test(s.action)) open++; if (s.action!==was) { was=s.action; used[was]=(used[was]??0)+1; } });
  share.push(open/3000); assert(open<1000,"helpless "+open); assert(sim.damage.length>30,"hits "+sim.damage.length); }
  if (process.env.COUNTS) console.log(Object.fromEntries(Object.entries(used).filter(([k])=>/^(hurt|stagger|knock|stun|guard|spell|water)/.test(k))),share.map(x=>x.toFixed(2)).join(" "));
  for (const c of ["stagger_light","stagger_heavy","stun_start","guard_start","guard_counter","hurt_front"]) assert(used[c]>=2,c+" "+used[c]); } // it casts out of this dummy's reach: broken spells are counted in test_enderman_balance.cjs
// An interrupted escape is forgotten.
{ const sim=world(1), b=boss(sim), s=ready(sim,b,mob(sim,.5,12,1e6,true)); sim.api.run(s,"water_hurt"); s.flee={x:90,y:0,z:90}; sim.api.start(s,"fall"); assert.equal(s.flee,null); }
// Explosions throw it back, but not over a ledge.
for (const ledge of [false,true]) { const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); if (ledge) sim.pit=(x,z)=>z<-1; idle(sim,s); sim.hurt(b,20,v,"entityExplosion"); assert.equal(note(s),"knockback"); sim.steps(25); assert(ledge?b.location.z>-1.2:b.location.z<-.8,"slid to "+b.location.z); }
{ const sim=world(1), b=boss(sim), s=ready(sim,b,mob(sim,.5,5,1e6,true)); idle(sim,s); sim.hurt(b,20,undefined,"blockExplosion"); assert.equal(s.action,"knockback"); }
// Guard: soaks up hits, then shoves everyone in front away. Enough damage breaks it into a stun.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6), s=ready(sim,b,v); let up=0; for (let i=0;i<200 && s.action!=="guard_start";i++) { idle(sim,s); s.guardReady=0; s.poise=30; s.flinchReady=Infinity; sim.hurt(b,1,v); } assert.equal(note(s),"guard_start"); assert(s.guardReady>sim.system.currentTick);
  sim.until(()=>{ note(s); if (s.action==="guard_loop" && !up++) sim.hurt(b,8,v); return s.action==="guard_counter"; },200); assert(grabbed.has("guard_hit")); assert(b.effects.includes("resistance")); assert.equal(sim.damage.length,0); sim.steps(20); assert.equal(hitsOn(sim,v).length,1); assert(v.location.z>8,"shoved"); }
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); sim.api.run(s,"guard_start","guard_loop","guard_loop","guard_counter"); s.sore=0; sim.steps(12); sim.hurt(b,25,v); sim.steps(2); sim.hurt(b,25,v); assert.equal(note(s),"guard_break"); sim.until(()=>s.action==="stun_loop",40); assert.equal(sim.damage.length,0); sim.until(()=>s.action==="stun_end",120); }
// Pressure breaks spells before they go off, not after.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,14,1e6,true), s=ready(sim,b,v); s.spoil=0; sim.api.run(s,...CHARGE,"ender_blast"); sim.steps(10); sim.hurt(b,30,v); assert.equal(s.action,"ender_charge_start"); sim.hurt(b,31,v); assert.equal(note(s),"spell_break"); sim.steps(60); assert.equal(sim.damage.length,0); assert.equal(sim.api.bolts.size,0);
  s.spoil=0; s.steady=Infinity; sim.api.run(s,"void_explosion"); sim.steps(10); sim.hurt(b,90,v); assert.equal(s.action,"stun_start","the explosion backfires"); s.spoil=0; sim.api.run(s,"void_explosion"); sim.steps(sim.api.CASTS.void_explosion[0][0]+1); sim.hurt(b,200,v); assert.equal(s.action,"void_explosion"); }
// Water: burns, thrashes, blinks to dry land; never dies of it; stays put if there is none.
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,20,1e6,true), s=ready(sim,b,v); sim.pit=(x,z)=>Math.hypot(x,z)<6; sim.solid=(x,y,z)=>y===-2; b.location.y=-1; const wet=()=>b.isInWater=Math.hypot(b.location.x,b.location.z)<6; const go=[];
  sim.steps(120,()=>{ wet(); if (go[go.length-1]!==s.action) go.push(note(s)); }); assert(go.join().includes("water_hurt,teleport_out,teleport_in"),go.join()); assert(!b.isInWater); assert(b.health.currentValue<1000); }
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); b.health.currentValue=108; sim.api.start(s,"combat_idle"); sim.dim.getBlockFromRay=()=>undefined; b.isInWater=true; sim.steps(400); assert(b.health.currentValue>=100); assert(sim.damage.some(d=>d.target===v),"keeps fighting"); }
// A held victim is dropped when it is staggered out of the water or a spell; previews never react.
{ const sim=world(1), b=boss(sim), z=mob(sim,.5,4), g=giant(sim,.5,15), s=ready(sim,b,g); s.prey=z; caught(sim,s,"grab_hold"); b.isInWater=true; sim.until(()=>s.action==="water_hurt",40); assert.equal(s.grab,null); assert.equal(sim.held.size,0); }
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6,true), s=ready(sim,b,v); sim.script("infected:enderman_play","stun_loop"); sim.hurt(b,300,v); sim.steps(80); assert.equal(s.action,"stun_loop"); assert.equal(sim.api.endermanLabel(b.id),"stunned"); }

// Phases: it transforms between actions at 60% and 30% health, hits harder and rests less.
{ const sim=world(1), {api}=sim, b=boss(sim), foes=[[0,5],[5,0],[-5,0]].map(([x,z])=>mob(sim,.5+x,.5+z,1e6)), s=ready(sim,b,foes[0]); b.health.currentValue=590; sim.api.run(s,"hammer_fist"); sim.steps(10); assert.equal(s.action,"hammer_fist","finishes the blow first");
  sim.until(()=>s.action==="enrage",120); note(s); assert(b.props["infected:enraged"] && !b.props["infected:critical"]); assert(b.effects.includes("resistance")); sim.damage.length=0; sim.hurt(b,200,foes[0]); b.health.currentValue=590; assert.equal(s.action,"enrage","cannot be interrupted");
  foes.forEach((e,i)=>e.location={x:b.location.x+[0,5,-5][i],y:0,z:b.location.z+[5,0,0][i]}); sim.steps(api.BEATS.enrage[0]+2); for (const e of foes) assert(total(sim,e)>0); assert.equal(s.phase,1); let n=0; sim.steps(600,()=>{ if (s.action==="enrage") n++; }); assert(n<=api.ticks.enrage,"once");
  b.health.currentValue=290; sim.until(()=>s.action==="awaken",400); note(s); sim.until(()=>s.action!=="awaken",100); assert.equal(s.phase,2); assert(sim.entities.some(e=>e.valid && e.typeId==="infected:ender_minion"),"calls for help");
  sim.api.run(s,"kick"); sim.damage.length=0; for (const e of foes) e.valid=false; const v=mob(sim,b.location.x,b.location.z+3.5,1e6,true); b.rot={x:0,y:0}; s.target=v; sim.steps(20); assert(Math.abs(hitsOn(sim,v)[0].amount-20*api.RAGE.damage[2])<.01,"damage "+hitsOn(sim,v)[0].amount);
  b.props["infected:reset"]=true; b.health.currentValue=1000; sim.tick(); assert.equal(s.phase,0); assert(!b.props["infected:enraged"] && !b.props["infected:critical"]); sim.steps(200); assert.equal(s.phase,0); }
{ const sim=world(1), b=boss(sim), v=mob(sim,.5,5,1e6), s=ready(sim,b,v); b.health.currentValue=200; const seen=new Set(); sim.steps(300,()=>seen.add(s.action)); assert(seen.has("awaken") && !seen.has("enrage"),"straight to the last phase"); }
{ const sim=world(1), b=boss(sim), s=ready(sim,b,mob(sim,.5,5,1e6)); sim.arena.hpMultiplier=.5; b.health.currentValue=500; sim.steps(100); assert.equal(s.phase,0,"scaled health counts as full"); sim.arena.hpMultiplier=1; }
// The last phase keeps up the pressure.
{ const count=hp=>{ let hits=0; for (let seed=1;seed<=6;seed++) { const sim=world(seed*31), b=boss(sim), g=giant(sim,.5,8), s=ready(sim,b,g); Object.assign(s,{voidReady:0,warpReady:0,blockReady:0}); sim.steps(2000,()=>{ b.health.currentValue=hp; }); hits+=total(sim,g); } return hits; }; const calmly=count(1000), raging=count(250); if (process.env.COUNTS) console.log("damage",calmly,raging); assert(raging>calmly*1.3 && raging<calmly*4,calmly+" -> "+raging); }
// Death: lets go of everything, plays once, hurts nobody, and ends the duel exactly once.
{ const sim=world(1), {api}=sim, b=boss(sim), z=mob(sim,.5,4), g=giant(sim,.5,15), s=ready(sim,b,g); sim.api.run(s,"summon_minions"); sim.steps(30); s.prey=z; caught(sim,s,"grab_hold"); assert(s.minions.length); const by=mob(sim,5,5,1e6);
  b.props["infected:dying"]=true; sim.tick(); assert.equal(note(s),"death"); assert.equal(sim.held.size,0); assert.equal(s.minions.length,0); assert(!sim.entities.some(e=>e.valid && e.typeId==="infected:ender_minion")); assert.deepEqual(sim.duelDeaths,[b.id]);
  sim.damage.length=0; const at={...b.location}, x=by.location.x; sim.hurt(b,0,g); b.props["infected:reset"]=true; sim.script("infected:enderman_play","kick"); sim.steps(api.ticks.death+30); assert.equal(s.action,"death"); assert(hdist2(b.location,at)<.3); assert(by.location.x>x+1,"last shove"); assert(sim.damage.every(d=>d.amount<=0) || !sim.damage.length);
  assert(sim.particles.some(p=>p.name==="infected:ender_nova")); b.valid=false; sim.steps(3); assert.equal(api.states.size,0); assert.deepEqual(sim.duelDeaths,[b.id]); }
{ const sim=world(1), b=boss(sim); Object.assign(b.props,{"infected:emerging":false,"infected:dying":true,"infected:enraged":true}); sim.steps(200); assert.equal(sim.particles.length,0,"a reload does not replay the scene"); assert.deepEqual(sim.duelDeaths,[]); }

// Water burns it during a transformation but does not cut it short.
{ const sim=world(1), {api}=sim, b=boss(sim), v=mob(sim,.5,12,1e6,true), s=ready(sim,b,v); s.wetReady=0; for (const [hp,clip] of [[590,"enrage"],[290,"awaken"]]) { b.isInWater=false; b.health.currentValue=hp; sim.until(()=>s.action===clip,400); b.isInWater=true; let n=0; sim.until(()=>{ n++; return s.action!==clip; },200); assert(n>=api.ticks[clip]-1,clip+" ran "+n); sim.until(()=>s.action==="water_hurt",60); b.isInWater=false; } }
// Dying from any moment: straight into the scene, which nothing interrupts.
for (const from of ["teleport_out","grab_hold","block_hold_quad","void_beam_loop","void_vortex_loop","stun_loop","jump","awaken","guard_loop","death"]) {
  const sim=world(3), {api}=sim, b=boss(sim), z=mob(sim,.5,4), g=giant(sim,.5,14), s=ready(sim,b,g); if (from==="grab_hold") { s.prey=z; caught(sim,s,"grab_hold"); sim.until(()=>s.action==="grab_hold",60); } else if (from==="death") sim.script("infected:enderman_play","death"); else api.run(s,from);
  sim.steps(3); b.props["infected:dying"]=true; sim.tick(); assert.equal(s.action,"death",from); assert.equal(b.health.currentValue,1); assert.equal(api.POSES[b.props["infected:pose"]],"death"); b.isInWater=true; sim.steps(api.ticks.death,()=>assert.equal(s.action,"death",from)); assert.equal(sim.held.size,0); }
// Experience goes to the player who hit it last, not to anyone else.
for (const last of ["player","mob"]) { const sim=world(1), b=boss(sim), g=giant(sim,.5,12), p=sim.spawn("minecraft:player",{x:8,y:0,z:8},{hp:1e6}), s=ready(sim,b,g), got=[]; p.runCommand=c=>got.push(c); sim.hurt(b,5,p); if (last==="mob") sim.hurt(b,5,g); b.props["infected:dying"]=true; sim.steps(120); assert.equal(got.filter(c=>c.startsWith("xp ")).length,last==="player"?1:0); }
// Whole fights from full health to death.
{ const phases=[0,1,2].map(()=>({ticks:0,open:0,damage:0})); for (let seed=1;seed<=10;seed++) { const sim=world(seed*211), {api}=sim, b=boss(sim), far=seed%4===0, g=giant(sim,.5,far?14:6); g.typeId="infected:mutant_iron_golem"; g.still=false; const s=ready(sim,b,g), runs=[]; Object.assign(s,{voidReady:0,warpReady:0,grabReady:0,blockReady:0,dodgeReady:0,guardReady:0}); for (let i=0;i<3;i++) mob(sim,6-i*5,-6,20);
  let next=20, hits=0;
  for (let i=0;i<9000 && !(s.dead && s.age>=api.ticks.death);i++) { const x=b.location.x-g.location.x, z=b.location.z-g.location.z, n=Math.hypot(x,z); if (n>(far?12:4)) { g.location.x+=x/n*.15; g.location.z+=z/n*.15; }
    if (!s.dead && --next<=0 && (far || n<7) && !/^teleport_(out|dodge)/.test(s.action)) { next=(far?14:26)+sim.random()*10; const power=(far?12:20+sim.random()*20)*(CHANGING.test(s.action) || /^guard_[slh]/.test(s.action)?.3:1); if (power>=b.health.currentValue-1) b.props["infected:dying"]=true; else sim.hurt(b,power,g); }
    sim.tick(); const p=phases[s.phase]; if (!s.dead) { p.ticks++; if (/^(hurt|stagger|knockback|stun|spell_break|guard_break)/.test(s.action)) p.open++; while (hits<sim.damage.length) p.damage+=sim.damage[hits].target===g?sim.damage[hits++].amount:(hits++,0); }
    if (runs[runs.length-1]?.[0]===s.action) runs[runs.length-1][1]++; else runs.push([s.action,1]); }
  const played=runs.filter(([a])=>/^(enrage|awaken|death)$/.test(a)); assert.deepEqual(played.map(r=>r[0]),["enrage","awaken","death"],"seed "+seed); for (const [a,n] of played.slice(0,2)) assert(n>=api.ticks[a]-1,a+" "+n);
  assert.equal(sim.duelDeaths.length,1); assert.equal(sim.held.size,0); assert(!sim.entities.some(e=>e.valid && e.typeId==="infected:ender_minion")); }
  const rows=phases.map(p=>({open:p.open/p.ticks,dps:p.damage/p.ticks*20,seconds:p.ticks/200})); if (process.env.COUNTS) console.log(rows); for (const r of rows) assert(r.open<.33); assert(rows[2].dps>rows[0].dps*1.2,"last phase hits harder"); }

// Nothing is hit behind it or out of range.
{ const sim=world(1), {api}=sim, b=boss(sim), far=sim.spawn("minecraft:zombie",{x:.5,y:0,z:14}), back=sim.spawn("minecraft:zombie",{x:.5,y:0,z:-4}), s=ready(sim,b,far);
  far.still=back.still=true; api.run(s,"punch_upper_right"); sim.steps(20); assert.equal(sim.damage.length,0); }

// Knockback goes forward; bosses of the same kind ignore each other.
{ const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:4},{hp:1e6}), mate=boss(sim,{x:3.5,y:0,z:3.5}), s=ready(sim,b,v); mate.still=true;
  api.run(s,"kick"); sim.steps(30); assert(v.location.z>7,"kicked away: "+v.location.z); assert(sim.damage.every(d=>d.target!==mate)); }

// Long fights use every combat pose; properties stay valid and it keeps landing hits.
const poses=new Set([...grabbed,"grab_reach"]);
for (let seed=1;seed<=14;seed++) {
  const sim=world(seed*7919), {api}=sim, b=boss(sim), v=sim.spawn(seed%2?"minecraft:player":"minecraft:zombie",{x:.5,y:0,z:18},{hp:1e6});
  if (seed%3===0) sim.solid=(x,y,z)=>(Math.abs(x)===26 || Math.abs(z)===26) && y<7 || y===0 && x%9===4 && z%7===3;
  const s=ready(sim,b,v), mates=seed%2?[]:[-3,3].map(x=>sim.spawn("minecraft:zombie",{x,y:0,z:16},{hp:1e6})); s.warpReady=s.dodgeReady=0;
  for (let i=0;i<3000;i++) {
    if (i%45===0) sim.hurt(b,0,v);
    if (i%(seed%4===0?25:160)===0) { const a=sim.random()*6.28, r=seed%4===0?2:2+sim.random()*18; v.location={x:Math.max(-24,Math.min(24,b.location.x+Math.cos(a)*r)),y:0,z:Math.max(-24,Math.min(24,b.location.z+Math.sin(a)*r))}; }
    if (i===1500) b.location.y=12;
    if (i===2000) b.location.y=3;
    sim.tick(); poses.add(s.action);
    assert.equal(api.POSES[b.props["infected:pose"]],s.action);
    assert(Number.isFinite(b.location.x+b.location.y+b.location.z+b.rot.y));
  }
  assert(sim.damage.length>25,`seed ${seed}: only ${sim.damage.length} hits`);
}
// Against someone who holds their ground it circles both ways between attacks.
{ const sim=world(11), b=boss(sim), v=sim.spawn("minecraft:player",{x:.5,y:0,z:4.5},{hp:1e6}), s=ready(sim,b,v); v.still=true;
  sim.steps(9000,()=>poses.add(s.action)); assert(poses.has("strafe_left") && poses.has("strafe_right"),"circles both ways"); }
// Boxed in: it jumps.
{ const sim=world(5), b=boss(sim), v=sim.spawn("minecraft:player",{x:.5,y:0,z:14},{hp:1e6}), s=ready(sim,b,v); v.still=true;
  sim.solid=(x,y,z)=>(Math.abs(x)===3 || Math.abs(z)===3) && y<3; sim.until(()=>s.action==="jump",400); poses.add("jump"); sim.until(()=>/^land/.test(s.action),200); }
// Target gone, unloaded chunk, reset, preview command, death.
{ const sim=world(2), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:player",{x:.5,y:0,z:8},{hp:1e6}), s=ready(sim,b,v); v.location.z=30; sim.until(()=>s.action==="run"); v.valid=false; sim.until(()=>s.action==="run_stop",60); poses.add("run_stop"); sim.until(()=>s.action==="disengage",120); poses.add("disengage");
  sim.loaded=()=>false; sim.steps(20); sim.loaded=()=>true; sim.steps(80);
  b.props["infected:reset"]=true; sim.tick(); assert.equal(b.props["infected:reset"],false); assert.equal(s.action,"idle");
  sim.script("infected:enderman_play","kick"); assert.equal(s.action,"kick"); let n=0; sim.steps(200,()=>{ if (s.action==="kick" && s.age===1) n++; }); assert(n>=4,"preview repeats"); assert.equal(api.endermanLabel(b.id),"kick");
  sim.script("infected:enderman_play","off"); assert.equal(s.demo,null);
  sim.die(b); assert.deepEqual(sim.duelDeaths,[b.id]); b.valid=false; b.health.currentValue=0; sim.steps(3); assert.equal(api.states.size,0); }

const {POSES,FIDGETS}=world(1).api, calm=new Set(["spawn","spawn_roar","aggro","idle","walk_start","walk","walk_stop","turn_right",...FIDGETS]);
assert.deepEqual(POSES.filter(p=>!poses.has(p) && !calm.has(p)),[],"every clip is reachable in play");
console.log(`PASS: Mutant Enderman entrance, idle life, turns, every melee and signature blow, chase, jumps and landings, preview, death, teleports, enemy hopping, dodges, crowd control, grabs, thrown mobs and blocks, spells and summons, flinches, staggers, stuns, guard and water, phases and death (${poses.size} combat poses)`);
