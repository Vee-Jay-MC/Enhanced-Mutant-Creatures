// The Skeleton's two tricks with the whole pack loaded: Marrow Marks (bolts in our bosses, shards around others, snapped at full stacks) and
// Scatter (half a blow passes through a heap of bones).
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const RIVALS={zombie:4,iron_golem:4,enderman:4}, ARROW="infected:mutant_skeleton_arrow", flat=(a,b)=>Math.hypot(a.location.x-b.location.x,a.location.z-b.location.z);
function setup(seed,{hp=600,at={x:.5,y:0,z:14.5},still=true,type="other:colossus",tall=3}={}) {
    const sim=arena(dir,{seed}), b=sim.boss("skeleton_archer",{x:.5,y:0,z:.5}), foe=sim.spawn(type,at,{hp,tall,radius:.8,still,families:["monster","mob"]});
    sim.steps(130); sim.until(()=>sim.module("fight_flow.js").flow.moves.get(b.typeId).target(b)===foe,60);
    const A=sim.module("archer.js"), pose=()=>Object.keys(sim.module("archer_clips.js").ticks)[b.props["infected:pose"]];
    return {sim,b,foe,A,marrow:A.marrow,label:()=>A.archerLabel(b.id),pose};
}
const count=(sim,type)=>sim.entities.filter(e=>e.valid && e.typeId===type).length;
const mend=(...list)=>{ for (const e of list) e.health.currentValue=e.health.effectiveMax; };

const ring=sim=>sim.entities.filter(e=>e.valid && e.typeId==="infected:marrow_ring");
{ // One shard per mark circles the rival; at full stacks they slam home on the snap, which hurts and gives it a rest.
    const {sim,b,foe,A,marrow,label}=setup(1), {MARROW}=A; let top=0, snapped=null, before=0, hurt=0, follow=0, slam=null;
    for (let i=0;i<2400 && snapped===null;i++) {
        const full=marrow.stacks(foe.id)>=MARROW.stacks; before=marrow.stacks(foe.id);
        if (i%3===0) { foe.location.x=.5+Math.sin(i/40)*3; foe.rot={x:0,y:i%360-180}; }
        sim.tick(()=>mend(b)); top=Math.max(top,marrow.stacks(foe.id));
        const n=marrow.stacks(foe.id), [r]=ring(sim); assert(ring(sim).length<=1);
        if (n) { follow++; assert(r && r.props["infected:marks"]===n && flat(r,foe)<.3,"one shard per mark, around the rival"); assert(r.props["infected:radius"]>.8); }
        if (r?.props["infected:slam"]) slam??=sim.system.currentTick;
        assert(!sim.entities.some(e=>e.valid && marrow.holds(e.id)),"no bolts to carry home"); assert(!("infected:marrow" in foe.props),"a foreign mob has no such property");
        if (full && marrow.stacks(foe.id)===0) { snapped=i; assert.equal(sim.system.currentTick-slam,MARROW.slam,"the shards arrive with the snap"); hurt=sim.damage.filter(d=>d.target===foe && d.tick>=sim.system.currentTick-1).length; }
    }
    assert(snapped!==null && top===MARROW.stacks && before===MARROW.stacks,"it fills up and snaps ("+top+")"); assert(follow>5 && hurt>0);
    assert.equal(label(),"marrow snap"); assert(sim.particles.some(p=>p.name==="infected:marrow_burst"));
    sim.steps(MARROW.fly+2); assert.equal(ring(sim).length,0); assert.equal(marrow.mark(b,foe),false,"no new marks while it recovers");
    // Left alone the marks work loose, and none of the shards is left behind.
    sim.steps(MARROW.rest); marrow.clear(foe.id); assert(marrow.mark(b,foe)); foe.location={x:900,y:0,z:0}; sim.steps(MARROW.fade+5); assert.equal(marrow.stacks(foe.id),0); assert.equal(ring(sim).length,0);
    foe.location={x:.5,y:0,z:14.5}; mend(foe); sim.until(()=>marrow.stacks(foe.id)>=3,2000); foe.remove(); sim.steps(120); assert.equal(count(sim,ARROW)+ring(sim).length,0,"gone with their victim");
    // An interrupted snap: the shards swing back out.
    const other=sim.spawn("other:colossus",{x:.5,y:0,z:12},{hp:600,tall:3,radius:.8,still:true}); assert(marrow.mark(b,other,null,null,8)); marrow.draw(b,other); assert(ring(sim)[0].props["infected:slam"]); sim.steps(MARROW.slam+3); assert.equal(ring(sim)[0].props["infected:slam"],false); assert.equal(marrow.stacks(other.id),8); marrow.clear(b.id); assert.equal(ring(sim).length,0); other.remove();
    const cow=sim.spawn("minecraft:cow",{x:5,y:0,z:9},{hp:10}); assert.equal(marrow.mark(b,cow),false,"small fry is not worth it");
}
for (const name of Object.keys(RIVALS)) { // Our own bosses carry them in their model; the snap sends real bolts home.
    const sim=arena(dir,{seed:3}), b=sim.boss("skeleton_archer",{x:.5,y:0,z:.5}), e=sim.boss(name,{x:.5,y:0,z:16},180), {marrow,MARROW}=sim.module("archer.js"), worn=()=>e.props["infected:marrow"]; sim.steps(130);
    marrow.clear(e.id); for (let n=1;n<=3;n++) { assert(marrow.mark(b,e)); assert.equal(worn(),marrow.stacks(e.id)); assert(worn()>=n); sim.steps(MARROW.gap+1); }
    assert.equal(ring(sim).length,0); marrow.clear(e.id); assert.equal(worn(),0);
    e.props["infected:marrow"]=5; sim.steps(21); assert.equal(worn(),marrow.stacks(e.id),"left over from before a reload");
    marrow.clear(e.id); marrow.mark(b,e,null,null,8); assert.equal(worn(),8); assert(marrow.rip(b,e)); assert.equal(worn(),0);
    const home=sim.entities.filter(x=>x.valid && marrow.holds(x.id)); assert.equal(home.length,8); assert(home.every(x=>flat(x,e)<1.2)); sim.steps(MARROW.fly+2); assert(home.every(x=>!x.valid));
}
{ // Scatter: a solid close blow costs it half, it comes back together behind the attacker and shoots it in the back. Then it is spent.
    const {sim,b,foe,A,pose,label}=setup(6), {SCATTER}=A; let bolt=null;
    const calm=()=>{ mend(foe); return ["combat_idle","aim","reload_fast","walk","strafe_left","strafe_right","shoot_quick"].includes(pose()) && b.isOnGround; };
    const close=()=>{ foe.location={x:b.location.x,y:0,z:b.location.z+3}; };
    sim.until(calm,900); foe.location={x:b.location.x,y:0,z:b.location.z+16}; b.health.currentValue=400;
    b.applyDamage(30,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(2); assert(!pose().startsWith("scatter") && b.health.currentValue<=370,"not for a hit from afar");
    sim.steps(20); sim.until(calm,900); b.health.currentValue=400; close(); b.applyDamage(8,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(2); assert(!pose().startsWith("scatter"),"nor for a scratch");
    sim.steps(15); sim.until(calm,900); b.health.currentValue=400; close(); const side=Math.sign(b.location.z-foe.location.z), spot={...foe.location};
    b.applyDamage(40,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(1); assert.equal(pose(),"scatter_burst"); assert.equal(b.health.currentValue,380,"half of it went through loose bones"); assert.equal(label(),"scatter");
    b.applyDamage(200,{damagingEntity:foe,cause:"entityAttack"}); sim.until(()=>pose()==="scatter_form",40); foe.location=spot;
    assert(b.health.currentValue>=379 && Math.sign(b.location.z-foe.location.z)===-side && flat(b,foe)>3,"behind it: "+flat(b,foe).toFixed(1));
    sim.until(()=>pose()==="shoot_quick",30); const from=sim.system.currentTick; sim.steps(12); assert(sim.damage.some(d=>d.target===foe && d.tick>=from && d.options.damagingProjectile),"point blank");
    sim.steps(20); sim.until(calm,900); b.health.currentValue=400; close(); b.applyDamage(40,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(2); assert(b.health.currentValue<=360 && !pose().startsWith("scatter"),"once in "+SCATTER.cooldown);
}
{ // Boxed in on every side it reassembles where it fell, never inside a wall. A killing blow still kills.
    const {sim,b,foe,pose}=setup(7); sim.until(()=>["combat_idle","aim","reload_fast","shoot_quick","walk"].includes(pose()) && b.isOnGround,900);
    const c={x:Math.floor(b.location.x),z:Math.floor(b.location.z)}; sim.solid=(x,y,z)=>y<6 && Math.max(Math.abs(x-c.x),Math.abs(z-c.z))>=4; foe.location={x:c.x+.5,y:0,z:c.z+2.5}; b.location={x:c.x+.5,y:0,z:c.z-.5};
    b.applyDamage(40,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(1); assert.equal(pose(),"scatter_burst"); sim.steps(30); assert(Math.abs(b.location.x-c.x)<4.5 && Math.abs(b.location.z-c.z)<4.5);
    b.armor=null; b.health.currentValue=10; sim.steps(12); b.applyDamage(400,{damagingEntity:foe,cause:"entityAttack"}); sim.steps(2); assert(b.props["infected:dying"]);
}
// Against each of our own bosses both show up, and nothing is left over at the end.
const seen={};
for (const [name,fights] of Object.entries(RIVALS)) {
    const n=seen[name]={snap:0,scatter:0};
    for (let seed=1;seed<=fights;seed++) {
        const sim=arena(dir,{seed}), b=sim.boss("skeleton_archer",{x:.5,y:0,z:-7}), e=sim.boss(name,{x:.5,y:0,z:7},180), wand=sim.module("battle_tools.js").handleDuelWandHit, referee={id:"referee",sendMessage(){}};
        sim.steps(130); wand(referee,b); wand(referee,e); const poses=Object.keys(sim.module("archer_clips.js").ticks); let prev="";
        const over=x=>!x.valid || x.props["infected:dying"] && !x.props["infected:feigning"];
        for (let i=0;i<9000 && !over(b) && !over(e);i++) sim.tick(()=>{ const p=poses[b.props["infected:pose"]]; if (p!==prev) { if (p==="marrow_snap") n.snap++; if (p==="scatter_burst") n.scatter++; } prev=p; assert(b.location.y<25 && b.location.y>-1); });
        assert(over(b) || over(e)); sim.steps(320); assert.equal(sim.module("archer.js").marrow.count(),0,name+": marks cleaned up"); assert.deepEqual(sim.warnings,[]);
    }
    for (const k in n) n[k]=+(n[k]/fights).toFixed(1);
    assert(n.snap>=1 && n.scatter>=.5,name+": "+JSON.stringify(n));
}
console.log("PASS: Skeleton tricks; per fight "+Object.entries(seen).map(([k,n])=>`${k} ${n.snap} snaps, ${n.scatter} scatters`).join("; "));
