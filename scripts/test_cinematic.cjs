// The fight director (fight_flow.js) with the whole pack loaded: turns, clashes, hit-stop, wall splats, knockdowns,
// stamina, the second wind and locked struggles, in every pairing of our four bosses.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const NAMES=["zombie","skeleton_archer","iron_golem","enderman"], MELEE=new Set(["zombie","iron_golem","enderman"]);
const down=e=>e.props["infected:dying"] && !e.props["infected:feigning"];
const phased=e=>e.groups.has("infected:phase_normal") || e.groups.has("infected:phase_enraged");

function duel(first,second,seed,{limit=9000,lock}={}) {
    const sim=arena(dir,{seed}), side=seed%2?1:-1, wand=sim.module("battle_tools.js").handleDuelWandHit, referee={id:"referee",sendMessage(){}};
    const flow=sim.module("fight_flow.js").flow, stats={clashes:0,winds:new Map(),turns:0,holders:new Set(),locks:0,thrown:0,stops:0,frozenTicks:0,longest:0,
        swings:0,onTurn:0,resets:0,lockDowns:0};
    if (lock!==undefined) flow.FLOW.lock.chance=lock;
    const clash=flow.clash; flow.clash=(a,b)=>{ stats.clashes++; return clash(a,b); };
    const roared=flow.roared; flow.roared=b=>{ stats.winds.set(b.id,(stats.winds.get(b.id) ?? 0)+1); return roared(b); };
    // Whose turn it was when an attack began: with turns, the side holding the initiative throws most of them.
    const swing=flow.swing; flow.swing=(b,f,cost)=>{ const p=[...flow.peek().pairs.values()][0]; if (p?.phase==="fight") { stats.swings++; if (p.turn===b.id) stats.onTurn++; } return swing(b,f,cost); };
    const pair=[sim.boss(first,{x:.5,y:0,z:.5-7*side},side>0?0:180),sim.boss(second,{x:.5,y:0,z:.5+7*side},side>0?180:0)];
    sim.steps(130);
    for (const e of pair) wand(referee,e);
    const from=sim.system.currentTick;
    let turn=null, phase=null, seen=new Set(), held=new Map(), ending=[];
    while (!pair.some(down) && sim.system.currentTick-from<limit) {
        sim.tick();
        const {pairs,locks}=flow.peek(), p=[...pairs.values()][0];
        if (p?.phase==="fight" && p.turn!==turn) { turn=p.turn; stats.turns++; stats.holders.add(turn); }
        if (p?.phase==="reset" && phase!=="reset") stats.resets++;
        phase=p?.phase;
        const live=new Set(locks.values());
        for (const l of live) if (!seen.has(l)) { seen.add(l); stats.locks++; ending.push(l); }
        // A struggle that ends: whoever lost is knocked down within a moment.
        for (const l of ending.filter(l=>!live.has(l))) { ending.splice(ending.indexOf(l),1); l.endedAt=sim.system.currentTick; l.check=true; }
        for (const l of seen) if (l.check && sim.system.currentTick-l.endedAt===14) {
            l.check=false;
            if ([l.a,l.b].some(e=>(flow.peek().fighters.get(e.id)?.shaken ?? -1)>=l.endedAt-1)) stats.lockDowns++; // down, or a stagger if it was just down
        }
        // An unbroken stretch out of the fight: a stunlock, or the Zombie stuck holding back.
        for (const e of pair) {
            const out=e.props["infected:hitstop"] || e.typeId.endsWith("zombie") && !phased(e) && !e.props["infected:rage_move"] &&
                !["slamming","vortexing","barraging","teleporting","throwing","roaring"].some(k=>e.props["infected:"+k]);
            held.set(e.id,out?(held.get(e.id) ?? 0)+1:0);
            stats.longest=Math.max(stats.longest,held.get(e.id));
            if (e.props["infected:hitstop"]) stats.frozenTicks++;
        }
    }
    stats.stops=pair.reduce((n,e)=>n+(e.writes ?? []).filter(([,k,v])=>k==="infected:hitstop" && v===true).length,0);
    stats.thrown=sim.damage.filter(d=>pair.includes(d.target) && d.options?.cause==="flyIntoWall").length;
    const winner=pair.find(e=>!down(e));
    sim.steps(10); // a freeze from the last blow runs out
    const hitstopLeft=pair.some(e=>!down(e) && e.props["infected:hitstop"]);
    if (pair.some(down) && winner?.typeId.endsWith("zombie")) { sim.steps(120); stats.zombieBack=phased(winner) || !!winner.props["infected:rage_move"]; }
    assert.deepEqual(sim.warnings,[],first+" vs "+second+": no script errors");
    return {sim,flow,pair,stats,ended:pair.some(down),time:(sim.system.currentTick-from)/20,hitstopLeft};
}

// Every pairing: the fight ends, turns go back and forth, blows land with a hit-stop that always lets go, nobody is
// stunlocked or left holding back, and a Zombie that wins gets its swing back.
const rows=[];
for (let i=0;i<4;i++) for (let k=i+1;k<4;k++) {
    const o=duel(NAMES[i],NAMES[k],i*4+k), s=o.stats, name=NAMES[i]+" vs "+NAMES[k];
    rows.push([name,o,s]);
    assert(o.ended,name+": the fight ends");
    assert(s.turns>=4 && s.holders.size===2,`${name}: the initiative changes hands (${s.turns} turns)`);
    assert(s.stops>=3,`${name}: heavy blows freeze both fighters (${s.stops})`);
    assert(!o.hitstopLeft,name+": every hit-stop lets go");
    assert(s.longest<140,`${name}: never out of the fight for long (${s.longest} ticks)`);
    for (const [,n] of s.winds) assert(n===1,name+": one second wind per boss");
    assert(s.resets>=1,name+": both back off between exchanges");
    if (!name.includes("skeleton")) assert(s.onTurn/s.swings>=.6,`${name}: the side with the initiative attacks (${s.onTurn}/${s.swings})`);
    if (s.zombieBack!==undefined) assert(s.zombieBack,name+": the winning Zombie walks and swings again");
}
assert(rows.some(([,,s])=>s.clashes>0),"blows meet in clashes "+rows.map(([n,,s])=>n+" "+s.clashes).join(", "));
assert(rows.some(([,,s])=>s.winds.size>0),"second winds happen");

// Locked struggles between two melee bosses start, sway and end in a throw that knocks the loser down.
{
    for (const [a,b] of [["iron_golem","enderman"],["zombie","iron_golem"],["zombie","enderman"]]) {
        let locks=0, downs=0;
        for (const seed of [1,2,3]) {
            const o=duel(a,b,seed,{limit:2400,lock:1});
            locks+=o.stats.locks; downs+=o.stats.lockDowns;
            // The sample may end mid-struggle with both fighters alive. Follow that lock through its deadline.
            if (!o.ended && o.flow.peek().locks.size) o.sim.steps(o.flow.FLOW.lock.ticks[1]+1);
            assert.equal(o.flow.peek().locks.size,0,"no struggle outlives the fight or its duration");
        }
        assert(locks>=1,`${a} and ${b} lock up`);
        assert(downs>=1,`${a} vs ${b}: the loser of a struggle is thrown down (${downs} of ${locks})`);
    }
    const o=duel("zombie","skeleton_archer",1,{limit:1800,lock:1});
    assert.equal(o.stats.locks,0,"the Skeleton never grapples");
}

// The user's own setup: bosses dropped next to each other with no wand or teams, two of them or all four at once.
for (const names of [["zombie","enderman"],NAMES]) {
    const sim=arena(dir,{seed:7}), bosses=names.map((n,i)=>sim.boss(n,{x:.5+Math.cos(i*6.283/names.length)*7,y:0,z:.5+Math.sin(i*6.283/names.length)*7},(i*360/names.length+90)%360));
    sim.steps(130);
    let last=sim.system.currentTick, gap=0, firstDown=null;
    const start=sim.system.currentTick, count=sim.damage.length;
    for (let i=0;i<9000 && firstDown===null;i++) {
        const before=sim.damage.length; sim.tick();
        if (sim.damage.slice(before).some(d=>bosses.includes(d.target) && bosses.includes(d.options?.damagingEntity))) last=sim.system.currentTick;
        gap=Math.max(gap,sim.system.currentTick-last);
        if (bosses.some(down)) firstDown=sim.system.currentTick;
    }
    const label=names.join(" + ");
    assert(sim.damage.length>count,label+": they fight");
    assert(firstDown!==null,`${label}: somebody falls within ${(9000/20)|0} s`);
    assert(gap<400,`${label}: no long lull (${gap} ticks)`);
    sim.steps(160);
    // It may be holding back for a moment just then (rage group, no pose), but not for long.
    const z=bosses.find(e=>e.typeId.endsWith("zombie") && !down(e));
    for (let i=0;z && i<100 && !phased(z);i++) sim.tick();
    if (z && !down(z)) assert(phased(z) || z.props["infected:rage_move"] || z.props["infected:roaring"],label+": the Zombie walks and swings again");
    assert.deepEqual(sim.warnings,[],label+": no script errors");
    console.log(`  ${label}: first fall after ${((firstDown-start)/20).toFixed(0)} s, longest lull ${gap} ticks`);
}

// Wall splats: thrown into a wall, once; never in the open; never a braced Golem that is barely moved.
{
    const throwInto=(wall,victimName)=>{
        const sim=arena(dir,{seed:5}), combat=sim.module("battle_sense.js").combat;
        if (wall) sim.solid=(x,y,z)=>z>=6 && z<=7 && y>=0 && y<6;
        const a=sim.boss("iron_golem",{x:.5,y:0,z:-2.5}), v=sim.boss(victimName,{x:.5,y:0,z:wall==="pinned"?4.6:.5},180);
        sim.steps(130);
        a.props["infected:dying"]=false;
        sim.damage.length=0;
        combat.strike(a,v,1,{damagingEntity:a,cause:"entityAttack"}); // whoever threw it
        combat.toss(v,0,1,8,.25);
        sim.steps(40);
        return sim.damage.filter(d=>d.target===v && d.options?.cause==="flyIntoWall").length;
    };
    assert.equal(throwInto(true,"enderman"),1,"a wall splat hits once");
    assert.equal(throwInto(false,"enderman"),0,"no splat in the open");
    assert.equal(throwInto("pinned","enderman"),1,"thrown while already against the wall");
}

// Knockdowns are rationed: a second one inside the window is only a stagger, a stagger right after another nothing.
{
    const sim=arena(dir,{seed:2}), flow=sim.module("fight_flow.js").flow;
    const e=sim.boss("enderman",{x:.5,y:0,z:.5}), g=sim.boss("iron_golem",{x:.5,y:0,z:6.5},180);
    sim.steps(140);
    assert(flow.react(e,"down",g),"knocked down");
    sim.steps(5);
    assert.equal(flow.react(e,"down",g),false,"no second knockdown straight after");
    const first=flow.peek().fighters.get(e.id).down;
    sim.steps(flow.FLOW.react.stagger);
    let again=false;
    for (let i=0;i<40 && !again;i++) { sim.steps(5); again=flow.react(e,"down",g); } // once it is back on its feet
    assert(again,"later it can stagger again");
    assert.equal(flow.peek().fighters.get(e.id).down,first,"only a stagger inside the knockdown window");
    assert(flow.opened(e),"a reaction leaves it open");
}

// Stamina: a flurry against one of our own leaves it winded, never against a stranger.
{
    const sim=arena(dir,{seed:3}), flow=sim.module("fight_flow.js").flow;
    const g=sim.boss("iron_golem",{x:.5,y:0,z:.5}), z=sim.boss("zombie",{x:.5,y:0,z:8.5},180), w=sim.spawn("minecraft:warden",{x:12,y:0,z:.5},{hp:500});
    flow.moves.set(g.typeId,{...flow.moves.get(g.typeId),target:()=>z}); flow.moves.set(z.typeId,{...flow.moves.get(z.typeId),target:()=>g});
    for (let i=0;i<20;i++) flow.swing(g,w,1);
    assert.notEqual(flow.plan(g,w)?.do,"rest","no rest against a rival of another add-on");
    for (let i=0;i<12;i++) flow.swing(g,z,1);
    assert.equal(flow.plan(g,z)?.do,"rest","winded after a flurry");
}

console.log("PASS: fight director "+rows.map(([n,o,s])=>`${n.replace("skeleton_archer","skeleton").replace("iron_golem","golem")} ${o.time.toFixed(0)}s/${s.turns} turns/${s.clashes} clashes/${s.stops} stops/${s.thrown} splats`).join(", "));
