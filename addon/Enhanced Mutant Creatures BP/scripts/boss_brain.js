import { GameMode } from "@minecraft/server";

export const BOSS_ID = "infected:mutant_zombie";
export const PROJ_ID = "infected:crystal_projectile";

export const BRAIN = {
    aggroRange: 48.0,
    purgeEffects: ["levitation", "wither", "poison", "weakness"],
    repeatPenalty: 0.25,
};

const lastSpecialMove = new Map();
const activeMoveLabel = new Map();

export function isValidTarget(entity) {
    try {
        if (!entity || (typeof entity.isValid === "function" && !entity.isValid())) return false;
        if (entity.typeId === BOSS_ID || entity.typeId === PROJ_ID) return false;
        if (entity.typeId === "minecraft:player") {
            const gm = entity.getGameMode?.();
            if (gm === GameMode.creative || gm === GameMode.spectator) return false;
            return true;
        }
        const tf = entity.getComponent?.("minecraft:type_family");
        if (tf) {
            if (tf.hasTypeFamily("mutant_zombie") || tf.hasTypeFamily("inanimate")) return false;
            if (tf.hasTypeFamily("mob")) return true;
        }
        return Boolean(entity.getComponent?.("minecraft:health"));
    } catch {
        return false;
    }
}

export function purgeCheeseEffects(boss) {
    if (!boss || typeof boss.removeEffect !== "function") return 0;
    let removed = 0;
    for (const effectId of BRAIN.purgeEffects) {
        try {
            if (boss.removeEffect(effectId)) removed++;
        } catch {}
    }
    return removed;
}

export function scoreTarget(boss, candidate, duelPartnerId = null) {
    const bLoc = boss.location;
    const tLoc = candidate.location;
    const dist = Math.hypot(tLoc.x - bLoc.x, tLoc.y - bLoc.y, tLoc.z - bLoc.z);
    let score = dist;

    // Active Duel Wand partner always gets top priority
    if (duelPartnerId && candidate.id === duelPartnerId) {
        score -= 1000;
    }

    // Prioritize high-HP rival bosses (Warden, Wither, Ravager, Iron Golem, modded bosses) over stray fauna
    try {
        const health = candidate.getComponent?.("minecraft:health");
        const maxHp = Number(health?.effectiveMax ?? health?.defaultValue ?? 0);
        if (maxHp >= 60) {
            score -= Math.min(220, maxHp * 0.25);
        } else if (maxHp > 0 && maxHp <= 20 && candidate.typeId !== "minecraft:player") {
            score += 18;
        }
    } catch {}

    if (candidate.typeId === "minecraft:player") {
        score -= 22;
    }

    return score;
}

export function selectPriorityTarget(boss, candidates, duelPartnerId = null) {
    let best = null;
    let bestScore = Infinity;
    for (const candidate of candidates) {
        if (!candidate || candidate.id === boss.id || !isValidTarget(candidate)) continue;
        if (candidate.getProperty?.("infected:dying")) continue; // its death scene is already playing
        const s = scoreTarget(boss, candidate, duelPartnerId);
        if (s < bestScore) {
            bestScore = s;
            best = candidate;
        }
    }
    return best;
}

export function findBossTarget(boss, maxRange = BRAIN.aggroRange, duelPartnerId = null) {
    let candidates = [];
    try {
        candidates = boss.dimension.getEntities({
            location: boss.location,
            maxDistance: maxRange,
            excludeFamilies: ["mutant_zombie", "inanimate"],
        });
    } catch {
        return null;
    }
    return selectPriorityTarget(boss, candidates, duelPartnerId);
}

export function recordMove(bossId, moveName, label = null) {
    if (moveName) lastSpecialMove.set(bossId, moveName);
    if (label !== null) activeMoveLabel.set(bossId, label);
}

export function getActiveMoveLabel(bossId) {
    return activeMoveLabel.get(bossId) ?? "Pursuing";
}

export function clearBrainState(bossId) {
    lastSpecialMove.delete(bossId);
    activeMoveLabel.delete(bossId);
}

/**
 * Context-aware weighted move director for boss-vs-boss battles.
 * Evaluates altitude, horizontal spacing, phase, and recent move history so the
 * Mutant Zombie dynamically adapts rather than firing fixed-order scripts off cooldown.
 */
export function chooseMoveOrder(boss, target, rng = Math.random) {
    if (!target) return ["slam", "vortex", "barrage", "teleport", "throw"];
    const bLoc = boss.location;
    const tLoc = target.location;
    const dx = tLoc.x - bLoc.x;
    const dy = tLoc.y - bLoc.y;
    const dz = tLoc.z - bLoc.z;
    const horiz = Math.hypot(dx, dz);
    const dist = Math.hypot(dx, dy, dz);
    const enraged = Boolean(boss.getProperty?.("infected:enraged"));
    const overdrive = Boolean(boss.getProperty?.("infected:overdrive"));

    const weighted = [];
    const add = (name, weight) => {
        if (weight > 0) weighted.push({ name, weight });
    };

    // 1. Anti-air priority when a flying or elevated boss stays >= 3.5 blocks up
    if (dy >= 3.5 && horiz <= 28.0 && dy <= 26.0) {
        add("skydunk", 110);
    }

    if (target.typeId?.startsWith("infected:mutant_") && Math.abs(dy)<=4) add("berserk",enraged?42:70);

    // 2. Ground Slam: close-to-mid grounded opponents
    if (horiz <= 12.0 && Math.abs(dy) <= 1.8) {
        add("slam", overdrive ? 52 : 42);
    }

    // 3. Phase 2 Vortex Pull -> Nova: best against mid/long-range kiters or ranged bosses
    if (enraged && horiz >= 6.0 && horiz <= 36.0 && Math.abs(dy) <= 24.0) {
        add("vortex", horiz >= 12.0 ? 48 : 30);
    }

    // 4. Phase 2 Retreat-Teleport -> 6-Spike Barrage: signature Phase 2 spacing mixup
    if (enraged && horiz <= 24.0 && Math.abs(dy) <= 6.0) {
        add("barrage", overdrive ? 60 : 50);
    }

    // 5. Behind-target ambush blink: gap-closer against distant grounded rivals
    if (horiz >= (enraged ? 7.0 : 9.5) && horiz <= 36.0 && dy < 4.0) {
        add("teleport", horiz >= 14.0 ? 42 : 28);
    }

    // 6. Single Obsidian Spike throw: ranged pressure & anti-tower backup
    if ((dy >= 2.2 && dist <= 28.0) || (horiz >= 7.5 && dist <= 32.0)) {
        add("throw", dy >= 2.2 ? 32 : 22);
    }

    if (weighted.length <= 1) {
        return weighted.map((w) => w.name);
    }

    // Anti-spam: penalize repeating the exact same special twice in a row
    const prev = lastSpecialMove.get(boss.id);
    if (prev) {
        for (const item of weighted) {
            if (item.name === prev) item.weight *= BRAIN.repeatPenalty;
        }
    }

    // Weighted shuffle without replacement so the caller gets a full fallback order
    const pool = [...weighted];
    const order = [];
    while (pool.length > 0) {
        const total = pool.reduce((sum, item) => sum + item.weight, 0);
        let roll = (typeof rng === "function" ? rng() : Math.random()) * total;
        let idx = 0;
        for (let i = 0; i < pool.length; i++) {
            roll -= pool[i].weight;
            if (roll <= 0) {
                idx = i;
                break;
            }
        }
        order.push(pool.splice(idx, 1)[0].name);
    }
    return order;
}
