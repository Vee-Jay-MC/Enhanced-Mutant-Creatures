const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Infected Mutants BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
const names="states,start,run,decide,ticks,POSES,LOOPS,CONTACTS,BLOWS,MELEE,REACH,COMBOS,SIGNATURES,BLINKS,WARP,WARPS,landing,FIDGETS,statsOf,endermen,endermanLabel";
const world=seed=>create(dir,{seed,files:["enderman_clips.js","enderman.js"],names});
const boss=(sim,at={x:.5,y:0,z:.5})=>{
    const b=sim.spawn("infected:mutant_enderman",at,{hp:1000,tall:5.2,radius:.95,families:["mutant_enderman","mob"]});
    Object.assign(b.props,{"infected:emerging":true,"infected:reset":false});
    return b;
};
// Skip the entrance and start fighting.
const ready=(sim,b,target)=>{ b.props["infected:emerging"]=false; sim.tick(); const s=sim.api.states.get(b.id); Object.assign(s,{target,engaged:!!target,warpReady:Infinity,dodgeReady:Infinity}); return s; }; // teleports are switched on where they are tested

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
  if (clip==="quad_barrage_loop") { sim.steps(12); assert.equal(sum(hits.map(h=>h.amount))+sum(sim.damage.slice(hits.length).map(h=>h.amount)),sum(powers(api,clip))); assert(sim.damage.every((h,i,l)=>!i || h.tick-l[i-1].tick>=10),"jabs respect the hurt cooldown"); continue; }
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
{ const sim=world(9), {api}=sim, b=boss(sim), ring=[0,1,2,3].map(i=>Object.assign(sim.spawn("minecraft:zombie",{x:.5+3.4*Math.cos(i*1.57),y:0,z:.5+3.4*Math.sin(i*1.57)},{hp:1e6,families:["monster","mob"]}),{still:true})), s=ready(sim,b,ring[0]), n={}; let last;
  sim.steps(6000,()=>{ if (s.combo!==last) { last=s.combo; const k=/^(spinning|four|ground|cross|crusher)/.test(last?.[0])?"sweep":"other"; n[k]=(n[k]??0)+1; } }); assert(n.sweep>n.other*.6,JSON.stringify(n)); }

// Nothing is hit behind it or out of range.
{ const sim=world(1), {api}=sim, b=boss(sim), far=sim.spawn("minecraft:zombie",{x:.5,y:0,z:14}), back=sim.spawn("minecraft:zombie",{x:.5,y:0,z:-4}), s=ready(sim,b,far);
  far.still=back.still=true; api.run(s,"punch_upper_right"); sim.steps(20); assert.equal(sim.damage.length,0); }

// Knockback goes forward; bosses of the same kind ignore each other.
{ const sim=world(1), {api}=sim, b=boss(sim), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:4},{hp:1e6}), mate=boss(sim,{x:3.5,y:0,z:3.5}), s=ready(sim,b,v); mate.still=true;
  api.run(s,"kick"); sim.steps(30); assert(v.location.z>7,"kicked away: "+v.location.z); assert(sim.damage.every(d=>d.target!==mate)); }

// Long fights use every combat pose; properties stay valid and it keeps landing hits.
const poses=new Set();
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
console.log(`PASS: Mutant Enderman entrance, idle life, turns, every melee and signature blow, chase, jumps and landings, preview, death, teleports, enemy hopping, dodges and crowd control (${poses.size} combat poses)`);
