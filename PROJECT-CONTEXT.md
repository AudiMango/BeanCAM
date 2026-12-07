# BeanCAM specification

Current as of November 13, 2026. This document says what BeanCAM is meant to do and
the decisions behind it. [PROJECT-STATUS.md](PROJECT-STATUS.md) records what has
actually been verified; a statement here is not proof that it works.

## What BeanCAM is

**BeanCAM by Team 1833** is a public, standalone app: flat STEP plates → nested
sheets → an Autodesk Fusion add-in generates an editable F3D and posted NC per
sheet → a 3D toolpath viewer. It is for FRC teams and small shops, including
students in their first season.

Included: flat plates cut from one side; holes and bores; pockets, counterbores and
stepped pockets with flat floors and vertical walls; internal cutouts; outside
profiles; automatic and manual arrangement; reusable tool, material and recipe
settings; a processing queue; permanent saved files; F3D, NC and run-order
downloads; the toolpath viewer.

Excluded: tubes, general 3D machining, two-sided machining, direct machine control,
and everything that belongs to a parts-management tool (jobs and manufacturing
tracking, bill of materials, inventory, ordering, shared login).

## Product decisions (owner, November 12, 2026)

1. **Self-hosted now, hosted-ready.** Anyone downloads BeanCAM and runs the web app
   and the Fusion add-in on their own computer or shop network. There are no
   accounts. All data access goes through a workspace (`app/src/lib/workspace.ts`):
   one SQLite database per workspace. A self-hosted install has exactly one, `local`,
   stored where BeanCAM has always stored its data. A hosted multi-team version can
   be added later on this seam; accounts and hosting are not built.
2. **Bundle nothing.** No post processor, Fusion template, tool library or cutting
   values ship with BeanCAM. Each user uploads their own in Settings and enters their
   own cutting values. When a first template is selected and saved and no recipe
   exists, BeanCAM adds a "Plate recipe" on that template automatically; a recipe a
   person made or chose is never replaced.
3. **Machining defaults** are listed under [Machining decisions](#machining-decisions).
   Settings saved on an existing install are kept; new defaults apply only where
   nothing was saved.
4. **Branding.** "BeanCAM by Team 1833", with the existing look and logo. Text must
   not assume the reader is on Team 1833 or uses any other Team 1833 tool.
5. Earlier rules are superseded: there is no feature freeze, no integration with
   another app is planned, and no other team's sign-off is needed.

## Workflow

1. Upload STEP parts and set quantities.
2. Enter stock size and material; choose the cutter strategy and how the parts are
   held if wanted.
3. **Create CAM** nests the parts and queues a validated, frozen arrangement.
4. Follow processing, answer the screw review if one appears, check the posted NC in
   the toolpath viewer, download F3D, NC and run order.

Manual arrangement is optional. Template, post, tools and cutting values are set
once in Settings, not per job. Nesting uses the real projected outlines, keeps
enclosed holes reserved, tries the allowed rotations and adds sheets when needed. It
is a timed multi-start search that reports progress and can be stopped, keeping the
best complete layout found. It is heuristic, not guaranteed optimal.

Create CAM queues a valid hand-edited layout as it is, re-nests an automatic layout
made for other quantities or settings, and shows the issues when a hand-edited
layout has problems. It never silently re-nests over hand edits.

## Used sheets from a photo

A partly used sheet can stand in for a full one. The user photographs it from above
with a flat rectangle of known size lying on it, then marks everything by hand.
Parts are nested only inside the area they draw.

- Only the thickness is entered. Width and height come from the drawn area and are
  locked while it is in use.
- **Reference.** The user types the length and width of the rectangle (a sheet of
  paper, a sticky note) and clicks its four corners in the photo; the clicks are
  moved onto the object's real edges. Several references of the same size, spread
  apart, also correct camera tilt. A single reference that is small in the photo
  gives the scale only: tilt is not corrected and the screen says so.
- **Square corners.** The user can mark corners of the drawn area that are true
  right angles on the sheet. The camera tilt is then taken from those corners
  (assuming a typical phone lens) and the references set only the scale. Two
  square corners on the same side settle the tilt; one gives the smallest tilt
  that squares it.
- **Area (owner decision, December 7, 2026).** Fully manual: the user clicks each
  corner of the area to use and the corners are joined by straight lines. Old
  cutouts inside it are drawn the same way. Corners can be dragged afterwards.
  BeanCAM does not find the sheet, its edges or its cutouts by itself; automatic
  detection was tried and removed because it was unreliable on real photos.
- The photo is processed in the browser and not stored; only the drawn area is
  kept, with the setup.
- **Work origin (owner decision, December 7, 2026).** X zero and Y zero each lie on
  a real edge of the sheet. The user picks the side that is the bottom edge, which
  becomes the X axis and Y zero, and may pick a left edge for X zero (otherwise the
  area's leftmost point). The origin is where the two meet, even where that corner
  is cut away or no part is placed near it. Material below or left of the origin is
  not used.
- The stock sent to Fusion is unchanged in kind: the bounding rectangle from that
  origin, lower-left stock-top origin. The add-in does not know about the area;
  cutters may pass over places where there is no material.
- Parts keep the stock edge margin plus a **photo allowance** (default 3 mm, set
  on the same screen) from the area's sides and from every drawn cutout. The same
  check runs in automatic nesting, the arrangement editor and on the server before
  a job is queued.
- A used sheet is one sheet: copies that do not fit stay unplaced, and no second
  sheet is added.
- Measuring the bottom edge with a ruler and typing its length rescales the area.
- Not corrected: lens distortion, a reference that is not flat on the sheet's top
  face, curved edges (straight lines only), and anything the user does not draw.
  The screw check and the support colours do not know about old cutouts.

## Machining decisions

Changes to anything in this section need the owner's approval.

**Materials**

- Materials are the user's own list (Settings → CAM profiles → Materials), 1 to 40
  of them. Each has a name and a type: **Metal**, **Plastic** or **Wood or
  composite**. A new install starts with Polycarbonate (plastic), 6061 aluminum
  and 7075 aluminum (metal).
- The type decides two things: the cutter rule below, and the screw-support
  estimate (metals are treated as stiffer, so their screws may be further apart).
- The metal and plastic rules are the ones BeanCAM already had for aluminum and
  polycarbonate. **The wood and composite rules are BeanCAM's own choice: they are
  the same as the plastic rules. They are not taken from any shop's practice and
  have not been cut.**
- Removing a material also removes its cutting values.

**Cutters**

- Flat end mills only, of any diameter, metric or inch (sizes are stored and shown
  in mm).
- Under Material profiles every tool-and-material card has a tick, **Use this
  cutter for <material>**. BeanCAM chooses only among the ticked cutters: at most
  6 per material, one per diameter. A material with no ticked cutter stops the job.
- Roles are assigned by size. Default cutter strategy: **Largest cutter that fits**.
  - Metals mix cutters in a job. The smallest ticked cutter bores the holes.
    Pockets try every ticked cutter from the largest down. Outside contours try
    all but the smallest, largest first (with only one ticked cutter, it does
    everything). The first cutter that passes every fit check is used.
  - Plastics and wood or composites use one cutter for the whole job on every
    sheet, never mixed. Each ticked cutter is offered, largest first. A larger
    cutter is offered only when its values are complete; the smallest must be
    complete. If any feature rejects the cutter, the whole job restarts with the
    next smaller one.
- **Smallest cutter only** (formerly "One 4 mm cutter") stays selectable: the
  smallest ticked cutter does every operation.
- If no normal cutter can enter a small pocket, the operation's smallest cutter, if
  it fits, may retry with a minimum helix a quarter of its diameter (1 mm for a
  4 mm cutter). There is no plunge and no smaller-tool fallback.
- With 4, 5 and 6 mm ticked for a metal and 4 and 5 mm for a plastic, these rules
  give exactly the earlier fixed behaviour (bores 4 mm; pockets 6, 5, 4 mm;
  outside contours 6, 5 mm; polycarbonate 5 mm, otherwise 4 mm).
- **Settings saved before cutters could be chosen** have no material list and no
  ticks. Until the profiles are saved again they mean what they did: the three
  original materials, 4, 5 and 6 mm cutters for the two aluminums and 4 and 5 mm
  for polycarbonate. Saving writes the ticks explicitly. Jobs frozen earlier stay
  valid.
- **Team 1833 feeds and speeds** are an optional preset (Settings → Material
  profiles → Use Team 1833 feeds and speeds). It fills 6061, 7075 and polycarbonate
  values (skipping any of the three the user removed) for single-flute 4, 5 and
  6 mm tools as an unsaved draft the user checks and saves; it is never applied
  automatically. It does not tick the 6 mm cutter for polycarbonate, because that
  team does not use it there. The values are that team's starting values for its
  own cutters and router, not a recommendation for others.
- Never invent cutting values. Missing tool geometry or cutting values for a needed
  cutter and material stop the job with a message. When tools are copied from a
  library that has 6061 values but none for 7075, the 6061 values are copied to
  7075 as a starting point; an existing 7075 profile is never replaced.

**Operations**

- **Bores:** complete vertical through holes larger than the bore cutter, up to
  1.875 × the bore cutter's diameter (7.5 mm for a 4 mm cutter), are
  bored through the stock and cut to size (zero stock to leave); larger holes are
  pockets. A hole no larger than the cutter stops the job. Depth is through the
  stock; a short cylindrical face alone does not request a blind hole, and there
  is no blind-bore editor. Stock/body alignment and reach checks stay.
- **Pockets and internal cutouts:** 2D Adaptive, optionally followed by 2D Contour
  wall finishing. New recipes have wall finishing **off**; with it off, roughing
  leaves zero radial stock and no finishing feeds are needed. Axial stock is zero.
  2D Pocket is not used.
- Blind pocket floors use the CAD depth; through cutouts use the stock depth. A
  counterbore's upper diameter is a partial-depth pocket to its exact floor; its
  throat stays a through bore.
- **Outside profile:** 2D Contour, always last.
- Pocket finishing and outside contours run after the screws are in: they retract
  to 0.5 in above the stock and retract fully between passes. This is the same
  when parts are held another way.
- No tabs, no onion skin, no extra clamp allowance.
- Islands, undercuts, sloped walls and features on both sides stop for review. Do
  not guess, and never treat "toolpath is valid" as proof that the geometry was
  covered.

**Depths**

- Stepdown, stepover, feeds and speeds come from the user's tool and material
  profiles. A maximum stepdown is a limit, never an instruction to cut below a
  feature's CAD bottom.
- Pocket roughing can have its own maximum stepdown, and one per material. With no
  pocket stepdown set, cutters 5 mm and larger enter by helix and clear at full
  feature depth; smaller cutters keep the profile's depth passes. An explicit
  pocket stepdown always wins. The template's pocket roughing must use a helical
  ramp.
- Outside contours can have their own maximum stepdown, applied as even depth
  passes; the template's ramp limit is never loosened beyond that depth.
- For reference only (not shipped): Team 1833 cuts 0.25 in 6061 with a 0.127 in
  pocket stepdown, three even outside passes (2.117 mm) with 2° ramps, and
  polycarbonate pockets up to 0.30 in.

**Setup and workholding**

- Work origin is the lower-left corner of the stock, at the stock top. Fusion must
  reproduce the reviewed placement, stock and origin exactly, and read them back
  before posting.
- Parts with partial-depth features are turned feature-side up using the geometry,
  not bounding-box guesses. Parts are never mirrored.
- The stock is fixed to the machine bed by the user's own method. How the parts
  are held is chosen per job in Create CAM, under **Hold parts with**:
  - **Screws through bored holes** (default): screws through bored holes hold the
    parts to the spoilboard, installed after the bore program. Every sheet needs
    at least one bored hole.
  - **My own method** (vacuum, tape, a fixture): no screw stop, no screw check and
    no hold for review; a sheet without bored holes is allowed; one path
    manufacturing is not available. BeanCAM does nothing to keep the parts in
    place when they are cut free.
- **Screw check** (screw jobs only): after generation BeanCAM tests every bored
  hole against all later moves, using the screw head size from Settings. A hole a
  cutter would reach, and every counterbored hole, is no-go. BeanCAM selects a
  spread-out set of screws per part. If a part would need a no-go hole or cannot
  be supported well, the job is held: its NC files are not offered until someone
  chooses **Approve** (after acknowledging the risk) or **Cancel job**. The
  selection is a planning aid, not a strength calculation.
- Default part spacing 6 mm (never less than the outside cutter needs), stock edge
  margin 0.5 in, rotation step 15°.

**Output**

- Per occupied sheet: one F3D, one NC file per stage and cutter (bores first,
  outside contours last) and a run-order JSON. The run order marks the stop for
  installing screws after the last bore file (jobs held by "My own method" have no
  such stop). Split output has no combined program.
- NC downloads are named after the job, cutter and step, for example
  `MyJob-sheet1-T1_4mm-op1.nc`.
- Posted NC is checked against the placed parts before a job completes. A program
  that cuts into a part, or cannot be fully checked, is never offered for download.
- **One path manufacturing** (optional, off by default): only when one cutter is
  used throughout. It adds one combined NC per sheet as an alternative to the
  individual files; never run both, and never combine different cutters. It needs
  screw workholding.
  - Pauses come between operation groups, not between features.
  - Every pause retracts Z to machine home and stops the spindle. Only after the
    bores does XY also park at machine home, for installing screws.
  - Resume restores modes and G54, retracts Z again, returns to the pre-pause XY
    while raised, restarts the spindle with the configured dwell, then approaches.
  - Uses `G53` machine X0 Y0 Z0 (the machine must be homed), never G54 zero or a
    saved G28 position.
  - Works only with a compatible grblHAL post; other posts fail instead of guessing.
    There is no custom-command editor.

## Files, editing and removal

- Everyone who can open the app can edit arrangements, stock, profiles and
  settings. Do not add admin-only restrictions.
- Source STEP files and generated F3D/NC are kept until someone removes them. No
  expiry and no automatic cleanup.
- Removal is off unless the server has `BEANCAM_LOCAL_DELETE=true`, which lets
  everyone who can open the app remove stored files. Without it, removal needs a
  separate admin key through the API and the app shows no Remove buttons.
- Remove always opens a dialog with an unchecked confirmation checkbox and a final
  explicit **Remove**. Removing a job removes its outputs, not its source parts. A
  part used by a saved setup or by a queued or running job cannot be removed.

## Interface rules

- **Beginner-first.** A first-year student must be able to use BeanCAM. Plain words
  over CAM jargon, the fewest visible controls, one obvious primary action per
  screen, advanced machine configuration kept in Settings.
- **No slogans, filler text or subtitles.** On-screen text is limited to labels,
  headings, values, status, actionable errors, short empty states and what a
  destructive action removes. No taglines, eyebrow captions, page subtitles,
  explanatory paragraphs, disclaimers or on-screen mouse/keyboard hints. Optional
  explanations go in tooltips; keyboard instructions stay available to screen
  readers only.
- **Look.** Dark by default with a light toggle, both fully supported; compact;
  teal primary actions, coral accent line, icon navigation tabs.
- **Units.** Everything is stored in mm. Inputs default to inches and the choice is
  remembered per browser. In inch mode lengths show in inches except tool sizes,
  which stay in mm. Profile feeds stay in mm/min; profile stepdown, stepover and
  stock to leave show in inches to 5 decimals; viewer rapid speeds show in in/min.
  A fresh install starts with 24 × 24 × 0.25 in stock.

## Toolpath viewer

Completed jobs open a 3D viewer built only from the posted NC files and the job's
frozen layout: stock, part placements and tool-centre paths coloured by stage, with
playback, per-file toggles, pause markers and a G-code readout. From the screw stop
onward it shows the selected screws and no-go holes, and colours outside contours
green to red by how well the nearby screws support the part there (a visual guide,
not a calculation of forces). Time estimates use the rapid limits in Settings
(default 200 in/min X/Y, 100 in/min Z) and ignore acceleration. It is not a
material-removal or collision simulation.

## Not decided

- A licence for BeanCAM.
- How a hosted version would handle accounts, storage and runner keys.
