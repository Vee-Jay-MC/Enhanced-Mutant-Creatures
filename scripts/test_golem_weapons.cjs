const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
// Attack timing, reach, muzzle offsets, turret and projectiles.
let sim=create(dir), {api}=sim;
const near=(a,b,eps,msg)=>assert(Math.abs(a-b)<=eps,`${msg}: ${a} vs ${b}`);
for (const clip of [...Object.keys(api.MELEE),"saw_slash_horizontal","saw_slash_reverse","saw_slash_vertical","saw_thrust"]) {
    sim=create(dir); api=sim.api;
    const b=sim.golem(), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:clip.startsWith("stomp")?2.6:3.6},{hp:500}), s=sim.ready(b,v);
    s.gun.mode="reload"; s.gun.age=-999; v.still=true; sim.damage.length=0;
    api.run(s,clip,"melee_recover");
    let t=0, frozen=0; const hits=[];
    while (s.action===clip) { if (api.combat.stopped(b)>1) frozen++; sim.tick(); t++; for (const h of sim.damage.splice(0)) if (h.target===v) hits.push(t); }
    assert.equal(hits[0],api.CUES[clip][0],clip+" lands on its authored contact tick");
    if (clip!=="ground_slam") assert.equal(hits.length,1,clip+" hits once");
    assert.equal(t-frozen,api.ticks[clip],clip+" plays in full"); // plus the hit-stop, when the clip freezes with it
    if (hits.length) assert(frozen>0,clip+" freezes on impact");
}
// Out of reach and behind are both safe.
sim=create(dir); api=sim.api;
{ const b=sim.golem(), far=sim.spawn("minecraft:zombie",{x:.5,y:0,z:9},{hp:500}), back=sim.spawn("minecraft:zombie",{x:.5,y:0,z:-3},{hp:500}), s=sim.ready(b,far);
  s.gun.mode="reload"; s.gun.age=-999; far.still=back.still=true; api.run(s,"backhand","melee_recover"); sim.steps(12); assert.equal(sim.damage.length,0); }

// Cannon: shells leave on their cue ticks, from the muzzle, and hit what they aim at.
sim=create(dir); api=sim.api;
{ const b=sim.golem(), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:18},{hp:900}), s=sim.ready(b,v);
  v.still=true; s.gun.mode="reload"; s.gun.age=-999;
  api.run(s,"cannon_charge_start",["cannon_charge_loop",20],"cannon_charged_fire","cannon_overheat");
  sim.until(()=>s.action==="cannon_charged_fire"); sim.until(()=>api.shots.size); assert.equal(s.age,api.CUES.cannon_charged_fire[0]);
  const shot=[...api.shots.values()][0], m=api.bodyPoint(b,api.POINTS.muzzle.cannon_charged_fire[0]);
  assert(Math.hypot(shot.p.x-m.x-shot.v.x,shot.p.z-m.z-shot.v.z)<.8,"shell starts at the barrel");
  sim.until(()=>shot.restUntil!=null);
  assert(sim.damage.some(h=>h.target===v && h.amount>30 && h.options.cause==="entityExplosion"));
  const pos={...shot.body.location}, hits=sim.damage.length;
  near(pos.y,4.5/16,.06,"shell rests on its side");
  assert(shot.body.props["infected:pitch"]===0);
  sim.steps(39); assert(shot.body.valid); assert.deepEqual(shot.body.location,pos);
  assert.equal(sim.damage.length,hits,"spent shell cannot re-explode");
  sim.tick(); assert(!shot.body.valid);
  assert(sim.entities.filter(e=>/_shell/.test(e.typeId)).every(e=>!e.valid),"shell removed"); }
// Down on one knee: raise, aim, burst (3 shells), stand. The barrel follows the target up and down, and rests level after.
for (const [y,z] of [[0,18],[9,14],[-3,12]]) {
  sim=create(dir); api=sim.api;
  const b=sim.golem(), v=sim.spawn("minecraft:warden",{x:.5,y,z},{hp:9000}), s=sim.ready(b,v), fired=[], seen=[]; let count=0;
  v.still=true; s.gun.mode="reload"; s.gun.age=-999; sim.random=()=>0; api.MOVES.cannon(s,18);
  for (let i=0;i<120 && s.action!=="cannon_lower";i++) { const clip=s.action, age=s.age; if (seen.at(-1)!==clip) seen.push(clip);
      if (clip==="cannon_burst" && age===0) {
          const m=api.bodyPoint(b,api.muzzleAt(s,api.POINTS.muzzle.cannon_burst[0])), back=api.bodyPoint(b,api.muzzleAt(s,api.POINTS.muzzle.cannon_burst[0].map((n,i)=>i===2?n-16:n)));
          const c={x:v.location.x,y:v.location.y+v.tall*.54,z:v.location.z}, u=[m.x-back.x,m.y-back.y,m.z-back.z], w=[c.x-m.x,c.y-m.y,c.z-m.z];
          const dot=u.reduce((n,x,i)=>n+x*w[i],0)/Math.hypot(...u)/Math.hypot(...w); assert(dot>.995,`barrel points at a target at height ${y}: ${dot}`); }
       
      sim.tick(); const total=sim.entities.filter(e=>/_shell/.test(e.typeId)).length;
      if (total>count) { fired.push([clip,age+1]); count=total; } }
  assert.equal(s.action,"cannon_lower");
  assert.deepEqual(fired,api.CUES.cannon_burst.map(t=>["cannon_burst",t]));
  assert.deepEqual(seen,["cannon_raise","cannon_aim","cannon_burst"]); assert(b.location.z<.5,"recoil skids it back");
  api.start(s,"combat_idle",60); sim.steps(12); assert.equal(b.props["infected:aim_pitch"],0); }

// Turret: the solved angles, pushed back through the shoulder frame, point at the target.
sim=create(dir); api=sim.api;
{ const b=sim.golem(), s=sim.ready(b,null);
  for (const turn of [0,70,-130]) for (const at of [{x:12,y:1,z:14},{x:-9,y:9,z:6},{x:3,y:0,z:-15}]) {
    b.rot={x:0,y:turn}; const a=api.aimAngles(s,at); Object.assign(s.gun,a);
    const pivot=api.bodyPoint(b,api.POINTS.turret.combat_idle.p), m=api.gunMuzzle(s);
    const u=[at.x-pivot.x,at.y-pivot.y,at.z-pivot.z], w=[m.x-pivot.x,m.y-pivot.y,m.z-pivot.z], dot=u.reduce((n,x,i)=>n+x*w[i],0)/Math.hypot(...u)/Math.hypot(...w);
    near(dot,Math.cos(Math.atan(2.5/18.6)),.004,"turret aim"); // the barrel sits 2.5 units above its pivot
  } }
// Autonomous: engages a flanker the body is not fighting, reloads, parks when it is quiet.
sim=create(dir); api=sim.api;
{ const b=sim.golem(), main=sim.spawn("minecraft:zombie",{x:.5,y:0,z:20},{hp:9000}), side=sim.spawn("minecraft:zombie",{x:8.5,y:0,z:.5},{hp:9000}), s=sim.ready(b,main), modes=new Set();
  main.still=side.still=true;
  sim.steps(500,()=>{ s.target=main; api.start(s,"combat_idle",99); modes.add(s.gun.mode);
      for (const [k,lim] of [["yaw",180],["pitch",90]]) assert(Math.abs(b.props["infected:turret_"+k] ?? 0)<=lim); });
  assert.equal(s.gun.target,side); assert(sim.damage.some(h=>h.target===side)); assert(sim.damage.every(h=>h.target!==main));
  for (const m of ["activate","lock","live","reload"]) assert(modes.has(m),m);
  // Pooled: rounds inside one hurt window merge instead of being swallowed.
  const times=sim.damage.map(h=>h.tick); assert(times.every((t,i)=>!i || t-times[i-1]>=10)); assert(sim.damage.some(h=>h.amount>=8));
  main.valid=side.valid=false; sim.steps(140); assert(["none","scan"].includes(s.gun.mode)); }
// Barrage: alternating weapons on the authored ticks, one recoil source.
sim=create(dir); api=sim.api;
{ const b=sim.golem(), v=sim.spawn("minecraft:zombie",{x:.5,y:0,z:20},{hp:9000}), s=sim.ready(b,v,0), log=[];
  v.still=true; api.MOVES.barrage(s); sim.until(()=>s.action==="barrage_fire_loop");
  let shells=0,rounds=0; const n=r=>sim.entities.filter(e=>r.test(e.typeId)).length; shells=n(/_shell/); rounds=n(/_round/);
  while (s.action==="barrage_fire_loop") { const t=s.age+1; sim.tick(); if (n(/_shell/)>shells) { shells++; log.push("C"+t); } if (n(/_round/)>rounds) { rounds++; log.push("T"+t); }
      if (s.action==="barrage_fire_loop") for (const l of ["shot","barrel"]) assert.equal(b.props["infected:"+l],0,l+" must not double the clip's recoil"); }
  assert.deepEqual(log.slice(0,6),["C2","T10","T14","C18","T26","T30"]); assert.equal(log.length,6*api.BARRAGE.loops[0]);
  assert(sim.particles.some(p=>p.name==="infected:golem_mark"),"mortar landing marks"); }
// Jet retreat: leaps well clear of a rival at its feet, lights the red sight, fires the charged shell.
const flat=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const retreat=(prepare,at={x:.5,y:0,z:4.5})=>{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn("minecraft:warden",at,{hp:9000}), s=sim.ready(b,v); v.still=true; s.gun.mode="reload"; s.gun.age=-1e6; api.start(s,"combat_idle",1); s.cool.standoff=0; prepare?.(b,v,s); return {b,v,s}; };
const offered=(s,v,b)=>api.options(s,flat(b.location,v.location)).some(([m])=>m==="retreat_jet");
for (const phase of [0,2]) {
  const {b,v,s}=retreat((_b,_v,s)=>{ s.phase=phase; _b.props["infected:enraged"]=_b.props["infected:critical"]=phase>0; }), seen=new Set(); assert(offered(s,v,b)); let top=0;
  api.MOVES.retreat_jet(s); assert(!offered(s,v,b),"on cooldown");
  sim.until(()=>{ seen.add(s.action); top=Math.max(top,b.location.y); return s.action==="land_light"; },60);
  assert(["crusher_crouch","crusher_launch","fall"].every(a=>seen.has(a)) && !seen.has("crusher_descend")); assert(top>2.5 && top<6,"arc "+top);
  assert(flat(b.location,v.location)>14 && b.location.y===0,"real distance"); assert.equal(s.leap,null);
  assert(!sim.particles.some(p=>p.name==="infected:golem_laser"));
  sim.until(()=>s.action==="cannon_charge_loop",40); sim.steps(4); assert(sim.particles.some(p=>p.name==="infected:golem_laser"),"red sight");
  sim.until(()=>s.action==="cannon_charged_fire",40); sim.until(()=>[...api.shots.values()].some(x=>x.blast?.big),15);
  sim.until(()=>/^cannon_(aim|fire|burst)$/.test(s.action),40); // follows up instead of overheating
  const far=flat(b.location,v.location); s.standoff=sim.system.currentTick+50;
  assert(api.options(s,far).every(([m])=>/^(cannon|charged|barrage|ray|strafe|retreat)$/.test(m)),"holds its ground");
  s.standoff=0; assert(api.options(s,far).some(([m])=>m==="chase"),"then closes in"); }
// Never into a pit, a wall, a low roof or unloaded ground.
for (const [why,prepare] of Object.entries({ pit:()=>{ sim.pit=(x,z)=>Math.hypot(x,z)>8; }, box:()=>{ sim.solid=(x,y,z)=>Math.max(Math.abs(x),Math.abs(z))===9 && y<9; },
  roof:()=>{ sim.solid=(x,y)=>y===6; }, unloaded:()=>{ sim.loaded=p=>Math.hypot(p.x,p.z)<8; } })) {
  const {b,v,s}=retreat(prepare); assert(!offered(s,v,b),why); }
{ const {b,s}=retreat(()=>{ sim.pit=(x,z)=>z<-5 && Math.abs(x)<5; }); api.MOVES.retreat_jet(s); sim.until(()=>s.action==="land_light",60); assert(b.location.y===0 && Math.abs(b.location.x)>5,"goes around a pit"); }
{ const {s}=retreat(()=>{ sim.spawn("minecraft:zombie",{x:.5,y:0,z:-16},{hp:500}).still=true; }), to=api.retreatSpot(s); assert(flat(to,{x:.5,z:-16})>=api.STANDOFF.room,"not into a second rival"); }
// The lane closes during the crouch: it stays put. A rival that dies in flight does not strand it.
{ const {b,s}=retreat(); api.MOVES.retreat_jet(s); sim.steps(4); sim.solid=(x,y)=>y===6; sim.until(()=>!s.action.startsWith("crusher"),20); assert(b.location.y===0 && flat(b.location,{x:.5,z:.5})<2); }
{ const {b,v,s}=retreat(); api.MOVES.retreat_jet(s); sim.until(()=>s.action==="fall",30); v.valid=false; sim.steps(60); assert(b.location.y===0 && s.leap===null && !/fall|crusher|cannon/.test(s.action),s.action); }
// Already far off it simply plants and aims. A lit sight always fires, then it stops shooting and goes for whoever walked up.
{ const {b,v,s}=retreat(null,{x:.5,y:0,z:18}); assert(api.options(s,17.5).some(([m])=>m==="snipe")); api.MOVES.snipe(s); sim.until(()=>s.action==="cannon_charge_loop",40);
  v.location={x:b.location.x,y:0,z:b.location.z+3.5}; sim.until(()=>s.action==="cannon_charged_fire",30); sim.until(()=>/^(magnetic|punch|back|upper|cannon_bash|shoulder|stomp|ground|saw|grab|overload|crusher|rampage|run)/.test(s.action),60); }
// Somebody walking in who never reaches it during the charge still draws the kneeling follow-up.
{ const {b,v,s}=retreat(); api.MOVES.retreat_jet(s); sim.until(()=>s.action==="cannon_charge_start",80); v.still=true; const from=v.location.z, gap=from-b.location.z;
  let i=0; sim.until(()=>{ v.location.z=from-Math.sign(gap)*Math.min(Math.abs(gap)-9,i++*.6); return s.action==="cannon_charged_fire"; },60);
  assert(flat(b.location,v.location)<api.STANDOFF.least,"walked in"); sim.until(()=>/^cannon_(fire|burst)$/.test(s.action),40); }
// An ordinary Crusher afterwards still lands on its target.
{ const {b,v,s}=retreat(); api.MOVES.retreat_jet(s); sim.until(()=>s.action==="land_light",60); s.queue=[]; v.clearVelocity(); v.location={...b.location,z:b.location.z+12}; api.MOVES.crusher(s); sim.until(()=>s.action==="crusher_recover",200); assert(flat(b.location,v.location)<3.5); }
console.log("PASS: Golem jet retreat, red sight standoff, contact ticks, reach, kneeling cannon aim and recoil, turret aim and autonomy, barrage alternation, projectile cleanup");
