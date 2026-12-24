// Mob battles with the real boss scripts fighting each other. COUNTS=1 runs the full sweep and prints statistics.
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const dir=path.join(__dirname, "../addon/Enhanced Mutant Creatures BP/scripts");
const create=require([__dirname,path.join(process.cwd(),"scripts")].map(d=>path.resolve(d,"golem_harness.cjs")).find(f=>fs.existsSync(f)));
const health=name=>+process.env.HP || JSON.parse(fs.readFileSync(path.join(dir,`../entities/${name}.json`),"utf8"))["minecraft:entity"].components["minecraft:health"].max;
const ENDERMAN={type:"infected:mutant_enderman",hp:health("mutant_enderman"),tall:5.2,radius:.95,files:["enderman_clips.js","rival_tells.js","foe_sense.js","enderman.js"]};
const GOLEM={type:"infected:mutant_iron_golem",hp:1800,tall:4.9,radius:1.2,files:["golem_clips.js","golem.js"]};
const ARCHER={type:"infected:mutant_skeleton_archer",hp:480,tall:3.5,radius:.68,files:["boss_brain.js","archer_clips.js","archer.js"]};
const HELPLESS=/^(stun_|stagger_|guard_break|spell_break|knockback|hurt_|water_hurt|stagger)/;
const RANGED=/^(ender_(charge|blast|barrage)|void_(beam|vortex)|gravity_pull|summon|block_(pickup|hold|throw))/, FISTS=/^(jab_|punch_|double_p|backhand|uppercut|claw|hammer|stomp|kick|quad_barrage|cross_|four_arm|spinning|rising|crusher|ground_p|combo_finisher)/;
const spawn=(sim,k,at,yaw)=>{
    const b=sim.spawn(k.type,at,{hp:k.hp,tall:k.tall,radius:k.radius,families:[k.type.slice(9),"monster","mob"]});
    Object.assign(b.props,{"infected:emerging":true,"infected:dying":false,"infected:enraged":false,"infected:critical":false,"infected:reset":false});
    b.rot={x:0,y:yaw};
    return b;
};
// Vanilla style melee mob: walks up to its victim and hits it on a timer.
const brawler=(sim,type,at,{hp,power,every,speed,reach=2.6,tall=1.9,radius=.3,family="monster"})=>{
    const e=sim.spawn(type,at,{hp,tall,radius,families:[family,"mob"]});
    let next=0;
    e.mind=foe=>{
        if (!e.valid || !foe.valid || foe.fallen) return;
        const dx=foe.location.x-e.location.x, dz=foe.location.z-e.location.z, n=Math.hypot(dx,dz)||1, now=sim.system.currentTick;
        if (n>reach+foe.radius) { if (e.isOnGround) { e.vel.x=dx/n*speed; e.vel.z=dz/n*speed; } }
        else if (now>=next && Math.abs(foe.location.y-e.location.y)<3) { next=now+every; foe.applyDamage(power,{damagingEntity:e,cause:"entityAttack"}); }
    };
    return e;
};
// One fight. foes(sim) adds everything the Enderman has to beat; the fight ends when one side is gone.
function fight(seed,{rival,mobs,duel=false,limit=9000}) {
    const kinds=[ENDERMAN,...(rival?[rival]:[])];
    const sim=create(dir,{seed,arena:true,scripts:kinds.map(k=>({files:k.files,names:k===ENDERMAN?"states,READ,GIANT":"states"}))});
    if (process.env.BONUS) sim.apis[0].GIANT.bonus=+process.env.BONUS;
    if (process.env.BLIND) sim.apis[0].READ.notice=sim.apis[0].READ.punish=[0,0,0]; // to see what reading its rivals is worth
    const side=seed%2?1:-1, b=spawn(sim,ENDERMAN,{x:.5,y:0,z:.5-7*side},side>0?0:180), r=rival && spawn(sim,rival,{x:.5,y:0,z:.5+7*side},side>0?180:0);
    if (duel) { sim.duels.set(b.id,r.id); sim.duels.set(r.id,b.id); }
    sim.steps(100);
    const pack=mobs?mobs(sim):[], foes=[...pack,...(r?[r]:[])], from=sim.system.currentTick, out={seed,helpless:0,held:0,phases:[0,0,0],ticks:{},reacts:{},shown:new Set(),far:[],near:[]};
    let last="";
    while (sim.system.currentTick-from<limit) {
        for (const e of pack) e.mind(b);
        sim.tick();
        const s=sim.apis[0].states.get(b.id);
        if (b.fallen || foes.every(e=>e.fallen || !e.valid)) break;
        if (HELPLESS.test(s.action)) out.helpless++;
        const rank=b.props["infected:critical"]?2:b.props["infected:enraged"]?1:0; out.phases[rank]++;
        if (r) { const o=sim.apis[1].states.get(r.id); if (o && HELPLESS.test(o.action)) out.held++; }
        out.ticks[s.action]=(out.ticks[s.action]??0)+1;
        if (s.action!==last) { // how far away the target is when a shot leaves, and when it has teleported in
            const gap=s.target?Math.hypot(s.target.location.x-b.location.x,s.target.location.z-b.location.z):null;
            if (gap!==null && /^(ender_blast|ender_barrage|void_beam_loop|block_throw)/.test(s.action)) out.far.push(gap); if (gap!==null && last==="teleport_behind") out.near.push(gap);
            last=s.action; const k=/^(hurt|stagger_light|stagger_heavy|stun_start|guard_start|guard_break|spell_break)/.exec(last)?.[0]; if (k) out.reacts[k]=(out.reacts[k]??0)+1; }
    }
    { const s=sim.apis[0].states.get(b.id); for (const k of s?.shown.keys() ?? []) out.shown.add(k); }
    out.time=sim.system.currentTick-from;
    out.won=!b.fallen && foes.every(e=>e.fallen || !e.valid); out.drawn=!b.fallen && !out.won;
    out.left=b.fallen?0:b.health.currentValue/ENDERMAN.hp; out.rival=r?r.fallen?0:r.health.currentValue/rival.hp:foes.filter(e=>e.valid && !e.fallen).length/foes.length;
    out.dealt=sim.damage.filter(d=>d.options?.damagingEntity===b).reduce((n,d)=>n+d.amount,0); out.taken=sim.damage.filter(d=>d.target===b).reduce((n,d)=>n+d.amount,0);
    out.air=(out.ticks.fall??0)+(out.ticks.land_light??0)+(out.ticks.land_heavy??0);
    out.sim=sim; out.b=b; out.r=r;
    return out;
}
const mid=l=>[...l].sort((a,b)=>a-b)[l.length>>1];
function series(name,count,setup) {
    const list=Array.from({length:count},(_,i)=>fight(i+1,setup)), avg=f=>list.reduce((n,o)=>n+f(o),0)/count;
    const r={name,wins:avg(o=>+o.won),draws:avg(o=>+o.drawn),time:mid(list.map(o=>o.time))/20,helpless:avg(o=>o.helpless/o.time),held:avg(o=>o.held/o.time),
        dps:avg(o=>o.dealt/o.time*20),taken:avg(o=>o.taken/o.time*20),left:avg(o=>o.left),rival:avg(o=>o.rival),stagger:avg(o=>(o.reacts.stagger_light??0)+(o.reacts.stagger_heavy??0)),stun:avg(o=>(o.reacts.stun_start??0)+(o.reacts.guard_break??0)),guard:avg(o=>o.reacts.guard_start??0)};
    if (process.env.COUNTS) console.log(name.padEnd(16),Object.entries(r).slice(1).map(([k,v])=>k+" "+v.toFixed(2)).join("  "));
    return {...r,list};
}
const ring=(n,make)=>sim=>Array.from({length:n},(_,i)=>make(sim,{x:.5+9*Math.cos(i*6.283/n),y:0,z:.5+9*Math.sin(i*6.283/n)}));
const zombies=n=>ring(n,(sim,at)=>brawler(sim,"minecraft:zombie",at,{hp:20,power:3,every:20,speed:.11}));
const golems=n=>ring(n,(sim,at)=>brawler(sim,"minecraft:iron_golem",at,{hp:100,power:15,every:25,speed:.12,tall:2.7,radius:.7,family:"irongolem"}));
// The zombie boss leans on the game's own AI, so this is a stand-in with its health and its melee damage.
const zombie=ring(1,(sim,at)=>brawler(sim,"infected:mutant_zombie",at,{hp:640,power:15,every:28,speed:.16,reach:3.4,tall:3.9,radius:1.05,family:"mutant_zombie"}));

const N=+process.env.COUNTS>1?+process.env.COUNTS:30;
const FIGHTS={ golem:{rival:GOLEM}, golem_duel:{rival:GOLEM,duel:true}, archer:{rival:ARCHER}, archer_duel:{rival:ARCHER,duel:true}, zombie_boss:{mobs:zombie},
    zombies_12:{mobs:zombies(12)}, iron_golems_3:{mobs:golems(3)}, iron_golems_6:{mobs:golems(6)} };
if (process.env.COUNTS) for (const name of (process.env.ONLY ?? Object.keys(FIGHTS).join()).split(",")) series(name,N,FIGHTS[name]);
else {
    // Rival bosses: close fights with the golem, a clear but costly win over the smaller archer. Wide bounds, few seeds.
    const golem=series("golem",12,FIGHTS.golem), archer=series("archer",32,FIGHTS.archer), all=[...golem.list,...archer.list];
    assert(golem.wins>.05 && golem.wins<.9,"golem wins "+golem.wins); assert(golem.time>80 && golem.time<200,"golem time "+golem.time); assert(golem.left+golem.rival<.35,"golem fights are close");
    assert(archer.wins>=.6,"archer wins "+archer.wins); assert(archer.time>40 && archer.time<160); assert(archer.left<.7);
    assert(all.every(o=>!o.drawn),"every fight ends"); assert(golem.list.every(o=>o.phases.every(n=>n>10)) && [0,1,2].every(i=>golem.list.reduce((n,o)=>n+o.phases[i],0)/12>400),"every phase gets its time "+golem.list.map(o=>o.phases).join(" "));
    assert(golem.list.reduce((n,o)=>n+o.air/o.time,0)/12<.14,"it is not juggled"); assert(golem.helpless<.15 && archer.helpless<.15);
    for (const o of golem.list) if (!o.b.fallen) assert(o.taken>=ENDERMAN.hp-o.b.health.currentValue-1 && o.taken<=ENDERMAN.hp-o.b.health.currentValue+1 || Object.keys(o.ticks).some(a=>/^(stun|guard_break|stagger_heavy|spell_break)/.test(a)),"health lost is damage taken");
    assert(golem.stagger>=1.5 && golem.stagger<7,"staggers per golem fight "+golem.stagger); assert([...golem.list,...archer.list].some(o=>o.reacts.stun_start || o.reacts.guard_break),"stuns happen"); assert(archer.list.reduce((n,o)=>n+(o.reacts.spell_break??0),0)>=2,"the archer breaks spells"); assert(golem.guard+archer.guard>.2,"guards happen");
    // Rounds of close combat and rounds from afar share the screen, each begins with a teleport to where it belongs, and a fight shows most of what it can do.
    for (const [name,o,least] of [["golem",golem,26],["archer",archer,21]]) { const part=re=>o.list.reduce((n,f)=>n+Object.entries(f.ticks).reduce((m,[a,t])=>m+(re.test(a)?t:0),0)/f.time,0)/o.list.length, fists=part(FISTS), far=part(RANGED), kinds=o.list.reduce((n,f)=>n+f.shown.size,0)/o.list.length;
        if (process.env.SHOW) console.log(name,"fists",fists.toFixed(2),"ranged",far.toFixed(2),"kinds",kinds.toFixed(1),"far",mid(o.list.flatMap(f=>f.far)).toFixed(1),"near",mid(o.list.flatMap(f=>f.near)).toFixed(1));
        assert(fists>.15 && far>.15 && fists/far>.6 && fists/far<1.7,`${name}: blows ${fists}, ranged ${far}`); assert(kinds>=least,name+" kinds of attack "+kinds); assert(mid(o.list.flatMap(f=>f.far))>12); assert(mid(o.list.flatMap(f=>f.near))<7); }
    // Its own voice and void sounds all through the fights, never a wall of noise.
    const bank=JSON.parse(fs.readFileSync(path.join(process.cwd(),"addon/Enhanced Mutant Creatures RP/sounds/sound_definitions.json"),"utf8")).sound_definitions, heard=new Set();
    for (const o of all) { for (const n of o.sim.sounds) { heard.add(n); assert(!n.startsWith("infected.mutant.") || bank[n],n); }
        const voices=o.sim.sounds.filter(n=>/ender_(idle|growl|effort|hurt|pain|scream|roar)$/.test(n)).length/o.time*20, total=o.sim.sounds.filter(n=>/ender_/.test(n)).length/o.time*20;
        assert(voices>.15 && voices<1,"voices per second "+voices); assert(total<5,"sounds per second "+total); }
    for (const n of ["growl","effort","hurt","scream","roar","swing","hit","slam","step","warp_out","warp_in","charge","blast","bolt","burst","beam","beam_start","push","nova"]) assert(heard.has("infected.mutant.ender_"+n),n);
    // Mobs: packs lose, but iron golems leave their mark.
    for (const [name,least,most] of [["zombies_12",.7,1],["iron_golems_3",.4,.95],["iron_golems_6",.3,.95],["zombie_boss",.25,.9]]) { const r=series(name,3,FIGHTS[name]); assert.equal(r.wins,1,name); assert(r.left>=least && r.left<=most,name+" "+r.left); if (name==="zombie_boss") assert(mid(r.list.flatMap(f=>f.far))>7,"it shoots from afar even with somebody rushing at it"); }
    // Jumping between enemies stays inside the fight, however many monsters huddle in some cave nearby.
    { const sim=create(dir,{seed:2,files:ENDERMAN.files,names:"states,thickest,nextVictim"}), {api}=sim, b=spawn(sim,ENDERMAN,{x:.5,y:0,z:.5},0), g=spawn(sim,GOLEM,{x:.5,y:0,z:6.5},180); b.props["infected:emerging"]=false; sim.tick();
      for (let i=0;i<4;i++) sim.spawn("minecraft:zombie",{x:40+i,y:0,z:.5},{families:["monster","mob"]}); const s=api.states.get(b.id); s.target=g; s.visited=new Set(); assert.equal(api.thickest(s),g); assert.equal(api.nextVictim(s),g); assert.equal(api.nextVictim(s),g); }
    // Brace: a normal launch shoves it without lifting it; one heavy toss flies, the next soon after does not.
    { const sim=create(dir,{seed:4,files:ENDERMAN.files,names:"states,ticks,BRACE,VOICES,voice,might"}), {api}=sim, b=spawn(sim,ENDERMAN,{x:.5,y:0,z:.5},0); b.props["infected:emerging"]=false; sim.tick(); const s=api.states.get(b.id);
      const knock=y=>{ let top=0; const falls=[]; b.vel={x:0,y,z:.5}; const z=b.location.z; sim.steps(40,()=>{ top=Math.max(top,b.location.y); falls.push(s.action==="fall"); }); return {top,fell:falls.includes(true),moved:b.location.z-z}; };
      let k=knock(.5); assert(!k.fell && k.top<.7 && k.moved>.5,JSON.stringify(k)); k=knock(.8); assert(k.fell && k.top>1.5); sim.steps(30); k=knock(.8); assert(!k.fell && k.top<1.1,JSON.stringify(k));
      // One throat: a groan never cuts into a roar, a roar cuts into anything.
      const said=()=>sim.sounds.splice(0).map(n=>n.slice(16)).filter(n=>api.VOICES[n]); s.hush=0; said(); api.voice(s,"ender_hurt"); api.voice(s,"ender_effort"); api.voice(s,"ender_roar"); api.voice(s,"ender_scream"); assert.deepEqual(said(),["ender_hurt","ender_roar"]);
      const big=hp=>api.might(sim.spawn("x:y",{x:50,y:0,z:0},{hp})); assert.equal(big(20),1); assert.equal(big(480),1); assert(big(640)>1 && big(640)<1.2 && big(1800)>1.6); assert.equal(api.might(sim.spawn("minecraft:player",{x:50,y:0,z:0},{hp:9999})),1); sim.arena.hpMultiplier=2; assert.equal(big(960),1); }
    console.log(`PASS: Enderman mob battles: ${Math.round(golem.wins*100)}% wins over the golem in ${Math.round(golem.time)} s, ${Math.round(archer.wins*100)}% over the archer, mob packs, bracing, voices and sounds`);
}
