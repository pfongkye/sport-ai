# Athlete Profile, Nutrition Targets and Body Map — Requirements

## Overview

Add measured athlete parameters (age, sex for calculations, weight, height, HR values, body fat)
so that training and nutrition guidance is computed from published formulas and the athlete's own
data. Add a 2D body map where the athlete rates soreness per region and records pain or injuries.

## Principles (settled with the user)

- **No assumptions.** Every derived number comes from a named published formula or from the
  athlete's own data. When an input is missing, show "unknown", never a default.
- **Athlete data wins over formulas.** A measured value (for example a max HR from a medical test)
  replaces the formula value everywhere. The formula value stays visible next to it.
- **The app is not a medical service.** It never diagnoses. Pain and injury screens carry a
  medical-advice warning, and the athlete must not rely on AI for medical decisions.
- **Privacy first.** Health data is special-category data under GDPR Art. 9. Minimise what is
  collected, what is sent to AI providers, and what is logged.
- **2D body map.** No 3D model in this spec. Region IDs are stable so a 3D model can reuse them later.
- **Menstrual cycle log is out of scope.** McNulty et al. 2020 (Sports Medicine, meta-analysis)
  found trivial and highly variable effects on performance. Revisit later only if the athlete
  asks for it, as a private personal log, not as a training adjustment.

## Requirements

### Req 1 — Athlete parameters
1.1 The profile stores date of birth, height, weight (time series), sex used for calculations
    (`female` | `male` | `unspecified`), resting HR, measured max HR and body fat %. All optional.
1.2 There is one sex field only. No gender identity field is collected, because no formula uses it.
1.3 When sex is `unspecified`, Mifflin-St Jeor shows a range using both constants. If body fat is
    known, Katch-McArdle is used instead and sex is not needed.
1.4 Every derived value shows its formula name, its inputs and its source (see Req 2.3).

### Req 2 — Heart rate values and athlete override
2.1 Max HR is proposed from, in this order of precedence: athlete-entered or clinical value,
    value observed in activities, Tanaka 2001 formula (208 − 0.7 × age).
2.2 The observed value is the highest `max_hr_bpm` in the last 12 months. It is offered as a
    suggestion that the athlete accepts, because wrist sensors produce spikes.
2.3 Each stored HR value records its source: `formula`, `activity_observed`, `athlete_entered` or
    `medical_test`. The UI shows the source and the date.
2.4 The athlete can edit max HR and resting HR at any time, for example with a lab test result.
2.5 **Deviation warning.** When a new value differs by 10% or more from the reference value, the app
    shows a warning asking the athlete to check the input, and requires an explicit confirmation.
    The reference is the previous stored value, or the formula value if none exists. The warning
    does not block saving. The same rule applies to weight, resting HR and body fat.
2.6 **Plausibility bounds.** Values outside these hard bounds are rejected with a clear message:
    max HR 120–230 bpm, resting HR 25–120 bpm, weight 25–250 kg, height 100–250 cm,
    body fat 3–60%.
2.7 HR zones use heart rate reserve (Karvonen) when resting HR is known, and % of max HR otherwise.

### Req 3 — Nutrition targets
3.1 Resting energy: Mifflin-St Jeor, or Katch-McArdle when body fat is known.
3.2 Running energy cost: about 1 kcal per kg per km of **net** cost for flat running, from logged
    distance (Margaria 1963). Net means above resting, so resting energy is not counted twice. The
    ACSM running equation covers speed and grade (validated in Hall 2004).
3.3 Carbohydrate 3–12 g/kg/day scaled to the day's training load, protein 1.2–2.0 g/kg/day and fat
    20–35% of energy (Thomas 2016, pending primary-text check). During exercise: about 60 g/h
    for 2–3 h from one carbohydrate source, and up to about 90 g/h for ultra-endurance with several
    transportable carbohydrates (Jeukendrup 2014). Each is shown as a range.
3.4 Energy availability = (intake − exercise energy) / fat-free mass. It needs body fat and food logs
    and is hidden otherwise. The app shows the value with a note: laboratory data in women place a
    threshold near 30 kcal/kg FFM/day and a level of about 45 for maintenance (Loucks & Thuma 2003),
    and recent reviews question a single cut-off. Below 30 the app says "this may be low, consider
    talking to a clinician or dietitian". It never states a diagnosis. Free-text intake is imprecise,
    so the flag is advisory.
3.5 No hydration quantity is given as a universal value. Show guidance to measure sweat loss.
3.6 Targets are ranges with the formula shown, never a single exact figure.

### Req 4 — Body map (2D)
4.1 Front and back SVG silhouettes, female and male variants chosen from the sex field. With
    `unspecified`, the athlete picks either.
4.2 Regions follow OSIICS body regions (Rae 2020), each with a stable ID and a left or right side.
4.3 Tapping a region opens a rating from 0 to 10 for soreness or fatigue, saved per day.
4.4 Region colour shows the athlete's latest rating. A separate, visually distinct layer shows an
    **exposure hint** after a session: regions loaded by that activity type, labelled "estimated
    load", never "fatigue". The mapping table is documented with its source (Hamner 2010). Phase 3
    lists only muscles confirmed there (quadriceps, soleus, gastrocnemius) until other sources are read.
4.5 An accessible list view offers the same actions without the SVG, for screen readers and keyboards.
4.6 Soreness usually peaks 24–72 h after unaccustomed or eccentric-heavy exercise (Cheung 2003,
    Clarkson & Hubal 2002). The UI prompts a rating the day after such sessions (long downhill, first
    long run after a break), not after every hard session.

### Req 5 — Pain and injuries
5.1 Tapping a region offers "add pain or injury": region, side, onset date, type (pain, stiffness,
    swelling, other), when it appears (during, after, next morning, at rest), pain level 0–10, notes.
5.2 Status: `active`, `monitoring`, `resolved`. A persistent issue stays `active` until the athlete
    changes it.
5.3 A pain log keeps dated pain levels, and the injury screen shows the trend.
5.4a Pain-level guidance from Silbernagel 2007 applies to Achilles tendinopathy only. The app asks
    "did it settle by the next morning?" as a data point and gives no loading instruction.
5.4 **Medical advice warning** (all of these):
    - A notice on first use that the app is not medical advice, which the athlete must acknowledge.
    - A persistent line on every injury screen: "This app does not diagnose. If pain persists or
      worsens, see a doctor or physiotherapist."
    - A stronger prompt to seek care when pain is 7/10 or higher, worsens over three logs, wakes the
      athlete at night, or comes with numbness, swelling or an inability to bear weight. The final
      red-flag list is reviewed by a sports-medicine professional before release.
    - AI replies that mention an active injury end with the same advice. The AI never names a
      diagnosis or a treatment.
5.5 Active injuries never change the plan silently. The app proposes a change and the athlete
    confirms it.

### Req 6 — Planning integration
6.1 `replan-rules.ts` gets deterministic rules: rising pain on an active injury, or high regional
    soreness before a hard session, produces a proposal such as "swap to low impact" or "rest".
6.2 The plan generation and replan agents receive derived values and an injury summary, and must
    state which input drove each change.

### Req 7 — Privacy and data protection
7.1 Explicit opt-in consent, stored with a timestamp and a version, before any health field beyond
    date of birth, height and weight is saved.
7.2 A separate consent to share health summaries with AI providers. Without it, the AI receives no
    health data from this feature.
7.3 AI context is built by one allow-listed function. It sends derived values and categories only
    (for example "age band 40–44", "active injury: left knee, 4/10"). It never sends date of birth,
    free-text notes or raw timestamps.
7.4 Owner-only RLS on every new table. No admin portal, usage or health screen reads these tables.
    Service role access is limited to account export and deletion.
7.5 Per-field and full delete, and a JSON export of the athlete's health data.
7.6 Logs never contain health values or notes. Log ids and counts only.
7.7 `ON DELETE CASCADE` from `auth.users` on all new tables.
7.8 The consent text and the data list are shown in the app in French and English.

### Req 8 — Evidence and transparency
8.1 Each formula and rule links to a reference in `docs/athlete-formulas.md` (formula, source,
    known limits). The UI shows a short tooltip with the same information.
8.2 Formula code has unit tests against published example values.
