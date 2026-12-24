// The Zombie's own tricks: infection, the boss grapple and the false death, with the whole pack loaded.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const Z=e=>e.props, RIVALS=["skeleton_archer","iron_golem","enderman","zombie"];
function setup(rival,seed=1,{gap=3.2,duel=true}={}) {
    const sim=arena(dir,{seed}), a=sim.boss("zombie",{x:.5,y:0,z:.5}), b=typeof rival==="string"?sim.boss(rival,{x:.5,y:0,z:.5+gap},180):rival(sim,gap);
    sim.steps(130);
    b.location={x:.5,y:0,z:a.location.z+gap}; a.location.x=.5;
    if (duel) { const wand=sim.module("battle_tools.js").handleDuelWandHit, ref={id:"referee",sendMessage(){}}; wand(ref,a); wand(ref,b); }
    return {sim,a,b,inf:sim.module("infection.js"),grip:sim.module("boss_grapple.js"),fake:sim.module("false_death.js"),held:sim.module("battle_tools.js").held};
}
const stranger=(hp,tall)=>(sim,gap)=>sim.spawn("other:titan",{x:.5,y:0,z:gap},{hp,tall,radius:1,families:["other","mob"]});

// 1. Infection: stacks, burst, heal, immunity, fading, no friendly infection.
{
    const {sim,a,b,inf}=setup(stranger(600,3),1,{duel:false}), {infection:I,INFECTION:N}=inf;
    a.props["infected:rage_move"]=0; b.still=true; b.location.z=300; // out of its reach: only the calls below infect
    a.health.currentValue=300;
    assert(I.infect(a,b)); assert(!I.infect(a,b),"one stack per blow"); sim.steps(N.gap);
    for (let i=1;i<N.stacks;i++) { assert(I.infect(a,b)); assert.equal(I.stacks(b.id),i+1); if (i<N.stacks-1) sim.steps(N.gap); }
    const hp=b.health.currentValue, own=a.health.currentValue;
    sim.steps(N.fuse+2);
    const hurt=hp-b.health.currentValue;
    assert(hurt>=N.damage && hurt<=N.cap*1.9,"burst "+hurt);
    assert(Math.abs(a.health.currentValue-own-hurt*N.feed)<.01,"it feeds on the burst");
    assert(sim.particles.some(p=>p.name==="infected:infection_burst"));
    assert(!I.infect(a,b) && I.stacks(b.id)===0,"the body fights it off for a while");
    sim.steps(N.rest); assert(I.infect(a,b)); sim.steps(N.fade+3); assert.equal(I.stacks(b.id),0,"fades");
    const pal=sim.boss("zombie",{x:200,y:0,z:0}); sim.team(a,"red"); sim.team(pal,"red"); assert(!I.infect(a,pal));
}
// 2. The boss grapple on every rival: clinch or climb, all blows land, the victim is helpless and then free again.
for (const rival of [...RIVALS,stranger(400,3),stranger(2000,7)]) {
    const {sim,a,b,grip,held}=setup(rival,3), name=typeof rival==="string"?rival:"stranger "+b.health.effectiveMax, C=grip.CLINCH;
    let label=null;
    for (let i=0;i<200 && !label;i++) {
        a.location.x=b.location.x=.5; a.location.z=.5; b.location.z=3.7; a.location.y=b.location.y=0; a.vel={x:0,y:0,z:0}; b.vel={x:0,y:0,z:0};
        if (a.isOnGround && b.isOnGround && !a.props["infected:rage_move"]) label=grip.clinch.attempt(a,b,1,true);
        if (!label) sim.tick();
        if (label) { sim.steps(C.clamp+1); if (!held.has(b.id)) { label=null; } }
    }
    assert(label,name+": it gets a hold"); const climb=label==="Skull Breaker";
    if (b.health.effectiveMax!==400) assert.equal(climb,name==="iron_golem" || b.health.effectiveMax===2000,name); // one that shrugged off two shoves gets climbed too
    const from=sim.system.currentTick, hits=sim.damage.length, start={...b.location}; let high=0, warped=false, last={...b.location};
    while (held.has(b.id) && sim.system.currentTick-from<80) {
        sim.tick(); high=Math.max(high,a.location.y);
        if (Math.hypot(b.location.x-last.x,b.location.z-last.z)>1.5 && held.has(b.id)) warped=true;
        last={...b.location};
        if (name==="enderman" && held.has(b.id)) assert(!/teleport/.test(sim.module("enderman.js").endermanLabel(b.id)),"no warp out of a hold");
    }
    assert(!warped,name+" stays in its grip");
    const mine=sim.damage.slice(hits).filter(d=>d.target===b && d.options?.damagingEntity===a).length;
    assert(mine>=(climb?4:3),name+": blows "+mine);
    if (climb) assert(high>1.2,name+": it climbs, "+high);
    const z=b.location.z; let far=0; sim.steps(26,()=>{ far=Math.max(far,Math.hypot(b.location.x-start.x,b.location.z-start.z)); });
    if (!climb) assert(far>3,name+": thrown "+far.toFixed(1));
    sim.steps(30); assert(!held.has(b.id) && !grip.clinch.active(a.id) && ![8,9].includes(a.props["infected:rage_move"]),name+": over");
    assert(a.location.y<.5,name+": back on the ground");
}
// 3. Its victim's friends can beat it off.
{
    const {sim,a,b,grip,held}=setup("skeleton_archer",2), other=sim.spawn("minecraft:pig",{x:20,y:0,z:0});
    let ok=false;
    for (let i=0;i<200 && !ok;i++) { b.location={x:a.location.x,y:0,z:a.location.z+2.6}; if (a.isOnGround && !a.props["infected:rage_move"] && grip.clinch.attempt(a,b,1,true)) { sim.steps(10); ok=held.has(b.id); } else sim.tick(); }
    assert(ok); for (let i=0;i<3;i++) sim.hurt(a,20,other); sim.steps(2);
    assert(!held.has(b.id) && !grip.clinch.active(a.id));
}
// 4. The false death: rivals drop it, no loot or verdict, it rises once and in overdrive; the next fatal blow is real.
const caught={};
for (const rival of RIVALS) for (const far of [false,true]) {
    const {sim,a,b,fake,grip,held}=setup(rival,4), F=fake.FEIGN, events=[];
    b.immortal=true;
    const fire=a.triggerEvent; a.triggerEvent=id=>{ events.push(id); fire(id); };
    if (b.typeId===a.typeId) b.props["infected:undying"]=false;
    sim.steps(60);
    a.props["infected:undying"]=true; a.armor=null; a.sore=null;
    const said=sim.messages.length;
    a.applyDamage(5000,{damagingEntity:b,cause:"entityAttack"});
    assert(Z(a)["infected:feigning"] && Z(a)["infected:dying"] && a.valid,rival); assert.equal(a.health.currentValue,1);
    const corpse={...a.location}; let grabbed=false;
    a.applyDamage(5000,{damagingEntity:b,cause:"entityAttack"}); assert.equal(a.health.currentValue,1,"a corpse cannot be hurt");
    for (let t=1;t<F.twitch+F.wake;t++) {
        if (t>F.twitch-4) b.location={x:corpse.x,y:0,z:corpse.z+(far?30:6)};
        sim.tick();
        assert(Z(a)["infected:dying"],`${rival}: dead until it opens its eyes, tick ${t}`);
    }
    assert.equal(sim.messages.length,said,"no verdict for a fake");
    for (let t=0;t<40;t++) { if (!far && t<8) b.location={x:corpse.x,y:0,z:corpse.z+6}; sim.tick(); grabbed||=held.get(b.id)===a.id; }
    assert(!Z(a)["infected:dying"] && !Z(a)["infected:feigning"] && Z(a)["infected:overdrive"] && !Z(a)["infected:undying"],rival);
    assert(a.groups.has("infected:alive") && !a.groups.has("infected:feigning"));
    assert(a.health.currentValue>640*.15,"it is back with some health");
    if (!far) caught[rival]=grabbed;
    if (far) assert(!grabbed);
    sim.steps(120); a.armor=null; a.sore=null;
    if (!Z(a)["infected:dying"]) a.applyDamage(5000,{damagingEntity:b,cause:"entityAttack"});
    assert(Z(a)["infected:dying"] && !Z(a)["infected:feigning"],"the second time it is dead");
    sim.steps(2); assert(sim.messages.length>said);
    sim.steps(80); assert(!a.valid);
}
console.log("rises into a grab:",JSON.stringify(caught));
assert(caught.iron_golem && Object.values(caught).filter(Boolean).length>=3); // a warping or leaping rival may get away
// 5. Lost in a reload: the entity's own timer brings it back.
{
    const {sim,a,b}=setup("iron_golem",5); b.location.z=60;
    a.groups.delete("infected:alive"); a.triggerEvent("infected:play_dead");
    const quiet=a.triggerEvent; sim.steps(170);
    assert(!Z(a)["infected:feigning"] && Z(a)["infected:overdrive"]);
}
// 6. A wand reset gives the trick back; forced overdrive uses it up.
{
    const {sim,a}=setup("iron_golem",6,{gap:20,duel:false});
    a.triggerEvent("infected:enter_overdrive"); assert(!Z(a)["infected:undying"]);
    a.triggerEvent("infected:reset_boss"); assert(Z(a)["infected:undying"]);
}
console.log("PASS: infection stacks and bursts, boss grapple on every rival, false death once per fight");
