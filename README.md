# Time on Site

Turns a Google Timeline export into filled-in AVAC (Attendance Variation and Allowance Claim) forms, one per week, ready to check, edit and print.

**Live page:** https://themoojuice.github.io/Timeline_tracker/

## Weekly use

1. Phone Settings → Location → Location services → Timeline → **Export Timeline data**.
2. Open Time on Site and tap **Import Timeline**.
3. The last 4 weeks in the file are listed, each with its total overtime. Tap a week to open its form.
4. Check the lines, change anything, then tap **Print** (A4 landscape) or print to PDF.

First time only: open **Settings**, tick your workplaces, check the roster and add your details (name, initials, personnel number, pay level, unit, location, delegate). They fill every form and are saved on that device only.

## The forms

Each week gets one line per entitlement, as the paper form asks: a shift's overtime on one line (actual finish past the rostered finish, written `Overtime 0:55`), a recall or extra stint on its own line (`Recall Onsite 1:45`). Dates and times are written the way the official form shows them (`19/01/2026`, `09:00`). Lines with at least the minimum overtime (15 min by default) start on the form.

On a form:

- The **total** is at the top, and a **Week total** prints under the Overtime/Oncall/Recall column (split by type if there's more than one).
- **Lines** lists every stint that week. Tick a line to put it on the form, untick to take it off, or tap it to change its times, entitlement, comment and so on. Changing a time updates that line's overtime. **+ Add a line** adds one by hand (pick the entitlement from the official list and its length fills in from the times).
- Every cell on the form itself can also be edited. Typing into an empty line adds it.
- **Rule off** draws the line through the unused rows. **Reset** rebuilds the week from the timeline.
- Changes are saved per week on the device, and stay attached to the right day if you import a newer export. More than 10 lines spill onto a second page.

Settings also cover a comment for every line (such as an internal order number), the default meal break (30 min), rounding of actual times to the nearest 5, 15 or 30 minutes, and whether arriving before rostered start counts as overtime (off by default, in which case actual start shows as the rostered start).

The layout follows the official form's fields and column proportions; it is not the official file and carries no government branding. The official AVAC is a dynamic Adobe (XFA) form that phone PDF viewers can't open, which is why the page draws its own. Check each form before you sign it.

## Day replay

In **Lines**, each day has a **▶ Map** button. It replays that day in about 40 seconds as an inked map: the trail in (wheel tracks when you're moving fast, footprints on foot), then the building split into its floors, with footprints on the floor you were on. Pools of ink grow where you stayed, a clock runs at variable speed (fast through long stays, slow for moves), the overtime counter starts at rostered finish, and a summary closes it out. **Save video** records the replay as a clip to share or keep.

How it reads the data:

- **Floors.** Indoors, Timeline's fixes come from Wi-Fi, and Google stores an altitude for each access point. At this workplace those altitudes sit at a few fixed levels (ground, and about 8.4 m up for level 2), so each reading is matched to the nearest level and turned into a floor. It needs a fresh export: older imports didn't keep altitude.
- **Positions.** A Wi-Fi fix is the access point's location, not yours, typically within 10–20 m. The map shows which part of which floor, not which room. Quick hops between nearby access points, or one stray reading from another floor, are smoothed out.
- **The Mental Health Unit's own outline.** OpenStreetMap draws Cairns Hospital as one big outline, so the new unit (Jugarrbaajing, on the Lake Street and Kerwin Street corner) is traced into the app from aerial imagery: Esri World Imagery, checked against the Queensland Government's 2021 aerial photos, which show the lot still empty. Outside walls only, what anyone can see from above. It's used whenever a day's centre falls inside it, with or without the OpenStreetMap request.
- **Streets and buildings.** The first time, it asks whether to fetch them from OpenStreetMap. Only the map area is sent, never the timeline, and the result is kept on the phone. Say no and you get plain parchment with a guessed outline of the building.

Around the replay:

- **The oath.** Each replay opens on a blank page with the oath in pencil. Tap **Say the oath** and say it out loud (the words ink in as they're heard), or tap anywhere, or press **Just open it**. Speech uses the browser's own recognition; in Chrome that sends a few seconds of audio to Google's speech service, so it explains that and asks the first time. Without speech support it's simply a tap.
- **Looking around.** On a phone, tilting it shifts the view so you can peer round the building (iPhones ask for motion access first: tap the tilt button). On a laptop, drag with the mouse; the view springs back when you let go.
- **Sound.** Off until you tap the speaker, then remembered. It's all made in the browser from noise and sine waves, with no audio files: footsteps, the quill writing each caption, a chime on the stairs, a bell at rostered finish and a stamp on the summary. **Save video** records the sound too when it's on.
- **Closing.** ✕ or **Done** drains the ink back off the page (skipped if your phone asks for reduced motion).

## Work area (your unit)

A hospital is one big site, but the day that matters is the one in your unit. Under **Lines → Mark your unit** (or the workplace list in Settings), draw a loop around the unit on a flat plan of a recent day, where every ink pool is tagged with its floor, and give it a name. It counts on every floor: only where you are on the plan matters, not how high.

From then on, wherever the raw readings reach (about the last month of each export):

- **Arrived** is the first reading inside the unit. **Left** is when you leave the site after it: once you've come from the unit, time elsewhere on site (a late consult in the emergency department, say) still counts. Time on site *before* you reach the unit doesn't.
- A phone sitting still keeps repeating the unit's access point at a loose accuracy (often 100 m). Those repeats count as still being there; they never place you anywhere new.
- A single reading at the very start or end, with the phone seen somewhere else in between, is treated as walking past the door and ignored.
- If you stayed on site 10 minutes or more after leaving the unit, the line says so (*left the MHU at 16:20, then elsewhere on site until 16:43 (counted)*).
- When leaving the unit is your last reading on site and the next reading is more than 10 minutes later, the line is marked ≈ with the window (*between 16:15 and 16:26*, say).
- A stint with no readings inside the unit (a recall elsewhere on campus, say) is timed from the whole site and says so.

Those notes show in the Lines panel and the export, never on the printed form. The replay outlines the unit in red on every floor, captions *into the MHU* and *left the MHU*, and its summary uses the same times as the form, plus how long you were actually inside.

## Install it

In Chrome on the phone: ⋮ → **Add to home screen** → **Install**, or tap **Install app** at the top of the page. It then opens like an app and works offline.

## Google Sheets (optional, under Settings → Extras)

1. Make a Google Sheet called *Time on Site*.
2. Extensions → Apps Script. Replace everything with [`apps-script.gs`](apps-script.gs) and save.
3. Deploy → New deployment → Web app. Execute as **Me**, Who has access **Anyone**. Deploy and allow access.
4. Paste the Web app URL into the *Google Sheets link* box.

The sheet gets **This week** (the latest week), **AVAC** (that week's lines as the timeline found them, without your form edits), **All days** (new days added, changed days updated, nothing deleted) and **Weeks**. The URL lets anyone who has it write to that sheet, so keep it private.

## Privacy

The location file is read inside your browser and never uploaded. The only network request with anything location-related is the optional replay map, which asks OpenStreetMap's Overpass API for the streets and buildings around your workplace (the area only, never the timeline). Saying the oath out loud is optional; in Chrome the browser's speech recognition sends that audio to Google. The page keeps the parsed visits in this browser's storage so history outlives the phone's own Timeline; "Forget everything saved on this device" under Settings clears it, along with your details and form edits. `.gitignore` blocks `*.json` so an export can't be committed here by accident.

## How times are worked out

- Arrived and left come from Timeline's visit start and end at the places you ticked, cut to the minute.
- Off site for under 90 minutes stays part of the same stint. A longer gap starts a new stint, such as a recall.
- Early and over count only time on site outside the rostered start and finish.
- A time is marked ≈ when there's no location data for 30 minutes or more beside it.
- **Sharpening** (on by default when the export has raw GPS points): arrive becomes the first raw point inside the workplace and leave the last, but only when the neighbouring point outside is within 10 minutes and you stay on the same side for 10 minutes. The workplace boundary for raw points is learned from where your phone sits during visits there. Days that don't meet those rules keep Timeline's own times.
- **Rosters** can change by date: add a new roster from a rotation's first day, and earlier weeks keep the old one.
- A new export replaces saved data from its first day onwards; earlier saved days are kept. Raw GPS points near home are never kept.
