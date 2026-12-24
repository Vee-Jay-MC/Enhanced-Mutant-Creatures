import { system } from "@minecraft/server";
import { combat } from "./battle_sense.js";
import { flow } from "./fight_flow.js";
import { rageStrike } from "./berserker.js";
import { infection } from "./infection.js";
import { cameraShake, strikePose, terrainRay, warnOnce } from "./runtime.js";
import { held } from "./battle_tools.js";

// The Zombie gets its hands on another boss. Clinch: clamp, bite, headbutt, hoist and hurl. Anything it cannot lift (the
// Golem, colossi of other add-ons) it climbs instead and pounds the head from the back. Beats are ticks of the clips
// boss_grab and boss_climb (models/Mutant Zombie/scripts/overhaul.py).
export const CLINCH={
    clamp:8, bite:17, butt:28, hoist:33, hurl:39, end:46,
    mount:8, pounds:[17,28,39], smash:51, off:55, down:66,
    cooldown:420, opening:140, chance:.5, reach:1.7,
    biteDamage:12, buttDamage:12, hurlDamage:14, poundDamage:9, smashDamage:18, drink:14,
    travel:9, lift:.5,
    breakFree:.08,             // share of its health it may lose to others before it has to let go
};
export const clinch=(()=>{
    const Z="infected:mutant_zombie";
    const RADIUS={[Z]:1.05,"infected:mutant_skeleton_archer":.68,"infected:mutant_iron_golem":1.2,"infected:mutant_enderman":.95};
    const holds=new Map(), ready=new Map();
    const now=()=>system.currentTick;
    const flat=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    const alive=e=>!!e?.isValid?.() && !e.getProperty?.("infected:dying") && (e.getComponent("minecraft:health")?.currentValue ?? 0)>0;
    const width=e=>RADIUS[e.typeId] ?? Math.min(1.6,Math.max(.6,(e.getHeadLocation().y-e.location.y)*.3));
    const gap=e=>RADIUS[Z]+width(e);
    // Bosses only: whatever is small enough for the Brutal Grapple stays its victim.
    const worthy=e=>e?.typeId!=="minecraft:player" && combat.bossy(e) && (combat.own(e) || (e.getComponent("minecraft:health")?.effectiveMax ?? 0)>100);
    function fits(b,e,extra=CLINCH.reach) {
        if (!alive(b) || !alive(e) || b.dimension.id!==e.dimension.id || !worthy(e) || !combat.allowed(b,e) || held.has(e.id) || flow.locked(e)) return false;
        const p=b.location, q=e.location, d=flat(p,q);
        if (d>gap(e)+extra || Math.abs(p.y-q.y)>1.6 || !e.isOnGround || e.getProperty?.("infected:emerging")) return false;
        return d<.2 || !terrainRay(b.dimension,{...p,y:p.y+1.6},{x:(q.x-p.x)/d,y:0,z:(q.z-p.z)/d},{maxDistance:d,includePassableBlocks:false});
    }
    const active=id=>holds.has(id);
    function begin(b,e,scale) {
        const climb=combat.mass(e)===0, clip=climb?"boss_climb":"boss_grab";
        holds.set(b.id,{b,e,climb,scale,at:now(),got:false,fails:0,lost:0,back:null});
        ready.set(b.id,now()+CLINCH.cooldown);
        strikePose(b,clip);
        b.setProperty("infected:gripping",true); // its roar and rage wait until the hold is over
        flow.swing(b,e,2);
        return climb?"Skull Breaker":"Boss Grapple";
    }
    // Returns the name of the move if one started. sure: out of its false death there is no hesitation.
    function attempt(b,e,scale,sure=false) {
        const t=now();
        if (holds.has(b.id) || b.getProperty("infected:roaring")) return null;
        if (!ready.has(b.id)) ready.set(b.id,t+CLINCH.opening);
        if (!sure && (t<ready.get(b.id) || !b.isOnGround || !fits(b,e) || Math.random()>=CLINCH.chance)) return null;
        return begin(b,e,scale);
    }
    function pin(h,left) {
        const e=h.e;
        if (combat.own(e)) return flow.moves.get(e.typeId)?.pin?.(e,left,h.b) ?? false;
        e.addEffect("slowness",6,{amplifier:6,showParticles:false});
        return true;
    }
    function letGo(h,recover=true) {
        if (holds.get(h.b.id)!==h) return;
        holds.delete(h.b.id);
        try { if (h.b.isValid()) h.b.setProperty("infected:gripping",false); } catch {}
        if (h.got) {
            if (held.get(h.e.id)===h.b.id) held.delete(h.e.id);
            try { if (h.e.isValid()) flow.moves.get(h.e.typeId)?.unpin?.(h.e); } catch (error) { warnOnce("Boss grapple",error); }
        }
        // Cut short: out of the pose at once.
        if (recover && h.b.isValid() && !h.b.getProperty("infected:dying") && [8,9].includes(h.b.getProperty("infected:rage_move"))) h.b.triggerEvent("infected:finish_rage");
    }
    // Its victim's friends beat it off, or the victim is gone.
    function drop(id) { for (const h of [...holds.values()]) if (h.b.id===id || h.e.id===id) letGo(h); }
    function reset(id) { drop(id); ready.delete(id); }
    const ahead=yaw=>({x:-Math.sin(yaw*Math.PI/180),z:Math.cos(yaw*Math.PI/180)});
    const bearing=(from,to)=>-Math.atan2(to.x-from.x,to.z-from.z)*180/Math.PI;
    const head=e=>e.getHeadLocation();
    function thud(h,at,big) {
        const dim=h.b.dimension;
        dim.spawnParticle("infected:slam_fist_impact",at);
        if (combat.stopped(h.e)) return; // impact already supplied the sound and shake
        dim.playSound("mace.heavy_smash_ground",at,{volume:big?2.4:1.6,pitch:big?.6:.85});
        cameraShake(h.b,`camerashake add @a[r=22] ${big?.34:.18} 0.2 positional`);
    }
    const blow=(h,power)=>rageStrike(h.b,h.e,power*h.scale);
    function put(h,e,spot,rotation) {
        if (flat(spot,e.location)<.03 && Math.abs(spot.y-e.location.y)<.03) { h.fails=0; return; }
        e.clearVelocity();
        if (e.tryTeleport(spot,{checkForBlocks:true,keepVelocity:false,...(rotation?{rotation}:{})})) h.fails=0; else h.fails++;
    }
    function grabbed(h) {
        const {b,e}=h;
        if (!fits(b,e,CLINCH.reach+.6) || !pin(h,(h.climb?CLINCH.off:CLINCH.hurl)-(now()-h.at))) return false;
        h.got=true; held.set(e.id,b.id);
        h.base=e.location.y; h.yaw=bearing(b.location,e.location);
        b.dimension.playSound("mob.irongolem.throw",e.location,{volume:1.8,pitch:.6});
        b.dimension.spawnParticle("infected:slam_dirt_crumble",e.location);
        return true;
    }
    function tickClinch(h,t) {
        const {b,e}=h, f=ahead(h.yaw), C=CLINCH;
        b.setRotation({x:0,y:h.yaw});
        if (t<C.hurl) {
            const u=t<C.hoist?0:(t-C.hoist)/(C.hurl-C.hoist), p=b.location;
            put(h,e,{x:p.x+f.x*(gap(e)+.15),y:h.base+.9*u,z:p.z+f.z*(gap(e)+.15)},{x:0,y:h.yaw+180});
        }
        const at={x:e.location.x-f.x*width(e),y:Math.min(head(e).y,b.location.y+3),z:e.location.z-f.z*width(e)};
        if (t===C.bite) {
            blow(h,C.biteDamage);
            infection.infect(b,e,2);
            const own=b.getComponent("minecraft:health");
            own.setCurrentValue(Math.min(own.effectiveMax,own.currentValue+C.drink));
            b.dimension.playSound("mob.ravager.bite",at,{volume:2.4,pitch:.6});
            b.dimension.spawnParticle("infected:infection_spores",at);
        } else if (t===C.butt) { blow(h,C.buttDamage); thud(h,at,false); }
        else if (t===C.hurl) {
            blow(h,C.hurlDamage);
            letGo(h,false);
            combat.toss(e,f.x,f.z,C.travel,C.lift);
            b.dimension.playSound("infected.mutant.hurl",e.location,{volume:2,pitch:.8});
            system.runTimeout(()=>{ try { if (alive(e)) flow.react(e,"down",b); } catch (error) { warnOnce("Boss grapple",error); } },6);
        }
    }
    function tickClimb(h,t) {
        const {b,e}=h, C=CLINCH;
        const yaw=e.getRotation().y, f=ahead(yaw), tall=head(e).y-e.location.y, perch={x:e.location.x-f.x*(width(e)+.35),y:e.location.y+Math.max(.3,tall*.9-2.3),z:e.location.z-f.z*(width(e)+.35)};
        if (t<C.off) {
            h.from??={...b.location};
            const u=Math.min(1,(t-C.mount)/6), k=u*u*(3-2*u), arc=Math.sin(Math.PI*u)*1.2;
            // It swings round the flank, never through the body.
            const side={x:-f.z*Math.sin(Math.PI*u)*1.6,z:f.x*Math.sin(Math.PI*u)*1.6};
            put(h,b,{x:h.from.x+(perch.x-h.from.x)*k+side.x,y:h.from.y+(perch.y-h.from.y)*k+arc,z:h.from.z+(perch.z-h.from.z)*k+side.z},{x:0,y:yaw});
            b.setRotation({x:0,y:yaw});
        }
        if (C.pounds.includes(t)) { blow(h,C.poundDamage); thud(h,head(e),false); infection.infect(b,e); }
        else if (t===C.smash) { blow(h,C.smashDamage); thud(h,head(e),true); b.dimension.spawnParticle("infected:golem_sparks",head(e)); }
        else if (t===C.off) {
            letGo(h,false);
            b.clearVelocity();
            b.applyImpulse({x:-f.x*.55,y:.35,z:-f.z*.55});
        }
    }
    system.runInterval(()=>{
        for (const h of [...holds.values()]) try {
            const {b,e}=h, t=now()-h.at;
            if (!alive(b) || !alive(e) || b.dimension.id!==e.dimension.id || !combat.allowed(b,e) || h.fails>=6) { letGo(h); continue; }
            if (t<CLINCH.clamp) { b.setRotation({x:0,y:bearing(b.location,e.location)}); continue; }
            if (!h.got && !grabbed(h)) { letGo(h); continue; } // whiffed
            if (h.lost>=b.getComponent("minecraft:health").effectiveMax*CLINCH.breakFree) { letGo(h); flow.react(b,"down",e); continue; }
            if (!pin(h,(h.climb?CLINCH.off:CLINCH.hurl)-t)) { letGo(h); continue; }
            (h.climb?tickClimb:tickClinch)(h,t);
        } catch (error) { letGo(h); warnOnce("Boss grapple",error); }
    },1);
    function hurt(b,amount) { const h=holds.get(b.id); if (h?.got) h.lost+=amount; }
    return {attempt,active,drop,reset,hurt,holds};
})();
