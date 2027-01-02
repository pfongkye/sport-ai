# References and verification status

Checked on the web through search results (PubMed, PMC, publisher pages, secondary summaries).
Direct fetches of PubMed, PMC and the BMJ site returned HTTP 403, so full texts were not read.
Status values:

- **Confirmed**: the paper exists with this citation, and the abstract or a search snippet supports the claim.
- **Corrected**: the paper exists, but our claim was wrong or too strong. The spec text is fixed.
- **Secondary only**: the number appears only in a secondary page, not in the primary text. Read the paper before shipping.

## Heart rate

| Claim | Source | Status |
|---|---|---|
| Max HR = 208 − 0.7 × age, independent of sex and habitual activity | Tanaka, Monahan, Seals. J Am Coll Cardiol 2001;37(1):153-6 | Confirmed. Meta-analysis of 351 studies plus a lab study of 514 people. |
| 220 − age has no scientific basis, and age-based equations err by 7–11 bpm (Sxy) | Robergs, Landwehr. J Exerc Physiol online 2002;5(2) | Confirmed. This replaces our earlier "SD about 10 bpm". |
| Heart rate reserve zones | Karvonen et al. Ann Med Exp Biol Fenn 1957 | Confirmed that the paper exists. The 60% of reserve threshold comes from a secondary page. |

## Energy and nutrition

| Claim | Source | Status |
|---|---|---|
| Resting energy = 10 × kg + 6.25 × cm − 5 × age + 5 (male) or − 161 (female) | Mifflin et al. Am J Clin Nutr 1990;51(2):241-7 | Confirmed. The abstract gives the sex constants. |
| Mifflin-St Jeor was the equation most likely to land within 10% of measured RMR | Frankenfield et al. J Am Diet Assoc 2005;105(5):775-89 | **Corrected.** We wrote "most accurate". The review says "more likely to be within 10%" and warns of notable errors in some individuals. It covers non-obese and obese adults, not athletes specifically. |
| Net cost of running is about 1 kcal/kg/km and independent of speed | Margaria et al. J Appl Physiol 1963;18(2):367-70 | Confirmed that the net cost is independent of speed (two athletes, up to 22 km/h). "1 kcal/kg/km" is the usual rounding, from secondary pages. It is a **net** cost, so resting energy must not be counted twice. Athletes were 5–7% below non-athletes. |
| Hall 2004 as the source of 1 kcal/kg/km | Hall et al. Med Sci Sports Exerc 2004;36(12):2128-34 | **Corrected.** This paper compared measured energy with prediction equations (ACSM, Léger, Pandolf) in 24 subjects at one speed. The ACSM running equation matched measured values. Cite it as a validation of the ACSM equation only. |
| Daily carbohydrate 3–5 (light), 5–7 (about 1 h), 6–10 (1–3 h), 8–12 g/kg/day (more than 4–5 h) | Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28 and Med Sci Sports Exerc 2016;48(3):543-68 | **Confirmed in the primary text** (Table 2 and summary; PDF supplied by the user). Burke 2011 is the source the stand cites for the table. **Update status (checked 31 Dec 2026):** no newer version is published. An update to the 2016 stand was approved in 2026 and authors were being recruited (ACSM Science Spotlight, May/June 2026: https://acsm.org/science-spotlight-may-2026/ ; Dietitians of Canada call for a lead author, 12 May 2026: https://www.dietitians.ca/News/2026). Re-check when the update is published. |
| Protein 1.2–2.0 g/kg/day, 0.25–0.3 g/kg after key sessions | Thomas 2016 (above) | **Confirmed in the primary text.** |
| Protein 1.4–2.0 g/kg/day | Jäger et al. J Int Soc Sports Nutr 2017;14:20 | **Confirmed** from the text of the paper (hosted copy): 1.4–2.0 g/kg/day is sufficient for most exercising individuals for building and maintaining muscle. The paper adds 2.3–3.1 g/kg/day for resistance-trained people in a calorie deficit, which does not apply to this app. |
| Fat 20–35% of energy | Thomas 2016 (above) | **Confirmed in the primary text.** The stand discourages chronic intakes under 20% and says an intake of 20% or less does not benefit performance. |
| During exercise: none under 45 min, mouth rinse 45–75 min, 30–60 g/h for 1–2.5 h, up to 90 g/h beyond 2.5–3 h with multiple transportable carbohydrates | Thomas 2016, Table 2 | **Confirmed in the primary text.** This corrects my earlier wording. The 30 g/h and 60 g/h single figures I took from Jeukendrup 2014 and secondary pages are not used. Jeukendrup 2014 (Sports Med 44(Suppl 1):S25-33) remains the cited basis for the multiple-carbohydrate point. |
| Fluid: individual sweat rates, weigh before and after exercise, avoid more than 2% body weight loss | Sawka et al. Med Sci Sports Exerc 2007;39(2):377-90 | Confirmed. |
| Mean BMI of French adults 18–74 in 2015: 25.8 [25.5–26.1]; men 26.0 [25.7–26.4], women 25.7 [25.2–26.1] (measured) | Verdot C, Torres M, Salanave B, Deschamps V. Bull Epidémiol Hebd. 2017;(13):234-41, p. 236 | **Confirmed in the primary text** (PDF supplied by the user). No mean by age in the article (Figure 1 gives class shares for 18–39, 40–54, 55–74 only). Used for the estimated weight on the French interface (Req 3.9). |
| Mean BMI of US adults 20+ by sex and 10-year age group, August 2021–August 2023 (measured), e.g. men 30–39 29.5, women 30–39 30.5 | Fryar CD, Gu Q, Afful J, Carroll MD, Ogden CL. Vital Health Stat 3. 2025;(50):1-28, Table 10. DOI 10.15620/cdc/174595 | **Confirmed in the primary text** (PDF supplied by the user). Public domain ("may be reproduced or copied without permission"). Used for the estimated weight in every other language (Req 3.9). An AI-generated summary supplied earlier gave 29.1 for all adults; the report gives 29.4 (men) and 30.0 (women), so only the report is used. |

## Low energy availability

| Claim | Source | Status |
|---|---|---|
| IOC consensus on RED-S | Mountjoy et al. Br J Sports Med 2018;52:687-97, and 2023 update Br J Sports Med 57(17):1073-98 | Both confirmed. I could not open the text to read their exact position on thresholds. |
| Energy availability = (intake − exercise energy) / fat-free mass | Loucks 2011, J Sports Sci | Confirmed that the paper exists. |
| 45 kcal/kg FFM/day for energy balance, below 30 linked to impaired function, no single threshold | Thomas 2016 (citing Loucks); Loucks & Thuma. J Clin Endocrinol Metab 2003;88(1):297-311 | **Confirmed in the primary text.** The stand says EA was first studied in females, and that impairments occur across a continuum, not at one threshold. The app shows 45 and 30 as reference points and gives no verdict. It also gives a worked example (60 kg, 20% body fat, intake 2400, exercise 500 gives 39.6) for the unit test. |

## Training load and injury

| Claim | Source | Status |
|---|---|---|
| Session RPE × minutes is a valid load measure | Foster et al. J Strength Cond Res 2001;15(1):109-15 | Confirmed. |
| ACWR should not drive injury-prevention decisions | Impellizzeri et al. Int J Sports Physiol Perform 2020 (PubMed 32502973) | Confirmed. The paper states there is no evidence supporting ACWR for training-load systems or injury-risk recommendations. |
| More than 30% progression is risky | Nielsen et al. J Orthop Sports Phys Ther 2014;44(10):739-47 | **Corrected.** The finding is for **novice runners**, a progression above 30% **over a 2-week period**, compared with below 10%, and it varies by injury type. It is an association. It is not a rule for experienced runners. |
| Graded progression did not reduce injuries | Buist et al. Am J Sports Med 2008;36(1):33-9 | Confirmed (RCT, novice runners). |

## Soreness and muscle load

| Claim | Source | Status |
|---|---|---|
| Soreness follows unaccustomed or eccentric exercise | Clarkson & Hubal. Am J Phys Med Rehabil 2002;81(11 Suppl):S52-69 | Confirmed. |
| Soreness peaks 24–72 h after exercise | Cheung, Hume, Maxwell. Sports Med 2003;33(2):145-64 | **Corrected.** The review is confirmed, but I attributed the timing to Clarkson & Hubal. The 24–72 h range is secondary only, and one review gives 24–48 h. Soreness depends on novelty and eccentric load, so a prompt should follow unaccustomed or eccentric-heavy sessions (long downhill, first long run after a break), not every hard session. |
| Quadriceps dominate braking and support early in stance. Soleus and gastrocnemius dominate propulsion and support late in stance | Hamner, Seth, Delp. J Biomech 2010;43(14):2709-16 | Confirmed for these three muscle groups. Gluteal and hamstring roles were **not** confirmed. The exposure table lists only verified muscles until the full paper is read. It is a simulation at set speeds. |

## Injury recording and running injuries

| Claim | Source | Status |
|---|---|---|
| Body-region coding | SMDCS and OSIICS revised 2020 consensus versions. Br J Sports Med 2020;54(7):397 | **Corrected.** The title is as stated. I cited it as "Rae 2020". The author list was not confirmed. Groin and ankle were noted as hard-to-define regions. |
| Injury recording method | IOC consensus statement, methods for recording and reporting injury and illness in sport 2020. Br J Sports Med 2020;54(7):372 | Confirmed (Bahr et al., IOC Consensus Group). |
| Overuse injury questions | Clarsen et al. Br J Sports Med 2013;47(8):495, updated Br J Sports Med 2020;54(7):390 | Confirmed. Validated in 313 athletes from five sports (not running). The 2020 update is the version to follow. |
| Knee is the most common running injury site | van Gent et al. Br J Sports Med 2007;41(8):469 | Review confirmed (rate 19.4–79.3%). "Knee most common" is secondary only. Videbæk 2015 (Sports Med, injuries per 1000 h) confirmed to exist. |
| Pain level up to 5/10 allowed if it settles by next morning | Silbernagel et al. Am J Sports Med 2007;35(6):897-906 | Confirmed as a pain-monitoring model in an RCT on **Achilles tendinopathy**. It is not a general rule. |
| Pain drawings localise pain reliably | Margolis et al. Pain 1986;24(1):57-65. Test-retest study, Pain 1988 (PubMed 3380550) | **Corrected.** Reliability was tested in 51 chronic pain patients, not athletes. Use drawings for location only and make no psychological or diagnostic inference. |

## Other

| Claim | Source | Status |
|---|---|---|
| Menstrual cycle effect on performance is trivial and variable | McNulty et al. Sports Med 2020;50(10):1813-27 | Confirmed. 78 studies. Performance might be trivially lower in the early follicular phase, with a credible interval that includes zero. This supports leaving the cycle log out of scope. |
| Race time T2 = T1 × (D2/D1)^1.06 | Riegel. Am Sci 1981;69(3):285-90 | Confirmed. Riegel states the range as 3.5 to 230 minutes. A marathon slower than 3 h 50 min is outside it. The exponent comes from world-record data. |
| VDOT: oxygen cost VO2 = −4.60 + 0.182258 v + 0.000104 v² (v in m/min), divided by the sustainable fraction of VO2max F = 0.8 + 0.1894393 e^(−0.012778 t) + 0.2989558 e^(−0.1932605 t) (t in minutes) | Daniels & Gilbert. *Oxygen Power: Performance Tables for Distance Runners*, 1979 | **Confirmed against a published VDOT table** (image supplied by the requester, "VDOT values associated with times raced over some popular distances", VDOT 30 to 60, nine distances from 1500 m to the marathon). I solved the equations for the race time at each of the 207 table values: mean absolute difference 0.06%, largest 0.20% (VDOT 42, 1500 m: 6:19 in the table, 6:18 computed). The computed times are on average 0.04% short, which fits rounding. Examples: VDOT 50 gives a 5 km of 19:56 (table 19:57) and a marathon of 3:10:40 (table 3:10:49). Limits: the table's provenance is not stated on the image, it covers VDOT 30 to 60 only, and it contains no training-pace zones, so the E/M/T/I/R percentages are still unverified. It shows the coefficients are right. It does not show that VDOT predicts any one athlete's race. |
| Banister impulse-response (fitness and fatigue) model | Banister et al. 1975 | **Confirmed** as the origin of the model by several academic sources (a 2025 arXiv paper on the model, and Morton et al., J Appl Physiol 1990, "Modeling human performance in running"). I could not confirm the journal reference (I recall Aust J Sports Med 1975;7:57-61). The model needs individual fitting and is not used to change elite programmes, so show the load trend as information only. |

## Additional findings from the ACSM/AND/DC 2016 stand (primary text)

| Finding | Use in the spec |
|---|---|
| Resting energy: the stand cites Cunningham and Harris-Benedict for athletes, says RMR may be about 10% above BMR, and encourages population-specific equations. It does not mention Mifflin-St Jeor. | Req 3.1 now allows an FFM-based equation (Cunningham, Katch-McArdle) when body fat is known, and labels all values estimates. |
| Hydration: sweat rates 0.3–2.4 L/h, limit loss to under 2% body weight, typical intake 0.4–0.8 L/h, 5–10 ml/kg 2–4 h before, 125–150% of deficit after, over-drinking causes hyponatraemia. | Req 3.5. The app never advises drinking above sweat rate. |
| BMI is not appropriate for athletes. A single rigid optimal body composition should not be recommended. Use ranges and the athlete's own trend. | Req 3.7. |
| Slow weight loss (under 1% per week, 250–500 kcal/day deficit) is described. | Out of scope (Req 3.8). |
| Energy needs rise possibly in the luteal phase and fall possibly in the follicular phase. The stand says "possibly". | Supports leaving the cycle log out of scope. |
| The stand is "in effect until December 31, 2019" and ends with the ACSM disclaimer that the information is not an absolute or universal recommendation. | Req 9.5 and Req 9.2. |
| Copyright notice on every page: unauthorised reproduction is prohibited. | Req 10.2. The PDF is not stored in the repository. |

## Licence pass (Req 10), 31 Dec 2026

Scope: the code and UI of the athlete-profile and account-deletion work up to 45bf225 (`lib/athlete`, `lib/privacy`, `lib/account`, `components/athlete`, the athlete and delete-account settings components, `api/athlete`, `api/privacy`, `api/account`, the `athleteValues.`, `athleteSettings.`, `accountDelete.` and `accountDeleted.` dictionary keys, `docs/athlete-formulas.md`).

### Citations still missing a DOI or a check (Req 10.1)

DOIs are given in the code only where they were checked. The sandbox could not reach Crossref or the publishers on 31 Dec 2026, so none were added from memory.

| Formula | In code | Missing |
|---|---|---|
| Karvonen 1957 | author, journal, year, volume, pages | DOI not checked |
| Margaria 1963 | author, journal, year, volume, pages | DOI not checked |
| Riegel 1981 | author, journal, year, volume, pages | DOI not checked |
| Loucks 2011 and Loucks & Thuma 2003 | author, journal, year, volume, pages | DOI not checked |
| Cunningham 1980 (comment only, not implemented) | author, journal, year, volume, pages | DOI not checked |
| Daniels & Gilbert 1979 | book title and year | Publisher and page not recorded. A book has no DOI. |
| FFM resting energy (370 + 21.6 × fat-free mass), called Katch-McArdle by calculators | Cunningham JJ. Am J Clin Nutr 1991;54(6):963-969 | **Confirmed (31 Dec 2026).** The journal abstract (ajcn.nutrition.org, PubMed 1957828) gives these constants and says the equation explains 65–90% of the variation. Code and UI renamed to Cunningham 1991, formula id `cunningham_ffm`. Athletes: O'Neill, Corish, Horner, Sports Med 2023;53(12):2373-2398 (doi:10.1007/s40279-023-01896-z): Cunningham 1980 and 1991 did not differ from measured RMR; ten Haaf 2014 was the most accurate. |
| Heart rate zone split (50–60% … 90–100%) | marked as a convention | No source. It is shown as a convention in the code, the docs and the UI. |
| Plausibility bounds and the 10% deviation rule (`validate.ts`) | marked as app design values | No source and none claimed. |

### Product names (Req 10.4)

| Name | Finding | Source | Use in this app |
|---|---|---|---|
| VDOT | Described as a registered trademark of The Run SMART Project. This is a third-party statement. The trademark register was not searched. | https://hardlooptempo.nl/ (secondary) | Not in the UI, the API or the dictionaries. One code comment and the docs say the Daniels-Gilbert equations are "the basis of the VDOT tables". Kept: they reach no user. |
| Normalized Power, Intensity Factor, Training Stress Score (TSS) | Registered trademarks of Peaksware (TrainingPeaks). | https://support.garmin.com/en-US/?faq=9EOIDzMcjx7kFqTJUGqHj5 ; https://www.trainingpeaks.com/learn/articles/glossary-of-trainingpeaks-metrics/ | Not used anywhere in `app/src`. |
| CTL, ATL, TSB | Common abbreviations of the fitness-fatigue model. Neither source above shows them as registered marks. | same two pages | Used in the older readiness code (`lib/ai/readiness.ts`, the coach prompt and tool text, `types/activity.ts`). Not shown in the UI or the dictionaries. Not part of the athlete-profile work. |
| Firstbeat, Body Battery | Not found in `app/src`. | none | None. |

A trademark check before release (Req 10.4) is still open: no register was searched and there was no legal review.

### Licences of lists and artwork (Req 10.5)

| Material | Phase | Licence checked | Status |
|---|---|---|---|
| OSIICS body-region and diagnosis lists | 3 and 4 | Yes, 31 Dec 2026 (web, secondary) | **Usable with acknowledgement.** The author's site says OSIICS is free to use provided it is appropriately acknowledged, and that four commercial injury management systems use it (johnorchard.com/about-osiics.html, quoted in search results; the page itself returned HTTP 403). The BMJ 2020 consensus article is "No commercial re-use": do not copy its text or tables; use the code list from the OSIICS release and cite it. To do before Phase 3: read the licence line of the current release (version 16, Orchard et al. 2025, J Sci Med Sport) and add the acknowledgement text to the app's credits. |
| OSTRC overuse injury questions (OSTRC-O2, OSTRC-H2) | 4 | Yes, 31 Dec 2026 (web, secondary) | **Not usable word for word without permission.** The BMJ articles (Clarsen 2013; Clarsen 2020, Br J Sports Med 54(7):390) are "No commercial re-use" or CC BY-NC. No separate licence for the questionnaire was found. Plan: write our own questions on the same concepts (participation, training volume, performance, pain), cite the OSTRC as the basis, and do not present them as the OSTRC questionnaire. Using the exact questions needs written permission from the OSTRC (Oslo Sports Trauma Research Center) or the authors. |
| Body-map artwork | 3 | No | Silhouettes are drawn in-house (decided; Req 4.16). No third-party artwork, trace or photo is used. BodyParts3D and Z-Anatomy are CC BY-SA, so derived assets would need the same licence. |

### Repository content (Req 10.2, 10.3)

- No PDF, CSV or spreadsheet is tracked (`git ls-files`).
- The Daniels-Gilbert test holds five spot values. No part of a published table is committed.
- Source comments, `docs/athlete-formulas.md` and the dictionaries use our own wording. No long passage matches a source. The sentence "General recommendation from published guidelines. It does not replace advice from a registered dietitian, doctor or coach." is our own wording for Req 9.2.
- No calculator URL, calculator header comment or copied calculator code is present.

### Device calories (energy availability, exercise energy source 2)

| Source | Finding (31 Dec 2026) | Source | Effect |
|---|---|---|---|
| Garmin activity total and FIT `session.total_calories` | Total calories = active + resting (Garmin support "Calorie terminology"; Garmin forums). | https://support.garmin.com/en-US?faq=lkl4cwCLlK7ox362uGQEV7 | Treated as gross and confirmed: resting energy of the duration is subtracted (`upload_fit`, `garmin`). |
| Strava `calories` (DetailedActivity) | Not documented as gross or active. A Strava community answer says Strava uses the active value when a source gives both (Apple Watch example); another says all Strava calories are activity calories. | communityhub.strava.com (developers forum, secondary) | Uncertain. Energy is the range [device - resting, device]. Classified against the Compendium band for information. Decision (requester): mark Strava energy uncertain, check whether the value is total or active, show where the estimate sits. |
| TCX `Calories` | Not checked. | none | Kept as gross, recorded as `assumed_gross`. |
| 2024 Adult Compendium of Physical Activities | One MET is a multiple of resting energy (1 kcal/kg/h). Gross = MET x kg x h, net = (MET - 1) x kg x h. Herrmann SD et al. J Sport Health Sci 2024;13(1):6-12, PMC10818145. Primary page and pacompendium.com returned HTTP 403, so the values (cycling 01010 to 01060, resistance training 02054, soccer 7.0 and 9.5) are **secondary**, read on pages that quote it. Licence statement not read. | https://pmc.ncbi.nlm.nih.gov/articles/PMC10818145/ | Bands for the total-or-active check. Per-value pages are in `device-calories.ts`. |
| Fuller D et al. JMIR Mhealth Uhealth 2020;8(9):e18694 | Systematic review: no wearable brand measured energy expenditure accurately (authors' repository README). MAPE 9.9 to 57.4% quoted by a secondary page. Abstract not read. | https://mhealth.jmir.org/2020/9/e18694 | Justifies a wide band. The 30% width is an app choice. |

Running activities with a distance do not use device calories (the net running cost comes first), so the open question affects rides, gym sessions and other sports.

## Phase 3 body map (proposed 2027-01)

Checked by web search snippets. Fetches of PMC, the klokeavskade.no PDFs and the IJSPT page returned
HTTP 403, so no full text was read. Status: **confirmed** (title and citation seen, claim seen in a
snippet or abstract), **secondary** (claim only on a non-primary page), **not verified** (could not be
checked), **app choice** (no source claimed).

| Claim or item | Source | Status | Use |
|---|---|---|---|
| IOC 2020 consensus exists and defines the recording method for injury and illness in sport | Bahr R et al. Br J Sports Med 2020;54(7):372-389, PMC7146946 | Confirmed (title and citation in several search results) | Cited for the region categories |
| The IOC 2020 body-area list: head, neck, shoulder, upper arm, elbow, forearm, wrist, hand, chest, thoracic spine, abdomen, lumbosacral, hip/groin, thigh, knee, lower leg, ankle, foot | Same, Table of body areas | **Not verified.** The table was not readable (PMC and the klokeavskade.no PDF returned 403). The list is the requester's, plus abdomen. One athletics paper (IJSPT, search snippet) uses "Lumbosacral" as a body area, which is secondary and does not say which classification it follows | Region table in `design.md`. Read the paper before `regions.ts` ships |
| OSIICS and SMDCS have revised 2020 consensus versions; the groin and ankle were hard to define as body parts | Bahr R et al. Br J Sports Med 2020;54(7):397 (klokeavskade.no listing) | Confirmed from a search snippet for the groin and ankle remark. Author list not confirmed | Note in `design.md` |
| OSIICS is free to use if appropriately acknowledged | johnorchard.com/about-osiics.html | Secondary (search snippet). The page returned 403 | Acknowledgement line below |
| OSIICS version 16 | Orchard et al. 2025, J Sci Med Sport; PMC13008443 | Not verified (403). Not needed: only region names are used | None |
| OSIICS v13 and later align with the IOC 2020 body areas | Requester's statement | **Not verified** | Not relied on. The IOC list is cited on its own |
| 0–10 numeric rating scale for pain intensity is one of the scales compared in the literature | Hjermstad MJ et al. J Pain Symptom Manage 2011;41(6):1073-93, DOI 10.1016/j.jpainsymman.2010.08.016, PMID 21621130 | Confirmed that the review exists (citation and title). Findings not read | Supports 0–10 as a familiar scale. It covers pain, not soreness |
| Muscle soreness has been rated with pain scales (VAS, 0–10 style) and with a 7-point Likert scale | Title and abstract lines seen: PMID 10645112 (ordinal vs continuous soreness measure); PMID 17474037 (DOMS, unidimensional vs multidimensional instruments); PMID 17993794 (7-point Likert scale of lower limb muscle soreness) | Secondary (search snippets only). Authors and years not recorded | Shows that a 0–10 soreness rating is not unusual. No study found that validates 0–10 for soreness specifically |
| Soreness scale 0–10 in this app, anchors "no soreness" and "worst soreness imaginable" | none | **App choice.** Already set in Req 4.3. Flag for the requester (open question 2) | Req 4.9 |
| Quadriceps are the largest contributors to braking and support early in stance. Soleus and gastrocnemius are the largest contributors to propulsion and support in late stance | Hamner SR, Seth A, Delp SL. J Biomech 2010;43(14):2709-16, PMC2973845 | **Confirmed** from the abstract in a search snippet. Running simulation at set speeds | Exposure hint for `run` |
| Quadriceps are loaded in cycling | Candidates seen: Raasch & Zajac, J Neurophysiol 1999;82(2):515-25 (pedaling muscle groups); Neptune et al., Gait Posture 2002 (PII S0966-6362(02)00068-1, muscle coordination of the leg). Titles only | **Not verified.** Neither abstract was read | Cycling hint off until read and approved |
| Soreness follows unaccustomed or eccentric exercise, and usually peaks 24–72 h after | Clarkson & Hubal 2002; Cheung 2003 (see "Soreness and muscle load") | As stated above: the first is confirmed, the 24–72 h range is secondary. One snippet here ("Validation Study for a Model of Acute Muscle Pain", researchgate) says pain peaks 24–48 h | Day-after timing is D + 1 only. No claim about 72 h |
| Prompt trigger: day type `long` or `quality`, or `isHardSession` | `lib/nutrition/day-type.ts`, `lib/plan/replan-rules.ts` | App choice. The thresholds inside (75, 120, 90, 150 min, zone 4) are app values. `day-type.ts` gives them no citation; its load mapping cites ACSM/AND/DC 2016 | Req 4.12. Decision 1 |
| Stale rating shown unfilled after 7 days | none | **App choice, no source** | Req 4.10. Decision 4 |
| AI context window of 7 days | none | **App choice, no source** | AI context. Decision 5 |
| Target size 44 × 44 px for touch | WCAG 2.2 SC 2.5.5 Target Size (Enhanced), level AAA (W3C). The minimum level AA is 24 × 24 px (SC 2.5.8) | **Not verified in this work** (recalled, W3C page not opened) | Req 4.13. Check the W3C page before release |
| No colour-only information | WCAG SC 1.4.1 Use of Color | **Not verified in this work** (recalled) | Req 4.13 |
| GDPR Art. 9 health data, Art. 7(1) proof of consent | Regulation (EU) 2016/679 | Already relied on in the spec and in 035. Not re-read | Consent trigger, Req 7 |
| Muscle names and region names | Common anatomical terms | No licence issue. Not a copy of any list | Labels |

### Acknowledgement line for the UI (draft)

- en: "Body regions follow the Orchard Sports Injury and Illness Classification System (OSIICS) and the IOC 2020 consensus."
- fr: "Les zones du corps suivent l'Orchard Sports Injury and Illness Classification System (OSIICS) et le consensus du CIO de 2020."

The wording is a draft. The author's licence line was read only as a search snippet. Confirm the
exact acknowledgement the author asks for before release. No OSIICS code, code table or paper text
is copied. Only region names are used.

### Pages that returned HTTP 403 (Phase 3 work)

- pmc.ncbi.nlm.nih.gov/articles/PMC7146946/ (IOC 2020)
- pmc.ncbi.nlm.nih.gov/articles/PMC10646851/ (football extension of the IOC 2020 statement)
- klokeavskade.no: `bahr_2020_international-olympic-committee-consensus-statement.pdf` and `bahr_2020_sport-medicine-diagnostic-coding-system.....pdf`
- ijspt.scholasticahq.com: attachment 82556 (athletics injury paper)
- Earlier, from the licence pass: johnorchard.com/about-osiics.html, PMC13008443 (OSIICS v16)

### Open questions for the requester

1. Day-after prompt: `long` only (closest to Req 4.6), or `long`, `quality` and `isHardSession` (wider, no new threshold)?
2. Soreness scale: keep 0–10 as an app choice, or switch to the 7-point Likert scale of lower limb soreness (PMID 17993794, not read) for which a validation paper exists?
3. Buttock: keep a `buttock_{left,right}` region, and is "hip/groin" the right IOC category? The category is not verified.
4. Show a rating older than 7 days unfilled, or keep the colour for any age?
5. AI context: send ratings from the last 7 days, or the latest rating per region of any age?
6. Write path: service role through `/api/body/soreness` (like 035) or the athlete's own client with INSERT and UPDATE policies?
7. Where to store the first-use medical acknowledgement: browser only, or an account record (needs a new column or table, and is health-adjacent)?
8. Cycling hint: approve quadriceps as an app choice now, or keep it off until a biomechanics source is read?
9. Free-text note: confirm "no note".
10. Read the IOC 2020 body-area table (Bahr 2020) yourself, or give me access to a readable copy, before `regions.ts` ships.
