// Extra knowledge about the bosses of this add-on, on top of what foe_sense.js sees in any opponent. A boss's entity properties say which pose it is in; this table says what that pose means:
//   open   it cannot answer for `ticks` more ticks (`tail`: helpless clips that always follow)
//   blow   a close hit, blast   a hit all around it, shot   a ranged attack, rush   a charge
// last: it drags everybody back in until then, so leaving with more ticks to go is pointless.
// hit: ticks from the start of the pose until it lands. reach: blocks. Pose numbers are append-only in every boss, and
// scripts/test_enderman_ai.cjs checks numbers, names and timings against the clip files.
const openingTell=(name,ticks,tail=0)=>({name,kind:"open",ticks,tail});
const threat=(name,kind,hit,reach)=>({name,kind,hit,reach});
export const TELLS={
    "infected:mutant_iron_golem":{
        35:threat("saw_slash_horizontal","blow",7,6), 36:threat("saw_slash_reverse","blow",5,6),
        103:threat("magnetic_execution","blast",17,11), 105:threat("rampage_kick","blow",7,6),
        108:threat("cannon_fire","shot",1,48), 109:threat("cannon_burst","shot",1,48),
        65:openingTell("crusher_impact",10,18), 23:openingTell("land_heavy",18), 47:openingTell("cannon_overheat",32), 49:openingTell("stagger_heavy",15), 50:openingTell("stun_start",15,48), 51:openingTell("stun_loop",28,20), 52:openingTell("stun_end",20),
        59:openingTell("rampage_wall_crash",26,10), 60:openingTell("rampage_recover",10), 66:openingTell("crusher_recover",18), 74:openingTell("grab_miss",7,6), 79:openingTell("overload_vent",30,10), 80:openingTell("overload_recover",10),
        93:openingTell("critical_malfunction",11), 110:openingTell("cannon_reload_body",13,7),
        25:threat("punch_heavy","blow",11,6), 27:threat("uppercut","blow",9,6), 32:threat("ground_slam","blow",13,7), 37:threat("saw_slash_vertical","blow",11,6.5),
        39:threat("saw_grind_start","blow",7,6), 42:threat("saw_spin","blow",8,7), 102:threat("saw_cyclone","blow",10,8),
        44:threat("cannon_charge_start","shot",24,48), 45:threat("cannon_charge_loop","shot",16,48), 81:threat("barrage_deploy","shot",19,48), 104:threat("furnace_death_ray","shot",16,40),
        55:threat("rampage_windup","rush",22,30), 57:threat("rampage_loop","rush",14,24), 63:threat("crusher_airborne","leap",18,24),
        76:{...threat("overload_start","blast",37,9.5),last:13}, 77:threat("overload_charge","blast",24,9.5) },
    "infected:mutant_skeleton_archer":{
        4:openingTell("bolt_storm_end",20), 20:openingTell("idle_bone_crack",46), 24:openingTell("knockback",15), 29:openingTell("recover",16), 30:openingTell("reload",36), 31:openingTell("reload_fast",20), 37:openingTell("stagger",30), 43:openingTell("victory",52),
        3:threat("arrow_rain","shot",23,40), 6:threat("bolt_storm_start","shot",18,40), 7:{...threat("charged_shot","shot",39,48),last:13}, 14:threat("harpoon_shot","shot",13,34), 28:threat("multi_shot","shot",11,40),
        46:{...threat("deadeye_aim","shot",40,60),last:13},
        50:threat("marrow_snap","blast",9,40), 52:threat("scatter_form","shot",14,40) },
    "infected:mutant_enderman":{
        57:threat("teleport_out","rush",17,32), 59:threat("teleport_dodge","rush",13,32),
        61:threat("teleport_strike","blow",7,6), 62:threat("teleport_uppercut","blow",9,6),
        63:threat("teleport_slam","blast",12,7), 92:threat("void_beam_start","shot",24,40),
        102:{...threat("void_explosion","blast",30,9),last:12},
        114:{name:"guard_loop",kind:"guard"}, 117:openingTell("guard_break",28), 118:openingTell("spell_break",32) },
};
// The zombie boss runs on flags. Each has a dangerous part and a recovery.
const ZOMBIE_FLAGS={
    throwing:[threat("throwing","shot",16,40),openingTell("throwing",32)],
    gripping:[threat("gripping","blow",12,5),openingTell("gripping",16)],
    slamming:[threat("slamming","blow",16,12),openingTell("slamming",36)],
    vortexing:[{...threat("vortexing","blast",36,13),last:9},openingTell("vortexing",52)],
    teleporting:[threat("teleporting","blow",34,7),openingTell("teleporting",30)], // it comes out of the blink swinging
    barraging:[{...threat("barraging","shot",69,40),last:13},openingTell("barraging",85)],
};
// {key, tell(age)} of the pose a rival is in right now, or null for mobs that give nothing away.
export function readRival(e) {
    if (e.typeId==="infected:mutant_zombie") {
        const flag=Object.keys(ZOMBIE_FLAGS).find(f=>e.getProperty("infected:"+f));
        if (flag==="teleporting") {
            const intent=e.getProperty("infected:blink_intent");
            if (intent===1) return {key:"retreat",tell:()=>undefined};
            if (intent===2) return {key:"dunk",tell:()=>({...threat("skydunk","leap",30,9),last:12})};
        }
        return {key:flag ?? "", tell:age=>flag?ZOMBIE_FLAGS[flag][age<=ZOMBIE_FLAGS[flag][0].hit?0:1]:undefined};
    }
    const table=TELLS[e.typeId];
    if (!table) return null;
    const pose=e.getProperty("infected:pose");
    return {key:String(pose), tell:()=>table[pose]};
}
