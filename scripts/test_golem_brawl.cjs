const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=process.env.GOLEM_DIR ?? path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
// Mob battles: rivals that walk up and hit back. Melee has to dominate, land often and launch.
const MELEE=/^(magnetic|punch|backhand|uppercut|cannon_bash|shoulder|stomp|ground|melee|saw|grab)/, RANGED=/^(cannon|barrage|furnace_death_ray)/;
function brawl(seed,cast) {
    const sim=create(dir,{seed:seed*7919}), {api}=sim, b=sim.golem(), n={volleys:0,melee:0,ranged:0,contacts:[],targets:new Set(),retreats:0,playerFocus:0};
    const mobs=cast.map(([type,x,z,hp,speed,opts])=>Object.assign(sim.spawn(type,{x,y:0,z},{hp,...opts}),{speed,immortal:true}));
    const s=sim.ready(b,mobs[0]); let shotAt=-99;
    b.health.effectiveMax=b.health.currentValue=1e5;
    for (let t=0;t<2400;t++) {
        for (const m of mobs) {
            m.health.currentValue=m.health.effectiveMax;
            const dx=b.location.x-m.location.x, dz=b.location.z-m.location.z, d=Math.hypot(dx,dz)||1;
            if (m.speed && m.isOnGround && d>2.4) { m.vel.x=dx/d*m.speed; m.vel.z=dz/d*m.speed; }
            if (m.speed && d<3 && t%20===0) sim.hurt(b,12,m);
        }
        const c=sim.damage.length, e=sim.entities.length, was=s.action; sim.tick();
        if (s.action==="fall" && was!=="fall" && s.leap?.back) n.retreats++;
        if (sim.entities.slice(e).some(x=>x.typeId.endsWith("_round"))) { if (t-shotAt>12) n.volleys++; shotAt=t; }
        if (RANGED.test(s.action)) n.ranged++; else if (MELEE.test(s.action)) n.melee++;
        if (MELEE.test(s.action) && sim.damage.length>c) n.contacts.push(t);
        if (s.target) n.targets.add(s.target.typeId), n.playerFocus+=s.target.typeId==="minecraft:player";
    }
    return {sim,s,b,mobs,...n,share:n.melee/(n.melee+n.ranged||1),gap:2400/n.contacts.length};
}
const RIVAL=["infected:mutant_zombie",.5,20,640,.12,{tall:3.5,radius:.9}], GRUNT=["minecraft:zombie",3.5,3,20,.1,{families:["mob","monster"]}], PLAYER=["minecraft:player",-6,5,20,0];
let share=0, gap=0, volleys=0, contacts=0, retreats=0;
for (let seed=1;seed<=12;seed++) { const r=brawl(seed,[RIVAL,GRUNT,PLAYER]); share+=r.share/12; gap+=r.gap/12; volleys+=r.volleys; contacts+=r.contacts.length; retreats+=r.retreats/12; assert.equal(r.playerFocus,0,"mobs come before players"); }
if (process.env.PROBE) console.log({share,gap,volleys,contacts,retreats});
// Fists lead, with a jet retreat and a red-sight standoff now and then (87% melee before that move
// existed; the very first version sat at 66%, but with five times the turret fire and a hit every 62 ticks).
assert(share>.65 && share<.85,"close combat leads, guns get their turn: "+share); assert(retreats>1.5 && retreats<4,"backs off now and then: "+retreats); assert(gap<48,"blows land often: "+gap);
assert(contacts>volleys*2,`fists outnumber turret volleys: ${contacts} to ${volleys}`);

const scene=(cast)=>{ const sim=create(dir), {api}=sim, b=sim.golem(), mobs=cast.map(([type,x,z,hp,,opts])=>Object.assign(sim.spawn(type,{x,y:0,z},{hp,...opts}),{immortal:true})), s=sim.ready(b,mobs[0]); s.gun.mode="reload"; s.gun.age=-1e6; return {sim,api,b,s,mobs}; };
const step=(o,n,each)=>o.sim.steps(n,()=>{ o.mobs.forEach(m=>m.health.currentValue=m.health.effectiveMax); each?.(); });
// Who it fights: the mob at its feet, then rivals, then players, then fauna. A duel overrides all of it.
{ const cow=["minecraft:cow",1.5,2,10], o=scene([RIVAL,GRUNT,PLAYER,cow]), {api,s,mobs:[rival,grunt,player,calf]}=o, pick=()=>api.acquire(s);
  assert.equal(pick(),grunt); grunt.valid=false; assert.equal(pick(),rival); o.sim.duels.set(o.b.id,player.id); assert.equal(pick(),player); o.sim.duels.clear();
  rival.valid=false; assert.equal(pick(),player); o.sim.hurt(o.b,3,calf); assert.equal(pick(),calf,"whoever hits it becomes a rival"); calf.valid=player.valid=false; assert.equal(pick(),undefined); }
// Point blank it never offers a gun, and a mob walking up ends a barrage or a cannon volley.
{ const o=scene([GRUNT]), {api,s}=o; for (let i=0;i<30;i++) assert(api.options(s,3).every(([m])=>!/cannon|charged|barrage/.test(m))); }
for (const move of ["cannon","charged","barrage"]) { const o=scene([RIVAL,GRUNT]), {api,s,b,mobs:[rival,grunt]}=o; grunt.location={x:.5,y:0,z:30}; rival.still=grunt.still=true;
  s.target=rival; api.MOVES[move](s,20); step(o,8); assert(/cannon|barrage/.test(s.action)); grunt.location={x:.5,y:0,z:b.location.z+3};
  let n=0; while (!/^(magnetic|punch|back|upper|cannon_bash|shoulder|stomp|ground|saw|grab|overload)/.test(s.action)) { step(o,1); assert(++n<45,move+" gives way to melee"); }
  assert.equal(s.target,grunt); }
// Finishers launch any mob, boss or not, even one that drives its own velocity; walls stop the flight; players fly too.
for (const [type,opts] of [["infected:mutant_zombie",{tall:3.5}],["minecraft:warden",{}],["minecraft:iron_golem",{}],["minecraft:player",{}]]) {
  const o=scene([[type,.5,3.6,500,0,opts]]), {api,s,mobs:[v]}=o; api.run(s,"punch_heavy","melee_recover"); const z=v.location.z;
  step(o,40,()=>{ if (v.typeId!=="minecraft:player") v.vel.x=v.vel.z=0; }); assert(v.location.z-z>7,type+" thrown "+(v.location.z-z)); }
{ const o=scene([["minecraft:warden",.5,3.6,500,0]]), {api,s,mobs:[v]}=o; o.sim.solid=(x,y,z)=>z>=7; api.run(s,"punch_heavy","melee_recover",["combat_idle",60]); step(o,40); assert(v.location.z<7,"stops at walls"); assert.equal(api.launches.size,0); }
// A thrust that bites grinds, then hurls its victim off the blade.
{ const o=scene([["infected:mutant_zombie",.5,4,640,0,{tall:3.5}]]), {api,s,mobs:[v]}=o; o.sim.random=()=>.3; api.MOVES.saw(s); let n=0;
  while (s.action!=="saw_grind_end") { step(o,1); assert(++n<200,"grind reached"); } const z=v.location.z; api.start(s,"saw_grind_end"); step(o,30); assert(v.location.z-z>6,"thrown off the saw "+(v.location.z-z)); }
// Combo hits stay close enough for the next one.
{ const o=scene([["minecraft:warden",.5,3.6,500,0]]), {api,s,mobs:[v]}=o; const seen=new Set(); api.run(s,"punch_left","backhand","ground_slam","melee_recover");
  o.sim.damage.length=0; while (s.action!=="melee_recover") { const c=o.sim.damage.length; const a=s.action; step(o,1); if (o.sim.damage.length>c) seen.add(a); } assert.equal(seen.size,3,"whole combo connects: "+[...seen]); }

// Outside force barely moves it, in any stance, while its own leap and charge still work.
{ const o=scene([RIVAL]), {api,s,b}=o; o.mobs[0].still=true; api.start(s,"combat_idle",200); const from={...b.location};
  for (let i=0;i<10;i++) { b.applyImpulse({x:.25,y:.8,z:0}); step(o,2); } assert(Math.hypot(b.location.x-from.x,b.location.z-from.z)<3 && b.location.y<1.5,JSON.stringify(b.location)); }
// The other bosses' own knockback helpers leave it standing but still launch everything else.
const text=f=>fs.readFileSync(path.join(dir,f),"utf8");
for (const [file,re] of [["main.js",/function safeKnockback\([\s\S]*?\n\}/],["slam.js",/function safeKnockback\([\s\S]*?\n\}/],["vortex.js",/function safeKnockback\([\s\S]*?\n\}/],["overdrive.js",/function safeKnockback\([\s\S]*?\n\}/],["skydunk.js",/function safeKnockback\([\s\S]*?\n\}/]]) {
  const knock=Function("combat",text(file).match(re)[0]+"\nreturn safeKnockback;")({push:()=>false,hold:()=>false,fling(){}}), sim=create(dir), g=sim.golem(), w=sim.spawn("minecraft:iron_golem",{x:3,y:0,z:3});
  g.vel={x:0,y:1,z:0}; knock(g,1,0,9,.8); knock(w,1,0,9,.8); assert(g.vel.x<.3 && g.vel.y===1,file+" cannot launch it"); assert(w.vel.x>1.5 && w.vel.y>.5,file+" still launches the rest"); }
{ const src=text("archer.js"), get=n=>src.match(new RegExp("function "+n+"\\([\\s\\S]*?\\n\\}"))[0], {shove,steer}=Function("combat",'const HEAVY="infected:mutant_iron_golem";'+get("shove")+get("steer")+"return {shove,steer};")({push:()=>false,hold:()=>false,fling(){}});
  const sim=create(dir), g=sim.golem(), w=sim.spawn("minecraft:warden",{x:3,y:0,z:3}); shove(g,2,0,.6); steer(g,{x:2,y:.7,z:0}); shove(w,2,0,.6); assert(g.vel.x<.2 && g.vel.y===0); assert.equal(w.vel.x,2); }

// Faster clips: every scripted event still happens inside its clip, and blows come early.
{ const {api}=scene([RIVAL]); for (const [clip,on] of Object.entries(api.ON)) for (const k of Object.keys(on)) if (Number(k)) assert(+k<=api.ticks[clip],`${clip} event ${k} of ${api.ticks[clip]}`);
  for (const clip of Object.keys(api.MELEE)) assert(api.CUES[clip][0]<=13,clip+" contact "+api.CUES[clip][0]); }
console.log(`PASS: Golem brawls: ${Math.round(share*100)}% close combat, a contact every ${Math.round(gap)} ticks, mob priority, launches, braced against knockback`);
