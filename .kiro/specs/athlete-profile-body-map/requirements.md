# Athlete Profile, Nutrition Targets and Body Map — Requirements

## Overview

Add measured athlete parameters (age, gender, weight, height, HR values, body fat)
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
1.1 The profile stores date of birth, height, weight (time series), gender
    (`female` | `male` | `other` | `unspecified`), resting HR, measured max HR and body fat %.
    All optional.
1.2 There is one gender field only, and the athlete chooses the value. The app uses it for two things:
    choosing the female or male constant in Mifflin-St Jeor, and the default body-map silhouette.
    The form says so next to the field. The Mifflin-St Jeor constants come from a 1990 study of
    men and women, and Tanaka 2001 found max HR independent of sex, so max HR ignores this field.
1.3 When gender is `other` or `unspecified`, Mifflin-St Jeor shows a range using both constants,
    and the athlete may pick one constant for calculations. If body fat is known, an FFM-based
    equation is used instead and the field is not needed.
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
3.1 Resting energy: Mifflin-St Jeor, or the FFM-based Cunningham 1991 equation (often called
    Katch-McArdle) when body fat is known. The stand says RMR may be about 10% above BMR and that
    population-specific equations are encouraged, so the value is shown as an estimate.
3.2 Running energy cost: about 1 kcal per kg per km of **net** cost for flat running, from logged
    distance (Margaria 1963). Net means above resting, so resting energy is not counted twice. The
    ACSM running equation covers speed and grade (validated in Hall 2004).
3.3 Suggested ranges from the ACSM/AND/DC 2016 stand (Thomas, Erdman, Burke), read in the primary text:
    - Daily carbohydrate: 3–5 g/kg for light training, 5–7 g/kg for about 1 h/day, 6–10 g/kg for
      1–3 h/day, 8–12 g/kg for more than 4–5 h/day.
    - Protein: 1.2–2.0 g/kg/day, with about 0.3 g/kg after key sessions and every 3–5 h.
    - Fat: 20–35% of energy. The stand discourages chronic intakes under 20%.
    - Before an event over 90 min: 10–12 g/kg per day for 36–48 h (carbohydrate loading) and
      1–4 g/kg 1–4 h before. After a session, with a second demanding session within 8 h:
      1–1.2 g/kg/h for the first 4 h.
    - During exercise: none under 45 min, small amounts or a mouth rinse for 45–75 min,
      30–60 g/h for 1–2.5 h, and up to 90 g/h beyond 2.5–3 h, using glucose and fructose mixes.
    The stand tells athletes to practise the plan and to adjust it to gut comfort.
3.4 Energy availability = (intake − exercise energy) / fat-free mass. It needs body fat and food logs
    and is hidden otherwise. The stand gives 45 kcal/kg FFM/day as associated with energy balance and
    optimal health, links chronic reduction, particularly below 30, to impaired function, and states
    that impairments occur across a continuum and not at a single threshold. The app therefore shows
    the value and the two reference points with that statement, and gives no pass or fail verdict.
    When the value is low, it suggests talking to a clinician or dietitian. The unit test uses the
    stand's worked example: 60 kg, 20% body fat, intake 2400, exercise 500 gives 39.6 kcal/kg FFM/day.
    Food records tend to under-report intake (stated in the stand), so the value is advisory.
3.5 Hydration, as typical ranges only: drink to limit the body weight loss to under 2%, typical intake
    0.4–0.8 L/h, 5–10 ml/kg in the 2–4 h before, and 125–150% of the fluid deficit afterwards. The
    athlete finds their own sweat rate by weighing before and after (1 kg lost is about 1 L). The app
    never advises drinking more than the sweat rate, because over-drinking causes hyponatraemia
    (the stand names recreational athletes and women as at higher risk).
3.6 Every target is a range with its formula shown, never a single exact figure.
3.7 Body composition: the app sets no ideal weight or body-fat target and does not use BMI (the stand
    says BMI is not appropriate for athletes and that no single rigid optimal composition should be
    recommended). It shows the athlete's own trend only. The one use of BMI is 3.9: a population mean
    that stands in for a weight the athlete has not entered. It never describes or judges the athlete.
3.8 Weight-loss targets and deficit plans are out of scope.
3.9 Estimated weight when none is entered (decided with the requester, 2027-01): the gram amounts of
    the daily and per-slot ranges use mean BMI of the athlete's survey group × height². French
    interface: ESTEBAN 2015 (Verdot et al. BEH 2017;(13):234-41, adults 18–74, by sex: men 26.0,
    women 25.7 kg/m²). Every other language: NHANES August 2021–August 2023 (Fryar et al. Vital Health
    Stat 3 2025;(50), Table 10, adults 20+, by sex and 10-year age group). Gender other, unspecified or
    not set gives the range between the female and male values. Outside the survey ages, or without
    height or date of birth, there is no estimate and only g/kg is shown.
    - It is labelled as an estimate with its survey, says it is not the athlete's weight and that
      athletes are often lighter, and keeps the link to enter a weight. An entered weight always wins.
    - Hydration millilitres and energy availability never use it.
    - The AI gets it, labelled as an estimate, only with an active `ai_share` consent (Req 7.2). Without
      that consent the nutrition tools send no weight, no estimate and no gram or ml figure (all are
      derived from weight, height, sex or age).

### Req 4 — Body map (2D)
4.1 Front and back SVG silhouettes, female and male variants. The default follows the gender field.
    With `other` or `unspecified`, and at any time, the athlete picks either variant.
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

**Phase 3 details (decided 2027-01).** The requester accepted the proposed default for every
decision in PR #113 (list in `references.md`, "Decisions"). Source status is in `references.md`
("Phase 3 body map").
4.2 note: the region categories are the body areas of IOC 2020 Table 4 (Bahr et al. 2020, read in
    the primary text). That table lists the OSIICS and SMDCS code letter for each area, so the IOC
    areas and OSIICS body areas match. Only the area names are used, never the code letters.

4.7 **Regions.** The map has 36 region ids in three groups. Ids are lower-case snake case and never
    change once released. The full table with the IOC 2020 category of each id is in `design.md`
    ("Region list"). A side is part of the id (`_left`, `_right`) and is the athlete's own left or
    right, in both the front and the back view. Midline regions have no side.
    - Midline (6): `head`, `neck`, `chest`, `abdomen`, `thoracic_spine`, `lumbosacral`.
    - One id per side (11 × 2): `shoulder`, `upper_arm`, `elbow`, `forearm`, `wrist`, `hand`,
      `buttock`, `hip_groin`, `knee`, `ankle`, `foot`.
    - Front and back split per side (4 × 2): `thigh_front`, `thigh_back`, `lower_leg_front`,
      `lower_leg_back`.
4.8 **Muscle sub-areas exist only for the exposure hint.** `thigh_front` carries the quadriceps
    sub-area. `lower_leg_back` carries the gastrocnemius and soleus sub-areas. Sub-areas are drawn
    inside their region, are never tappable, and are never stored. A soreness rating always belongs
    to a whole region.
4.9 **Soreness entry.** One value per athlete, region and local day, whole numbers 0 to 10.
    `0` is stored and means the athlete rated the region with no soreness. A region with no row is
    "not rated", and the map shows it unfilled. Rating the same region again the same day replaces
    the value. The entry has no free-text note (Req 7.3 already bars notes from AI context, and the
    trade-off is in `design.md`). The scale is the common 0–10 numeric rating scale. Its use for
    soreness, and its anchor words, are an app choice (`references.md`).
4.10 **Colour rules.** The soreness fill uses one hue in steps of lightness, with the number printed
    in the region and in the list. No green, amber or red, and no words such as "normal", "healthy",
    "good", "bad" or "risk" next to a value. The colour shows the latest rating, and the rating's date
    is shown beside it. A rating older than 7 days is shown with its date and no fill (app choice,
    no source).
4.11 **Exposure hint rule.** After a completed session, the hint layer shades the muscle sub-areas in
    the table below. The layer is hatched and uses a second hue, so it cannot be mistaken for a
    soreness fill. Its label is "Estimated load from this session" (fr: "Charge estimée de cette
    séance"). It carries no number and no level, is never stored, and never goes to the AI.
    | Activity (`sport_type`) | Sub-areas | Source status |
    |---|---|---|
    | `run` | quadriceps, gastrocnemius, soleus | Hamner 2010 (simulation, running). Confirmed for these three groups |
    | `cycle` | quadriceps | **Not verified.** No source read. The hint is off for cycling (Decision 8) until a source is read and approved |
    | `football`, `gym`, `other` | none | No source. No hint |
    The hint text says: "These muscles do most of the work in this activity. This is an estimate, not
    a measure of how you feel." It never says fatigue, damage, overload or risk.
4.12 **Day-after prompt.** Req 4.6 stays the reason for the prompt. The trigger is defined from
    existing code so that no new threshold is invented:
    - A day D qualifies when `classifyDayType` (`lib/nutrition/day-type.ts`) returns `long` or
      `quality` for the sessions done on D, or any of them is `isHardSession`
      (`lib/plan/replan-rules.ts`). `gym` sessions never qualify, as in both functions.
    - The prompt shows once, on day D + 1 (athlete's local date), the first time the athlete opens
      the dashboard or the body map. It asks "How do your legs feel today?" (regions named from the
      exposure table of the session, or the body map if none) and links to the map.
    - Dismiss: "Not now" hides it for the rest of D + 1. The dismissal is kept in the browser only
      (`localStorage`, key with the date, no account data). A rating on D + 1 also ends the prompt.
      There is no prompt on D + 2 or later and no reminder.
    - This trigger is wider than Req 4.6 ("not after every hard session"), because the app has no
      data that says a session was unaccustomed. The requester chose the wider rule (Decision 1).
4.13 **Accessibility.** The region list (Req 4.5) is a real list of the 36 regions grouped by
    body part, each row a button with the region name, the side, the latest rating and its date.
    - Keyboard: Tab reaches each row, Enter or Space opens the rating sheet, Escape closes it.
    - The SVG is `role="img"` with a text alternative pointing to the list. Regions in the SVG are
      not separate tab stops, so keyboard users use the list only.
    - The rating is a set of 11 buttons (0 to 10) in a `radiogroup`, each at least 44 × 44 px
      (WCAG 2.2 target size, level AAA, SC 2.5.5; app choice to meet it). Region hit areas in the SVG
      are at least 44 × 44 CSS px at a 360 px wide viewport, and where a drawn region is smaller the
      hit area is enlarged without changing the drawing.
    - Hint and soreness layers also differ by pattern, not by colour only (WCAG 1.4.1).
    - The layout works at 360 px width without horizontal scroll, and with text enlarged to 200%.
4.14 **Medical warning on this screen.** The first time the athlete opens the body map, a notice
    says the app is not medical advice, and the athlete acknowledges it (same notice as Req 5.4,
    shared so it is acknowledged once). The body map then shows the persistent line: "This app does
    not diagnose. If pain persists or worsens, see a doctor or physiotherapist." The wording is
    neutral: no verdict, no instruction to train or rest. Red-flag logic (Req 5.4, third bullet)
    stays in Phase 4, so Phase 3 shows no escalation banner.
4.15 **Consent and AI.** Saving a soreness rating needs an active `health_data` consent (Req 7.1).
    Without it the map opens read-only and shows the consent prompt. Withdrawing `health_data`
    deletes all `region_soreness` rows, like `athlete_metrics`. Soreness goes to the AI only with an
    active `ai_share` consent, as region id and value 0–10: the latest rating per region from the
    last 7 days (Decision 5), never notes, never timestamps (the entry has no time of day, only a date).
    Ratings are written only through the server API with the service role (Decision 6), like 035.
    The first-use medical acknowledgement is kept in the browser only (Decision 7).
4.16 **Attribution.** The body map screen and the credits page show: "Body regions follow the
    Orchard Sports Injury and Illness Classification System (OSIICS) and the IOC 2020 consensus."
    (fr: "Les zones du corps suivent l'Orchard Sports Injury and Illness Classification System
    (OSIICS) et le consensus du CIO de 2020."). Only region names are used. No OSIICS code, table or
    paper text is copied (Req 10.2, 10.5). The silhouettes are drawn in-house.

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
    The service role is used only for server-checked writes of the athlete's own data (metrics and
    consents, after the bounds, consent and deviation checks) and for account export and deletion.
    It always acts on the signed-in athlete's id, never on an id from the request.
7.5 Per-field and full delete, and a JSON export of the athlete's health data.
7.6 Logs never contain health values or notes. Log ids and counts only.
7.7 `ON DELETE CASCADE` from `auth.users` on all new tables.
7.8 The consent text and the data list are shown in the app in French and English.

### Req 8 — Evidence and transparency
8.1 Each formula and rule links to a reference in `docs/athlete-formulas.md` (formula, source,
    known limits). The UI shows a short tooltip with the same information.
8.2 Formula code has unit tests against published example values.

### Req 9 — Recommendations, not prescriptions
9.1 Every computed value (HR zones, energy, macronutrients, hydration, race times) is labelled an
    estimate or a general recommendation. It shows its range, formula name, inputs and source. The UI
    uses "suggested", "typical range" and "estimate", and never "you must" or "your target is".
9.2 Beside these values the app shows: "General recommendation from published guidelines. It does not
    replace advice from a registered dietitian, doctor or coach." The ACSM/AND/DC stand itself says
    athletes should be referred to a registered dietitian for a personalised plan.
9.3 A value the athlete entered is shown as theirs, with its source (Req 2.3). Only the formula value is
    labelled an estimate.
9.4 AI replies use the same wording, name which input drove each suggestion, and never present a
    number as an order.
9.5 Each source has a year. The ACSM/AND/DC stand says it is in effect until December 2019, so the
    docs record the review date and a check for a newer version is part of Phase 2.

### Req 10 — Licensing and attribution
10.1 Formulas, coefficients and numeric ranges are facts and may be implemented. Each carries a code
     comment with author, year, journal and DOI, and an entry in `docs/athlete-formulas.md`.
10.2 No text, table or figure from a paper goes into code, UI or the repository. The papers carry
     copyright notices (the ACSM 2016 stand states that unauthorised reproduction is prohibited). Write
     our own wording. A short quotation needs attribution. Do not commit PDFs.
10.3 Do not copy code from online calculators. Implement from the published formula and test it
     against a worked example from the source.
10.4 The UI uses neutral names ("estimated VO2max", "training load"), not VDOT, TSS, CTL, ATL or TSB.
     A trademark check comes before release.
10.5 Before reusing OSIICS lists, OSTRC questions or any body-map artwork, check their licences and
     record the result in `references.md`. BodyParts3D and Z-Anatomy are CC BY-SA, so derived assets
     would need the same licence. Silhouettes are drawn in-house.
