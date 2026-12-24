# EZ Vibes — Brand Kit V1

**Version:** 1.0 • December 24, 2026  
**Owner:** EZ Vibes founder  
**Status:** Founder-approved V1 design direction; tracked for maintainer review. This is a design reference, not an implementation or publishing authorization.

## 1. Brand purpose and positioning

**Purpose:** Make it easier for people to find live music they would otherwise miss, connect with their communities, and support the artists and venues that keep North Carolina's music scene alive.

**Positioning:** EZ Vibes is a North Carolina live music discovery and community platform, combining curated media, event discovery, and practical support for artists, venues and festivals.

**Brand promise:** Find your next show. Find your people.

**Personality:** authentic, approachable, music-first, curious, local, practical, independent. Modern digital experience; genuine human culture.

**Audience:** First-time concertgoers, dedicated local fans, artists, venues, festivals and community partners. Make each experience useful without requiring people to understand our underlying technology.

## 2. Brand architecture

- **EZ Vibes:** the public-facing umbrella brand, across live-music discovery, the concert calendar, Top Picks newsletter, live events, social channels and partner-facing materials.
- **Nido:** the underlying concert-data and product platform. Use the same design foundation; do not invent a separate public brand identity for every tool or agent.
- **Top Picks:** the recurring editorial product, not a distinct logo/color system.
- **Partner-facing experiences:** professional, data-forward communication within the same identity.
- Public copy should lead with the fan or partner outcome, not internal agent names, AI infrastructure or technical jargon.

## 3. Color — one palette

Use the current Nido design tokens. No new secondary palette, amber brand accent, gradient palette, or arbitrary hexadecimal colors. Operational status tokens may remain where already defined in code; they are not brand colors.

| Role | Token | Value | Usage |
|---|---|---|---|
| Primary brand accent | `--ez-mint` | `#6DD5A5` | Primary CTA backgrounds, logo on ink, active indicators |
| Main text / dark surface | `--ez-ink` | `#0A0A0A` | Headlines, body text, dark feature sections |
| Main surface | `--ez-surface` | `#FFFFFF` | Canvas, cards, readable white-on-ink text |
| Highlight surface | `--ez-mint-soft` | `#D9F7E8` | Light callouts, account benefits, selected surfaces |
| Accent text | `--ez-green-text` | `#0B6B47` | Accessible links, emphasis on light surfaces |
| Strong accent text | `--ez-green-strong` | `#0B5A3C` | Hover/strong green where appropriate |
| Secondary surface | `--ez-surface-soft` | `#F6F7F8` | Separators, quiet backgrounds, secondary cards |
| Borders | `--ez-border` | `#E5E7EB` | Card borders and dividers |
| Strong borders | `--ez-border-strong` | `#D1D5DB` | Control borders |
| Muted text | `--ez-text-muted` | `#4B5563` | Secondary text |
| Muted on dark | `--ez-text-muted-on-dark` | `#C4C4C8` | Secondary text on ink |

Use mint with ink text, not white text on mint. Use deep green with light surfaces. Keep contrast at WCAG AA for text (4.5:1 normal / 3:1 large) and relevant controls; test in context, including any photo or pattern behind text. States must be distinguishable without color alone.

Prefer white and ink for the bulk of the interface; mint is a focused, recognizable action accent. Dark sections can provide editorial character without turning the whole product into a dark theme.

## 4. Typography

**Primary family:** Plus Jakarta Sans, a clean sans-serif (existing shared font stack; 400, 500, 600, 700, 800). Fall back to the current system sans-serif stack if unavailable. Sans-serif type is the V1 default across product, editorial and creative work; do not add a second display font or decorative typeface.

| Style | Recommended mobile size / line height | Weight |
|---|---|---|
| Hero/headline | 36–44px / 1.05–1.15 | 800 |
| Page title | 28–32px / 1.15 | 700–800 |
| Section heading | 20–24px / 1.2 | 700 |
| Card title | 16–20px / 1.3 | 700 |
| Body | 15–16px / 1.5 | 400–500 |
| Button | 14–16px / 1.3 | 700 |
| Supporting metadata | 12–14px / 1.4 | 500–600 |

Use sentence case, clear text, short headings, strong visual hierarchy and comfortable line spacing. Prefer 16px for mobile body text and readable labels over tiny type. Avoid excessive uppercase, decorative type, text-heavy posters and generic AI copy. Existing UI patterns take precedence over needless component churn.

## 5. Logo and brand assets

The current Nido header uses a mint EZ monogram inside an ink rounded-square badge and a black “EZ Vibes” wordmark. Use the original header component/shape, not a redrawn or generated lookalike. Its implementation is in `client/src/components/public/EzHeader.vue`.

- Keep the horizontal lockup for navigation, newsletters and partner materials; the monogram is useful for avatars, compact marks and favicons after rights and production asset review.
- Preserve proportions, legibility and clear space of at least half the monogram's height where feasible.
- Dark background treatment: white wordmark with the existing recognizable mint mark, provide a contrasting badge treatment as needed; review exported variant before rollout.
- Do not stretch, outline, shadow, recolor, add unrelated symbols or invent logo variants. Do not replace legacy public assets until the founder reviews the existing originals and final exports.
- Asset inventory still needed: original/high-resolution logos, approved SVG/PNG exports, avatars, approved real photography, partner logos and current QR codes. Preserve existing QR destination and scan-test before printing.

## 6. Visual language — signal pattern

**Proposed motif for review:** quiet concentric arcs/rings, inspired by sound waves, records and live signals. A low-contrast repeating dot/grain texture is an optional alternative for print/editorial backdrops. Use ONLY existing brand colors plus transparency.

- Example dark backdrop: ink background with rings in mint at approximately 7–13% opacity, offset toward a corner. Keep the reading area predominantly solid and use a solid CTA. No new accent colors.
- Example light backdrop: white/soft mint with deep-green rings at approximately 4–8% opacity.
- Use a single motif sparingly on hero panels, newsletter header banners, social template covers and event recaps. Keep forms, tables, event-list cards, partner reports and normal reading surfaces plain.
- Never infer real venue photos or events from a generated pattern. No visual clutter over copy, no animating pattern by default. Avoid over-designed neon festival imagery.
- CSS implementation concept (evaluate contrast and rendering before implementation):
  ```css
  .ez-signal-backdrop {
    background-color: var(--ez-ink);
    background-image: repeating-radial-gradient(
      circle at 95% 12%,
      transparent 0 29px,
      rgba(109, 213, 165, 0.10) 30px 31px,
      transparent 32px 46px
    );
  }
  ```

## 7. Photography and creative materials

Real images first: founder/partner-provided and rights-cleared concert photos, artist imagery, live venues, candid audiences and local streets. Show North Carolina music culture, not generic luxury nightlife. Use natural texture, documentary lighting and grounded, warm editorial character; warmth should come from the image, not an added brand color.

- Preserve artist identities, context, credit and content rights; verify consent/rights for every asset used externally. Do not synthesize event evidence, attendees or partner endorsements.
- Use source imagery approved for the particular post, event or publication. Never pass a synthetic scene as a real concert.
- Posters and social graphics: a short headline, accurate date/venue where applicable, uncluttered layout, one CTA, and recognizable EZ lockup. Prefer authentic photos or official rights-cleared posters rather than fake event flyers.
- Allow editorial photography to retain its natural color; avoid excessive filters and artificial-looking imagery.

## 8. Interface rules

Reuse existing `Ez*` patterns and `client/src/style.css`. Do not create a competing theme or new UI library.

- Cards: 16px radius; controls: 12px radius; pills: existing full radius; restrained borders, minimal shadows.
- Mobile first: 16px page gutters; 12–16px card padding; generally 24px spacing between sections. Design the narrow layout first (320px and representative 390px), then adapt to tablet and desktop. Keep primary content readable without horizontal scrolling; allow text to wrap and reflow at 200% zoom. Large, legible tap targets (minimum 44px), visible focus state, keyboard access, semantic labels and sufficient contrast.
- Simplicity and intuitive interaction: clear navigation, plain-language buttons, predictable placement, familiar controls and progressive disclosure only when it reduces clutter. Minimize steps for useful tasks and keep secondary actions quiet. Do not add decorative widgets, redundant labels, needless badges or competing CTAs.
- One primary action per section. Mint signifies the main action; quiet outlines/text for alternatives.
- Use actual catalog data only. Clear loading, empty, unavailable and error states; no fictional counts, ticket prices, claims or stale listings.
- Public discovery: surface useful, approved concert information and unmistakable navigation; prefer outcome-first actions such as “Explore concerts” and “Save a show” wherever supported. Avoid misleading links or making content inaccessible behind unnecessary steps.
- Account and subscription forms: explain user benefits and clearly distinguish marketing consent from account creation. Protect private user content and honor explicit choices.
- Partner-facing UI: straightforward white/ink layout, consistent components; show accurate aggregate information with context, source and date range. Do not promise sales or expose individual fan details.
- A visual concept is not an implemented or production-tested experience. Verify behavior, responsive layout, keyboard and focus states, contrast, and error/empty states before calling a user-facing change ready.


## 9. Voice and editorial standards

**Sound like:** a knowledgeable friend who is active in the scene. Concise, useful, welcoming, and grounded in real details. Make local music easy to discover.

**Use:** “Find your next show.” “Explore concerts.” “Save a show.” “Get weekly Top Picks.” “Discover live music across North Carolina.”

**Avoid:** generic hype, false urgency, overclaiming, long marketing filler, “revolutionizing the music experience,” fake testimonials or forced slang. Keep paid placements conspicuously labeled; preserve independent editorial judgment.

| Channel | Execution |
|---|---|
| Website/app | Short outcome-first headings; clear actions and accurate state |
| Top Picks / Firenze | Curate specific real events and reasons to attend; consistent headings, CTA and color tokens; distinguish paid promotion |
| Social and creative | First-frame hook, real scene imagery, readable graphic text, one main action; native voice by platform |
| Partner communications | Professional, useful, transparent, respectful; evidence-based and no unsupported performance promises |
| In-person | Clean quick-to-scan CTA and verified QR; prioritize real music experiences |

## 10. Agent reference and governance

**For any agent generating user-facing UX, social content, newsletter material or partner communication:**

1. Read this versioned kit and the existing task-specific workflow before drafting.
2. Reuse the canonical design tokens and exact source logo; use no extra brand palette.
3. Use truthful, approved concert facts and rights-cleared assets. Preserve editorial and privacy controls.
4. Show a clear hierarchy, readable mobile presentation and meaningful action. For campaign links, follow the applicable approved attribution workflow.
5. Before handoff, report the brand version/reference, modifications or deviations, asset/source rights, and QA. If the task is outside the kit, ask the founder rather than creating a conflicting system.
6. Drafting does not authorize publishing, sending, production changes, spending, merges or deployments.

**Engineering (Frankfurt / RDU / approved OpenAI sessions):** coordinate shared decisions and reuse tokens, components, and approved route contracts. One owner per file boundary; follow repository AGENTS.md and existing release gates.

**Editorial and creative agents (including Firenze):** reference the same guide in prompt/brief inputs; use token values for email/social graphics instead of inventing colors. Keep human editorial and rights review. The brand kit is not a publishing credential or workflow trigger.

**Operations / PMO / Bologna:** track approved version and distribute the repo reference to connected agents; verify that external agents can actually read it. Use an exported read-only copy when an agent lacks repository access; do not maintain independently mutable competing copies.

### Repository ownership and change control

- This file is the canonical public-safe brand reference. [Global design tokens](../../client/src/style.css) remain the implementation authority for the current UI palette, spacing and typography.
- The [root operating contract](../../AGENTS.md), [developer docs index](../README.md), and [agent context map](../catalog-operating-system/agent-context-map.md) point to this guide. Keep adapters thin; do not copy these rules into model-specific prompt files.
- Review existing assets before introducing tracked brand assets; include only public-safe, redistributable assets. Private strategy, unreleased content, personal information, and operational details belong outside public developer docs.
- Verify any inconsistencies in existing UI or editorial implementations read-only; migrate in a separately scoped and tested change. Do not create a parallel token system.
- Agents without repo access may use an approved versioned read-only export. The repo is the source of truth; do not maintain independent mutable copies. Actual prompt/runtime adoption must be verified.
- The founder owns brand changes. Increment the version and update the canonical guide and implementation together through review if colors, fonts, logo or other standards change. Preserve the repository's existing approval and release gates.

## 11. Implementation references and limitations

- [Global design tokens](../../client/src/style.css)
- [Header logo and component style](../../client/src/components/public/EzHeader.vue)
- [App layout](../../client/src/App.vue)
- [Web font loading](../../client/index.html)
- [Agent operating contract](../../AGENTS.md)
- [Agent context map](../catalog-operating-system/agent-context-map.md)
- [Developer documentation boundary](../README.md)

The V1 direction preserves existing Nido tokens and sans-serif typography, favoring clear text, mobile-first layouts, simple intuitive interactions, authentic local music imagery and a restrained optional signal-ring backdrop. No new secondary palette or amber brand accent. The type scale and signal-ring motif are design guidance and not claims of deployed behavior. Existing logo export variants and media rights need review before release. Source code supports the design foundation; this document does not establish live production styling, adoption by every agent, or a tested interface.
