// Balance report: wand duels between all four bosses with the whole pack loaded. COUNTS=40 runs a wider sweep and prints every
// pairing; PAIR=zombie-enderman limits it to one, so a sweep can run them side by side. The Zombie's walking and swings are a stand-in (see arena_harness.cjs), so its three rows are approximate.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const arena=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"arena_harness.cjs")).find(f=>fs.existsSync(f)));
const SEEDS=+process.env.COUNTS || 10, LIMIT=9000, NAMES=["zombie","skeleton_archer","iron_golem","enderman"];
function duel(first,second,seed) {
    const sim=arena(dir,{seed}), side=seed%2?1:-1, wand=sim.module("battle_tools.js").handleDuelWandHit, referee={id:"referee",sendMessage(){}};
    const pair=[sim.boss(first,{x:.5,y:0,z:.5-7*side},side>0?0:180),sim.boss(second,{x:.5,y:0,z:.5+7*side},side>0?180:0)];
    sim.steps(130);
    for (const e of pair) wand(referee,e);
    const from=sim.system.currentTick, down=e=>e.props["infected:dying"] && !e.props["infected:feigning"];
    while (!pair.some(down) && sim.system.currentTick-from<LIMIT) sim.tick();
    const winner=pair.find(e=>!down(e));
    return {time:(sim.system.currentTick-from)/20,won:pair.map(e=>pair.some(down) && !down(e)),left:pair.some(down) && winner?winner.health.currentValue/winner.health.effectiveMax:1};
}
const rows=[];
for (let i=0;i<4;i++) for (let k=i+1;k<4;k++) {
    if (process.env.PAIR && process.env.PAIR!==NAMES[i]+"-"+NAMES[k]) continue;
    const list=Array.from({length:SEEDS},(_,n)=>duel(NAMES[i],NAMES[k],n+1)), times=list.map(o=>o.time).sort((a,b)=>a-b);
    const row={name:NAMES[i]+" vs "+NAMES[k],wins:[0,1].map(n=>list.filter(o=>o.won[n]).length),draws:list.filter(o=>!o.won.includes(true)).length,time:times[SEEDS>>1],slowest:times.at(-1),left:list.reduce((n,o)=>n+o.left,0)/SEEDS};
    rows.push(row);
    if (process.env.COUNTS) console.log(row.name.padEnd(30),"wins",row.wins.join("-"),"draws",row.draws,"median",row.time.toFixed(0)+"s","slowest",row.slowest.toFixed(0)+"s","winner has",(row.left*100).toFixed(0)+"%");
}
for (const r of rows) {
    assert.equal(r.draws,0,r.name+": every duel ends");
    assert(r.wins.every(n=>n>=SEEDS*.1),`${r.name}: both sides can win, got ${r.wins.join("-")}`);
    assert(r.time>30 && r.slowest<450,`${r.name}: ${r.time.toFixed(0)} s, slowest ${r.slowest.toFixed(0)} s`);
    assert(r.left<.5,r.name+": no walkovers");
}
console.log("PASS: boss matchups "+rows.map(r=>r.name.replace("skeleton_archer","skeleton").replace("iron_golem","golem")+" "+r.wins.join("-")).join(", "));
