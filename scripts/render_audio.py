"""Render original mono positional sounds. Optional authoring dependencies: numpy, scipy, soundfile."""
from pathlib import Path
import json
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt

root = Path(__file__).resolve().parents[1] / "addon/Enhanced Mutant Creatures RP/sounds"
folder = root / "mutant"
folder.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(742)
rate = 44100
tau = 2 * np.pi
definitions = {}


def band(x, low, high):
    return sosfilt(butter(2, [low, high], fs=rate, btype="band", output="sos"), x)


def unit(x):
    return x / (x.std() + 1e-8)


def render(name, length, count, level):
    variants = []
    for i in range(count):
        t = np.arange(round(rate * length)) / rate
        u = t / length
        tune = rng.uniform(.92, 1.08)

        def noise(lo, hi):
            return unit(band(rng.normal(size=len(t)), lo, hi))

        def tone(freq):
            return np.sin(tau * np.cumsum(freq + t * 0) / rate)

        def decay(start, seconds):
            return np.exp(-np.maximum(t-start, 0)/seconds) * (t >= start)

        def bell(center, width):
            return np.exp(-((u-center)/width)**2)

        if name in ("stomp", "step", "landing"):
            # Heel, body weight, then grains scattering after the contact.
            base = {"stomp": 55, "step": 76, "landing": 45}[name] * tune
            f = base + 100*np.exp(-t/.024)
            x = (tone(f) + .45*tone(2.04*f) + .26*noise(46, 145))*decay(.005, length*.29)
            x += .44*noise(120, 410)*decay(0, .048) + .22*noise(700, 3700)*decay(.002, .018)
            x += .27*noise(90, 250)*decay(.047, .055)
            grit = noise(550, 5100)
            for pos in rng.uniform(.024, length*.8, 28):
                x += grit * rng.uniform(.025, .14)*decay(pos, .006)*decay(0, .18)
        elif name in ("effort", "hurl", "snarl"):
            # Irregular vocal folds, subharmonics and a moving open-to-closed vowel.
            f = tune*(59 + 43*bell(.24,.26) - 20*u + 3*noise(4, 24))
            phase = tau*np.cumsum(f)/rate
            folds = np.tanh(2.6*np.sin(phase) + .85*np.sin(.5*phase))
            air = noise(90, 3400)
            source = folds*(1 + .32*noise(12, 45)) + .22*air
            mouth = bell(.32, .32)
            x = .56*folds + .35*unit(band(source, 105, 260))
            x += .43*mouth*unit(band(source, 380*tune, 610*tune))
            x += .22*unit(band(source, 840, 1350)) + .1*air
            x *= (1-np.exp(-t/.016))*(.55*bell(.24,.22)+.5*bell(.48,.34))
            x += .08*air*bell(.78,.17)
        elif name in ("cackle", "chuckle"):
            # Dry, raspy, high laugh: accelerating "kah-kah-heh" syllables over a falling pitch,
            # breathy onsets, and a bony jaw clack at each syllable.
            n = rng.integers(7, 10) if name == "cackle" else rng.integers(3, 5)
            gaps = np.cumsum(rng.uniform(.105, .15, n) * np.linspace(1.08, .86, n))
            starts = np.concatenate([[.015], .015 + gaps[:-1]])
            x = np.zeros(len(t))
            for k, s0 in enumerate(starts):
                dur = rng.uniform(.065, .09)
                env = np.clip((t-s0)/.008, 0, 1) * np.exp(-np.maximum(t-s0-.012, 0)/dur*2.2) * (t >= s0)
                f0 = tune*(255 - 85*k/max(1, n-1) + 18*rng.normal()) * (1.15 if name == "chuckle" else 1)
                f = f0*(1 + .05*np.sin(tau*31*t)) + 2*noise(8, 40)
                folds = np.tanh(2.2*np.sin(tau*np.cumsum(f)/rate))
                voice = .55*unit(band(folds, 650, 1250)) + .35*unit(band(folds, 1700, 2700)) + .18*unit(band(folds, 180, 420))
                breath = .5*noise(1400, 5200)*np.exp(-np.maximum(t-s0, 0)/.022)
                x += env*(voice + breath*(1.2 if k % 3 == 0 else .7))
                x += .55*noise(2200, 7800)*decay(s0, .0035)  # jaw clack
            x *= np.minimum(1, (length - t)/.08)
        elif name == "rattle":
            # Loose bones settling: a fast irregular burst of dry clicks.
            x = .12*noise(300, 1200)*decay(0, .12)
            for pos in np.sort(rng.uniform(0, length*.7, 22)):
                x += rng.uniform(.3, 1)*noise(1800, 7600)*decay(pos, .004)
                x += rng.uniform(.1, .4)*noise(500, 1600)*decay(pos, .012)
        elif name in ("breath", "inhale"):
            x = (.38*noise(85, 240)+.25*noise(350, 850)+.08*noise(1400, 2900))
            x *= bell(.62 if name=="inhale" else .39, .26)*(1+.15*noise(5,22))
        elif name in ("sweep", "rift", "suction"):
            x = .32*noise(62, 205) + .22*noise(205, 690) + .08*noise(950, 3600)
            if name == "sweep":
                x = x*bell(.56,.23) + .23*tone(220-160*u)*bell(.62,.24)
            else:
                x = x*(.13+u**2) + .21*tone(60+135*u**3)*u
                x += .065*tone(315+380*u**2)*u + .05*tone(322+385*u**2)*u
                x *= np.minimum(1, (1-u)*16)
        else:
            # Irregular inharmonic glass resonances.
            x = .17*noise(580, 5100)*decay(0,.016)
            for ratio in [1, 1.48, 2.39, 3.76, 5.12]:
                x += .27/ratio*tone(595*tune*ratio)*decay(rng.uniform(0,.016), length*.23)
            if name=="fracture":
                x += .35*noise(280, 1850)*decay(.012,.04)
                for pos in rng.uniform(.018,.14,12):
                    x += .17*noise(1200,5600)*decay(pos,.006)
        # Leave headroom for simultaneous game events and Vorbis reconstruction.
        x = np.tanh(x*1.25)*np.minimum(1,t/.003)*np.minimum(1,(length-t)/.022)
        x *= level / np.max(np.abs(x))
        path = folder / f"{name}_{i+1}.ogg"
        sf.write(path, x, rate, subtype="VORBIS")
        decoded, sr = sf.read(path)
        assert sr == rate and decoded.ndim == 1 and .005 < decoded.std() and abs(decoded).max() < .99
        variants.append("sounds/mutant/" + path.stem)
    definitions["infected.mutant."+name] = {"category": "hostile", "sounds": variants}


for args in [
    ("stomp", .37, 5, .82), ("step", .32, 4, .51), ("landing", .62, 3, .78),
    ("effort", .29, 5, .68), ("hurl", .52, 3, .81), ("snarl", .74, 2, .62),
    ("breath", 1.17, 3, .19), ("inhale", .39, 2, .28), ("sweep", .24, 3, .43),
    ("rift", .48, 2, .46), ("suction", 1.31, 1, .47),
    ("tinkle", .58, 4, .16), ("fracture", .31, 4, .47),
    ("cackle", 1.25, 3, .7), ("chuckle", .6, 3, .55), ("rattle", .42, 3, .4),
]:
    render(*args)
# Keep events other scripts own (render_golem_audio.py).
for event, spec in json.loads((root / "sound_definitions.json").read_text(encoding="utf-8"))["sound_definitions"].items():
    definitions.setdefault(event, spec)
(root / "sound_definitions.json").write_text(json.dumps({
    "format_version": "1.14.0", "sound_definitions": definitions
}, indent=2)+"\n", encoding="utf-8")

