// Cross-boss contracts exercised with all four controllers registered.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const inspect={"archer.js":["states","start"],"golem.js":["states","start","wear","dropField","candidates"],"enderman.js":["states","start"]};
const sim=arena(dir,{inspect}), {combat}=sim.module("battle_sense.js"), {flow}=sim.module("fight_flow.js");
const tools=sim.module("battle_tools.js"), archer=sim.module("archer.js"), golem=sim.module("golem.js"), ender=sim.module("enderman.js");
const [z,a,g,e]=["zombie","skeleton_archer","iron_golem","enderman"].map((name,i)=>sim.boss(name,{x:i*90+.5,y:0,z:.5}));
sim.steps(140);
assert(combat.observe(a,g).anchored);
assert(combat.observe(e,a).ranged);
assert(combat.contest(g,z));
const actions=b=>flow.moves.get(b.typeId);
for (const [b,api,pose] of [[a,archer,"stagger"],[g,golem,"stun_start"],[e,ender,"guard_loop"]]) {
    const s=api.states.get(b.id);
    api.start(s,"combat_idle");
    s.sore=80;
    assert(actions(b).pin(b,60,z));
    assert.equal(s.action,pose);
    sim.steps(2);
    if (b===e) {
        assert.equal(s.sore,0);
        assert(!(b.buffs.resistance?.until>sim.system.currentTick));
    }
    actions(b).unpin(b);
    sim.steps(2);
    assert.notEqual(s.action,pose,"broken holds end promptly");
}
const gs=golem.states.get(g.id), es=ender.states.get(e.id);
golem.start(gs,"combat_idle"); ender.start(es,"combat_idle");
g.rot.y=0;
for (const x of [-6,6]) {
    e.location={x:g.location.x+x,y:0,z:g.location.z};
    golem.wear(gs,10,{damagingEntity:e});
    assert.equal(gs.wear[x<0?0:1],10);
}
gs.target=e;
flow.peek().locks.set(e.id,{});
assert(!golem.candidates(g).includes(e));
flow.peek().locks.delete(e.id);
golem.start(gs,"magnetic_execution");
assert.equal(tools.held.get(e.id),g.id);
assert.equal(es.lock,g);
golem.dropField(gs);
assert(!tools.held.has(e.id) && !es.lock);
let pokes=0;
const damage=a.applyDamage;
a.applyDamage=()=>{ pokes++; };
tools.provokeMutualAggro(a,g);
assert.equal(pokes,0);
a.applyDamage=damage;
const vanilla=sim.spawn("minecraft:zombie",{x:10,y:0,z:10},{hp:20});
vanilla.applyDamage=()=>{ assert(tools.isNudge(vanilla,a)); assert(!tools.isNudge(vanilla,g)); };
tools.provokeMutualAggro(vanilla,a);
const inf=sim.module("infection.js").infection;
assert(inf.infect(z,e));
assert(archer.marrow.mark(a,g));
sim.script("infected:heal","");
assert.equal(inf.stacks(e.id),0);
assert.equal(archer.marrow.stacks(g.id),0);
z.triggerEvent("infected:start_teleport");
z.triggerEvent("infected:start_slam");
assert(!z.groups.has("infected:teleport_active") && !z.props["infected:teleporting"]);
assert.deepEqual(sim.warnings,[]);
console.log("PASS: rival profiles, early unpin, magnetic capture, armor sides, nudges, rematch cleanup and slam handoff");
{
    const arena2=arena(dir), wand=arena2.module("battle_tools.js"), battle=arena2.module("battle_sense.js").combat;
    const ref={id:"ref",sendMessage(){}};
    const [first,far,second,near]=[0,20,18,2].map((x,i)=>arena2.boss(i%2?"skeleton_archer":"zombie",{x,y:0,z:0}));
    for (const b of [first,far,second,near]) wand.handleDuelWandHit(ref,b);
    arena2.steps(120);
    assert.equal(first.prey?.id,far.id,"the closer blue rival belongs to another duel");
    assert.equal(second.prey?.id,near.id);
    assert(!battle.allowed(first,near));
    far.health.currentValue=7;
    far.sore=null;
    assert(battle.finishable(first,far));
    battle.strike(first,far,80,{damagingEntity:first,cause:"entityAttack"});
    arena2.steps(3);
    assert(arena2.messages.some(m=>m.includes(battle.finisher(first)) && m.includes("7 damage")),"fatal sensor hit credited");
    arena2.script("infected:duel","clear");
    assert.equal(battle.pairs.size,0);
    assert(![...second.tags].some(t=>t.startsWith("im_duel")));
}
