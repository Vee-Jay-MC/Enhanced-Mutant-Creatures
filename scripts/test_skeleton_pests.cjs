// The Skeleton deals with whatever bites it from close by (the Enderman's summoned Endermen, a third boss) and then
// goes back to its rival. Small fry gets melee and quick shots, never the signature moves. Free-for-alls only: an
// organised fight keeps it on the one opponent.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const hd=(a,b)=>Math.hypot(a.location.x-b.location.x,a.location.z-b.location.z);
const BIG=["bolt storm","death ring","harpoon bomb","harpoon zip","tnt shot","tnt volley","deadeye execution","point-blank execution","taunt","arrow rain"];
const minion=(sim,at)=>sim.spawn("infected:ender_minion",at,{families:["mutant_enderman","ender_minion","monster","mob"],hp:30});
// Stand-in for the minion's melee AI (harness minions stand still): walk at the Skeleton, hit it once a second.
function bite(sim,m,b) {
    if (!m.valid) return false;
    const d=hd(m,b);
    if (d>1.8) { m.location.x+=(b.location.x-m.location.x)/d*.18; m.location.z+=(b.location.z-m.location.z)/d*.18; return false; }
    if ((sim.system.currentTick+m.id.length)%20) return false;
    b.applyDamage(5,{damagingEntity:m,cause:"entityAttack"});
    return true;
}
function setup(seed) {
    const sim=arena(dir,{seed}), b=sim.boss("skeleton_archer",{x:.5,y:0,z:.5});
    const rival=sim.spawn("minecraft:ravager",{x:.5,y:0,z:22.5},{hp:1600,tall:3,radius:1,still:true});
    rival.immortal=true;
    sim.steps(160);
    const aim=()=>sim.module("fight_flow.js").flow.moves.get("infected:mutant_skeleton_archer").target(b);
    const label=()=>sim.module("archer.js").archerLabel(b.id);
    return {sim,b,rival,aim,label};
}

// A rival far off and a pest at its back: it turns on the pest as soon as its current move allows, beats it down, and is straight back on the rival.
for (const seed of [1,2,3,4,5]) {
    const {sim,b,rival,aim,label}=setup(seed), m=minion(sim,{x:.5,y:0,z:-2.5});
    let first=null, on=null, dead=null, back=null, bites=0, victory=false, labels=new Set(), after=null, prev=null, backTick=null;
    for (let i=0;i<800 && (back===null || i<back+100);i++) {
        sim.tick(()=>{ if (bite(sim,m,b)) { bites++; first??=i; } });
        if (on===null && aim()===m) { on=i; prev=label(); } // what it was in the middle of (a storm it cuts short) does not count
        if (on!==null && dead===null && label()!==prev) labels.add(prev=label());
        if (dead===null && !m.valid) dead=i;
        if (dead!==null && back===null && aim()===rival) { back=i; after=label(); backTick=sim.system.currentTick; }
        if (dead!==null && label()==="victory") victory=true;
    }
    assert(first!==null && on!==null && on-first<=60,`seed ${seed}: turns on the pest (bite ${first}, turned ${on})`);
    assert(dead!==null && dead-first<=120,`seed ${seed}: the pest goes down (${dead-first} ticks after the first bite)`);
    assert(bites<=4,`seed ${seed}: free bites ${bites}`);
    assert(back!==null && back-dead<=2,`seed ${seed}: back on the rival (${back-dead})`);
    assert(!victory,`seed ${seed}: no victory pose for a pest`);
    for (const l of BIG) assert(!labels.has(l),`seed ${seed}: ${l} on small fry`);
    assert(!/execution|harpoon|storm|ring/.test(after),`seed ${seed}: nothing left over after the hand-back (${after})`);
    // A reload started by the hand-back runs in full, once.
    const poses=Object.keys(sim.module("archer_clips.js").ticks), reload=poses.indexOf("reload_fast");
    const writes=(b.writes ?? []).filter(([t,k])=>k==="infected:pose" && t>=backTick);
    if (after==="reload" && writes[0]?.[2]===reload) {
        const next=writes.find(w=>w[2]!==reload);
        assert(!next || next[0]-writes[0][0]>=sim.module("archer_clips.js").ticks.reload_fast-1,`seed ${seed}: reload cut short (${next?.[0]-writes[0][0]})`);
        assert.equal(writes.filter(w=>w[2]===reload && (!next || w[0]<next[0])).length,1,`seed ${seed}: reload restarted`);
    }
    assert.deepEqual(sim.warnings,[]);
}

// Mid-storm: the bite cuts the storm short instead of going unanswered for the whole channel.
{
    const {sim,b,aim}=setup(6), archer=sim.module("archer.js");
    sim.until(()=>archer.archerLabel(b.id)==="bolt storm",3000);
    sim.steps(30); // well into the loop
    assert.equal(archer.archerLabel(b.id),"bolt storm");
    const m=minion(sim,{x:b.location.x,y:0,z:b.location.z-1.5});
    let bites=0, turned=null;
    for (let i=0;i<120 && turned===null;i++) { sim.tick(()=>{ if (bite(sim,m,b)) bites++; }); if (aim()===m) turned=i; }
    assert(turned!==null && turned<=24 && bites<=2,`storm broken off for the pest (${turned} ticks, ${bites} bites)`);
}

// The rival closing in while it is busy with a pest gets its attention back at once.
{
    const {sim,b,rival,aim}=setup(7), m=minion(sim,{x:.5,y:0,z:-2.5});
    m.health.currentValue=1e6; // still small fry (30 max health), just never killed
    sim.steps(120,()=>bite(sim,m,b));
    assert.equal(aim(),m,"on the pest");
    rival.location={x:b.location.x,y:0,z:b.location.z+5};
    sim.steps(2,()=>bite(sim,m,b));
    assert.equal(aim(),rival,"back on the rival");
    sim.steps(200,()=>{ bite(sim,m,b); if (aim()===m) assert(hd(rival,b)>=8,"not on the pest while the rival is close: "+hd(rival,b).toFixed(1)); });
}

// A pack of small vanilla mobs and no boss: the full kit, not the small-fry rules (those are only for pests it left a rival for).
{
    const sim=arena(dir,{seed:9}), b=sim.boss("skeleton_archer",{x:.5,y:0,z:.5}), pack=[], used=new Set();
    sim.steps(160);
    const wave=()=>{ for (let i=0;i<4;i++) { const a=sim.random()*6.28; pack.push(sim.spawn("minecraft:zombie",{x:b.location.x+20*Math.cos(a),y:0,z:b.location.z+20*Math.sin(a)},{hp:20,families:["zombie","undead","monster","mob"]})); } };
    wave();
    sim.steps(4000,()=>{
        for (const z of pack) if (z.valid) { const d=hd(z,b); if (d>1.8) { z.location.x+=(b.location.x-z.location.x)/d*.1; z.location.z+=(b.location.z-z.location.z)/d*.1; } else if ((sim.system.currentTick+z.id.length)%20===0) b.applyDamage(3,{damagingEntity:z,cause:"entityAttack"}); }
        if (sim.system.currentTick%200===0 && pack.filter(z=>z.valid).length<6) wave();
        used.add(sim.module("archer.js").archerLabel(b.id));
    });
    assert(["bolt storm","death ring","tnt shot","tnt volley","harpoon bomb","deadeye execution","arrow rain"].some(l=>used.has(l)),"signature moves against a pack: "+[...used]);
    assert(used.has("leap backward") || used.has("run"),"still kites them: "+[...used]);
}

// In a duel it never leaves its opponent, whatever bites it.
{
    const {sim,b,rival,aim}=setup(8), wand=sim.module("battle_tools.js").handleDuelWandHit, referee={id:"referee",sendMessage(){}};
    wand(referee,b); wand(referee,rival);
    const m=minion(sim,{x:.5,y:0,z:-2.5});
    sim.steps(300,()=>{ bite(sim,m,b); assert(!aim() || aim()===rival,"stays on its duel"); });
}

// The real thing: a free-for-all with the Enderman summoning help. The help is beaten off, not left to bite.
{
    const sim=arena(dir,{seed:3}), sk=sim.boss("skeleton_archer",{x:.5,y:0,z:-9.5}), en=sim.boss("enderman",{x:.5,y:0,z:10.5},180);
    const seen=new Set(); let bites=0;
    for (let i=0;i<4000 && !sk.props["infected:dying"] && !en.props["infected:dying"];i++) sim.tick(()=>{
        for (const m of sim.entities) if (m.valid && m.typeId==="infected:ender_minion") { seen.add(m); if (bite(sim,m,sk)) bites++; }
    });
    const beaten=[...seen].filter(m=>!m.valid && sim.damage.some(d=>d.target===m && d.options?.damagingEntity===sk)).length;
    assert(seen.size>=3,"the Enderman called for help ("+seen.size+")");
    assert(bites<=seen.size*6,`${bites} bites from ${seen.size} summoned Endermen`);
    assert(beaten>=seen.size*.7,`beaten ${beaten} of ${seen.size}`);
    assert.deepEqual(sim.warnings,[]);
    console.log(`PASS: Skeleton pests: turns on biters, beats small fry with melee and quick shots, hands back to its rival, duels untouched; free-for-all ${beaten}/${seen.size} summoned Endermen beaten, ${(bites/seen.size).toFixed(1)} bites each`);
}
