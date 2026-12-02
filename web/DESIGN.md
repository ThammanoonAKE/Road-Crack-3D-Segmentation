# Design system: Road Crack 3D web

The site follows Apple's **Liquid Glass** language (iOS 26/27), in its dark appearance:
- the reconstructions are the content;
- controls and panels are glass that floats over the content and refracts it.

Crack red is iOS *systemRed*, so the brand accent and the data colour are the same thing.

## Tokens (`app/globals.css`)

| Group | Tokens | Notes |
|---|---|---|
| Labels | `--label` `#fff`, `--label-2` 64% white, `--label-3` 34% | `--label-2` measures ≥ 6.5:1 on the glass tints; `--label-3` is decorative only |
| Accent | `--red` `#ff453a` (marks, red text on dark), `--red-fill` `#d9302a` (button fills), `--red-fill-pressed` | White on `--red-fill` measures 4.77:1 |
| Fills | `--fill`, `--fill-2`, `--separator`, `--separator-strong` | iOS dark system fills and separators |
| Type | `--font-sans`, `--font-display`, `--font-mono`; sizes from `--t-caption` up to `--t-large` | See below |
| Shape | `--r-sm` 12, `--r-md` 20, `--r-lg` 28, `--r-xl` 36, `--r-capsule` | Every glass shape also sets `corner-shape: squircle` for continuous corners where the browser supports it |
| Motion | `--spring` (`cubic-bezier(0.32, 0.72, 0, 1)`), `--dur-fast` 160 ms, `--dur` 320 ms, `--dur-slow` 700 ms | See [Motion](#motion) |

**Type families:**
- `--font-sans` and `--font-display` use SF on Apple devices, with IBM Plex Sans Thai for Thai and on other
  systems.
- `--font-mono` is SF Mono or IBM Plex Mono, for codes and figures. It falls back to Plex Sans Thai for any
  Thai text.

**Type sizes:** `--t-caption` 12, `--t-footnote` 13, `--t-sub` 15, `--t-body` 17, `--t-title3` 20,
`--t-title2` 24, `--t-title1` 28–40 and `--t-large` 36–72.

## Glass materials

| Class | Use | Tint | Blur |
|---|---|---|---|
| `.lg-clear` | Small controls over imagery: chips, segmented controls, the slider knob | Smoke tint at 34%, plus a light text shadow so labels read over bright concrete | 4–6 px |
| `.lg` | Floating bars, cards, widgets | Dark tint at 42% | 18–22 px |
| `.lg-thick` | Panels with running text: the hero card, the method list, the viewer sheet | Dark tint at 66% | 30–34 px |
| `.surface` | Flat page-level panels that sit on the page, not over imagery: the demo pages' tiles, window, card and table, the footer | `#1c1c1e` at 78%, a hairline | none |

Each material combines:
- a top highlight gradient;
- an inner highlight;
- a soft drop shadow;
- a **specular rim**: a 1 px gradient ring drawn by `::after`. It is bright where light enters (top left)
  and exits (bottom right).

**Refraction.** In Chromium, `backdrop-filter: url(#lg-refract)` displaces the backdrop near each shape's edge.
- The filter is defined in `components/GlassFilter.tsx`, with its map in `lib/glass-map.ts`.
- The map is a rounded-rectangle bevel normal map. Its units are relative to each element's box.
- Other browsers ignore that declaration and keep plain blur.

**Accessibility fallbacks:**
- `prefers-reduced-transparency: reduce` turns all three materials into opaque `--bg-elevated`.
- `prefers-contrast: more` raises `--label-2` and turns the rim solid.

## Components

| Component | File | Notes |
|---|---|---|
| Floating navigation capsule | `SiteHeader` | Sticky; narrows once the page scrolls. Its way to the demo is a plain light capsule, not red, so the page's own primary action is the one red button on screen; it is marked current on the demo pages |
| Segmented control | `Segmented` | Glass track with a sliding glass thumb; buttons use `aria-pressed` |
| iOS switch | `ui.switch` | 51 × 31 px; red when on; the containing button has `role="switch"` |
| Capsule buttons | `ui.primary`, `ui.secondary` | Primary is tinted red glass; secondary is clear glass; both are 48 px high |
| Before/after slider | `CompareSlider` | `role="slider"`; arrow keys (Shift for ×5), Home/End; the knob is a glass lens |
| Live point cloud | `HeroCloud` | Section 2 as about 180,000 points (react-three-fiber, drei); the stage is dark until it forms. The hero photograph is only its fallback |
| Dashboard | `demo/Dashboard` | The `/demo` page. Four flat tiles add every survey up, each a label, a large figure that counts up when the page opens (`demo/CountUp`) and a line that says what it is made of: the share of the checked surface that is crack (red), the crack length, the sections checked, the road surveyed. Under them each survey is one card: its map on the left; on the right its name and when it was, its sections' pictures and the view's one red button, whose words say what it leads to (*view the 8 sections*). The card does not repeat the tiles' figures. The survey's name is a link that covers the whole card. The page is short enough for the first card's button to be in view on a laptop screen without scrolling |
| Survey page | `demo/SurveyApp` | A survey's sections (`/demo/2026-11-02`). Over the title, the way back to the dashboard and one line that says how to choose a section; beside it, four flat tiles add the survey's sections up (the share of the checked surface that is crack leads, in red; the road surveyed comes last). Under them one window holds the map, the row of pictures under it and the chosen section's record, and under that one panel holds the table. Where every section is at the same damage level, that is said once beside the table's title. Under the table, one line says what the figures are; how they were measured, and their limits, are behind a disclosure. A section is chosen on the map, from the row of pictures, in the table or with the record's two arrows; pointing at it in one place marks it in the others. The chosen one is kept in the address (`#3`). The window is as tall as the screen leaves room for, so the button that opens the viewer is in view without scrolling; on a narrow screen everything stacks. Places come from the road model, not from GPS (`lib/road-map.json`) |
| Road map | `demo/RoadMap3D` | A survey's map: the road's surface as a point cloud in 3D, with each section's number standing at its place and a white ring on the road as large as the section. The numbers are ordinary buttons laid over the canvas (32 px targets, since sections can be 6 m apart; the picture row has full ones), and the chosen one is white. The opening view is fitted to hold every section, whatever the frame's shape. With a mouse, dragging turns the view and the wheel zooms only with Ctrl held, so the page still scrolls over the map; on a touch screen the map takes gestures only after *explore* is pressed. A capsule of buttons zooms and brings the opening view back, and an arrow keeps pointing north as the view turns. Numbers that would overlap on screen are moved apart. A 10 cm cloud is drawn at once; the fine one (2 cm on a computer, 3 cm on a touch screen) is fetched only when the view is first moved, and a chip in the corner tells how far its download is |
| Flat map | `demo/SectionMap` | The same road from straight above, as one picture served with the site, with north up and a scale bar. It stands in a survey's page until the 3D map has its points, stays where that cannot be drawn, and is the map on the dashboard's card (there a picture, with smaller numbers). Numbers closer than they are wide are moved apart and joined to a dot at their place |
| Picture row | `demo/SurveyApp` | The sections' pictures in a row under the map, each a button: the plainest way to choose a section. The chosen one is at full strength inside a white ring, the others dimmed |
| Section record | `demo/SurveyApp` | The chosen section: its picture with the crack-highlight switch, its name beside two arrows, its coordinates (a link to a street map), its damage level beside the name, the share of its surveyed surface that is crack as a red figure, four measured figures in a row, and the view's one red button, which opens it in the viewer |
| Section table | `demo/SectionTable` | Every section's figures. A heading sorts by its column, and again to reverse (`aria-sort`); a row chooses its section; the arrow at a row's end opens the viewer. The table is a container and drops columns by its own width: the surface, then the mean width, then the crack area |
| Damage level | `demo/Severity` | A section's level by the Department of Highways' criteria (`lib/severity.ts`): a small capsule with three bars, as many filled as the level is high, and the level's name. The bars carry the level without colour; the colour repeats it (low blue `#0a84ff`, medium orange `#ff9f0a`, high the cracks' red). Shown beside the section's name in its record, and as a column of the table where the sections' levels differ (else once beside the table's title). The blue and the orange are used only for the low and medium levels (tokens `--level-low`, `--level-medium`, `--level-high`) |
| Method window | `Method`, `MethodStage` | The six steps of the method in one glass window that is held in view while the page scrolls past it: a three.js scene on the hero's points, and beside it the text of the step being shown under a bar of six equal parts (each a button that scrolls to its step). On a small screen the scene is held under the navigation bar instead and the steps scroll beneath it as cards, the one being shown at full strength |
| Crack reveal | `CrackReveal` | A photograph with its detected cracks: one fragment shader on a WebGL canvas, with the hero's red, front and pulse. Used by `/detect` and by the home page's last section. Painted once on a 2D canvas without WebGL |
| Photo frame | `detect/DetectApp` | The `/detect` page: a glass frame that takes the photo's shape, a drop target with a file button, a status chip over the photo, and a bar with the result figures, the view control and *choose another photo* |
| Crack trace | `CrackTrace` | Centre lines traced from section 2, drawn over the hero photograph when the point cloud is not shown; static under reduced motion |
| Inset grouped list | Viewer sheet | iOS Settings-style rows with inset hairline separators |
| Floating toolbar | `viewer/ViewerApp` | Tab-bar capsule: highlight (labelled), auto-rotate, reset, full screen, panel |
| Crack line card (switched off, `NEXT_PUBLIC_CRACK_LINES`) | `viewer/ViewerApp` | A press on a crack that is let go where it began chooses that line: it turns white in the reconstruction, and a glass card over the toolbar gives its damage level, width, depth and length. A drag turns the view and chooses nothing; Escape, the card's button or a press on plain road lets the line go. The panel lists what the three colours mean under the highlight switch |

## Motion

Motion shows the data or answers the pointer. Nothing moves only for decoration.

| Where | What moves | How |
|---|---|---|
| Hero | The road condenses out of dust, a scan line crosses it, the camera drifts and leans towards the mouse; in *Crack trace* the red spreads along the cracks from the middle | `HeroCloud`: one shader on a three.js point cloud, drei `Sparkles` for the dust |
| Method | The scene follows the step being read: a phone walks a loop round the road; the cameras appear along it with the sparse points; the road swells into the coloured model; three unseen views appear and each one's pass sharpens it; the cameras turn red in turn and the cracks on their side turn red; then a browser frame, the model turning and the highlight switching on and off. The scroll drives it: each step has an equal share of the scroll, its part of the bar fills as the page moves (nothing fills until the window is held, and the window is not let go until every part is full, or going back, empty), and the scene is at that place in the step's animation, so scrolling back runs it backwards and scrolling fast runs it fast. The step's text leaves upwards through a blur and the next arrives from below | `MethodStage`: one shader for the points and one for every line; `Method` finds the step from the scroll position |
| Sections of the home page | Each part plays an entrance as it scrolls into view. Kickers slide in from the left, titles come out of a blur, cards and panels rise one after another, the method steps arrive from the right with their numbers springing in, the Edge AI clip and its table come from opposite sides, the figure tiles zoom in, table rows follow their panel, and the red bars fill from the left | `data-reveal` rules in `globals.css`, started by `ScrollReveal` (an IntersectionObserver) |
| `/detect` and the home page's last section | A scan line sweeps the photo while the detector works; when it finishes, the red spreads along the detected cracks from the middle of the photo and then pulses. *Crack trace* replays it, *Highlight* dims the rest | `CrackReveal`: the hero's shader constants on a photograph |
| `/demo` | When the page opens the tiles rise one after another with their figures counting up, then the cards. A card rises a little under the mouse | `demo/Dashboard`: CSS animations that play once, and `demo/CountUp` |
| A survey's page | Changing section cross-fades the picture and moves the crack-share bar to its new length; the highlight switch fades the red in and out; sorting the table is immediate | `demo/SurveyApp`: every section's pictures are stacked, and only opacity changes |
| Viewer | The camera glides down to its opening pose when a section has loaded | `SplatController.flyIn` |

**Fallbacks:**
- Under `prefers-reduced-motion: reduce` the hero keeps its photograph, entrances do not play, the
  dashboard's figures do not count and its tiles and cards do not rise, a survey's page changes section at
  once and the viewer opens on its pose.
- The point cloud is also skipped when the browser asks to save data or has no WebGL.
- Under reduced motion the method scene shows each step's finished state as a still picture, and the text
  changes at once. The scene is left out, and the steps are plain cards one under another, when the browser
  asks to save data, has no WebGL or runs no JavaScript.
- Under reduced motion `CrackReveal` shows the finished result at once, with no scan line and no pulse. It stops
  drawing while it is off screen.
- Entrances hide nothing until `ScrollReveal` runs, so without JavaScript every element is in place. Elements
  already on screen when the page opens are left as they are.
- The hero and the method stage stop drawing while they are scrolled out of view, and drop to 1× pixel density
  if frames slow down.

## Rules

**Red is for cracks, and for one primary action per view.** Nothing else uses it. Where cracks are told apart by damage level they are blue (low), orange (medium) and red (high): in the level marks (and in the viewer's highlight, when its per-line colours are on). The three were checked to stay apart for eyes that do not tell red from green.

**No effects for their own sake.** No glows, and no highlight that follows the mouse: the owner asked for both
to be taken off the dashboard. A surface answers the pointer by rising a little or changing its fill.

**Glass sits on content, not on glass.**
- Glass is for what floats over a photograph or a reconstruction: the navigation bar, controls on imagery, the
  hero card, the viewer sheet. A panel that sits on the page is a flat `.surface`, so that glass keeps a meaning.
- Avoid stacking more than two glass layers, and do not put a box inside a box: inside a panel, group with
  hairlines.

**Figures:** a large figure on its own (a tile, a record) is set in the sans face with figures of one width;
monospace is for columns of numbers in a table, codes and coordinates.

**Say a thing once.** A figure shown in a tile is not shown again on the card beside it; a column whose rows
all say the same is a single line over the table instead.

**Text-heavy surfaces use `.lg-thick`.** Clear glass is for short labels only.

**Touch targets are at least 44 px, focus is always visible:**
- Targets are 44 px high or more: toolbar buttons are 48 px and section links 42–44 px.
- Focus shows as a 2 px `--focus` ring.

**Every shortcut has a visible control, and every control has a label.** Icon-only buttons carry
`aria-label`.
