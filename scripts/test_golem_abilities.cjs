const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
// Signature abilities, interruptions and grab safety.
let sim, api;
const setup=(z=4,opts={},phase=0)=>{ sim=create(dir); api=sim.api; const b=sim.golem(), v=sim.spawn(opts.type ?? "minecraft:player",{x:.5,y:0,z},{hp:500,...opts}); const s=sim.ready(b,v,phase); s.gun.mode="reload"; s.gun.age=-1e6; return {b,v,s}; };
const trace=(s,stop,max=600)=>{ const seen=[]; for (let i=0;i<max && !stop(); i++) { if (seen.at(-1)!==s.action) seen.push(s.action); sim.tick(); } return seen; };

// Magnetic field reserves only visible mobs, even against a second golem.
for (const interrupt of [false,true]) {
  const {s,b,v}=setup(6,{type:"minecraft:warden"});
  const other=sim.spawn("minecraft:zombie",{x:4,y:0,z:5},{hp:500});
  const watcher=sim.spawn("minecraft:player",{x:2,y:0,z:3});
  assert(api.options(s,6).some(([m])=>m==="magnet"));
  api.MOVES.magnet(s); sim.steps(13);
  assert.equal(api.held.size,2); assert(!api.held.has(watcher.id));
  assert([v,other].every(e=>e.location.y>1));
  assert(!api.options({...s,cool:{}},6).some(([m])=>m==="magnet"));
  if (interrupt) api.stun(s);
  else {
    sim.steps(14+6); // with the hit-stop of the first crush
    for (const e of [v,other]) {
      assert.equal(sim.damage.filter(h=>h.target===e).length,2);
      assert(api.launches.has(e.id));
    }
    assert(!api.options(s,6).some(([m])=>m==="magnet"));
  }
  assert.equal(api.held.size,0);
}
// A lone rival is lifted, crushed and blasted straight ahead. Never a lone player, nor a bystander beside one.
for (const type of ["infected:mutant_zombie","minecraft:warden"]) {
  const {s,b,v}=setup(6,{type}); assert(api.options(s,6).some(([m])=>m==="magnet"));
  api.MOVES.magnet(s); sim.steps(13); assert.equal(api.held.size,1); assert(v.location.y>1);
  sim.steps(14+6); assert.equal(sim.damage.filter(h=>h.target===v).length,2); assert.equal(api.held.size,0); // with the crush's hit-stop
  const z=v.location.z; sim.steps(25); assert(v.location.z-z>7 && Math.abs(v.location.x-b.location.x)<2,"blasted forward "+(v.location.z-z)); }
{ const {s}=setup(6); assert(!api.options(s,6).some(([m])=>m==="magnet"));
  sim.spawn("minecraft:cow",{x:3,y:0,z:5}); assert(!api.options(s,6).some(([m])=>m==="magnet")); }
// Beam sweeps both flanks and stops at solid cover. No damage during windup.
for (const blocked of [false,true]) {
  const {s,v}=setup(16,{type:"minecraft:warden",still:true});
  const sides=[-7,7].map(x=>sim.spawn("minecraft:zombie",{x,y:0,z:15},{hp:500,still:true}));
  assert(api.options(s,16).some(([m])=>m==="ray"));
  assert(!api.options(s,5).some(([m])=>m==="ray"));
  api.MOVES.ray(s);
  if (blocked) sim.solid=(x,y,z)=>z===7;
  sim.steps(9); assert.equal(sim.damage.length,0);
  sim.steps(31);
  for (const e of [v,...sides]) assert.equal(sim.damage.some(h=>h.target===e),!blocked);
  const beam=sim.particles.filter(p=>p.name==="infected:golem_ray");
  assert(beam.length>100 && beam.every(p=>Number.isFinite(p.at.x+p.at.y+p.at.z) && (!blocked || p.at.z<7.1)));
  assert(!api.options(s,16).some(([m])=>m==="ray"));
}

// A recent hit powers a short pursuit, never a dash across a drop.
for (const pit of [true,false]) {
  const {b,v,s}=setup(17,{still:true});
  if (pit) sim.pit=(x,z)=>z>=5;
  s.lastContact=sim.system.currentTick; api.MOVES.chase(s);
  sim.steps(8);
  assert(s.cool.boost>sim.system.currentTick);
  assert(pit ? b.location.z<5 && b.location.y===0 : b.location.z>5);
}

// The uppercut launches a moving rival and the golem follows it down.
{ const {b,v,s}=setup(3.5,{type:"minecraft:warden"}); s.move="juggle";
  api.MOVES.juggle(s); let peak=0;
  const seq=trace(s,()=>{ peak=Math.max(peak,v.location.y); return s.action==="crusher_recover"; },85);
  assert.deepEqual(seq,["punch_left","uppercut","crusher_launch","crusher_airborne","crusher_descend","crusher_impact"]);
  assert(peak>4 && b.location.z>9 && sim.damage.filter(h=>h.target===v).length>=3); }
{ const {v,s}=setup(3.5); api.MOVES.juggle(s); sim.until(()=>s.action==="uppercut"); v.valid=false;
  sim.steps(api.ticks.uppercut); assert.equal(s.action,"melee_recover"); }
// Both sides of the saw connect. The last pass throws the crowd apart.
for (const phase of [0,2]) {
  const {b,v,s}=setup(4,{type:"minecraft:warden"},phase);
  const other=sim.spawn("minecraft:zombie",{x:-2,y:0,z:4},{hp:500}); v.location.x=3;
  api.MOVES.cyclone(s); sim.until(()=>s.action==="saw_recover",45);
  assert(b.location.z>4 && [v,other].every(e=>sim.damage.some(h=>h.target===e)));
  const arc=sim.particles.filter(p=>p.name==="infected:golem_arc_"+(phase?"blue":"hot"));
  assert(arc.length>=45 && arc.every(p=>Number.isFinite(p.at.x+p.at.y+p.at.z)));
  assert(api.launches.has(v.id) && api.launches.has(other.id)); }
{ const {b,s}=setup(6); sim.pit=(x,z)=>z>=4; api.MOVES.cyclone(s);
  sim.until(()=>s.action==="saw_recover",45); assert(b.location.z<4 && b.location.y===0); }
// A fault hits once beyond the ring, and stops at a wall or missing floor.
for (const barrier of ["open","wall","pit"]) {
  const {v,s}=setup(10.5,{type:"minecraft:warden",still:true});
  if (barrier==="wall") sim.solid=(x,y,z)=>z===6;
  if (barrier==="pit") sim.pit=(x,z)=>z===6;
  api.run(s,"ground_slam","melee_recover"); sim.steps(api.ticks.ground_slam);
  assert.equal(sim.damage.filter(h=>h.target===v).length,barrier==="open"?1:0,barrier);
  assert.equal(s.fault,null); }

// Rampage into a wall: crash, weak window, recovery.
{ const {b,v,s}=setup(30); v.location.x=.5; sim.solid=(x,y,z)=>z>=14 && y<6; const from=b.location.z;
  api.MOVES.rampage(s); const seq=trace(s,()=>s.action==="rampage_recover");
  assert.deepEqual(seq,["rampage_windup","rampage_start","rampage_loop","rampage_wall_crash"]); assert(b.location.z>from+6 && b.location.z<13);
  s.action="rampage_wall_crash"; const hp=b.health.currentValue; sim.hurt(b,10,v); assert.equal(b.health.currentValue,hp-10*api.WEAK.rampage_wall_crash); }
// Rampage hits once, throws the rival and stops; it digs in at a pit instead of falling.
for (const dodge of [false,true]) {
  const {v,s}=setup(12,{type:"minecraft:warden"});
  api.MOVES.rampage(s); sim.until(()=>s.action==="rampage_kick");
  sim.steps(6); assert.equal(sim.damage.length,0,"no collision damage");
  if (dodge) v.location.x+=6;
  sim.tick();
  assert.equal(sim.damage.length,dodge?0:1);
  assert.equal(api.launches.has(v.id),!dodge);
  sim.until(()=>s.action!=="rampage_kick",16); assert.equal(s.action,"rampage_recover"); // the kick may freeze on impact
  if (!dodge) assert(v.location.z>17 && v.location.y>2);
}
{ const {b,s}=setup(25); sim.pit=(x,z)=>z>=8; api.MOVES.rampage(s); trace(s,()=>s.action==="rampage_recover"); sim.steps(20); assert(b.location.z<8 && b.location.y===0); }

// Crusher: airborne, lands near the target, descend finishes on contact, ring is jumpable.
{ const {b,v,s}=setup(13); v.still=true; const hop=sim.spawn("minecraft:zombie",{x:4.5,y:.9,z:13},{hp:500}); hop.still=true; hop.isOnGround=false;
  let top=0, descend=0; api.MOVES.crusher(s);
  const seq=trace(s,()=>{ top=Math.max(top,b.location.y); if (s.action==="crusher_descend") descend=s.age; return s.action==="crusher_recover"; });
  assert.deepEqual(seq,["crusher_crouch","crusher_launch","crusher_airborne","crusher_descend","crusher_impact"]);
  assert(top>3,"leaves the ground "+top); assert(Math.abs(descend-api.ticks.crusher_descend)<=1,"contact at the end of descend: "+descend);
  assert(Math.hypot(b.location.x-.5,b.location.z-13)<3,"lands on target"); sim.steps(12); assert(sim.damage.some(h=>h.target===v)); assert(!sim.damage.some(h=>h.target===hop),"airborne mobs clear the wave"); assert.equal(api.waves.size,0); }
// Low ceiling and a floor that vanishes both resolve.
{ const {s}=setup(13); sim.solid=(x,y)=>y===6; api.MOVES.crusher(s); sim.until(()=>s.action==="crusher_recover",200); }
{ const {b,s}=setup(13); api.MOVES.crusher(s); sim.until(()=>s.action==="crusher_airborne"); sim.pit=()=>true; sim.solid=(x,y)=>y===-30; sim.until(()=>b.isOnGround && !/crusher|fall/.test(s.action),400); assert.equal(b.location.y,-29); }

// Grab: reach, hold in the palm, crush, release somewhere open.
const grab=(finish)=>{ const c=setup(4.2,{tall:1.8}); let r=0; sim.random=()=>finish==="grab_slam"?.9:.1; api.MOVES.grab(c.s); return c; };
for (const finish of ["grab_throw","grab_slam"]) {
  const {b,v,s}=grab(finish); sim.until(()=>s.action==="grab_hold"); assert(v.location.y>2,"lifted"); assert.equal(api.held.size,1);
  sim.until(()=>s.action===finish); assert.equal(s.grab.victim,v); const seq=trace(s,()=>s.action==="grab_recover");
  assert.equal(s.grab,null); assert.equal(api.held.size,0); assert(v.location.y>=0 && Math.hypot(v.location.x-b.location.x,v.location.z-b.location.z)<18);
  assert(sim.damage.length>=3); const at={...v.location}; sim.steps(30); assert(v.isOnGround || v.location.y<at.y+1); }
// Miss, oversized rivals and other bosses.
{ const {v,s}=setup(8.5); v.still=true; api.MOVES.grab(s); assert.deepEqual(trace(s,()=>s.action==="grab_recover"),["grab_reach","grab_miss"]); }
{ const {s}=setup(4.2,{type:"infected:mutant_zombie",hp:640,tall:3.5}); api.MOVES.grab(s); trace(s,()=>s.action==="grab_recover"); assert.equal(api.held.size,0); }
// Every interruption lets go: damage, death, reset, lost chunk, removal, creative mode.
const loose={ damage:(b,v)=>sim.hurt(b,api.GRAB.breakFree+1,v), death:b=>{ b.props["infected:dying"]=true; }, reset:b=>{ b.props["infected:reset"]=true; },
  unload:()=>{ sim.loaded=()=>false; }, removal:b=>{ b.valid=false; }, creative:(b,v)=>{ v.mode="creative"; } };
for (const [why,act] of Object.entries(loose)) {
  const {b,v,s}=grab("grab_throw"); sim.until(()=>s.action==="grab_hold"); act(b,v); sim.steps(2); assert.equal(api.held.size,0,why); assert.equal(s.grab,null,why); }
// Dying in the hand ends the whole sequence; no clip carries on with an empty palm.
{ const {v,s}=grab("grab_throw"); sim.until(()=>s.action==="grab_crush"); v.valid=false; sim.tick(); assert.equal(s.action,"attack_interrupt"); assert.equal(api.held.size,0);
  for (let i=0;i<60;i++) { sim.tick(); assert(!s.action.startsWith("grab_"),s.action); } }
// Released inside a wall: the victim is moved to open ground.
{ const {b,v,s}=grab("grab_throw"); sim.until(()=>s.action==="grab_hold"); const c={x:Math.floor(v.location.x),z:Math.floor(v.location.z)}; sim.solid=(x,y,z)=>x===c.x && z===c.z;
  sim.hurt(b,60,v); assert(Math.floor(v.location.z)!==c.z || Math.floor(v.location.x)!==c.x,"not left in stone"); }
// One victim, two golems.
{ const {v,s}=grab("grab_throw"); const b2=sim.golem({x:.5,y:0,z:8.5}); b2.rot={x:0,y:180}; const s2=sim.ready(b2,v); sim.until(()=>s.action==="grab_hold"); api.start(s2,"combat_idle",1); api.MOVES.grab(s2); sim.steps(13); assert.equal(s2.grab,undefined); assert.equal(api.held.get(v.id),s.boss.id); }

// Overload: blast respects cover, then the core is exposed; enough damage makes it backfire.
{ const {b,v,s}=setup(6); v.still=true; const safe=sim.spawn("minecraft:player",{x:6.5,y:0,z:.5},{hp:500}); safe.still=true; sim.solid=(x,y,z)=>x===4 && Math.abs(z)<3 && y<4;
  api.MOVES.overload(s); const seq=trace(s,()=>s.action==="overload_recover"); assert.deepEqual(seq,["overload_start","overload_charge","overload_release","overload_vent"]);
  assert(sim.damage.some(h=>h.target===v)); assert(!sim.damage.some(h=>h.target===safe),"cover works"); assert.equal(api.WEAK.overload_vent,2); assert(sim.particles.some(p=>p.name==="infected:golem_mark_big")); }
{ const {b,v,s}=setup(6); api.MOVES.overload(s); sim.until(()=>s.action==="overload_charge"); sim.hurt(b,api.OVERLOAD.breakAt+1,v); sim.damage.length=0; assert.deepEqual(trace(s,()=>s.action==="combat_idle"),["stun_start","stun_loop","stun_end"]); assert(!sim.damage.length); }

// Saw: motor spins up before cutting, swaps clips only on link positions, grind follows a connecting thrust.
{ const {b,v,s}=setup(4); v.still=true; sim.random=()=>.3; api.MOVES.saw(s); const seen=new Set(); let prev=null;
  sim.steps(420,()=>{ seen.add(s.action); const c=api.LAYERS.saw[b.props["infected:saw"]]; if (c!==prev?.c) { if (prev?.c==="saw_active") assert.equal((sim.system.currentTick-prev.t)%16,0); prev={c,t:sim.system.currentTick}; } if (s.action==="combat_idle") { s.age=0; s.duration=99; } });
  for (const a of ["saw_rev","saw_thrust","saw_grind_start","saw_grind_loop","saw_grind_end","saw_recover"]) assert(seen.has(a),a); assert.equal(b.props["infected:saw"],0,"motor winds down"); }
console.log("PASS: Magnetic Execution, Furnace Death Ray, Uppercut pursuit, cyclone crowd launch, fissure cover, Rampage crash/ledge, Crusher arc and wave, Grab hold/release safety, Overload cover/backfire, saw motor laps");
