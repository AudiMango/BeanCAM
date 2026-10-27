# BeanParts UI reference for BeanCAM

**Superseded for colours and type (October 27, 2026):** BeanCAM now follows the
current BEANParts 0.32 look: dark default plus light mode, tokens in
`app/src/app/themes.css`, component styling in `app/src/app/vibe.css`. Where this
document's 0.13 observations (monospace body, light-first palette) differ, the
current files win.

Reviewed October 23, 2026 from the running BEANParts 0.13.1-alpha.1 app at http://localhost:3001. This records observed interface patterns and proposed adaptations for later BeanCAM work; it does not claim those adaptations are implemented. Product scope remains defined by PROJECT-CONTEXT.md.

## Design direction

BeanCAM should feel like another BEAN tool: compact, practical, and focused on the current task. Reuse BeanParts' visual hierarchy, controls, spacing, and interaction patterns while keeping BeanCAM independently testable.

**No slogans, filler text or subtitles (user rule, October 26, 2026).** Let the UX speak for itself. On-screen text is limited to labels, headings, values, status, actionable errors, short empty states and what a destructive action removes. No taglines, eyebrow captions, page subtitles, explanatory paragraphs, disclaimers or on-screen mouse/keyboard hints; put optional explanations in tooltips (`title`) and keep keyboard instructions available to screen readers only. This rule overrides any helper-text or explanation suggestions below.

**Light mode is required for BeanCAM.** The inspected BeanParts screen was dark. The light palette below is a proposed adaptation, not a claim about an inspected BeanParts light theme. Do not make dark mode the only usable appearance. A theme toggle and persistence of the chosen appearance are recommended if both themes are offered.

## Observed page structure

| Area | BeanParts interface | BeanCAM adaptation |
| --- | --- | --- |
| Top header | BEAN logo and wordmark at left; Parts and Purchasing navigation; Activity and Connections/setup icons at right | BEAN/BeanCAM identity, Create CAM and Saved setups navigation; runner connection and settings controls |
| Context row | Current project selector, ellipsis menu, Refresh BOM action | Current saved setup name and setup actions; add shared project context when BeanParts integration exists |
| Page heading | Large Parts Library title with Upload parts action aligned opposite | Clear Create CAM or Saved setups heading, with one prominent primary action |
| Category strip | Horizontal process tabs with small count badges | Use status tabs with counts in the saved generation list where useful; keep the creation workflow simple |
| Search/filter area | Full-width search, stage selector, separate Filters button | Search saved setups and filter generation status; put advanced machining controls behind an optional settings panel |
| Main content | Bordered table with preview, part name, status, material, quantities, row actions | Selected STEP files with preview, name, quantity and geometry status; saved jobs with progress and artifact actions |
| Footer | App version and operator attribution | Small version label; show actual authentication/attribution context when available |

At the inspected desktop width, the header is roughly 68 px tall. Content uses 24 px side padding and a computed 1400 px maximum width. Search and stage filters stack across the width. The table has clear horizontal separators and generous room for each thumbnail, while labels and controls remain compact. These dimensions are reference observations, not a verified mobile layout.

## Typography and surfaces

The inspected body uses 13 px Cascadia Code with SFMono-Regular, Consolas and monospace fallbacks. The Parts Library heading is 26 px, weight 600. Part identifiers are bold; secondary metadata is smaller and muted. The wordmark is visually distinct from the technical text.

Panels and controls use thin borders, small corner radii, restrained shadows, and clear separation between sections. Teal marks primary actions and active states. Small line icons accompany text; utility actions can be icon-only when they have accessible names. Avoid oversized decorative cards, large gradients, and unrelated dashboard statistics.

### Exact observed dark theme tokens

| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#0d0f10` | Page background |
| `--panel` | `#161819` | Main surfaces |
| `--panel2` | `#1e2122` | Raised/secondary surfaces |
| `--control` | `#111314` | Input background |
| `--line` | `#2b2f30` | Borders/dividers |
| `--text` | `#e9eded` | Primary text |
| `--muted` | `#9aa3a4` | Secondary text |
| `--teal-strong` | `#247c76` | Strong teal accent |
| `--cyan` | `#74cbc4` | Cyan accent |
| `--green` | `#93d1aa` | Success accent |
| `--amber` | `#eab875` | Review/warning accent |

### Proposed light mode starting palette

| Role | Suggested value |
| --- | --- |
| Page | `#f5f7f7` |
| Main surface / inputs | `#ffffff` |
| Secondary surface | `#edf2f1` |
| Border | `#cbd5d3` |
| Primary text | `#172322` |
| Secondary text | `#526360` |
| Primary action | `#247c76` with white text |
| Success | Dark green text on pale green |
| Warning | Dark amber text on pale amber |
| Error | Dark red text on pale red |

Validate contrast, hover, focus, disabled and selected states when implementing. Light mode must also cover dialogs, dropdowns, upload zones, previews and the arrangement canvas, including visible stock edges, part boundaries and selection highlights.

## Reusable controls and behavior

- Primary buttons: filled teal, short action label, optional leading icon. Secondary buttons: compact outlined treatment. Keep primary and secondary actions visually distinct.
- Status badges: small tinted rectangles with a dot and readable status text. The inspected table shows blue Ready to make, green Fulfilled and amber Needs review badges. BeanCAM should use generation/geometry states instead of manufacturing completion states.
- Part rows: checkbox at left, square 3D thumbnail, bold identifier, supporting material text, status, quantities and actions at right. Optional subsystem metadata appears in a small outlined pill.
- Quantities: a prominent number with a muted denominator and slim progress bar. Adapt the visual pattern to generation progress only when actual progress is available; do not invent percentages.
- Forms: visible labels above bordered inputs, appropriate numeric controls, and section grouping. No helper text beyond validation errors.
- Tabs: compact horizontal labels, counts where helpful, and a clear selected state. Detail dialogs use an understated active underline.
- Selection: row checkboxes, header checkbox and Select all support batch operations. BeanCAM can reuse this for selecting inputs or saved jobs without inheriting unrelated lifecycle controls.

## Dialog and secondary-screen patterns

Clicking a part name opens a centered dialog over a dimmed, blurred background. It has a separate header with the part identifier and close control, a summary/status row, and Make, Files and Details tabs. The inspected dialog is about 810 px wide at the captured desktop viewport. Grouped metrics and bordered form sections organize the body.

The Files tab explains STEP → CAM → Upload, shows a STEP preview/review section, and provides a drop zone with a browse option, supported file types, size limit and an empty state. Reuse this clarity for BeanCAM STEP uploads and generated .f3d/.nc downloads. File limits must come from BeanCAM's actual backend configuration, not be copied blindly.

The Details tab groups editable metadata with a Save changes action and a History section. Project settings uses the same dialog family with labeled fields and a footer save action. Connections & setup is a separate dialog with integration status and setup help. Keep BeanCAM's reusable machine, tools, templates and post configuration in a similarly organized settings surface.

Upload Parts is a full page with Onshape assembly and BOM CSV choices, followed by a focused input section and Preview assembly action. For initial BeanCAM testing, adapt that focused input approach to STEP uploads; do not require Onshape or BOM import.

## Applying this to the agreed BeanCAM workflow

1. **Parts:** upload STEP files, enter quantities, and show compact preview rows with parsing/validation feedback. Future integration may also select existing BeanParts records.
2. **Stock:** enter stock dimensions with explicit units in a small labeled form.
3. **Create CAM:** make this the main action. Automatically arrange actual projected geometry, search allowed rotations, check tool/operation clearances and submit to Fusion using reusable configuration.
4. **Progress and outputs:** show waiting/processing/failure/completion states with clear text, then provide editable .f3d and router-specific .nc downloads.

Optional arrangement review/editing can expand into a larger workspace using the same header, borders, typography and control styles. It must not become a required manual step for every job. Keep advanced setup available without crowding the common path.

Saved setups should reuse the searchable table pattern: setup name, input summary, stock, generation status and open/download actions. Persist files and configuration so saved work can be reopened. Permanent-file deletion remains admin-only under the project specification.

## Detailed BeanCAM screen specification (proposed)

The following details expand the adaptation for later implementation. They are design recommendations, not measurements from BeanParts or approved machining defaults.

### Create CAM screen

Keep a single main creation page. At desktop widths, use a broad parts section with a narrower stock/configuration section beside it when there is enough space. Stack these sections on smaller screens. Preserve a clear reading order: parts, quantities, stock, reusable preset summary, Create CAM. A layout preview is optional and must not require a user to arrange parts before submission.

| Component | Content and behavior |
| --- | --- |
| STEP drop zone | Drop files or Browse files; show .step/.stp support and the actual configured size limit. Indicate drag-over, uploading, parsing, ready and error states. |
| Input table | Thumbnail, filename/part identifier, quantity, detected dimensions/thickness with units, geometry status and input actions. Distinguish detected geometry from user-entered values. |
| Quantity | Positive whole-number input. Show validation beside the field; preserve other inputs when a value is invalid. |
| Input removal | Remove from this setup is distinct from permanently deleting a stored STEP file. Label it explicitly so a normal editor cannot accidentally invoke admin-only deletion. |
| Stock form | Width, length and thickness with a visible unit selector. Do not silently round or reinterpret dimensions during unit changes. Show incompatible thickness/material combinations as actionable feedback when supported by validated rules. |
| Preset summary | Selected machine, tools, template and post, with a compact Configure link. Show missing required configuration before submission; do not force re-entry for every job. |
| Primary action | Create CAM. Show why it is unavailable when required inputs are missing, parsing has not finished, or validation fails. Prevent duplicate submission while the request is being accepted. |
| Secondary action | Save setup, with clear saved/saving/unsaved/error feedback. Keep draft input intact if a save or submission fails. |

When the runner is offline, show it in the runner status badge; submitted requests wait in the queue. An offline runner is different from invalid input or missing configuration. Do not imply the user's own computer must run Fusion; Fusion runs on the processing computer.

### Generation detail and results

Use a compact summary header with setup name, status, stock and input count. Below it, show the current processing stage and available actions. The exact stage vocabulary must reflect the real backend; suggested labels are Queued, Arranging, Generating toolpaths, Exporting, Complete, Failed and Cancelled. Show only stages the system can actually report.

| Situation | UI response |
| --- | --- |
| Waiting for runner | Queued badge and queue position; preserve the saved request. |
| Active processing | Current stage and last meaningful update; use an indeterminate indicator unless measurable progress is available. |
| Layout cannot fit | Explain the affected inputs and stock; offer return to setup to adjust quantities/stock/settings. Do not silently drop parts. |
| Geometry unsupported | Identify the file and reason when known; preserve valid files and allow replacement of the affected input. |
| Generation/export failure | Show a useful error summary and stage, with diagnostic details expandable. Retry must not conceal the failed attempt or create accidental duplicate jobs. |
| Cancel request | Distinguish cancellation requested from confirmed cancellation. Keep existing stored files. |
| Complete | Separate Download Fusion (.f3d) and Download NC (.nc) controls, filenames and available file metadata. Make individual artifact availability clear, including partial export failure. |
| Missing output | Show unavailable/failed state; do not display a successful download control for a nonexistent artifact. |

Opening an archive in Fusion for later manual editing is optional. The intended ordinary workflow generates and downloads files from the web UI. A successful export is not evidence of machining validation or a collision-free toolpath.

### Optional arrangement workspace

Use a large canvas showing the stock outline, actual projected part shapes, part identifiers and origin. Give selection a clear contrasting outline. Keep units, zoom-to-fit and stock dimensions visible. Expose move/rotate controls and validation messages without relying on color alone; any rotation/spacing settings come from editable project rules.

Show invalid placement, stock overrun and insufficient clearance with a readable explanation. After a manual edit, identify unsaved or unvalidated changes and revalidate before using the arrangement for CAM. Do not imply that a visually appealing nest is a guaranteed optimum. Toolpath visualization is a separate future feature; a nesting preview alone must not be labeled CAM simulation.

### Saved setups and integration

Use a searchable table with setup name, modified time, stock dimensions/units, input quantity summary, latest generation status and Open. Provide artifact actions only where available. Define empty, filtered-empty, loading and failed-to-load states; a failed fetch must not appear as an empty saved library.

Future navigation must preserve **Bean Tools → BeanParts → BeanCAM**. The standalone app can use its own compact header now; integrated navigation should retain BeanParts context and offer a clear return path. Keep part/manufacturing tracking owned by BeanParts and CAM processing behind its separate API. Do not add purchasing or inventory screens to BeanCAM to imitate the reference.

### Spacing, responsive behavior and accessibility

Use a consistent proposed spacing scale of 4, 8, 12, 16, 24 and 32 px, with small 4–6 px corner radii and 1 px borders. Preserve the observed 26 px heading and 13 px technical body as the desktop starting point; allow readable scaling and larger touch targets where needed. These are implementation starting points, not extracted CSS values beyond the measurements recorded earlier.

On narrow screens, stack sections, wrap utility actions and keep the main action reachable. Use deliberate table scrolling or labeled stacked rows so quantities, status and downloads remain accessible. Dialogs should fit the viewport with scrollable content and a reachable close/save area. Test at approximately 1440, 1024 and 390 px widths and at 200% browser zoom.

Give keyboard users a visible focus ring. Dialogs should move focus inside, contain keyboard focus while open, close with Escape when safe, and restore focus to their trigger. Associate errors with fields and announce asynchronous status updates without repeatedly interrupting screen readers. Aim for WCAG AA contrast: 4.5:1 for ordinary text and 3:1 for large text and essential UI boundaries. Verify the actual rendered combinations, including disabled and tinted badge states.

### Review checklist for the later implementation

- Header, table, dialogs and controls look like the same BEAN tool family in light mode.
- Upload multiple STEP files, change quantities and enter stock without a required manual nesting step.
- Presets persist; advanced setup is available without dominating the creation screen.
- Invalid geometry, stock, missing configuration and offline processing each show distinct feedback.
- Queue submission, progress, cancellation and retries match actual backend behavior.
- .f3d and .nc download actions reflect real artifact availability.
- Saved setups reopen with inputs, stock, configuration and any reviewed arrangement intact.
- Removing an input does not delete its permanent stored file; only admins can permanently delete stored files.
- Keyboard access, small screens, zoom and light-theme canvas readability are checked.

## Review coverage and mockup

The reference was checked for consistency with the agreed plate-only scope, automatic workflow, permanent retention, editing permissions and future Bean Tools integration. The original UI inspection covered the desktop parts table, project settings, part Make/Files/Details dialog, Connections & setup and Upload Parts page. Purchasing, mobile layouts and actual BeanParts light-mode behavior were not verified.

The accompanying simple light mode image is a visual concept for the Create CAM screen. Sample part names, stock values and status labels are illustrative; they do not establish machining settings, a completed CAM job or an implemented interface. It is intended to check visual hierarchy and direction before later UI implementation.

## Scope and implementation checks

- Reuse the visual language, not BeanParts purchasing, inventory or manufacturing completion workflows.
- Do not introduce admin-only editing for arrangements, stock, settings or presets.
- Keep Fusion processing behind a separate service API for eventual BeanParts integration.
- Use text as well as color for status; provide keyboard focus, accessible names, labeled units and useful error messages.
- Check smaller screens during implementation; the review here covered the desktop interface only.
- Before accepting the later UI change, verify light mode across the entire upload → stock → Create CAM → progress → download flow, plus saved setup reopening and optional arrangement editing.

This review did not change BeanParts data or implement a BeanCAM redesign.
