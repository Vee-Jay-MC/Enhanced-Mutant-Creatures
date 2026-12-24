import { system } from "@minecraft/server";
import { combat } from "./battle_sense.js";
import { flow } from "./fight_flow.js";
import { cheers, strikePose, isPosing, warnOnce } from "./runtime.js";
import { triggerOverdrive } from "./overdrive.js";
import { clinch } from "./boss_grapple.js";

// Once per fight the killing blow only seems to land. The Zombie plays its real death scene (infected:dying is set, so
// rivals drop it and celebrate), a hand twitches, and it bursts back up into a grab, in overdrive. The entity events
// infected:play_dead and infected:finish_feign swap its behavior; infected:undying says whether it still has it in it.
export const FEIGN={
    cheer:14,                  // ticks until the rival starts celebrating
    twitch:62,                 // the rise clip starts (the death clip is 58 long)
    wake:32, leap:33, grab:40, // ticks into the rise clip: rivals see it is alive, it jumps, its hands reach out
    reach:13,                  // how far it leaps for a victim; farther away it just rises and blasts everyone back
};
export const falseDeath=(()=>{
    const acts=new Map();
    const alive=e=>!!e?.isValid?.() && !e.getProperty?.("infected:dying") && (e.getComponent("minecraft:health")?.currentValue ?? 0)>0;
    const flat=(a,b)=>Math.hypot(a.location.x-b.location.x,a.location.z-b.location.z);
    const near=(b,e)=>alive(e) && e.dimension.id===b.dimension.id && combat.allowed(b,e) && flat(b,e)<=FEIGN.reach && Math.abs(b.location.y-e.location.y)<3;
    // find(b): whoever is worth jumping when the rival has walked off.
    function play(b,foe,find,helpers) {
        const act={foe}, dim=b.dimension;
        acts.set(b.id,act);
        b.getComponent("minecraft:health").setCurrentValue(1);
        const at=(n,fn)=>system.runTimeout(()=>{
            try { if (acts.get(b.id)===act && b.isValid() && b.getProperty("infected:feigning")) fn(); } catch (error) { warnOnce("False death",error); }
        },n);
        at(FEIGN.cheer,()=>{
            if (!alive(foe) || !combat.own(foe) || flow.moves.get(foe.typeId)?.target?.(foe)?.id && flow.moves.get(foe.typeId).target(foe).id!==b.id) return; // it has others to fight
            if (foe.typeId!==b.typeId) cheers.get(foe.typeId)?.(foe,60);
            else if (!isPosing(foe) && !["slamming","throwing","teleporting","vortexing","barraging","roaring"].some(k=>foe.getProperty("infected:"+k))) strikePose(foe,"victory");
        });
        at(FEIGN.twitch,()=>{
            strikePose(b,"rise");
            dim.playSound("infected.mutant.tinkle",b.location,{volume:1.2,pitch:.6});
        });
        for (const n of [4,12]) at(FEIGN.twitch+n,()=>dim.spawnParticle("infected:infection_spores",{...b.location,y:b.location.y+.6}));
        at(FEIGN.twitch+FEIGN.wake,()=>{
            act.foe=near(b,foe)?foe:find(b);
            if (!near(b,act.foe)) act.foe=null;
        });
        at(FEIGN.twitch+FEIGN.grab-2,()=>{
            b.setProperty("infected:dying",false);
            triggerOverdrive(b,helpers,!!act.foe); // the blast would throw its victim out of reach
            flow.risen(b,act.foe ?? foe);
        });
        // Turns toward its victim while it pushes itself up.
        for (let n=FEIGN.wake-10;n<=FEIGN.leap;n++) at(FEIGN.twitch+n,()=>{
            const e=act.foe ?? foe;
            if (!alive(e)) return;
            const want=-Math.atan2(e.location.x-b.location.x,e.location.z-b.location.z)*180/Math.PI, from=b.getRotation().y;
            b.setRotation({x:0,y:from+Math.max(-16,Math.min(16,(want-from+540)%360-180))});
        });
        for (let n=FEIGN.leap;n<FEIGN.grab;n++) at(FEIGN.twitch+n,()=>{
            const e=act.foe;
            if (!near(b,e)) return;
            const dx=e.location.x-b.location.x, dz=e.location.z-b.location.z, d=Math.hypot(dx,dz)||1, left=FEIGN.grab-n;
            const step=Math.max(0,d-2.4)/left, p=b.location;
            if (n===FEIGN.leap) dim.spawnParticle("infected:slam_dirt_debris",p);
            act.baseY??=p.y;
            const u=(n-FEIGN.leap+1)/(FEIGN.grab-FEIGN.leap), y=act.baseY+4*u*(1-u);
            b.tryTeleport({x:p.x+dx/d*step,y,z:p.z+dz/d*step},{checkForBlocks:true,keepVelocity:true});
        });
        at(FEIGN.twitch+FEIGN.grab,()=>{
            const e=act.foe;
            b.triggerEvent("infected:finish_feign");
            acts.delete(b.id);
            if (near(b,e)) clinch.attempt(b,e,helpers.getDamageScale(b),true);
        });
    }
    // The timer of the entity ended it: the script lost track in a reload.
    function finished(b,helpers) {
        if (!b.getProperty("infected:overdrive")) triggerOverdrive(b,helpers);
    }
    return {play,finished};
})();
