# EZ Vibes Editorial Baseline

Status: provisional human-review rubric for #106. Not an automated quality score
and not a production prompt change. Updated 2026-10-02.

## Mission And References

The maintainer supplied these anchors:

- Creating a more connected NC Live Music Scene.
- Mental health and community through live music.

The [EZ Vibes newsletter homepage](https://ezvibes.beehiiv.com/) frames the product
around local discovery, community, curated newsletters, and access to shows.
The [July 21 newsletter](https://ezvibes.beehiiv.com/p/ez-vibes-weekly-top-picks-7-21-2026)
combines personal community recaps with artist context and an actionable local
schedule. This suggests a warm, knowledgeable local voice rather than generic
event advertising. These observations are editorial interpretation, not approved
scoring weights or a license to import historical event facts into new drafts.

The [Instagram account](https://www.instagram.com/ezvibesinc) is a supplied reference,
but captions could not be retrieved. No social-post style has been inferred from
unseen material. Specific preferred editions, three captions, and a before/after
editorial example remain useful inputs for the next refinement.

## Human Review Rubric

Rate each axis 1-5: 1 conflicts with the baseline, 3 is usable with editing, and
5 is ready on this axis. Record a short reason and an example edit. Any invented
event fact or unsupported health claim blocks editorial approval regardless of
the average score.

| Axis                      | A strong draft                                                                      | Warning signs                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| NC scene authenticity     | Specific, source-supported artists, venues, cities, and musical context             | Generic nationwide copy or fabricated local familiarity                                   |
| Community invitation      | Welcoming language that helps people connect and participate                        | Exclusivity, pressure, or treating every show as a sales pitch                            |
| Musical usefulness        | Brief, distinct descriptions that help readers choose a show                        | Repetitive hype, forced scene slang, invented biography or billing                        |
| Factual discipline        | Dates, location, lineup, ticket links, and access details trace to supplied sources | Invented prices, free entry, set times, sold-out status, or testimonials                  |
| Mental-health sensitivity | Community and belonging expressed naturally when relevant                           | Promising treatment, guaranteed health outcomes, or making every concert a wellness claim |
| Mobile readability        | Scannable schedule, concise highlights, one useful invitation                       | Long filler introductions or burying practical details                                    |

Embrace warmth, local specificity, gratitude, curiosity, and natural invitations.
Avoid corporate superlatives, fake firsthand attendance, exaggerated certainty,
forced slang, and claims of therapeutic benefit without an appropriate basis.
Community purpose should guide the writing, not become a mandatory slogan in
every event entry.

## Pre-Flight Structural & Editorial Guards

Before staging a Beehiiv draft or syncing to Google Docs, every edition must pass:

1. **Sanitizer Guard:** Never pass raw HTML tags (`<a ...>`, `<br>`, `<b>`) into `type: "paragraph"` blocks. Stage modular `heading`, `button`, `poll`, and `html` blocks, with all Top Picks grouped into one cohesive `html` block.
2. **Showtime Syntax Guard:** Format door and showtimes in clear text on the venue line (`Venue – City • Doors X:XX PM / Show X:XX PM`). Never enclose door or showtimes in parentheses at the end of _The Vibe_ copy.
3. **Editorial Co-Author Check:** Account for both **Evan Bonertz** and **Camille Tate** in draft metadata/bylines and preserve writer permissions for `cltate1995@gmail.com`.

## Example Review Record

```text
Draft/fixture ID:
Source preview or input revision:
Reviewer:
Ratings (six axes): pending
Unsupported facts or links to resolve:
Before -> after edit:
Reason for the edit:
Decision: revise / approved for human-controlled publication
```

Use published newsletters for voice inspiration, not factual ground truth for a
new edition. Synthetic catalog fixtures own the offline facts; current approved
catalog records and verified external information own live edition facts. Human
approval is still required before a newsletter is sent or published.
