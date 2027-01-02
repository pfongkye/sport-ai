# Athlete formulas, sources and limits

This page lists every formula and rule in `app/src/lib/athlete/formulas.ts` and `validate.ts`. Each section gives the formula, the function name, inputs and units, the source, the verification status, and the known limits. It covers Req 8.1 of the spec in [`.kiro/specs/athlete-profile-body-map/`](../.kiro/specs/athlete-profile-body-map/requirements.md).

Verification status comes from [`references.md`](../.kiro/specs/athlete-profile-body-map/references.md). That file records what was checked and how. Papers were not re-read for this page. Doc written 2026-12-31. The ACSM/AND/DC stand cited below says it is in effect until 31 December 2019. A check for a newer version is part of Phase 2 (Req 9.5).

## Read this first

- Every computed value is an estimate or a general recommendation. The app shows this text beside it: "General recommendation from published guidelines. It does not replace advice from a registered dietitian, doctor or coach." (Req 9.2). The app gives no medical or dietary advice.
- Every formula result carries `kind: 'estimate'`, the formula name, the inputs used and a short source (`EstimateMeta` in `formulas.ts`).
- Every result also carries a stable `formulaId` (`FORMULA_IDS` in `formulas.ts`). The `formula` string stays English (docs, tests, AI text). The UI shows the name from `athleteValues.formula.<formulaId>` in the dictionaries, so a new formula needs an id and an en and fr name.
- A value the athlete enters overrides a formula value. It is shown as theirs, with its source (Req 2.1, 2.3, 9.3).
- A missing or unusable input gives `null`. No function invents a default.
- Source comments in the code give author, year, journal and DOI. No text, table or figure from a paper is copied into the code or this page (Req 10.1, 10.2). The wording here is our own.

### How to change a formula

1. Change the function in `app/src/lib/athlete/formulas.ts` or `validate.ts`. Update the source comment (author, year, journal, DOI).
2. Change or add the unit test in the matching `.test.ts` file. Test against a worked example from the source (Req 10.3).
3. Update the section in this page.
4. Update the row in `references.md` and set its verification status.

## Maximum heart rate (Tanaka)

- Function: `maxHrTanaka(dateOfBirth, asOf)`. Age comes from `ageYears(dateOfBirth, asOf)`.
- Formula: max HR = 208 − 0.7 × age. Result in beats per minute (bpm), rounded to 1 decimal.
- Inputs: date of birth and the reference date, both `YYYY-MM-DD`. The caller supplies `asOf`. Age is in completed years. An invalid date, or an `asOf` before the birth date, gives `null`.
- No gender input. The study found the result independent of sex (Req 1.2).
- Source: Tanaka H, Monahan KD, Seals DR. J Am Coll Cardiol 2001;37(1):153-156. DOI 10.1016/S0735-1097(00)01054-8.
- Status: Confirmed. The paper combines a meta-analysis of 351 studies with a laboratory study of 514 people. It found the result independent of sex and of habitual activity.
- Limits:
  - Individual error is large. Robergs and Landwehr (J Exerc Physiol online 2002;5(2)) report 7 to 11 bpm for age-based equations (Confirmed).
  - The measured value is the better input. The athlete's own measured or clinical value always wins (Req 2.1).
  - The activity-observed value is a suggestion the athlete accepts, because wrist sensors produce spikes (Req 2.2).

### Max HR in the training recap

- Code: `resolveRecapMaxHr` in `lib/ai/workflows/training-recap.ts`. It sets the max HR for the zones in the plan notes and the intensity split.
- Order (Req 2.1): the athlete's stored `max_hr` (latest `athlete_metrics` row, with its source), else Tanaka rounded to a whole bpm (source `formula`), else unknown. The recap ignores a date of birth that gives an age outside 10 to 100.
- The highest `max_hr_bpm` recorded in the recap window is `observedMaxHr`. It is an observation ("observed in activities, not confirmed by the athlete") and is never used for zones (Req 2.2).
- AI prompt (Req 7.2): the plan prompt carries the stored value only when the athlete has an active `ai_share` consent. Without it the prompt is built from a recap computed without the stored value (Tanaka and the observation). The zones in the plan notes and the saved recap still use the stored value.

## Heart rate zones (Karvonen or % of max HR)

- Function: `hrZones(maxHr, restingHr?)`. Constant: `HR_ZONE_BOUNDS`.
- Method choice:
  - Resting HR given, above 0 and below max HR: Karvonen (heart rate reserve). Boundary = rest + fraction × (max − rest).
  - Otherwise: % of max HR. Boundary = fraction × max.
  - Max HR missing or 0 or below gives `null`.
- Inputs: max HR and resting HR in bpm. Boundaries are rounded to the nearest beat.
- Zone split: five zones with these fractions of the base: 0.50–0.60, 0.60–0.70, 0.70–0.80, 0.80–0.90, 0.90–1.00. **This split is a coaching convention, not a cited finding.** It is not verified against any source. It is kept in the one constant `HR_ZONE_BOUNDS` so it can be replaced once a source is checked. The upper bound of one zone and the lower bound of the next are the same number of bpm.
- Source for the reserve method: Karvonen MJ, Kentala E, Mustala O. Ann Med Exp Biol Fenn 1957;35(3):307-315.
- Status: Confirmed that the paper exists. The 60% of reserve threshold comes from a secondary page. The zone percentages: not verified.
- Limits: zones are only as good as the max HR and resting HR entered. Max HR carries the error described above. The app shows the method used, either `karvonen` or `percent_max_hr`.

## Resting energy (Mifflin-St Jeor, Cunningham 1991)

- Function: `restingEnergy(input)`. Result in kcal per day, as a range `{ min, max }`. Values are rounded to 1 decimal.
- Inputs: `weightKg`, `heightCm`, `ageYears`, `gender`, `calcConstant`, `bodyFatPct`.
- Without body fat: Mifflin-St Jeor.
  - Formula: 10 × weight (kg) + 6.25 × height (cm) − 5 × age (years) + 5 for male, or − 161 for female.
  - Weight must be above 0, height above 0 and age 0 or above. Otherwise `null`.
  - Gender rules:
    - `female` or `male`: that constant. The range has one value (min equals max).
    - `other` or `unspecified` (a missing gender counts as `unspecified`): if the athlete chose `calcConstant` as `female` or `male`, that constant is used. If not, the range spans both constants (min is the female value, max is the male value).
  - Source: Mifflin MD, St Jeor ST, et al. Am J Clin Nutr 1990;51(2):241-247. DOI 10.1093/ajcn/51.2.241.
  - Status: Confirmed. The abstract gives the sex constants.
- With body fat known (0 or above and below 100): Cunningham 1991 replaces Mifflin-St Jeor, and gender is not needed. Calculators call this equation "Katch-McArdle".
  - Formula: 370 + 21.6 × fat-free mass (kg). Fat-free mass = weight × (1 − body fat % / 100).
  - Source: Cunningham JJ. Am J Clin Nutr 1991;54(6):963-969. Formula id `cunningham_ffm`.
  - Status: Confirmed. The journal abstract gives 370 + 21.6 × fat-free mass and says it explains 65–90% of the variation in resting energy expenditure. In athletes, a meta-analysis found the Cunningham equations (1980 and 1991) did not differ from measured values (O'Neill, Corish, Horner. Sports Med 2023;53(12):2373-2398); the ten Haaf equation was the most accurate there. Cunningham 1980 (500 + 22 × fat-free mass) is not implemented.
- Limits:
  - Mifflin-St Jeor: the constants come from a 1990 study of men and women. Frankenfield et al. (J Am Diet Assoc 2005;105(5):775-89) found it landed within 10% of measured resting metabolic rate more often than the other equations compared. The review warns of notable errors in some individuals. It covers non-obese and obese adults, not athletes specifically (status: Corrected from "most accurate").
  - The ACSM/AND/DC stand says resting metabolic rate may be about 10% above basal metabolic rate, and encourages population-specific equations.
  - Both equations give an estimate, not a measurement.

## Net running energy (Margaria)

- Function: `runningEnergyNet(weightKg, distanceKm)`.
- Formula: net kcal = weight (kg) × distance (km), rounded to 1 decimal. This is about 1 kcal per kg per km on flat ground, independent of speed.
- Inputs: weight above 0, distance 0 or above. Otherwise `null`.
- The result is a **net** cost, above resting energy. Do not add resting energy for the same minutes a second time.
- Source: Margaria R, Cerretelli P, Aghemo P, Sassi G. J Appl Physiol 1963;18(2):367-370.
- Status: Confirmed that the net cost is independent of speed (two athletes, up to 22 km/h). The value "1 kcal/kg/km" is the usual rounding and comes from secondary pages.
- Limits:
  - Athletes measured 5 to 7% below non-athletes.
  - Hills, wind and terrain are not modelled.
  - Hall et al. (Med Sci Sports Exerc 2004;36(12):2128-34) is not a source for the 1 kcal/kg/km figure. It validates the ACSM running equation in 24 subjects at one speed (status: Corrected). It is not used in the code.

## Energy availability

- Function: `energyAvailability(input)`. Constant: `ENERGY_AVAILABILITY_REFERENCE_POINTS`.
- Formula: energy availability = (energy intake − exercise energy) / fat-free mass. Unit: kcal per kg of fat-free mass per day. Fat-free mass = weight × (1 − body fat % / 100).
- Inputs: `intakeKcal` and `exerciseKcal` (0 or above), `weightKg` (above 0), `bodyFatPct` (0 or above, below 100). Otherwise `null`. The result is not rounded. The display rounds it.
- Worked example: weight 60 kg, body fat 20%, intake 2400 kcal, exercise energy 500 kcal. Fat-free mass = 48 kg. (2400 − 500) / 48 = 39.58, shown as 39.6. A unit test checks this value.
- Reference points, returned as data: 45 (energy balance in the cited work) and 30 (below this, impaired function was linked to low availability). **The function gives no verdict.** It never says "adequate" or "low".
- Continuum: impairments occur across a continuum of availability. There is no single threshold. The stand also says energy availability was first studied in females.
- Sources:
  - Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528. DOI 10.1016/j.jand.2015.12.006.
  - Loucks AB, Kiens B, Wright HH. J Sports Sci 2011;29(S1):S7-S15.
  - Loucks AB, Thuma JR. J Clin Endocrinol Metab 2003;88(1):297-311.
- Status: Confirmed in the primary text for the stand and for the 45 and 30 reference points. Loucks 2011: Confirmed that the paper exists. The IOC consensus statements on RED-S (Mountjoy 2018 and 2023) are Confirmed to exist. Their exact position on thresholds was not read.
- Limits: the result depends on food logs and on exercise energy, which are both estimates. Body fat is an input with its own error.

### Energy availability from food logs and activities (service)

- Code: `lib/athlete/energy-availability-service.ts`, `GET /api/athlete/energy-availability?days=7` (1 to 28).
- Window: `days` complete local days ending yesterday. Today is left out because its food log is incomplete. The headline value is the average over the days that have food logs. Days without food logs are unknown, not zero: they are left out with their activities and listed. Every day is also returned. With `days=1` the value is the single day's value.
- Intake: sum of `macros.kcal` of confirmed `nutrition_logs` of the local day. A log with no numeric kcal (or kcal 0 with every item unmatched) adds nothing and is counted as a log without a calorie value.
- Exercise energy per activity, first source that applies: (1) sport `run` with a distance: `runningEnergyNet` (net, Margaria), no device value; (2) `calories_kcal` and a duration, by `activities.source`: `upload_fit` and `garmin` give `device_minus_resting` (the device value minus the resting energy of that duration, Cunningham 1991 from `restingEnergy`, never below 0; confirmed gross), `strava` gives `device_uncertain` (a range from device minus resting to the device value), `upload_tcx`, `manual` and every other source give `device_minus_resting` recorded as `assumed_gross` (TCX not checked); (3) otherwise unknown, counted, adds nothing.
- Range: exercise energy of a day is the sum of the activity ranges. Energy availability is `availability: { low, high, point }`: `low` uses the high exercise energy, `high` uses the low one, `point` is the value when they are equal and null otherwise. `average` keeps the formula result at the low exercise energy (the value before this change). `position` and `belowImpairedReference` are described under "Device calories" below.
- Inputs: body fat is the latest `body_fat_pct` metric and needs an active `health_data` consent (without it the result is `unavailable` with reason `consent`). Weight is `profiles.weight_kg`, else the latest `weight_kg` metric. Missing body fat, weight or food logs gives `unavailable` with the missing inputs listed.
- The result carries the reference points, the inputs with their sources and the data-quality counts. It gives no verdict.

## Daily macronutrient ranges

- Function: `dailyMacroRanges(weightKg, load)`. `load` is one of `light`, `moderate`, `high`, `very_high` (`TRAINING_LOADS`).
- Output: ranges, not targets. Grams are rounded to 1 decimal.

| Item | Range | Unit |
|---|---|---|
| Carbohydrate, `light` | 3–5 | g/kg/day |
| Carbohydrate, `moderate` (about 1 h per day) | 5–7 | g/kg/day |
| Carbohydrate, `high` (1–3 h per day) | 6–10 | g/kg/day |
| Carbohydrate, `very_high` (more than 4–5 h per day) | 8–12 | g/kg/day |
| Protein | 1.2–2.0 | g/kg/day |
| Fat | 20–35 | % of energy |

- Fat is returned as a percentage of energy. The function takes no total energy figure, so it gives no grams of fat.
- Example: 70 kg at `moderate` gives carbohydrate 350–490 g and protein 84–140 g per day.
- Source: Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528 (DOI 10.1016/j.jand.2015.12.006) and Med Sci Sports Exerc 2016;48(3):543-568. The ACSM/AND/DC position stand.
- Status: Confirmed in the primary text (the stand's Table 2 and summary, read from a PDF supplied by the user). The PDF is not stored in the repository. Burke 2011 is the source the stand cites for the carbohydrate table.
- Limits:
  - The stand says its ranges are not absolute or universal recommendations. It says athletes are to be referred to a registered dietitian for a personalised plan.
  - The stand says chronic fat intakes under 20% of energy are discouraged.
  - A second source, Jäger et al. (J Int Soc Sports Nutr 2017;14:20), gives 1.4 to 2.0 g/kg/day of protein as sufficient for most exercising people (Confirmed). It is not used in the code. Its higher range for resistance-trained people in a calorie deficit does not apply to this app.
  - The app sets no body-weight or body-fat target and does not use BMI (Req 3.7). Weight-loss plans are out of scope (Req 3.8).

### Day type to training load (nutrition page)

The nutrition page calls `dailyMacroRanges` with the load in `DAY_TYPE_LOAD` (`app/src/lib/nutrition/day-type.ts`). The day types come from `classifyDayType`, which uses the planned session durations.

| Day type | What the classifier means | Load | Carbohydrate |
|---|---|---|---|
| `rest` | No active session | `light` | 3–5 g/kg |
| `easy` | No session reaches the long threshold (run 75 min, ride 120 min, other 90 min), under 150 min in total, no hard session. About 1 h of training. | `moderate` | 5–7 g/kg |
| `strength` | A gym session, about 1 h | `moderate` | 5–7 g/kg |
| `quality` | Tempo, intervals, zone 4 or above, or football, under the long thresholds. 1–2.5 h in total. | `high` | 6–10 g/kg |
| `long` | One long session or 150 min or more in the day | `high` | 6–10 g/kg |

- `very_high` (more than 4–5 h a day) is never chosen from the day type. The classifier cannot tell a 3 h day from a 5 h day, so a very long day shows the `high` row.
- The mapping is a decision of this app, not a statement of the stand. The stand's rows are described by hours per day, and the table above matches each day type to the closest row.
- Weight: `profiles.weight_kg`, which the metrics API keeps equal to the latest `athlete_metrics` weight (AGENTS.md #129). Only values from 25 to 250 kg are used (`METRIC_BOUNDS.weight_kg`). With no usable weight the grams use the population estimate below when it exists, otherwise the page shows g/kg ranges only. No default weight exists.
- Estimated weight (`lib/athlete/population-weight.ts`, Req 3.9): mean BMI of the survey group × height². French interface: ESTEBAN 2015 by sex (men 26.0, women 25.7, ages 18–74; Verdot et al. BEH 2017;(13):234-41). Other languages: NHANES 2021–2023 Table 10 by sex and 10-year age group (ages 20+; Fryar et al. Vital Health Stat 3 2025;(50)). Gender other, unspecified or not set: the range between the female and male values, grams from low end × lowest weight to high end × highest weight. Age is computed on the fueling date. No estimate without height or date of birth or outside the survey ages. Example: 1.75 m man, 35, French interface: 26.0 × 1.75² = 79.6 kg, high-load carbohydrate 478–796 g. The card says it is an estimate and not the athlete's weight. Hydration and energy availability never use it. The AI tools send it (and any gram figure) only with an active `ai_share` consent.
- Fat is shown as 20–35 % of energy. The app has no total energy figure, so it shows no fat grams.
- Recipe ranking uses the centre of the slot gram ranges as a closeness measure only. It is never displayed. With no weight, macro closeness is neutral.

## Carbohydrate during exercise

- Function: `duringExerciseCarbs(minutes)` in `app/src/lib/nutrition/during-exercise.ts`.
- Shown for planned endurance sessions over 60 min (gym excluded) on the nutrition page.

| Session length | Typical carbohydrate |
|---|---|
| Under 45 min | None |
| 45–75 min | Small amounts or a mouth rinse |
| 76–150 min | 30–60 g/h |
| Over 150 min | Up to 90 g/h, from multiple transportable carbohydrates (glucose and fructose) |

- Source: Thomas, Erdman, Burke 2016, Table 2 (confirmed in the primary text, see references.md). The stand lists 45–75 min and 1–2.5 h with an overlap at 60–75 min, and gives the 90 g/h band as "beyond 2.5–3 h". The code resolves the overlap by ending the mouth-rinse band at 75 min, and starts the 90 g/h band above 150 min (2.5 h), the earlier end of the stand's 2.5–3 h.
- The stand tells athletes to practise the plan and adjust it to gut comfort. The page says so.

## Hydration

- Constants: `HYDRATION` and `hydrationGuidance(weightKg)` in `app/src/lib/nutrition/hydration.ts`.
- Typical ranges only, from the same stand (confirmed in the primary text, see references.md):

| Item | Range |
|---|---|
| Body weight loss to stay under | 2 % |
| Intake during exercise | 0.4–0.8 L/h |
| In the 2–4 h before exercise | 5–10 ml/kg |
| After exercise | 125–150 % of the fluid deficit |

- Millilitres before exercise are computed from the weight and rounded to 10 ml (70 kg gives 350–700 ml). Without a weight only ml/kg is shown.
- Sweat rate: weigh before and after a session. 1 kg lost is about 1 L. Add the fluid drunk during the session.
- The app never advises drinking more than the sweat rate. Over-drinking causes hyponatraemia, and the stand names recreational athletes and women as at higher risk.

## Race time equivalence (Riegel)

- Function: `riegelTime(knownDistanceM, knownTimeS, targetDistanceM)`.
- Formula: T2 = T1 × (D2 / D1)^1.06. T is time in seconds, D is distance in metres. All three inputs must be above 0. Otherwise `null`.
- Example: a 10 km race in 3000 s gives 6619 s for 21 097.5 m (half marathon).
- Source: Riegel PS. Athletic records and human endurance. Am Sci 1981;69(3):285-290.
- Status: Confirmed. Riegel states the range as 3.5 to 230 minutes. The exponent comes from world-record data.
- Limits:
  - The code does not check the range. Outside 3.5 to 230 minutes the result is outside what Riegel states. A marathon slower than 3 h 50 min is outside it.
  - The exponent is a population figure. It does not fit every athlete.

## Estimated VO2max from a race (Daniels-Gilbert)

The app names this value "estimated VO2max from a race". It does not use the name VDOT (Req 10.4).

- Functions:
  - `estimatedVo2maxFromRace(distanceM, timeS)` gives the estimated VO2max in ml/kg/min.
  - `raceTimeForEstimatedVo2max(estimatedVo2max, distanceM)` is the inverse. It finds the time by bisection between 30 s and 100 h (360 000 s) and gives `null` when the value cannot be reached in that span.
- Formula: oxygen cost divided by the sustainable fraction of VO2max.
  - Speed v in m/min = distance / time in minutes. Time t in minutes.
  - Oxygen cost = −4.60 + 0.182258 × v + 0.000104 × v².
  - Sustainable fraction F = 0.8 + 0.1894393 × e^(−0.012778 × t) + 0.2989558 × e^(−0.1932605 × t).
  - Estimated VO2max = oxygen cost / F.
- Inputs: distance in metres and time in seconds, both above 0. Otherwise `null`.
- Source: Daniels J, Gilbert J. Oxygen Power: Performance Tables for Distance Runners. 1979.
- Status: Confirmed against a published VDOT table (an image supplied by the requester, covering values 30 to 60 and nine distances from 1500 m to the marathon). The equations were solved for the race time at each of the 207 table values. Mean absolute difference 0.06%, largest 0.20% (value 42 at 1500 m: table 6:19, computed 6:18). Computed times are on average 0.04% short, which fits rounding. Example: value 50 gives a 5 km time of 19:56 (table 19:57).
- Limits:
  - The table's provenance is not stated on the image. It covers values 30 to 60 only.
  - The check shows the coefficients are right. It does not show that the value predicts the race of any one athlete.
  - The code comment gives the valid range as roughly 1500 m to the marathon. The function does not enforce it.
  - The training-pace percentages from the same system are not implemented and are unverified.

## Input validation (`validate.ts`)

These are design rules from the spec (Req 2.5, 2.6). They have no external source.

Hard bounds, inclusive (`METRIC_BOUNDS`, `checkBounds(metric, value)`). A value outside the bounds, or not a finite number, is rejected.

| Metric (`MetricName`) | Min | Max | Unit |
|---|---|---|---|
| `max_hr` | 120 | 230 | bpm |
| `resting_hr` | 25 | 120 | bpm |
| `weight_kg` | 25 | 250 | kg |
| `height_cm` | 100 | 250 | cm |
| `body_fat_pct` | 3 | 60 | % |

Deviation rule:

- `deviation(reference, next)` = |next − reference| / reference.
- It returns `null` when there is nothing to compare: the reference is missing, not finite, zero or negative, or `next` is not finite. It never divides by zero.
- `isDeviating(reference, next)` is true when the deviation is 10% or more (`DEVIATION_THRESHOLD` = 0.1), in either direction. A tolerance of 1e-9 keeps an exact 10% change (50 to 55) from slipping under the threshold through floating-point error.
- With no usable reference, `isDeviating` is false. There is nothing to confirm.
- The reference is the previous stored value, or the formula value when none exists.

Decision (`decideMetricWrite({ metric, reference, next, confirmedDeviation })`):

1. Out of bounds: `reject` with reason `out_of_bounds` and the bounds. Confirmation does not override bounds.
2. Deviation of 10% or more without `confirmedDeviation: true`: `needs_confirmation`, with the deviation. The server answers with an error, so a client cannot skip the dialog.
3. Otherwise: `accept`.

Limits: the bounds catch typing errors and impossible values. A value inside the bounds can still be wrong for the athlete. The 10% rule asks for confirmation. It does not judge the value.

## Not implemented

These appear in `references.md` or the spec. No code exists for them, so they have no section here: Cunningham equation, hydration ranges, intake during exercise, training load and progression rules, soreness timing and injury recording. The body-map rules have the section below. Add a section here when the code lands.

## Device calories (total or active)

- Code: `lib/athlete/device-calories.ts` (bands and classification), `lib/athlete/ea-position.ts` (position), used by the service above.
- Sources of the value: Garmin documents activity Total Calories as active plus resting (support.garmin.com/en-US?faq=lkl4cwCLlK7ox362uGQEV7), and the FIT `session.total_calories` is that total, so FIT values are gross. Strava documents `calories` (DetailedActivity) as neither gross nor active, and community answers say Strava keeps the active value for some sources (Apple Watch), so Strava values are uncertain. TCX was not checked.
- Expected energy: gross = MET x kg x h, net = gross minus the athlete's resting energy of the same duration (the figure the service subtracts), floored at 0. One MET is 1 kcal per kg per hour in the Compendium (resting quietly). Some pages that quote the Compendium use 3.5 ml/kg/min = 1.05 kcal/kg/h. The 5% difference is inside the band.
- MET values, all from the 2024 Adult Compendium of Physical Activities (Herrmann SD et al. J Sport Health Sci 2024;13(1):6-12, PMC10818145), status **secondary**: the primary page and pacompendium.com returned HTTP 403, so each value was read on pages that quote the Compendium (listed per value in `device-calories.ts`). Cycling by speed: 01010 4.0 (under 10 mph), 01020 6.8 (10 to 11.9 mph), 01030 8.0 (12 to 13.9), 01040 10.0 (14 to 15.9), 01050 12.0 (16 to 19), 01060 16.8 (over 20). The 19 to 20 mph gap is closed upward. Resistance training 02054 3.5. Soccer: casual 7.0 and competitive 9.5 (code not read); `football` does not say which, so both bound the band. Running is not mapped (a run with a distance never uses device calories). Swimming and walking are not mapped: the app stores them as `other`.
- Licence: the Compendium licence statement was not read (403). The code holds nine values and one code or citation per value, not the table. Read the terms at pacompendium.com before shipping more values.
- Band: MET value x (1 - 0.3) to x (1 + 0.3) for gross and for net. The 30% is an app choice. Fuller D et al. JMIR Mhealth Uhealth 2020;8(9):e18694 (systematic review) reports that no wearable brand measured energy expenditure accurately (authors' repository README). A secondary page (the-scientists-notebook.com) quotes a mean absolute percentage error of 9.9 to 57.4%. 30% sits inside that range. The abstract itself was not read.
- Classification (`classifyDeviceCalories`): `looks_total` when the device value is inside the gross band and outside the net band, `looks_active` when inside the net band and outside the gross band, otherwise `inconclusive`. Activities with no mapping or missing inputs are `not_classifiable` (shown as unclear).
- Limit: the two bands differ only by the resting energy of the duration, about 10 to 15% of a typical session. That is less than the device error, so most activities are `inconclusive`. For a 1 h ride at 30 km/h and 70 kg the only deciding slices are 1014 to 1092 kcal (total) and 546 to 588 kcal (active only).
- Aggregate (`summarizeDeviceCalories`): `mostly_total` or `mostly_active` only with at least 5 classified activities (`MIN_CLASSIFIED`) and at least 75% of them on one side (`MAJORITY_SHARE`); otherwise `unclear`. It reads the Strava activities of the last 90 days (`DEVICE_HISTORY_DAYS`, ending yesterday), classified with the current weight and resting energy; the energy availability value itself still uses the 7-day window. With too few activities it stays `unclear` and the card says more data is needed. It is shown as information. The calculation never switches on it.
- Position (`eaPosition`): `above_45`, `between_30_45`, `below_30`, `spans_45`, `spans_30`, `spans_both`, computed on values rounded to 1 decimal. 45 is `above_45`, 30 is `between_30_45`. The words "normal", "adequate", "low", "healthy" and "risk" are not used as labels, because the stand says impairments occur across a continuum, not at a single threshold. The clinician or dietitian line shows when the lower end of the range, rounded to 1 decimal, is below 30.

## Body map (Phase 3)

- Code: `lib/body/regions.ts` (36 region ids), `lib/body/exposure.ts` (exposure hint and day-after prompt), `api/body/soreness` (ratings), `lib/privacy/ai-context.ts` (AI share). Spec: `.kiro/specs/athlete-profile-body-map`, Req 4.7 to 4.16.
- Regions: the body areas of Table 4 in Bahr R et al. Br J Sports Med 2020;54(7):372-389 (IOC 2020 consensus, read in the primary text, PMC7146946). Each id has one `ioc_area`. The buttock maps to lumbosacral (Table 4 includes the buttocks there). The OSIICS code letters are not used; OSIICS is acknowledged in the app (Req 4.16).
- Exposure rule (`exposureForActivity`): for `run` the hint shades the quadriceps, gastrocnemius and soleus. Source: Hamner SR, Seth A, Delp SL. J Biomech 2010;43(14):2709-16 (PMC2973845), a simulation of running at set speeds. It ranks which muscles contribute most to braking, propulsion and support. It does not measure soreness, damage or load over a session, so the label says "estimated load" and the text says the muscles "do most of the work". Cycling is off (Decision 8): no source was read for it. `football`, `gym` and `other` have no hint. The hint is computed in the browser, never stored, never sent to the AI.
- Trigger rule (`dayAfterPromptDue`): the prompt is due on day D + 1 (athlete's local date) when `classifyDayType` returns `long` or `quality` for the sessions of day D, or when any session is `isHardSession`. Gym never qualifies. Skipped sessions do not count. No new threshold is added: 75 min run, 120 min ride, 120 min football, 90 min other, 150 min in a day, zone 4 or higher and the `HARD_TYPE` words come from the two existing functions, and they are app values. The wider trigger (not only unaccustomed sessions) is a requester decision (Decision 1). No source gives a 24-hour or 48-hour rule, so the prompt is D + 1 only.
- Scale: 0 to 10, whole numbers, `0` stored as "rated, no soreness". The scale is an app choice. Hjermstad et al. J Pain Symptom Manage 2011;41(6):1073-93 compares 0-10 scales for pain. No study was found that validates 0-10 for soreness.
- Windows: a rating older than 7 days is shown unfilled (UI, later PR). The AI gets the latest rating per region from the last 7 days (`SORENESS_WINDOW_DAYS`), only with an `ai_share` consent. Both 7-day limits are app choices with no source.
