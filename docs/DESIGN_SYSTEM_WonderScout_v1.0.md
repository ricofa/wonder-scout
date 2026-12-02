# WonderScout AI — Design System

> **Document:** Design System v1.0 — proposed implementation baseline, pending owner review  
> **Product:** WonderScout AI — Premier League Edition  
> **Owner / Product approver:** Rico Fajar Afandi  
> **Date:** 2 December 2026  
> **Visual direction:** Dark Sports Intelligence — Restrained Emerald (approved direction)  
> **Companion documents:** `PRD_WonderScout_AI_Final_v1.1.md`, `TDD_WonderScout_AI_Final_v1.0.md`  
> **Intended location:** `docs/DESIGN_SYSTEM_WonderScout_v1.0.md`

## 00 — Purpose and authority

This document establishes the visual language, interaction patterns, reusable component standards, and page-level UX requirements for WonderScout. It is intended to be read before every frontend implementation milestone, beginning with Prompt 17.

- The PRD defines product scope and acceptance criteria; the TDD defines architecture, data semantics, and technical constraints; this document defines presentation and interaction standards.
- The actual implemented API and shared schemas define the wire contract. Report discrepancies with the approved PRD/TDD rather than inventing fields or silently changing domain behavior.
- This document does not authorize new product features, public release, unsupported roles, real-data activation, or changes to the backend, RAG corpus, MCP tools, or scoring algorithm.
- The owner approved the dark premium football analytics direction and restrained emerald accent. Detailed tokens, measurements, layout patterns, light theme, and implementation guidance below consolidate the prior design discussion and remain proposed until this document is approved.

## 01 — Design philosophy

**Product concept:** Hybrid AI Scouting Workspace — a desktop-first, data-oriented football intelligence application with AI insights embedded in the scouting experience, not a chatbot-only interface.

| Principle | Design implication |
|---|---|
| Evidence before opinion | Present verified data, ranking, provenance, and limitations before qualitative interpretation. |
| Professional, premium, restrained | Use dark neutral surfaces, crisp typography, subtle borders, and deliberate emerald accents. |
| Clarity over density | Group related metrics, use clear labels and units, and reveal technical evidence progressively. |
| Reproducible decisions | Keep season, role, run, snapshot, and data-as-of context visible wherever it affects interpretation. |
| Honest uncertainty | Distinguish missing data, unsupported roles, abstentions, incomplete assessments, and technical failures. |
| Accessible by default | Use keyboard-accessible controls, meaningful text labels, legible contrast, and non-color status indicators. |

Primary users are aspiring scouts and football analytics enthusiasts. Football Manager users may use real-world results as reference only; do not imply game integration, in-game attributes, or access to save files.

## 02 — Brand identity and voice

- Product name: **WonderScout**; formal product name: **WonderScout AI**.
- Optional supporting descriptor: **Football Intelligence**.
- Proposed short tagline: **Data-driven scouting. Evidence-backed intelligence.**
- Brand mark: a simple scout/search or targeting symbol, initially using an appropriate Lucide icon. A bespoke logo is not required for MVP.
- Interface language: English. Use plain, concise, analytical wording, sentence case for headings and labels, and verbs for actions.
- Use football terminology where useful; explain unfamiliar metrics through a tooltip or adjacent description.
- Avoid claims such as “guaranteed wonderkid”, “future superstar”, “AI confidence 99%”, or “best transfer”. A tactical-fit score is not a probability, potential rating, market value, or recruitment guarantee.
- No player photos, club crests, or league marks are required for the synthetic demo. Use neutral initials or silhouettes until asset rights and real-data readiness are verified.

## 03 — Color system

### 3.1 Theme tokens

Use semantic CSS custom properties, mapped to Tailwind CSS v4 and shadcn/ui theme tokens. The dark column is the chosen visual baseline; the light column is a proposed accessible companion palette. Hex values are canonical reference values, not a requirement to hard-code them in components.

| Semantic token | Dark (default) | Light (secondary) | Usage |
|---|---|---|---|
| `background` | `#0D1117` | `#F8FAFC` | App canvas |
| `foreground` | `#F1F5F9` | `#0F172A` | Primary text |
| `card` / `sidebar` | `#161D26` | `#FFFFFF` | Main surfaces |
| `card-foreground` | `#F1F5F9` | `#0F172A` | Surface text |
| `popover` / `secondary` | `#1C2531` | `#F1F5F9` | Menus, elevated surfaces, secondary actions |
| `secondary-foreground` / `popover-foreground` | `#F1F5F9` | `#0F172A` | Text on secondary surfaces |
| `muted` | `#1C2531` | `#F1F5F9` | Muted fill, skeleton base |
| `muted-foreground` | `#94A3B8` | `#475569` | Supporting text |
| `border` | `#2A3544` | `#CBD5E1` | Decorative dividers and card outlines |
| `input` | `#64748B` | `#64748B` | Control boundary where a border identifies the input |
| `primary` | `#10B981` | `#047857` | Main actions, selected state, score accent |
| `primary-foreground` | `#0D1117` | `#FFFFFF` | Text on primary buttons |
| `accent` | `#1C2531` | `#E2E8F0` | Hover and secondary selection fill |
| `accent-foreground` | `#F1F5F9` | `#0F172A` | Text on accent fill |
| `ring` | `#10B981` | `#047857` | Visible keyboard focus indicator |
| `destructive` | `#EF4444` | `#B91C1C` | Destructive actions and errors |
| `destructive-foreground` | `#0D1117` | `#FFFFFF` | Text on solid destructive buttons |
| `ai-accent` | `#A78BFA` | `#6D28D9` | AI insight labels and selected icons |

### 3.2 Semantic feedback colors

| State token | Dark | Light | Meaning |
|---|---|---|---|
| `success` | `#22C55E` | `#166534` | Confirmed action, validated result |
| `warning` | `#F59E0B` | `#B45309` | Limited evidence, incomplete coverage, caution |
| `error` | `#F87171` | `#B91C1C` | Failed operation or validation error |
| `info` | `#60A5FA` | `#1D4ED8` | Informational context |
| `ai-accent` | `#A78BFA` | `#6D28D9` | AI-generated qualitative content, not a confidence signal |

Use tinted backgrounds sparingly, with a readable foreground, icon, and explicit label. Reserve solid emerald for primary actions. Do not color every card or metric green; do not assign red/green based on fit thresholds without a defined methodology. The subdued decorative border token is not intended to be the sole visible boundary of an interactive control.

### 3.3 Theme behavior

- Default to dark when no saved preference exists. Provide a dark/light toggle in the header or account menu.
- Persist only the non-sensitive theme preference locally; authentication and watchlist state remain server-owned.
- Apply the theme early to avoid flashing an incorrect theme; update the root theme class and `color-scheme` consistently.
- Verify contrast in actual rendered components, including hover, focus, disabled, error and chart states. Target WCAG 2.2 AA: 4.5:1 for normal text, 3:1 for large text and meaningful non-text boundaries/indicators, where applicable. A palette alone does not certify compliance.

## 04 — Typography and icons

**Font:** Geist Sans for interface text and numerical data; Geist Mono for technical references, identifiers, and code. Fallbacks: system sans-serif and system monospace. Prefer locally bundled assets through the project's existing dependency/version policy; avoid mandatory third-party font requests at runtime.

| Role | Size / line height | Weight |
|---|---|---|
| Page title | 28 / 36 px | 600–700 |
| Section title | 20 / 28 px | 600 |
| Card title | 16 / 24 px | 600 |
| Body | 14 / 22 px | 400 |
| Label / table cell | 14 / 20 px | 400–500 |
| Supporting text / caption | 12 / 18 px | 400–500 |
| Headline metric | 28–32 / 36–40 px | 600–700 |

Use tabular numerals (`font-variant-numeric: tabular-nums`) in tables, scores, and numeric comparisons. Keep units next to the value or in the column header. Align numeric columns to the right. Avoid all-caps paragraphs; short navigation group labels may use uppercase.

Use Lucide React with a consistent stroke weight. Standard icon sizes: 16 px inline, 20 px navigation/action, 24 px prominent. Provide accessible names for icon-only controls and avoid emoji as primary interface icons.

## 05 — Spacing, sizing, and surfaces

Use a 4 px spacing base: 4, 8, 12, 16, 20, 24, 32, 40, 48 and 64 px. Prefer existing Tailwind utilities mapped to these values. Maintain consistent vertical rhythm rather than introducing arbitrary page-specific spacing.

| Element | Baseline |
|---|---|
| Compact control | 32 px height; not for primary mobile actions |
| Standard button / input | 40 px minimum height |
| Primary touch action | Prefer 44 px or larger target |
| Input / button radius | 6–8 px |
| Card / dialog radius | 8–10 px |
| Card padding | 16–24 px |
| Content section gap | 24–32 px |
| Card grid gap | 16–24 px |
| Borders | 1 px; subtle and consistent |

Use restrained shadows for popovers and dialogs where separation is needed. Avoid decorative glow, glassmorphism, noisy gradients, and excessive nested cards. Avoid animations that imply actual workflow progress; use short transitions for controls, respect reduced-motion preferences, and keep layout stable while loading.

## 06 — Application shell and navigation

Desktop-first, with responsive behavior across smaller screens. Proposed sizing defaults below can be adjusted for accessibility and content fit, but changes should be consistent across pages.

| Area | Desktop specification |
|---|---|
| Sidebar | 240 px expanded, 64 px collapsed; persistent navigation |
| Header | 64 px minimum; breadcrumbs, theme toggle, account menu |
| Content | Fluid width, 24–32 px padding; use sensible max width for reading/form content, not wide data tables |
| Desktop grid | 12-column conceptual layout, consistent gutters |
| Account menu | Display authenticated identity when available, theme preference if needed, sign out |

Proposed breakpoints: below 768 px stack content and use an accessible navigation drawer; 768–1023 px use compact/collapsed navigation where appropriate; at 1024 px and above use the desktop shell. Confirm actual usability at 375, 768, 1024 and 1440 px widths. Tables may scroll horizontally within their own region; the entire page should not overflow. Never hide essential evidence solely because the viewport is small.

### 6.1 Navigation and route map

| Surface | Proposed route | Navigation behavior |
|---|---|---|
| Login | `/login` | Public, redirect authenticated users appropriately |
| Register | `/register` | Public, redirect according to actual auth response |
| Discover | `/discover` | Default authenticated page; primary sidebar item |
| Scouting History | `/scouting` | Proposed list route; sidebar item |
| Shortlist / run status | `/scouting/$runId` | Contextual destination from Discover or History |
| Player Dossier | `/players/$playerId` | Contextual destination; preserve authorized run/snapshot context |
| Compare | `/compare` | Sidebar entry and contextual selection action |
| Watchlist | `/watchlist` | Sidebar item |

`/` redirects to Discover through the authentication guard. Route names for core views follow TDD Section 09; authentication and history routes are proposed additions. Do not expose unfinished features as working links: show a clear placeholder or disabled state until the relevant milestone. No dedicated generic dashboard, settings page, or marketing landing page is required at this stage.

Breadcrumbs should reflect context (e.g., Discover / Scouting results / Player dossier). Preserve filters and comparison selection in validated URL state when appropriate; no authorization decisions may rely on URL or browser storage. Dossier and compare routes must recover or request valid run/snapshot context on refresh or direct navigation; never silently substitute a different snapshot.

## 07 — Component guidelines

Use shadcn/ui primitives and existing accessible behavior; compose domain-specific surfaces rather than modifying primitive behavior independently per page.

| Component | Usage and behavior |
|---|---|
| Button | One clear primary action per decision area; secondary outline, tertiary ghost, explicit destructive variant. Loading state disables duplicate submissions. |
| Form field | Persistent label, optional help text, inline error and associated accessibility attributes. Placeholder is not a label. |
| Select / combobox | Display meaningful labels; disable unavailable role options only from verified constraints, with an explanation. |
| Age range | Dual controls or accessible range control; keyboard-editable values, enforce min ≤ max. |
| Card | Group one coherent topic; heading, context, content, optional action. Do not use every metric as a separate oversized card. |
| Badge / status | Short textual status with optional icon and semantic color. Do not invent confidence or status levels. |
| Data table | Clear headers, aligned metrics, sortable comparable columns, accessible sorting state; preserve original engine rank when sorting. |
| Dialog / sheet | Confirm destructive or context-changing actions; trap focus, support Escape, restore focus on close. |
| Tabs | Switch related content within a page; preserve essential context and provide keyboard navigation. |
| Tooltip | Clarify abbreviations, units and metric definitions; not the only place for critical warnings. |
| Toast | Brief confirmation or recoverable failure; never the only place for important workflow errors or limitations. |
| Skeleton / alert | Match expected content shape; accessible loading status; durable inline error or limitation messages. |
| Empty state | Explain why no content is available and provide a relevant next action when possible. |

Watchlist actions are acknowledged by the server before presenting success. Pending, failure, duplicate-save and deleted states must remain distinguishable. Notes are plain text and rendered safely.

## 08 — Data visualization

Charts support analytical interpretation, not decoration. Use Recharts with shadcn/ui chart compositions when the relevant milestone requires them. Provide an accessible text summary or table for all material chart values.

| Visualization | Intended use | Rules |
|---|---|---|
| Tactical fit score | Shortlist and dossier | Display backend score and documented scale; use an optional ring or bar. Null means `N/A`, never zero. No probability language. |
| Percentile bars | Dossier / role profile | Display backend-normalized percentiles with peer group, season and units/context. Do not derive scoring client-side. |
| Radar chart | Dossier / Compare | Use comparable normalized metrics on a common scale, identical axes/order and peer context. Omit the chart if required axes are unavailable; explain why. |
| Comparison table | Compare | Primary precise view for up to three players. Include values, units, minutes, benchmark context and missing markers. |
| Historical context | Dossier | Show season-scoped values separately where supported. Do not pool uncalibrated seasons or imply a trend from missing data. |

Proposed chart series colors: dark `#10B981`, `#60A5FA`, `#F59E0B`; light `#047857`, `#1D4ED8`, `#B45309`. Keep each player's series color stable within a view; distinguish series with labels and line styles/markers as needed. Purple is reserved primarily for AI content. Avoid 3D charts and unnecessary axes or gridlines.

Show zeros as observed zero, missing values as `N/A` (or a dash with a legend), and unsupported scores with a reason. Do not generate heatmaps, shot maps, passing networks, xG values, or any advanced visualization without the required actual data. Do not fabricate percentile axes or compare raw counts with different units on a radar chart. Highlight metric leaders only when values are comparable and direction of preference is defined; a higher value is not automatically better.

## 09 — Page standards

### 9.1 Authentication — Login and Register

Use a focused, centered form on the dark canvas, with brand mark, short page title, clear primary action and link to switch authentication pages. A quiet supporting brand panel on wide screens is optional; do not require player imagery. Fields, password policy, and errors follow the actual Better Auth contract (minimum password length currently reported as 12 characters; verify in source). Support password visibility toggle, keyboard submit, password manager/autocomplete and accessible errors. Do not disable paste or collect unnecessary profile data.

Keep authentication loading and session expiry distinct from network errors. Redirect to the authenticated workspace only after session verification. Do not expose raw provider errors, secrets or tokens. If session restoration fails due to a transient network error, present retry rather than assuming invalid credentials.

### 9.2 Discover

Main entry for a new scouting investigation. Suggested heading: “Discover talent.” Supporting text explains evidence-based young-player scouting. On desktop, use a primary form area (roughly two-thirds) and a supporting role-information/recent-run area (roughly one-third); stack on smaller screens.

- League: Premier League, fixed for MVP. Season: `2025-26` or `2026-27`, displayed as 2025/26 and 2026/27. Default proposed season is 2025/26 for the completed-season demo; server compatibility remains authoritative.
- Age defaults: 18–23 inclusive; adjustable within 16–25. Do not label this default as strict U23 (under 23 excludes age 23).
- Position group: GK, DEF, MID, FWD. Tactical role options must reflect the actual supported season/snapshot and coverage, not merely the eight educational RAG guides.
- Natural-language scouting brief and candidate count: use the shared API constraints; target 3–5 eligible results where available, never pad a smaller result.
- Primary action: “Run scouting”. Preserve user input on recoverable errors. Explain unsupported role or insufficient coverage when returned by server.
- Supporting role metrics and recent investigations must be backed by real contract data; omit or clearly label unavailable sections. Identify missing catalog endpoints rather than inventing role availability.
- During synthetic development, display a visible “Synthetic demo data — not real player statistics” notice for the synthetic context, including result and saved views. Do not misrepresent it as live EPL data.

### 9.3 Shortlist and run status

Top area: role, season, age range, relevant snapshot/data-as-of and execution status. Show actual candidate count, optional best fit when valid, coverage/limitations and the ranked shortlist. Use a table or compact cards with name, age at evaluation date, position, team, minutes, fit, coverage and actions if provided by the API. Preserve engine rank. Do not render fictional scores or default counts.

The status view should be accessible on direct navigation and refresh. After submission, display the actual accepted run and poll its status. Candidate data and assessment may become available at different times; render deterministic results when supported while clearly identifying the separate AI assessment state. Provide dossier, compare selection and save actions only where their contract and context are valid. Show fewer than three candidates or none with the genuine reason.

### 9.4 Player Dossier

Header: player identity, age at evaluation date, position/team if available, season, selected role, run and data context. Use neutral avatar if imagery is unavailable. Show fit and coverage only where valid.

Recommended section order: (1) factual metrics and role profile, (2) AI assessment with evidence-backed strengths and weaknesses, (3) limitations and verdict, (4) historical season context where supported, (5) expandable evidence and methodology references. Use “Watch”, “Investigate”, or “Insufficient evidence” only when the validated assessment supplies the corresponding verdict. Save and compare actions preserve original context. Reopening a dossier does not automatically generate a new paid assessment.

### 9.5 Compare

Select up to three players with compatible season/snapshot, role and reference population. Show player summary, comparable normalized radar where supported, and side-by-side metric table. Provide explicit warnings for incompatible or missing data; prevent misleading comparisons. If direct entry has no selection, explain how to select candidates from a shortlist. Do not call MCP directly from the browser or duplicate scoring logic in React. Confirm backend contract before building full comparison.

### 9.6 Watchlist

Display saved player, original role, season, fit or `N/A`, saved timestamp, data-as-of timestamp and optional note. Provide reopen, edit note, and remove actions; preserve original run/snapshot and do not silently refresh scores. Confirm removal or use an explicit reversible interaction only if the API supports it. Empty state guides the user back to Discover. All mutations and list reads are scoped by server identity.

### 9.7 Scouting History

Proposed lightweight page backed by the existing run-list API. Display prior investigation role/brief where available, season, status/outcome, time and candidate count if returned. Open the original run; never trigger a new run on row click. Loading, empty and error states are required. Pagination and filters should follow actual endpoint capabilities.

## 10 — Interaction and workflow states

The TDD distinguishes execution status from domain outcome. Use actual shared enums and response fields, not assumed status strings. The labels below describe UX states, not new API values.

| UI state | Presentation / action |
|---|---|
| Initial / idle | Show form or relevant page; no false results. |
| Submitting | Disable duplicate submit, show pending action; retain idempotency key for an ambiguous/retried submission according to the API. |
| Accepted / running | Navigate to or show run status; use indeterminate indicator and factual status. Poll using the actual run ID. |
| Results available / assessment pending | Show available deterministic result with clear separate assessment status; do not claim AI completion. |
| Completed with valid result | Render validated candidates, evidence and assessment only when available. |
| Completed with unsupported role / insufficient evidence | Explain domain outcome and missing requirements; no fabricated score or generic technical failure message. |
| Empty eligible set | Show genuine empty state and suggested filter review; no fabricated candidates. |
| Technical failure | Show safe message, preserve relevant context and request ID when available; offer appropriate recovery. |
| Polling/network interruption | Show inability to refresh, retain last known state if authorized, permit refresh/resume; do not create a new run automatically. |
| Session expired / unauthorized | Clear sensitive cached data and route to sign-in when verified; do not display another user's results. |
| Rate limited | Explain limit and honor retry information if present; do not loop requests aggressively. |

Do not display artificial percentages, invented ETA, simulated backend stages, or “AI is thinking” details not actually exposed by the backend. A workflow can take tens of seconds; keep the interface responsive and allow navigation back to an existing run. Browser navigation is not server cancellation; do not offer cancel unless supported by the actual API.

Proposed polling approach: TanStack Query with a conservative interval (e.g., 2–3 seconds, subject to runtime testing), stop once relevant terminal state and assessment retrieval conditions are met; stop on unmount/logout, resume from the run ID when reopened, and distinguish a transient fetch error from a failed run.

### Retry and inference safety

- Allow bounded automatic retries for safe, read-only requests on transient failures; use backoff and respect applicable rate-limit guidance. Do not retry permanent authentication, authorization or validation failures automatically.
- Do not blindly retry mutations that may trigger paid LLM inference. Paid LLM inference remains an intended part of normal production scouting.
- Scouting submission retries must reuse the original idempotency key, unchanged request payload and authenticated identity, within the guarantees of the actual API contract. If safe replay cannot be established, do not automatically resubmit.
- Prevent duplicate submissions while a scouting request is pending.
- Recover an existing scouting run before initiating a new investigation. Resume polling an existing run after a transient fetch failure rather than creating another run.
- Require explicit user action to initiate a new scouting run after a terminal failure.
- Keep LLM provider retry, timeout and workflow recovery policies under backend control. This document does not mandate changes to existing backend retry behavior.
- Do not allow frontend retries to bypass existing workflow limits or create unintended inference costs.

## 11 — AI insights, evidence and data integrity

Separate deterministic facts from qualitative AI interpretation using section labels and restrained purple accents, not color alone.

| Evidence type | Display guideline |
|---|---|
| Deterministic result | Show server-provided rank, fit score, coverage, metrics and context. Never recompute domain scores in the UI. |
| Numeric / player evidence | Link a claim to its validated source record, metric, units, season, player and snapshot as available. |
| RAG methodology evidence | Link a claim or explanation to its retrieved chunk/document, version, title or heading and source references when returned. |
| Qualitative assessment | Label “AI assessment” and render validated claims, trade-offs, limitations and verdict. |
| Missing or invalid evidence | Explain the limitation; do not invent citations or show unsupported claims as verified. |

Use a compact evidence drawer, expandable section or link to a visible reference within the page. Human-readable text is preferred over raw IDs; use monospace for technical identifiers and offer copy when useful. If only IDs are available, show them as references and report the API gap; never manufacture source titles or external URLs. Only render verified external links with safe protocols and appropriate external-link behavior. Render model-generated text safely; do not execute raw HTML or retrieved instructions.

Show season and data-as-of when available, separately from saved/run timestamps. Mark partial-season or stale data according to actual metadata. Treat methodology and player statistics as separate evidence types. RAG cannot prove individual statistics. AI text must not overwrite scores, eligibility, positions or numeric facts.

Synthetic integration and retrieval success are not proof of real football-data readiness, source licensing, knowledge base completeness or assessment quality. Maintain the synthetic label until applicable gates are approved. Knowledge base audit/curation and final retrieval Evals are deferred beyond frontend implementation; Tavily is not a required runtime dependency.

## 12 — Accessibility and responsive behavior

Target WCAG 2.2 AA as a design and test goal. Provide semantic headings, landmarks, form labels, skip navigation where appropriate, visible focus, logical keyboard order, keyboard-operable tables/dialogs and clear status announcements. Use `aria-live` or equivalent for meaningful asynchronous updates without announcing every poll. Manage focus after route changes, modal actions, and validation errors. Avoid color-only distinctions and ensure status text and chart legends are available to assistive technology.

Test zoom/text enlargement, narrow viewport layout, long player names, long notes, long evidence references, empty/loading/error states, keyboard-only operation, dark/light contrast, and reduced motion. Prefer wrapping text, not truncation of essential content. Provide accessible disclosure of truncated supplementary values. Chart summaries and tables must remain usable without a mouse.

## 13 — Implementation guidelines and milestone scope

### 13.1 Stack and architecture

Use React, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, TanStack Router (file-based routing), TanStack Query, Better Auth React Client, React Hook Form + Zod, and Lucide React. Add TanStack Table and Recharts only when the relevant feature requires them. Use focused frontend tests and Playwright browser smoke/E2E tests as appropriate. Follow pinned workspace dependency policy; do not introduce Redux/Zustand, Framer Motion, Storybook or a standalone design-system package without demonstrated need.

Proposed structure; adapt to the current repository and routing conventions:

```text
apps/web/src/
  routes/                 # File-based routes and route guards
  components/
    ui/                   # shadcn/ui primitives
    layout/               # App shell, sidebar, header, breadcrumbs
    shared/               # Status, empty states, evidence, metric primitives
  features/
    auth/
    scouting/
    players/
    compare/
    watchlist/
  lib/                    # Auth client, typed API client, query keys, utilities
  styles/                 # Theme tokens and global styles (or existing convention)
```

Share existing schemas where browser-safe; do not import server-only code or secrets. Centralize theme tokens and use semantic utilities such as `bg-background`, `bg-card`, `text-muted-foreground`, `border-border`, and `bg-primary`. Map custom status and chart tokens through the chosen theme convention. Avoid repeated literal hex values in feature components. Use reusable domain compositions only when justified; do not pre-build speculative component libraries.

Authentication uses the existing Better Auth cookie session and Hono security contract. Keep credentials enabled where needed, obey trusted-origin and CORS/CSRF configuration, and never store tokens in localStorage. Query keys and cache lifecycle must isolate identity and run/snapshot context; cancel and clear user-scoped queries on logout or account changes. Frontend must not access PostgreSQL, Qdrant, MCP, Lens ingestion, or LLM credentials directly. Do not expose backend secrets through Vite environment variables. Use the actual Hono response/error envelope and safe request IDs.

### 13.2 Delivery sequence (proposed frontend prompt split)

| Milestone | Deliverable |
|---|---|
| Prompt 17 | Foundation, theme, app shell, routing, API client, authentication, protected routes, Discover shell, clearly unfinished routes. |
| Prompt 18 | Discover form, supported role/snapshot handling, create run, polling, shortlist and evidence-aware states. |
| Prompt 19 | Dossier and Compare, factual charts, assessment and references. |
| Prompt 20 | Watchlist and Scouting History. |
| Prompt 21 | End-to-end integration, responsive/accessibility checks, error recovery and visual consistency. |
| After frontend | Knowledge base audit, research/curation, reindexing and retrieval Evals; final data/AI quality gates and demo validation. |

These are proposed implementation boundaries, not changes to the approved PRD requirements. Prompt 17 must not implement paid scouting submission or full later features. Inspect actual API readiness for role/snapshot catalog, dossier and comparison; report gaps before adding backend changes. No permanent mocked business responses. Clearly marked isolated test fixtures and the existing no-cost harness are appropriate for verification. Use normal API for targeted real integration when authorized; do not trigger paid LLM calls for foundation testing.

## 14 — Design anti-patterns and acceptance checklist

Avoid generic admin templates, oversized empty hero banners, dashboard KPI cards without a user decision purpose, saturated emerald everywhere, purple applied to deterministic scores, unnecessary chart decoration, fabricated player portraits/stats, unverified role enablement, unsupported status labels, fake loading percentages, inaccessible icon-only actions, hidden data limitations, and duplicate data-fetching/scoring logic.

### Prompt 17 visual and functional review

- [ ] Dark theme follows the approved direction and semantic tokens; light theme is legible and consistent.
- [ ] Typography, spacing, card boundaries, button variants, focus indicators and icon sizing are consistent.
- [ ] Login, registration, logout, session restoration and protected routes work with the actual Hono auth implementation.
- [ ] App shell works at desktop and mobile widths, with accessible sidebar collapse/drawer, header and navigation.
- [ ] Discover shell is clear, synthetic context is labeled, and unfinished features do not imply working functionality.
- [ ] Frontend typecheck/build, focused tests and applicable backend regression pass; no paid LLM call was made.
- [ ] Provide screenshots of login, register, Discover, light theme and narrow layout; perform owner visual review before Prompt 18.

### Subsequent feature acceptance

- [ ] Every displayed statistic, score, role availability, status and source reference comes from the authorized backend contract or is clearly isolated as a test fixture.
- [ ] Scouting submission is duplicate-safe; polling, pending assessment, empty results, abstentions, technical failures and session expiry are handled distinctly.
- [ ] Transient read retries are bounded; any scouting submission replay preserves the original idempotency key, payload and authenticated identity under the API contract; terminal failures require explicit action for a new run.
- [ ] Dossier and Compare preserve context and use comparable metrics; missing values are not zero-filled.
- [ ] Watchlist and History preserve original run/snapshot; server ownership and cache isolation are verified.
- [ ] Both themes, keyboard navigation, responsive layouts and chart accessibility are verified with representative states.
- [ ] PRD/TDD correctness and release gates remain intact; visual polish does not substitute for data rights, full knowledge base or AI quality validation.

## 15 — Change control

Treat this document as the visual/UX baseline once approved. Record substantive changes to design tokens, navigation, interaction behavior or page structure with rationale and affected milestones. Product-scope changes require PRD approval; technical/domain contract changes require TDD or appropriate decision record. Report deviations and blockers in each implementation handoff. Minor implementation refinements that preserve the design intent may be documented in the relevant PR.

| Version | Date | Summary | Status |
|---|---|---|---|
| 1.0 | 2026-12-02 | Initial design system: approved dark premium direction and restrained emerald; proposed detailed frontend standards and phased implementation. | Pending owner review |
| 1.0 | 2026-12-02 | Clarified retry and inference safety (Section 10) and related acceptance criteria (Section 14); controlled idempotent retries and normal paid production inference are allowed. | Retry policy revision approved; overall document pending owner review |

---

**End of document.**
