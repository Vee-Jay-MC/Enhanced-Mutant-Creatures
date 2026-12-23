// Small Bedrock stand-in for the golem and enderman tests: voxel floor and walls, gravity, health, properties.
const fs=require("node:fs"), path=require("node:path");
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const GOLEM_API="states,shots,waves,held,pools,start,run,decide,stun,MOVES,MELEE,SAW,GRAB,OVERLOAD,CRUSHER,BARRAGE,GUN,WEAK,PHASE,ticks,POSES,LOOPS,LAYERS,CUES,CONFLICTS,POINTS,DEATH,aimAngles,gunMuzzle,golemLabel,golems,bodyPoint,options,layer,launches,ON,RATES,launch,acquire,POISE,COMBO,STANDOFF,retreatSpot,muzzleAt";
module.exports=function create(dir,{seed=1,files=["golem_clips.js","golem.js"],names=GOLEM_API}={}) {
    const sim={solid:()=>false,lava:()=>false,entities:[],sounds:[],particles:[],damage:[],warnings:[],loaded:()=>true};
    let n=seed; // deterministic fights
    sim.random=()=>{ n=(n*1664525+1013904223)%4294967296; return n/4294967296; };
    const floor=p=>({x:Math.floor(p.x),y:Math.floor(p.y),z:Math.floor(p.z)});
    const cells=sim.cells=new Map(), cell=c=>c.x+","+c.y+","+c.z;
    const filled=p=>{ const c=floor(p); if (cells.has(cell(c))) return cells.get(cell(c)); return c.y<0 && !sim.pit?.(c.x,c.z) || sim.solid(c.x,c.y,c.z); };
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
                if (filled(p)) return {block:{location:c},faceLocation:{x:p.x-c.x,y:p.y-c.y,z:p.z-c.z}};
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
        playSound:name=>sim.sounds.push(name), spawnParticle:(name,at)=>sim.particles.push({name,at}),
        spawnEntity(typeId,at) { return sim.spawn(typeId,at,typeId.endsWith("_minion")?{families:["mutant_enderman","monster","mob"],hp:30,still:true}:{families:["inanimate"],hp:0,still:true}); }
    };
    let ids=0;
    sim.spawn=(typeId,location,{hp=20,tall=1.8,radius=.3,families=["mob"],still=false,mode="survival"}={})=>{
        const props={}, health={currentValue:hp,effectiveMax:hp,setCurrentValue(v){ this.currentValue=v; }};
        const e={id:typeId+"#"+ids++,typeId,location:{...location},dimension:dim,valid:true,tall,radius,families,still,props,health,effects:[],
            vel:{x:0,y:0,z:0},rot:{x:0,y:0},isOnGround:true,isInWater:false,isValid(){ return this.valid; },
            getProperty:k=>props[k],setProperty(k,v){ if (Number.isNaN(v)||v===undefined) throw new Error("bad property "+k); props[k]=v; (e.writes??=[]).push([sim.system.currentTick,k,v]); },
            getComponent:k=>k==="minecraft:health"?(hp?health:undefined):k==="minecraft:type_family"?{hasTypeFamily:f=>families.includes(f)}:undefined,
            getHeadLocation(){ return add(this.location,{x:0,y:tall*.9,z:0}); }, getRotation(){ return this.rot; }, setRotation(r){ this.rot=r; },
            getVelocity(){ return {...this.vel}; }, applyImpulse(v){ this.vel=add(this.vel,v); }, clearVelocity(){ this.vel={x:0,y:0,z:0}; },
            applyKnockback(v,lift){ this.vel={x:v.x,y:lift,z:v.z}; }, getGameMode:()=>e.mode, mode,
            teleport(p){ for (const k of "xyz") if (!Number.isFinite(p[k])) throw new Error("bad teleport"); this.location={...p}; this.vel={x:0,y:0,z:0}; },
            tryTeleport(p){ if (this.still || filled(p) || filled({...p,y:p.y+1}) ) return false; this.location={...p}; return true; },
            addEffect(id){ this.effects.push(id); }, removeEffect(){}, triggerEvent(){}, remove(){ this.valid=false; },
            applyDamage(amount,options){ sim.damage.push({tick:sim.system.currentTick,target:e,amount,options}); health.currentValue-=amount; if (health.currentValue<=0 && !e.immortal) e.valid=false; }};
        sim.entities.push(e);
        return e;
    };
    let loop, hurt, die, script;
    sim.system={currentTick:100,runInterval:f=>loop=f,afterEvents:{scriptEventReceive:{subscribe:f=>script=f}}};
    sim.held=new Map(); sim.arena={griefingEnabled:true,damageMultiplier:1,hpMultiplier:1};
    sim.duelDeaths=[]; sim.duels=new Map(); sim.scaled=[];
    const world={afterEvents:{entityHurt:{subscribe:f=>hurt=f},entityDie:{subscribe:f=>die=f}},sendMessage(){},getDimension:id=>id==="overworld"?dim:{getEntities:()=>[]}};
    const source=files.map(f=>fs.readFileSync(path.join(dir,f),"utf8")).join("\n");
    const math=Object.create(Math,{random:{value:()=>sim.random()}});
    for (const k of Object.getOwnPropertyNames(Math)) if (k!=="random") Object.defineProperty(math,k,{value:Math[k]});
    sim.api=Function("world","system","GameMode","EntityDamageCause","arenaState","applyBossScaling","getDuelPartner","handleDuelDeath","held","Math","console",
        source.replace(/^import .*;/gm,"").replaceAll("export ","")+
        "\nreturn {"+names+"};"
    )(world,sim.system,{creative:"creative",spectator:"spectator"},{entityAttack:"entityAttack",entityExplosion:"entityExplosion"},sim.arena,
        b=>sim.scaled.push(b.id),id=>sim.duels.get(id) ?? null,b=>sim.duelDeaths.push(b.id),sim.held,
        math,{warn:m=>sim.warnings.push(m)});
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
    sim.tick=(each)=>{
        sim.system.currentTick++;
        loop();
        for (const e of sim.entities) {
            if (!e.valid || e.still) continue;
            const v=e.vel, p=e.location;
            for (const k of ["x","z"]) if (!filled({...p,[k]:p[k]+v[k]+Math.sign(v[k])*e.radius,y:p.y+1.01})) p[k]+=v[k]; else v[k]=0;
            let y=p.y+v.y;
            if (v.y<=0) { const c={...p,y:y-.001}; if (filled(c)) { y=Math.floor(c.y)+1; v.y=0; e.isOnGround=true; } else e.isOnGround=false; }
            else { e.isOnGround=false; for (let h=p.y+e.tall;h<=y+e.tall+.2;h+=.2) if (filled({...p,y:Math.min(h,y+e.tall)})) { y=p.y; v.y=0; break; } }
            p.y=y;
            v.y=e.isOnGround?0:(v.y-.08)*.98; v.x*=e.isOnGround?.546:.91; v.z*=e.isOnGround?.546:.91;
        }
        each?.();
        if (sim.warnings.length) throw new Error(sim.warnings[0]);
    };
    sim.steps=(k,each)=>{ for (let i=0;i<k;i++) sim.tick(each); };
    sim.until=(test,max=400)=>{ for (let i=0;i<max;i++) { if (test()) return i; sim.tick(); } throw new Error("timed out: "+test); };
    sim.hurt=(b,amount,from,cause="entityAttack")=>{ b.health.currentValue-=amount; hurt({hurtEntity:b,damage:amount,damageSource:{damagingEntity:from,cause}}); };
    sim.die=b=>die({deadEntity:b});
    sim.script=(id,message="")=>script({id,message});
    return sim;
};
