# English AI-tone patterns: what to cut and what to keep

This is a diagnostic list, not a list of forbidden words. Edit a sentence when the pattern adds no information, weakens accuracy, or mismatches the genre. Formal academic and technical English often needs passive voice, hedging, nominalization, and field terms. Do not flatten it into casual prose.

All before/after figures below illustrate sentence shape only; use numbers, comparisons, and outcomes only when the source supplies them.

## 1. Generic openings and inflated stakes

- "In today's rapidly evolving landscape..." / "With the advent of..." opens with an era, not a problem.
- "plays a pivotal role", "paves the way for", "sheds light on", "ushers in a new era", "has far-reaching implications" claims importance without saying what changed.

Before: "In today's rapidly evolving landscape, machine learning plays a pivotal role in transforming healthcare, ushering in a new era of patient care."

After (using only claims the source supports): "We report that the classifier identified high-risk lesions with 0.89 sensitivity on 12,000 pathology images."

If the source has no number, write the claim it does support. Do not import one.

## 2. False contrast and ready-made insight

Watch "It is not merely X but Y", "Rather than X, Y", "This is not about X; it is about Y", "The real question is..." and "What matters is not X but Y". State the claim directly; keep a real contrast when both sides were tested or previously claimed.

Before: "The real bottleneck is not the model, but the data."
After: "In our four datasets, reducing labeling errors from 8% to 2% improved accuracy more than doubling model size."

## 3. Vague attribution

"Studies show", "Experts agree", "Research has demonstrated", "It is widely believed" without a citation asks the reader to take authority on trust. Cite author and year if available; otherwise frame the statement as your inference or cut it.

## 4. Template transitions and announcing

"In this section, we will delve into...", "It is worth noting that...", "Furthermore, moreover, additionally" at the start of every sentence, and "In conclusion" followed by a summary that repeats the text. Keep transitions that carry real contrast, cause, sequence, or scope. Formulaic signposting can go.

## 5. Rule of three, symmetry, and synonym cycling

Every list has three parallel items; every paragraph has a concluding sentence; a method becomes "the approach", "the framework", "this strategy", and "the paradigm" in turn. Use as many items as the content requires, vary sentence and paragraph length with the information, and keep one term for one concept. Repeated terminology is clearer than elegant variation.

## 6. Inflated verbs and nominalizations

"conduct an investigation of" → "investigate"; "make a contribution to" → "contribute"; "provide a comprehensive overview of" → "review"; "leverage/utilize" → "use" unless the technical meaning differs; "facilitate" → say what helps what.

Keep nominalizations that name a real concept ("implementation", "segmentation", "analysis") or fit the discipline's conventions. "We performed an analysis of" can become "We analyzed" only when that is clearer.

Before: "The proposed module achieves a significant enhancement of inference efficiency."
After: "The module cuts inference latency from 42 ms to 27 ms per image."

## 7. Participle appendages

Sentence-final "-ing" phrases add significance or interpretation: "..., highlighting the importance of...", "..., underscoring...", "..., showcasing...", "..., reflecting...". Keep only when the relation is real and the phrase adds information.

Before: "Accuracy rose to 0.91, highlighting the robustness of our approach and underscoring its potential for clinical deployment."
After: "Accuracy on the held-out set rose to 0.91. We did not test external hospitals, so clinical deployment remains untested."

## 8. AI-associated vocabulary clusters

Words such as delve, tapestry, landscape, realm, navigate, foster, paradigm shift, robust, seamless, comprehensive, multifaceted, nuanced, vibrant, pivotal, and crucial become a problem when they are vague, repeated, or doing no work. Do not ban them. "Robust optimization" and "robust standard errors" name specific methods; "a comprehensive survey" can state its actual scope instead.

## 9. Hedging and certainty

"May possibly somewhat improve" stacks hedges; keep the one that carries the actual uncertainty. In the other direction, do not turn "was associated with" into "caused" or "may help" into "works". Preserve the strength, scope, and conditions of the original claim.

## 10. Formatting tics

Em-dash chains, bolded phrases in every paragraph, arrow-heavy fragments, emoji, title-case headings, and bullet lists where connected prose belongs. Keep bullets for steps, parameters, or parallel conditions, and follow the target venue's style guide. Formatting is secondary to clarity; do not replace readable formatting just to look less generated.

## 11. What to keep

- Academic: passive voice where the agent is unimportant, hedges, citations and their style, field terms, precise numbers and units, standard section structure, and necessary repetition of key terms.
- Technical: exact code, command lines, paths, versions, flags, preconditions, warnings, error messages, and step order.
- Any genre: direct questions, deliberate short sentences, real first-person statements, and an author's consistent spelling variety (US or UK, not mixed).
- User instructions and venue or house style come before these heuristics.

## Final checks

1. Does deleting this sentence remove information?
2. Can the reader tell who did what, under which conditions, and how strong the evidence is?
3. Would this paragraph fit unchanged into another paper or article? If so, add the specific object, scope, or action, or cut it.
