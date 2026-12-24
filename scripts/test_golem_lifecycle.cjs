const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
// Lifecycle, phases, layers, long fights, multiple golems and players.
let sim=create(dir), {api}=sim;
const full=api.ticks.spawn;
// Spawn: arena scaling once, emerging cleared, engine room lit.
{ const b=sim.golem(); sim.tick(); const s=api.states.get(b.id); assert.equal(s.action,"spawn"); assert.deepEqual(sim.scaled,[b.id]);
  assert.equal(api.LAYERS.furnace[b.props["infected:furnace"]],"furnace_close"); sim.steps(full+2); assert.equal(b.props["infected:emerging"],false); assert.equal(s.action,"idle");
  const seen=new Set(); sim.steps(4000,()=>seen.add(s.action)); for (const a of ["idle","idle_inspect","idle_scan","idle_vent","walk_start","walk","walk_stop"]) assert(seen.has(a),a);
  assert(b.location.y===0);
  // A rival behind: turn first with even yaw, then roar.
  b.rot={x:0,y:0}; api.start(s,"idle"); const v=sim.spawn("minecraft:player",{x:b.location.x-12,y:0,z:b.location.z+.01},{hp:9000}); v.still=true;
  sim.until(()=>s.action.startsWith("turn_")); assert.equal(s.action,"turn_right"); const yaws=[]; while (s.action==="turn_right") { yaws.push(b.rot.y); sim.tick(); }
  assert(Math.abs(b.rot.y-90)<8); for (let i=2;i<yaws.length;i++) assert(Math.abs(yaws[i]-yaws[i-1]-90/api.ticks.turn_right)<.01); assert.equal(s.action,"aggro"); assert.equal(api.golemLabel(b.id),"aggro"); }

// Phases at 65% and 30% of the *scaled* health, each transition once; damage never skips the shutdown.
for (const scale of [1,.5]) {
  sim=create(dir); api=sim.api; sim.arena.hpMultiplier=scale;
  const b=sim.golem(), v=sim.spawn("minecraft:player",{x:.5,y:0,z:9},{hp:1e6}), s=sim.ready(b,v), order=[]; b.health.currentValue=1800*scale;
  const note=()=>{ if (/^(enrage|critical_transition)/.test(s.action) && order.at(-1)!==s.action) order.push(s.action); };
  sim.steps(200,note); assert.deepEqual(order,[]); assert.equal(s.phase,0);
  b.health.currentValue=1800*scale*.64; sim.steps(500,note); assert.deepEqual(order,["enrage_start","enrage_powerup","enrage_end"]); assert.equal(s.phase,1);
  b.health.currentValue=1800*scale*.29; sim.steps(600,note); assert.deepEqual(order.slice(3),["critical_transition"]); assert.equal(s.phase,2);
  s.action="overload_vent"; b.health.currentValue=5; sim.hurt(b,4,v); assert.equal(b.health.currentValue,1,"weak-point bonus never kills outright");
}
// Shutdown: six clips over 5.35 s, layers silent, duel credited once, then held until removal.
{ const b=sim.entities.find(e=>e.typeId.endsWith("golem")), s=api.states.get(b.id); b.props["infected:dying"]=true; sim.tick(); const seq=[[s.action,0]];
  for (let i=1;i<=130;i++) { sim.tick(); if (s.action!==seq.at(-1)[0]) seq.push([s.action,i]); for (const l of Object.keys(api.LAYERS)) assert.equal(b.props["infected:"+l],0,l); }
  assert.deepEqual(seq.map(x=>x[0]),api.DEATH); assert.equal(seq.at(-1)[1],107); assert.deepEqual(sim.duelDeaths,[b.id]); const n=api.POSES.indexOf("death_hold"); assert.equal(b.props["infected:pose"],n);
  b.valid=false; sim.steps(80); assert.equal(api.states.size,0); assert.equal(api.shots.size,0); assert.equal(api.waves.size,0); }
// World reload in the middle of a shutdown holds the wreck.
{ sim=create(dir); api=sim.api; const b=sim.golem(); b.props["infected:dying"]=true; sim.tick(); assert.equal(api.states.get(b.id).action,"death_hold"); sim.steps(20); }
// Reset for a rematch.
{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn("minecraft:player",{x:.5,y:0,z:9},{hp:1e6}), s=sim.ready(b,v,2); assert.equal(s.phase,2); Object.assign(b.props,{"infected:enraged":false,"infected:critical":false,"infected:reset":true}); sim.tick(); assert.equal(s.phase,0); assert.equal(b.props["infected:reset"],false); }

// Interrupted clips do not leave the palm open or the furnace shut.
for (const [pose,at] of [["idle_inspect",20],["idle_vent",4]]) {
  sim=create(dir); api=sim.api; const b=sim.golem(), s=sim.ready(b,null), show=l=>api.LAYERS[l][b.props["infected:"+l]]; s.engaged=false; api.start(s,pose); sim.steps(at);
  assert.equal(pose==="idle_vent"?show("furnace"):show("hand"),pose==="idle_vent"?"furnace_close":"hand_open");
  sim.spawn("minecraft:player",{x:.5,y:0,z:14},{hp:1e6}); sim.until(()=>s.action==="aggro",12); sim.steps(12); assert.equal(show("hand"),"none"); assert.equal(show("furnace"),"none"); }
{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn("minecraft:player",{x:.5,y:0,z:9},{hp:1e6}), s=sim.ready(b,v); api.stun(s,3); sim.until(()=>s.action==="stun_loop"); assert.equal(api.LAYERS.furnace[b.props["infected:furnace"]],"furnace_close");
  v.valid=false; sim.steps(14); assert.equal(s.action,"disengage"); assert.equal(api.LAYERS.furnace[b.props["infected:furnace"]],"none"); }

// Hurt overlays are directional and leave the action alone; heavy bursts stagger, with a rest between.
{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn("minecraft:player",{x:.5,y:0,z:4},{hp:1e6}), s=sim.ready(b,v); v.still=true; b.rot={x:0,y:0}; api.start(s,"combat_idle",400);
  const got=new Set(); sim.random=(()=>{ let i=0; return ()=>[.1,.9][i++%2]; })();
  for (const [x,z] of [[0,5],[0,-5],[5,0],[-5,0]]) for (let k=0;k<4;k++) { b.rot={x:0,y:0}; s.layers.hurt={clip:"none",until:Infinity,then:"none"}; s.poise=0; sim.hurt(b,6,{isValid:()=>true,location:{x:b.location.x+x,y:0,z:b.location.z+z}}); got.add(s.layers.hurt.clip); }
  s.layers.hurt={clip:"none",until:Infinity,then:"none"}; sim.hurt(b,2,v); got.add(s.layers.hurt.clip);
  assert.deepEqual([...got].sort(),api.LAYERS.hurt.slice(1).sort()); assert.equal(s.action,"combat_idle");
  // Golem faces +z: west (-x) is its right, where the cannon is.
  const {flinch,stagger}=api.POISE;
  s.poise=0; sim.hurt(b,stagger+1,v); assert.equal(s.action,"stagger_heavy"); api.start(s,"combat_idle",50); sim.hurt(b,stagger+1,v); assert.equal(s.action,"combat_idle","no stagger lock");
  s.steady=0; s.poise=0; sim.hurt(b,flinch-1,v,"blockExplosion"); assert.equal(s.action,"combat_idle","one blast does not rock it");
  s.poise=0; sim.hurt(b,flinch+1,v,"blockExplosion"); assert.equal(s.action,"knockback");
  s.steady=0; s.poise=0; api.start(s,"combat_idle",50); sim.hurt(b,flinch+1,v); assert.equal(s.action,"stagger_light");
  for (const swing of ["punch_heavy","saw_slash_vertical"]) { s.steady=0; s.poise=0; api.start(s,swing); s.age=3; sim.hurt(b,stagger+1,v); assert.equal(s.action,swing,"a swing that has started always lands"); }
  s.steady=0; s.poise=0; api.start(s,"cannon_charge_start"); sim.hurt(b,flinch+1,v); assert.equal(s.action,"attack_interrupt","long charges can still be broken"); }

// Long fights: every body pose and overlay is used, properties stay in range, overlays never collide with the body.
const poses=new Set(), overlays=new Set();
// A target dodges at the last moment. Exercise the miss even when random fights land every grab.
{
  sim=create(dir); api=sim.api;
  const b=sim.golem(), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:3}), s=sim.ready(b,v);
  api.MOVES.grab(s); sim.steps(api.ticks.grab_reach-1);
  v.location.z=15; sim.tick(); assert.equal(s.action,"grab_miss"); poses.add(s.action);
}
// Rampage into a wall, which random fights do not always produce.
{
  sim=create(dir); api=sim.api;
  const b=sim.golem(), v=sim.spawn("minecraft:warden",{x:.5,y:0,z:30},{hp:9000}), s=sim.ready(b,v); v.still=true;
  sim.solid=(x,y,z)=>z>=14 && y<6; api.MOVES.rampage(s); sim.until(()=>s.action==="rampage_wall_crash",120); poses.add(s.action);
}
for (let seed=1;seed<=26;seed++) {
  sim=create(dir,{seed:seed*7919}); api=sim.api;
  const bosses=[sim.golem(),...(seed%5===0?[sim.golem({x:14.5,y:0,z:6.5})]:[])];
  // Include two-mob crowds so Magnetic Execution competes with regular moves.
  const foes=[0,1].map(i=>sim.spawn(i || seed>24?"minecraft:zombie":"minecraft:player",{x:6*i+.5,y:0,z:9+i*4},{hp:i && seed%2?100:1e6})); foes.forEach(f=>f.immortal=true);
  if (seed%3===0) sim.solid=(x,y,z)=>(Math.abs(x)===24 || Math.abs(z)===24) && y<7 || y===0 && x%9===4 && z%7===3;
  let last=new Map();
  for (let i=0;i<4200;i++) {
    foes.forEach(f=>f.health.currentValue=f.health.effectiveMax);
    if (i===900) bosses.forEach(b=>b.health.currentValue=750);
    if (i===2000) bosses.forEach(b=>b.health.currentValue=300);
    foes.forEach((f,k)=>{ if (i%140===k*60) { const b=bosses[0].location, a=sim.random()*6.28, r=2+sim.random()*(seed%2?4:14); const p={x:b.x+Math.cos(a)*r,y:0,z:b.z+Math.sin(a)*r}; if (Math.abs(p.x)<22 && Math.abs(p.z)<22) f.location=p; } });
    if (i%23===0) sim.hurt(bosses[0],seed%4===0?30:4,foes[0],i%46?"entityAttack":"entityExplosion"), bosses[0].health.currentValue=Math.max(bosses[0].health.currentValue,i<900?900:i<2000?600:225);
    // A heavy counter during the shorter charge still forces a full backfire.
    if (seed%4===0 && api.states.get(bosses[0].id)?.action==="overload_charge")
      sim.hurt(bosses[0],api.OVERLOAD.breakAt,foes[0]);
    if (seed===2 && i%600===599) bosses[0].location.y=9;
    if (seed===6 && i>2400 && i<2700) foes.forEach(f=>f.location={x:0,y:0,z:200}); // a lull: the guns stand down and wake up again
    if (seed===6 && i===2700) foes.forEach((f,k)=>f.location={...bosses[0].location,z:bosses[0].location.z+8+k});
    if (seed===4 && i===3000) bosses[0].location.y=3;
    sim.tick();
    for (const b of bosses) {
      const s=api.states.get(b.id), pose=api.POSES[b.props["infected:pose"]]; poses.add(pose); assert.equal(pose,s.action);
      const quiet=new Set(api.CONFLICTS[pose]);
      for (const [l,list] of Object.entries(api.LAYERS)) { const c=list[b.props["infected:"+l]]; assert(c!==undefined); overlays.add(c); assert(!quiet.has(c),`${c} fights ${pose}`); for (const x of api.CONFLICTS[c] ?? []) quiet.add(x); }
      assert(Number.isFinite(b.location.x+b.location.y+b.location.z)); assert(s.queue.length<14);
    }
  }
  assert(sim.damage.every(d=>!d.target.typeId.startsWith("infected:mutant_iron")),"golems do not hurt each other"); assert(sim.damage.length>40);
  assert(api.shots.size<60 && sim.entities.filter(e=>e.valid && /_(shell|round)$/.test(e.typeId)).length===api.shots.size,"no orphaned projectiles");
}
// The target leaves mid-fight.
{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn("minecraft:player",{x:.5,y:0,z:9},{hp:1e6}), s=sim.ready(b,v); api.start(s,"combat_idle",40); sim.steps(5); v.valid=false; sim.tick(); assert.equal(s.action,"disengage"); poses.add(s.action); sim.steps(60); assert(["idle","walk_start"].includes(s.action) || s.action.startsWith("idle")); }
// Winded in its critical phase (fight_flow), the whole frame seizes up instead of venting.
{ const sim2=create(dir), api2=sim2.api, b=sim2.golem(), v=sim2.spawn("infected:mutant_zombie",{x:.5,y:0,z:6},{hp:640}), s=sim2.ready(b,v,2);
  api2.flow.moves.set(v.typeId,{target:()=>b}); // stamina counts in a duel between two of ours
  for (let i=0;i<12;i++) api2.flow.swing(b,v,1);
  sim2.until(()=>s.action==="critical_malfunction",120); poses.add(s.action);
  for (let i=0;i<10;i++) { sim2.tick(); for (const [l,list] of Object.entries(api2.LAYERS)) overlays.add(list[b.props["infected:"+l]]); } } // the barrel misfires
// Unloaded chunks pause it without errors, and it recovers.
{ sim.loaded=()=>false; sim.steps(30); sim.loaded=()=>true; sim.steps(30); assert.equal(api.golems().length,1); }
const covered=new Set([...poses,"aggro","turn_right",...api.DEATH,"spawn","idle","idle_inspect","idle_scan","idle_vent","walk_start","walk","walk_stop"]);
assert.deepEqual(api.POSES.filter(p=>!covered.has(p)),[],"every body clip is reachable in play");
assert.deepEqual(Object.values(api.LAYERS).flat().filter(c=>!overlays.has(c) && c!=="hand_open" && c!=="hand_close"),[],"every overlay is reachable in play");
console.log(`PASS: Golem spawn, phases, shutdown, reactions, ${poses.size} poses across long fights, layer exclusivity, multi-golem and unload recovery`);
