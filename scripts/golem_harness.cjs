// Small Bedrock stand-in for the golem and enderman tests: voxel floor and walls, gravity, health, properties.
const fs=require("node:fs"), path=require("node:path");
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const GOLEM_API="states,shots,waves,held,pools,start,run,decide,stun,MOVES,MELEE,SAW,GRAB,OVERLOAD,CRUSHER,BARRAGE,GUN,WEAK,PHASE,ticks,POSES,LOOPS,LAYERS,CUES,CONFLICTS,POINTS,DEATH,aimAngles,gunMuzzle,golemLabel,golems,bodyPoint,options,layer,launches,ON,RATES,launch,acquire,POISE,COMBO,STANDOFF,retreatSpot,muzzleAt,flow,combat";
// scripts: load several boss scripts side by side, each in its own scope (sim.apis), instead of `files`.
// arena: bosses hurt each other for real: hurt cooldown, resistance, hurt events, fatal hits (sim.fallen).
module.exports=function create(dir,{seed=1,files=["golem_clips.js","golem.js"],names=GOLEM_API,scripts=[{files,names}],arena=false}={}) {
    const sim={solid:()=>false,lava:()=>false,entities:[],sounds:[],particles:[],damage:[],warnings:[],loaded:()=>true};
    let n=seed; // deterministic fights
    sim.random=()=>{ n=(n*1664525+1013904223)%4294967296; return n/4294967296; };
    const floor=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
    const cells=sim.cells=new Map(), cell=c=>c.x+","+c.y+","+c.z;
    const filled=p=>{ const c=floor(p); if (cells.has(cell(c))) return cells.get(cell(c)); return c.y<0 && !sim.pit?.(c.x,c.z) || sim.solid(c.x,c.y,c.z); };
    // The face of cell c that a ray from outside enters through.
    const side=(from,d,c)=>{
        let face, last=-Infinity;
        for (const [k,low,high] of [["x","West","East"],["y","Down","Up"],["z","North","South"]]) {
            const t=d[k] && ((d[k]>0?c[k]:c[k]+1)-from[k])/d[k];
            if (d[k] && t>last) { last=t; face=d[k]>0?low:high; }
        }
        return face;
    };
    const dim=sim.dim={id:"overworld",
        getBlock(p) {
            if (!sim.loaded(p)) return undefined;
            const s=filled(p), c=floor(p), plant=!s && sim.plant?.(c.x,c.y,c.z);
            if (plant) return {isAir:false,isLiquid:false,typeId:plant};
            return {isAir:!s,isLiquid:false,typeId:sim.lava(c.x,c.y,c.z)?"minecraft:lava":s?sim.ground ?? "minecraft:stone":"minecraft:air",
                permutation:s,setType(){ cells.set(cell(c),false); },setPermutation(v){ cells.set(cell(c),v); }};
        },
        getBlockFromRay(from,d,{maxDistance}) {
            for (let k=0;k<=maxDistance;k+=.05) {
                const p={x:from.x+d.x*k,y:from.y+d.y*k,z:from.z+d.z*k}, c=floor(p);
                if (filled(p)) return {block:{location:c},face:side(from,d,c),faceLocation:{x:p.x-c.x,y:p.y-c.y,z:p.z-c.z}};
            }
        },
        getEntitiesFromRay(from,d,{maxDistance}) {
            const out=[];
            for (const e of sim.entities) if (e.valid) for (let k=0;k<=maxDistance;k+=.1) {
                const p={x:from.x+d.x*k,y:from.y+d.y*k,z:from.z+d.z*k};
                if (Math.hypot(p.x-e.location.x,p.z-e.location.z)<e.radius && p.y>=e.location.y && p.y<=e.location.y+e.tall) { out.push({entity:e,distance:k}); break; }
            }
            return out;
        },
        getEntities(q={}) {
            return sim.entities.filter(e=>e.valid && (!q.type || e.typeId===q.type) && !(q.excludeFamilies ?? []).some(f=>e.families.includes(f)) &&
                (!q.location || Math.hypot(e.location.x-q.location.x,e.location.y-q.location.y,e.location.z-q.location.z)<=q.maxDistance));
        },
        createExplosion(at,power,{source}={}) { // vanilla damage falloff
            for (const e of dim.getEntities({location:at,maxDistance:power*2})) {
                const k=1-Math.hypot(e.location.x-at.x,e.location.y-at.y,e.location.z-at.z)/(power*2);
                if (e.families.includes("inanimate") || e===source || k<=0) continue;
                e.applyDamage((k*k+k)*3.5*power*2+1,{damagingEntity:source,cause:"entityExplosion"});
            }
            return true;
        },
        playSound:name=>sim.sounds.push(name), spawnParticle:(name,at)=>sim.particles.push({name,at}),
        spawnEntity(typeId,at) { return sim.spawn(typeId,at,typeId.endsWith("_minion")?{families:["mutant_enderman","monster","mob"],hp:30,still:true}:{families:["inanimate"],hp:0,still:true}); }
    };
    let ids=0;
    sim.spawn=(typeId,location,{hp=20,tall=1.8,radius=.3,families=["mob"],still=false,mode="survival"}={})=>{
        const props={}, health={currentValue:hp,effectiveMax:hp,setCurrentValue(v){ this.currentValue=v; }};
        const e={id:typeId+"#"+ids++,typeId,location:{...location},dimension:dim,valid:true,tall,radius,families,still,props,health,effects:[],
            vel:{x:0,y:0,z:0},rot:{x:0,y:0},isOnGround:true,isInWater:false,isValid(){ return this.valid; },
            hasComponent(k){ return k==="minecraft:projectile" && !!e.projectile; },getProperty:k=>props[k],setProperty(k,v){ if (Number.isNaN(v)||v===undefined) throw new Error("bad property "+k); props[k]=v; (e.writes??=[]).push([sim.system.currentTick,k,v]); },
            getComponent:k=>k==="minecraft:health"?(hp?health:undefined):k==="minecraft:type_family"?{hasTypeFamily:f=>families.includes(f)}:k==="minecraft:projectile" && e.projectile?e.projectile:undefined,
            getHeadLocation(){ return add(this.location,{x:0,y:tall*.9,z:0}); }, getRotation(){ return this.rot; }, setRotation(r){ this.rot=r; },
            getVelocity(){ return {...this.vel}; }, applyImpulse(v){ this.vel=add(this.vel,v); }, clearVelocity(){ this.vel={x:0,y:0,z:0}; },
            runCommand(c){ if (/(^|\s)-?\.\d/.test(c)) throw new Error("CommandError: bare decimal in "+c); }, // the game rejects ".2"
            applyKnockback(v,lift,strength,y){ this.vel=typeof v==="number"?{x:v*strength,y,z:lift*strength}:{x:v.x,y:lift,z:v.z}; }, getGameMode:()=>e.mode, mode,
            teleport(p){ for (const k of "xyz") if (!Number.isFinite(p[k])) throw new Error("bad teleport"); this.location={...p}; this.vel={x:0,y:0,z:0}; },
            tryTeleport(p){ if (this.still || filled(p) || filled({...p,y:p.y+1}) ) return false; this.location={...p}; return true; },
            addEffect(id,ticks,{amplifier=0}={}){ this.effects.push(id); if (id==="resistance") this.armor={until:sim.system.currentTick+ticks,part:Math.max(0,1-.2*(amplifier+1))}; }, removeEffect(id){ if (id==="resistance") this.armor=null; }, triggerEvent(){}, remove(){ this.valid=false; },
            applyDamage(amount,options){ if (arena) return wound(e,amount,options); sim.damage.push({tick:sim.system.currentTick,target:e,amount,options}); health.currentValue-=amount; if (health.currentValue<=0 && !e.immortal) e.valid=false; }};
        sim.entities.push(e);
        return e;
    };
    const loops=[], hurts=[], dies=[], calls=[], wounds=[], each=(list,...a)=>list.forEach(f=>f(...a)), loop=()=>each(loops);
    // Within ten ticks of a hit only the part of a heavier one that exceeds it counts.
    function wound(e,amount,options) {
        const now=sim.system.currentTick, from=options?.damagingEntity, armor=e.armor && now<=e.armor.until?e.armor.part:1;
        if (e.fallen || !e.valid || from && from!==e && !sim.sensors && e.typeId.startsWith("infected:") && from.families.includes(e.families[0])) return;
        const fresh=now>=(e.sore?.until ?? 0), part=fresh?amount:amount-e.sore.amount;
        if (part<=0) return;
        e.sore={until:fresh?now+10:e.sore.until,amount};
        const dealt=part*armor;
        sim.damage.push({tick:now,target:e,amount:dealt,options});
        if (e.health.currentValue-dealt<=0 && !e.immortal && sim.fatal) return sim.fatal(e,options);
        if (e.health.currentValue-dealt<=0 && !e.immortal) { e.fallen=true; (sim.fallen??=[]).push(e); if (e.typeId.startsWith("infected:mutant")) e.props["infected:dying"]=true; else e.valid=false; return; }
        e.health.currentValue-=dealt;
        wounds.push({hurtEntity:e,damage:dealt,damageSource:{damagingEntity:from,damagingProjectile:options?.damagingProjectile,cause:options?.cause ?? "entityAttack"}});
    }
    const delayed=new Map();
    sim.system={currentTick:100,runTimeout(fn,n){const at=sim.system.currentTick+n; if(!delayed.has(at)) delayed.set(at,[]); delayed.get(at).push(fn);},runInterval:f=>loops.push(f),afterEvents:{scriptEventReceive:{subscribe:f=>calls.push(f)}}};
    sim.held=new Map(); sim.arena={griefingEnabled:true,damageMultiplier:1,hpMultiplier:1};
    sim.duelDeaths=[]; sim.duels=new Map(); sim.scaled=[];
    const world={afterEvents:{entityHurt:{subscribe:f=>hurts.push(f)},entityDie:{subscribe:f=>dies.push(f)}},sendMessage(){},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
    sim.world=world;
    const math=Object.create(Math,{random:{value:()=>sim.random()}});
    for (const k of Object.getOwnPropertyNames(Math)) if (k!=="random") Object.defineProperty(math,k,{value:Math[k]});
    sim.apis=scripts.map(({files,names})=>Function("world","system","GameMode","EntityDamageCause","arenaState","applyBossScaling","getDuelPartner","handleDuelDeath","held","Math","console",
        ["battle_sense.js","runtime.js","fight_flow.js",...new Set(["rival_tells.js",...files])].map(f=>fs.readFileSync(path.join(dir,f),"utf8")).join("\n").replace(/^import .*;/gm,"").replaceAll("export ","")+
        "\nreturn {"+names+"};"
    )(world,sim.system,{creative:"creative",spectator:"spectator"},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},sim.arena,
        b=>sim.scaled.push(b.id),id=>sim.duels.get(id) ?? null,b=>sim.duelDeaths.push(b.id),sim.held,
        math,{warn:m=>sim.warnings.push(m)}));
    sim.api=sim.apis[0];
    sim.golem=(at={x:.5,y:0,z:.5})=>{
        const b=sim.spawn("infected:mutant_iron_golem",at,{hp:1800,tall:4.9,radius:1.2,families:["mutant_iron_golem","mob"]});
        Object.assign(b.props,{"infected:emerging":true,"infected:dying":false,"infected:enraged":false,"infected:critical":false,"infected:reset":false});
        return b;
    };
    // A golem that is past its spawn sequence and already fighting `target`.
    sim.ready=(b,target,phase=0)=>{
        b.props["infected:emerging"]=false; b.props["infected:enraged"]=phase>0; b.props["infected:critical"]=phase>1;
        loop();
        const s=sim.api.states.get(b.id);
        Object.assign(s,{target,engaged:true});
        return s;
    };
    sim.tick=(after)=>{
        sim.system.currentTick++;
        for(const fn of delayed.get(sim.system.currentTick)??[]) fn();
        delayed.delete(sim.system.currentTick);
        loop();
        for (const w of wounds.splice(0)) if (w.hurtEntity.valid) each(hurts,w);
        for (const e of sim.entities) {
            if (!e.valid || e.still) continue;
            const v=e.vel, p=e.location;
            for (const k of ["x","z"]) if (!filled({...p,[k]:p[k]+v[k]+Math.sign(v[k])*e.radius,y:p.y+1.01})) p[k]+=v[k]; else v[k]=0;
            let y=p.y+v.y;
            if (v.y<=0) { const c={...p,y:y-.001}; if (filled(c)) { y=Math.floor(c.y)+1; while (y<p.y && filled({...p,y})) y++; v.y=0; e.isOnGround=true; } else e.isOnGround=false; }
            else { e.isOnGround=false; for (let h=p.y+e.tall;h<=y+e.tall+.2;h+=.2) if (filled({...p,y:Math.min(h,y+e.tall)})) { y=p.y; v.y=0; break; } }
            p.y=y;
            v.y=e.isOnGround?0:(v.y-.08)*.98; v.x*=e.isOnGround?.546:.91; v.z*=e.isOnGround?.546:.91;
        }
        after?.();
        if (sim.warnings.length) throw new Error(sim.warnings[0]);
    };
    sim.steps=(k,each)=>{ for (let i=0;i<k;i++) sim.tick(each); };
    sim.until=(test,max=400)=>{ for (let i=0;i<max;i++) { if (test()) return i; sim.tick(); } throw new Error("timed out: "+test); };
    sim.hurt=(b,amount,from,cause="entityAttack")=>{ b.health.currentValue-=amount; each(hurts,{hurtEntity:b,damage:amount,damageSource:{damagingEntity:from,cause}}); };
    sim.die=(b,source)=>each(dies,{deadEntity:b,damageSource:source});
    sim.script=(id,message="",sourceEntity)=>each(calls,{id,message,sourceEntity});
    return sim;
};
