// Boss tactics for mob battles: the Zombie's rage moves, the Skeleton's ricochets and mines, and reactions to incoming shots.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const ring=(...names)=>{
    const sim=arena(dir,{seed:4}), {combat}=sim.module("battle_sense.js"), pair=(a,b)=>{ combat.pairs.set(a.id,b.id); combat.pairs.set(b.id,a.id); };
    return {sim,combat,pair,rage:sim.module("berserker.js"),dummy:(x,z,hp=400,type="other:brute")=>sim.spawn(type,{x,y:0,z},{hp,tall:2.5,radius:.6,still:true})};
};
// A Zombie out of its spawn animation, frozen so only the move under test acts.
const zombie=(sim,z=.5)=>{ const b=sim.boss("zombie",{x:.5,y:0,z}); sim.steps(106); b.location={x:.5,y:0,z}; b.vel={x:0,y:0,z:0}; b.groups.delete("infected:alive"); b.props["infected:chasing"]=false; return b; };
const lost=(e,from)=>from-e.health.currentValue;

{ // A second attacker neither wipes the rage nor cancels the blow that is already on its way.
    const {sim,rage,dummy}=ring(), b=zombie(sim), a=dummy(.5,4), c=dummy(3,2), now=()=>sim.system.currentTick;
    for (let i=0;i<6;i++) rage.rageHit(b,a,30,true); const before=parseInt(rage.rageLabel(b.id)); assert(before>=70,"rage "+before);
    assert.equal(rage.berserk(b,a,now(),1),"Crystal Counter"); sim.tick(); rage.rageHit(b,c,30,true); assert(parseInt(rage.rageLabel(b.id))>=before,"rage is kept"); assert.equal(rage.grudge(b.id),c.id);
    sim.steps(8); assert(lost(a,400)>0,"the counter lands"); assert.equal(rage.berserk(b,c,now(),1),undefined,"changing rivals does not reset the cooldown");
}
{ // Surrounded: everything around it is hit once, allies are spared.
    const {sim,rage,dummy,combat}=ring(), b=zombie(sim), foes=[dummy(3,1),dummy(-2,1)], ally=dummy(.5,3);
    for (const [e,side] of [[b,"red"],[ally,"red"],[foes[0],"blue"],[foes[1],"blue"]]) sim.team(e,side); sim.script("infected:team","start"); assert(combat.match.running);
    rage.rageHit(b,foes[0],10,true); b.rot={x:0,y:180}; rage.rageHit(b,foes[0],10,true);
    assert.equal(rage.berserk(b,foes[0],sim.system.currentTick,1),"Crystal Eruption"); sim.steps(9);
    assert(foes.every(e=>lost(e,400)>0) && ally.health.currentValue===400);
}
{ // Rush closes in and strikes; the line of spikes follows a retreating rival but stops at a wall.
    let r=ring(), b=zombie(r.sim), a=r.dummy(.5,12); assert.equal(r.rage.berserk(b,a,r.sim.system.currentTick,1),"Berserker Rush"); r.sim.steps(15); assert(b.location.z>6 && lost(a,400)>0,"rush "+b.location.z);
    for (const wall of [false,true]) {
        r=ring(); b=zombie(r.sim); a=r.dummy(.5,18.5); assert.equal(r.rage.berserk(b,a,r.sim.system.currentTick,1),"Seismic Pursuit");
        if (wall) r.sim.solid=(x,y,z)=>z===9 && y<5;
        r.sim.steps(40,()=>{ if (!wall && a.location.x<6) a.location.x+=.2; }); assert.equal(lost(a,400)>0,!wall,wall?"stopped by the wall":"follows"); if (!wall) assert(a.location.x>3);
    }
}
{ // Grapple: a light victim is slammed twice and thrown at the next rival; bosses are too heavy.
    const {sim,rage,dummy}=ring(), b=zombie(sim), a=sim.spawn("other:thug",{x:.5,y:0,z:3.4},{hp:60,tall:1.9,radius:.3,still:true}), c=dummy(4,7,400); assert.equal(rage.berserk(b,a,sim.system.currentTick,1),"Brutal Grapple");
    a.still=false; sim.steps(21); assert(lost(a,60)>=24); a.location={x:4,y:0,z:6}; sim.steps(12); assert(lost(c,400)>0,"thrown into the next one");
    const q=ring(), z=zombie(q.sim); assert.notEqual(q.rage.berserk(z,q.dummy(.5,3.4,400),q.sim.system.currentTick,1),"Brutal Grapple");
}
{ // Last Stand: full rage near death drops the phase armor for speed. Players never fill the meter.
    const {sim,rage,dummy}=ring(), b=zombie(sim), a=dummy(.5,20), now=sim.system.currentTick; b.health.currentValue=90; for (let i=0;i<5;i++) rage.rageHit(b,a,60,true);
    rage.berserk(b,a,now,1); assert(rage.lastStand(b.id) && b.buffs.speed.until>now); sim.steps(110); assert(!rage.lastStand(b.id));
    rage.forgetRage(b.id); rage.rageHit(b,{typeId:"minecraft:player",isValid:()=>true,id:"p"},99,true); assert.equal(rage.rageLabel(b.id),"");
    sim.steps(1); rage.rageHit(b,a,60,true); for (let i=0;i<9;i++) sim.steps(20); rage.pruneRage(sim.system.currentTick); assert.equal(rage.rageLabel(b.id),"","it calms down");
}
{ // The Skeleton in a duel: shots glance off a wall once, mines go off under its rival and never under anyone else.
    const {sim}=ring(), b=sim.boss("skeleton_archer",{x:.5,y:0,z:.5}), z=sim.boss("zombie",{x:.5,y:0,z:11}), wand=sim.module("battle_tools.js").handleDuelWandHit, referee={id:"referee",sendMessage(){}}; sim.steps(130); for (const e of [b,z]) wand(referee,e); let mines=new Set(), most=0, turned=0; const paths=new Map();
    const cow=sim.spawn("minecraft:cow",{x:.5,y:0,z:6},{hp:10,still:true}); cow.immortal=true; const crate=sim.spawn("minecraft:pig",{x:30,y:0,z:30},{hp:10,still:true}); crate.immortal=true;
    // Real TNT blasts are the world's own; nothing else in a duel may touch a bystander.
    const blast=sim.dim.createExplosion, strays=[]; let tnt=false; sim.dim.createExplosion=(...a)=>{ tnt=true; try { return blast.apply(sim.dim,a); } finally { tnt=false; } };
    sim.hit=(e,n,o)=>{ if (!tnt && (e===cow || e===crate)) strays.push(sim.system.currentTick+" "+e.typeId+" by "+o.damagingEntity?.typeId+" "+o.cause); };
    sim.solid=(x,y,k)=>Math.abs(x)===6 && y<12 || Math.abs(k-6)===16 && y<12;
    sim.steps(2600,()=>{
        for (const e of sim.entities) {
            if (e.typeId==="infected:mutant_charge") { if (!mines.has(e)) mines.add(e); crate.location=mines.size%2?{...e.location}:crate.location; }
            if (e.typeId!=="infected:mutant_skeleton_arrow" || !e.valid || sim.module("archer.js").marrow.holds(e.id)) continue; // ripped back out: no flight of its own
            // A bounce flips one axis; for height only from falling to rising, as gravity does the opposite.
            const old=paths.get(e.id), q={...e.location}, v=old && {x:q.x-old.q.x,y:q.y-old.q.y,z:q.z-old.q.z}; let bounces=old?.bounces ?? 0;
            if (old?.v && (["x","z"].some(k=>v[k]*old.v[k]<-.01) || old.v.y<-.02 && v.y>.02)) { bounces++; turned++; most=Math.max(most,bounces); }
            paths.set(e.id,{q,v,bounces});
        }
        b.health.currentValue=480; z.health.currentValue=640;
    });
    assert(mines.size>=2,"it lays charges"); assert([...mines].some(m=>!m.valid)); assert(turned>0 && most===1,`ricochets ${turned}, at most ${most} per bolt`);
    assert.deepEqual(strays,[],"a bystander on a mine is safe");
}
{ // Everyone sees a shot coming, from a foreign mage or from another of our bosses, but not from a teammate.
    for (const name of ["zombie","skeleton_archer","iron_golem"]) for (const source of ["foreign","own","ally"]) {
        const {sim,combat,dummy}=ring(), b=sim.boss(name,{x:.5,y:0,z:.5}); sim.steps(130); b.location={x:.5,y:0,z:.5}; b.vel={x:0,y:0,z:0};
        const mage=source==="foreign"?dummy(.5,14,300,"other:mage"):sim.boss("enderman",{x:.5,y:0,z:14}), foe=source==="ally"?dummy(.5,16):mage;
        for (const [e,side] of [[b,"red"],[mage,source==="ally"?"red":"blue"],[foe,"blue"]]) sim.team(e,side); sim.script("infected:team","start"); assert(combat.match.running);
        const orb=source==="foreign"?sim.spawn("other:orb",{x:.5,y:1.5,z:12},{hp:0,still:true}):combat.fired(sim.dim.spawnEntity("infected:mutant_enderman_block",{x:.5,y:1.5,z:12}),mage);
        if (source==="foreign") orb.projectile={owner:mage};
        let seen=false; for (let i=0;i<11;i++) { sim.system.currentTick++; orb.location={...orb.location,z:orb.location.z-1}; if (i%3===2 && combat.incoming(b,foe)) seen=true; }
        assert.equal(seen,source!=="ally",name+" "+source);
    }
    const {sim,combat,dummy,rage,pair}=ring(), b=zombie(sim), mage=dummy(.5,15,300,"other:mage"); pair(b,mage); b.props["infected:roaring"]=false; rage.berserk(b,mage,sim.system.currentTick,1); sim.steps(45); // past its opening move
    let armor=0;
    for (let n=0;n<6;n++) { // it may also blink out of the way of one
        const orb=sim.spawn("other:orb",{x:b.location.x,y:1.5,z:b.location.z+13},{hp:0,still:true}); orb.projectile={owner:mage};
        sim.steps(14,()=>{ orb.location={...orb.location,z:orb.location.z-1}; if (b.buffs.resistance?.level===3) armor++; }); orb.remove(); sim.steps(20);
    }
    assert(armor>0,"the Zombie raises its crystal arm in time");
}
{ // The Enderman warps or guards against a rival's scripted shots and lets a teammate's fly by.
    for (const source of ["foe","ally"]) {
        const {sim,combat,dummy}=ring(), b=sim.boss("enderman",{x:.5,y:0,z:.5}), ally=sim.boss("skeleton_archer",{x:.5,y:0,z:-20}), foe=dummy(.5,30,1e6); sim.steps(200);
        for (const [e,side] of [[b,"red"],[ally,"red"],[foe,"blue"]]) sim.team(e,side); sim.script("infected:team","start"); assert(combat.match.running);
        const reacted=combat.reaction; let count=0, orb, v; combat.reaction=(e,kind)=>{ if (e===b) count++; reacted(e,kind); };
        for (let i=0;i<1500;i++) {
            if (i%50===0) { orb?.remove(); const p=b.location, q=source==="foe"?foe.location:ally.location, n=Math.hypot(q.x-p.x,q.z-p.z)||1; v={x:(p.x-q.x)/n,z:(p.z-q.z)/n}; orb=combat.fired(sim.dim.spawnEntity("infected:mutant_skeleton_arrow",{x:p.x-v.x*15,y:p.y+2,z:p.z-v.z*15}),source==="foe"?foe:ally); }
            if (orb.valid) orb.location={x:orb.location.x+v.x,y:orb.location.y,z:orb.location.z+v.z};
            sim.tick();
        }
        assert(source==="foe"?count>0:count===0,`Enderman, shots from ${source}: ${count} reactions`);
    }
}
{ // Every rage move owns the body for its clip: no walking, no native swing, then back to normal. A roar or death ends it early.
    const {sim,rage,dummy}=ring(), {RAGE_CLIPS,strikePose,isPosing}=sim.module("runtime.js"), b=zombie(sim), move=()=>b.props["infected:rage_move"]; b.props["infected:roaring"]=false;
    for (const [name,[n,length]] of Object.entries(RAGE_CLIPS)) {
        strikePose(b,name); assert.equal(move(),n); assert(b.groups.has("infected:rage_active") && !b.groups.has("infected:phase_normal"));
        sim.steps(length-1); assert(isPosing(b) && move()===n,name); sim.steps(2); assert.equal(move(),0); assert(b.groups.has("infected:phase_normal") && !b.groups.has("infected:rage_active"),name);
    }
    strikePose(b,"rage_grapple"); sim.steps(5); b.triggerEvent("infected:start_roar"); assert(move()===0 && !b.groups.has("infected:rage_active")); sim.steps(40); assert(!b.groups.has("infected:phase_normal"),"the roar keeps it still");
    const c=zombie(sim,30); c.props["infected:roaring"]=false; c.triggerEvent("infected:start_rage"); c.props["infected:rage_move"]=4; assert(!isPosing(c) && c.props["infected:rage_move"]===0 && c.groups.has("infected:phase_normal"),"recovers from a reload");
    const q=ring(), z=zombie(q.sim); q.rage.berserk(z,q.dummy(.5,12),q.sim.system.currentTick,1); assert(z.props["infected:rage_move"]===3 && !z.clips?.length,"never layered with playAnimation");
}
{ // A kill in the middle of a slam: the victory roar waits for the slam to finish.
    const {sim}=ring(), tools=sim.module("battle_tools.js"), b=zombie(sim), foe=sim.boss("zombie",{x:.5,y:0,z:6}), referee={id:"referee",sendMessage(){}}; sim.steps(110); b.props["infected:roaring"]=false;
    for (const e of [b,foe]) assert(tools.handleDuelWandHit(referee,e)); tools.handleDuelDeath(foe); foe.remove(); let posed=0;
    for (let i=0;i<140;i++) { b.props["infected:slamming"]=i<40; sim.tick(); if (b.props["infected:rage_move"]===6) { posed++; assert(i>=40,"victory during the slam"); } } assert(posed>40,"victory "+posed);
}
// The other three celebrate through their own pose, whatever the kill interrupted, and never on top of another clip.
for (const [name,file,list,clip] of [["skeleton_archer","archer_clips.js","ticks","victory"],["iron_golem","golem_clips.js","POSES","idle_vent"],["enderman","enderman_clips.js","POSES","spawn_roar"]]) for (let wait=0;wait<90;wait+=15) {
    const {sim,dummy}=ring(), tools=sim.module("battle_tools.js"), poses=sim.module(file)[list], want=(Array.isArray(poses)?poses:Object.keys(poses)).indexOf(clip); assert(want>=0,clip);
    const b=sim.boss(name,{x:.5,y:0,z:0}), foe=sim.boss("zombie",{x:.5,y:0,z:9},180), referee={id:"referee",sendMessage(){}}; sim.steps(130);
    for (const e of [b,foe]) assert(tools.handleDuelWandHit(referee,e)); sim.steps(80+wait);
    b.health.currentValue=b.health.effectiveMax; tools.handleDuelDeath(foe); foe.remove(); if (wait%30) dummy(b.location.x+7,b.location.z); let posed=0, starts=0, last=null;
    for (let i=0;i<260;i++) { sim.tick(); const pose=b.props["infected:pose"]; if (pose===want) { posed++; if (last!==want) starts++; } last=pose; }
    assert(posed>=38,name+" "+wait+" celebrates "+posed); assert(starts<=2,name+" "+starts); assert(!b.clips?.length,name+" is never layered");
}
// Bosses of other add-ons are fully knockback resistant, often only "monster", and may reset their own velocity every tick: blows still throw them.
const thrown=(name,{hp=450,tall=3.35,frozen=true,ticks=1500}={})=>{
    const {sim}=ring(), b=sim.boss(name,{x:.5,y:0,z:0}); sim.steps(130);
    const e=sim.spawn("other:mutant",{x:b.location.x,y:0,z:b.location.z+3},{hp,tall,radius:.7,families:["monster","othermonster"]}); e.applyKnockback=()=>{}; e.immortal=true;
    let blows=0, best=0; const trail=[];
    for (let i=0;i<ticks;i++) {
        e.health.currentValue=hp; if (frozen) e.vel={x:0,y:Math.min(0,e.vel.y),z:0}; sim.tick();
        const from=b.location, at=e.location; trail.push({...at}); const old=trail.at(-16); if (!old) continue;
        const n=Math.hypot(old.x-from.x,old.z-from.z)||1, away=((at.x-old.x)*(old.x-from.x)+(at.z-old.z)*(old.z-from.z))/n;
        if (away>best) best=away; if (away>2.5) { blows++; trail.length=0; }
        if (Math.hypot(at.x-from.x,at.z-from.z)>14) { e.location={x:from.x,y:0,z:from.z+3}; trail.length=0; }
    }
    return {blows,best};
};
for (const name of ["zombie","skeleton_archer","iron_golem","enderman"]) for (const frozen of [true,false]) { const r=thrown(name,{frozen,ticks:name==="skeleton_archer"?4500:1500}); /* its throws are few and far between */ if (process.env.SHOW) console.log(name,frozen,r); assert(r.blows>=3 && r.best>=3,name+" throws "+JSON.stringify(r)); }
{ // A colossus gives way less, but still gives way. Walls stop the throw.
    const go=(hp,tall,wall)=>{ const {sim,combat}=ring(), e=sim.spawn("other:mutant",{x:.5,y:0,z:0},{hp,tall,radius:.7,families:["monster"]}); e.applyKnockback=()=>{}; const still=e.tryTeleport; if (wall) e.tryTeleport=function(p){ return p.z<wall && still.call(this,p); };
        for (let i=0;i<20;i++) { if (i===0) combat.push(e,0,1.4,.4); e.vel={x:0,y:0,z:0}; sim.tick(); } return e.location.z; };
    const normal=go(160,3.35), big=go(3000,8), stopped=go(160,3.35,2); assert(normal>5 && normal<9,"normal "+normal); assert(big>1 && big<normal*.5,"colossus "+big); assert(stopped<=2.01,"wall "+stopped);
}
console.log("PASS: rage moves under several attackers, last stand, ricochets, mines and incoming shots");
