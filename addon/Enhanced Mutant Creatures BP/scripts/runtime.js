import { world, system } from "@minecraft/server";

// All four controllers share discovery. Reconcile missed events without removing
// a valid boss when a dimension is temporarily unavailable.
const registry = new Map();
const realms = ["overworld", "nether", "the_end"];
let listening = false;
function rememberBoss({entity}) {
    if (entity?.isValid()) registry.get(entity.typeId)?.members.set(entity.id,entity);
}
function forgetBoss({removedEntityId}) {
    for (const entry of registry.values()) entry.members.delete(removedEntityId);
}
export function loadedBosses(type) {
    if (!listening && world.afterEvents.entityLoad && world.afterEvents.entityRemove && world.afterEvents.entitySpawn) {
        world.afterEvents.entityLoad.subscribe(rememberBoss);
        world.afterEvents.entitySpawn.subscribe(rememberBoss);
        world.afterEvents.entityRemove.subscribe(forgetBoss);
        listening = true;
    }
    let entry = registry.get(type);
    if (!entry) {
        entry = {members:new Map(), next:0};
        registry.set(type,entry);
    }
    if (!listening || system.currentTick >= entry.next) {
        entry.next = system.currentTick + 80 + registry.size;
        if (!listening) entry.members.clear();
        for (const name of realms) {
            try {
                for (const b of world.getDimension(name).getEntities({type})) entry.members.set(b.id,b);
            } catch (error) { warnOnce("Boss discovery",error); }
        }
    }
    for (const [id,b] of entry.members) if (!b.isValid()) entry.members.delete(id);
    return entry.members.values();
}

const warnings = new Map();
export function warnOnce(context,error) {
    const key = context + "/" + error?.name;
    if (system.currentTick < (warnings.get(key) ?? -1)) return;
    warnings.set(key,system.currentTick+200);
    console.warn(context+": "+error+"\n"+(error?.stack ?? ""));
}

const ranges = new WeakMap();
function heightRange(dim) {
    let limits=ranges.get(dim);
    if (!limits) {
        limits=dim.heightRange;
        if (limits) ranges.set(dim,limits);
    }
    return limits;
}
export function insideHeight(dim,p) {
    const limits = heightRange(dim);
    return Number.isFinite(p.y) && (!limits || (p.y >= limits.min && p.y < limits.max));
}
export function blockAt(dim,p) {
    if (!insideHeight(dim,p)) return undefined;
    try { return dim.getBlock(p); }
    catch (error) {
        if (error.name !== "LocationOutOfWorldBoundariesError") throw error;
    }
}
export function supportsFeet(block) {
    return !!block && !block.isAir && !block.isLiquid;
}
export function terrainRay(dim,p,dir,options) {
    if (!insideHeight(dim,p)) return undefined;
    const range = heightRange(dim);
    if (range && dir.y) {
        const edge = dir.y > 0 ? range.max : range.min;
        const distance = (edge-p.y)/dir.y - .001;
        if (distance <= 0) return undefined;
        if (distance < options.maxDistance) options = {...options,maxDistance:distance};
    }
    return dim.getBlockFromRay(p,dir,options);
}

// Only cosmetic emitters are sampled. Attack markers, hit detection and
// telegraphs always retain their original timing and positions.
let preset = "balanced";
export function setEffectPreset(value) { preset=value; }
export function cameraShake(entity,command) {
    if (preset==="performance") return;
    if (preset==="balanced") command=command.replace(/(add \S+ )([0-9.]+)/,(_,prefix,n)=>prefix+(Number(n)*.65).toFixed(3));
    try { entity.runCommand(command); } catch (error) { warnOnce("Camera shake",error); } // cosmetic: never cuts a move short
}
const detail = /(?:^|:)(?:basic_smoke_particle|golem_smoke|golem_tracer|ender_spark|bolt_impact|slam_dirt_crumble|ender_trail)$/;
const budgets = {performance:[3,24,32],balanced:[2,64,56],cinematic:[1,160,96]};
let frame = -1, emitted = 0, serial = 0, viewers = [], refresh = -1;
export function decorativeFx(mode,dim,name,p) {
    if (!detail.test(name)) return true;
    const [stride,limit,radius] = budgets[mode] ?? budgets.balanced;
    if (frame !== system.currentTick) { frame=system.currentTick; emitted=0; }
    if (++serial % stride || emitted >= limit) return false;
    if (world.getAllPlayers) {
        if (refresh <= frame) {
            refresh=frame+10;
            viewers=world.getAllPlayers().filter(e=>e.isValid()).map(e=>({dim:e.dimension.id,...e.location}));
        }
        if (!viewers.some(v=>v.dim===dim.id && (v.x-p.x)**2+(v.y-p.y)**2+(v.z-p.z)**2<=radius*radius)) return false;
    }
    emitted++;
    return true;
}

// The Zombie's whole-body clips, played by its animation controller: infected:rage_move value, length in ticks.
// playAnimation() would add them on top of the run or idle pose and bend the body twice. The Zombie neither walks nor
// swings until one is over.
export const RAGE_CLIPS={rage_counter:[1,19],rage_eruption:[2,22],rage_rush:[3,23],rage_pursuit:[4,26],rage_grapple:[5,28],victory:[6,56],rise:[7,46],boss_grab:[8,46],boss_climb:[9,68]};
const posing=new Map();
export function strikePose(b,name) {
    const [move,length]=RAGE_CLIPS[name], until=system.currentTick+length;
    posing.set(b.id,until);
    b.triggerEvent("infected:start_rage");
    b.setProperty("infected:rage_move",move);
    system.runTimeout(()=>{
        if (posing.get(b.id)!==until) return;
        posing.delete(b.id);
        try { if (b.isValid() && b.getProperty("infected:rage_move")) b.triggerEvent("infected:finish_rage"); } catch (err) { warnOnce("Zombie pose",err); }
    },length);
}
// The other bosses play their victory through their own pose driver, which registers here: type -> (boss)=>void.
// They finish the current move first, so nothing is layered and no attack is cut off.
export const cheers=new Map();
export const CHEER_WAIT=120;
// Also ends a pose whose timer was lost to a reload.
export function isPosing(b) {
    if (!b.getProperty("infected:rage_move")) return false;
    if ((posing.get(b.id) ?? 0)>system.currentTick) return true;
    b.triggerEvent("infected:finish_rage");
    return false;
}
