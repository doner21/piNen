---
name: maxpatch
description: "Build, edit, test, and troubleshoot Cycling '74 Max/MSP 9 patches and Max JavaScript. This skill should be used whenever the user says 'go to MaxPatch', 'MaxPatch', 'Max patch', 'Max MSP', or asks to create/open/fix a .maxpat, synth, MIDI/MPE/ROLI patch, or troubleshoot sound in Max. Includes sound setup, real Max runtime validation, and an expanding library of verified patch-building lessons."
---

# MaxPatch

Build playable Max patches, not merely valid JSON. Separate control logic, DSP signal generation, and physical audio routing. Preserve verified lessons for the next agent.

## Enter MaxPatch work

1. Treat “go to MaxPatch” as a request to enter this workflow, not as a literal shell command. Use `C:/Users/you/max_msp_patches` as this owner's default workspace unless another project is specified. Confirm the directory and inspect its current files before editing; do not invent a new patch requirement if the user only requests entering the workspace.
2. Check project instructions and relevant Git state, then consult available project memory. Prefer existing Graphify reports/indexes when available; use Engram for prior fixes and decisions. Do not run an expensive graph rebuild just to start work.
3. Read [building.md](references/building.md) before building or modifying a patch. Read [sound-troubleshooting.md](references/sound-troubleshooting.md) before diagnosing silence or using desktop inspection.
4. For this owner's FM synth, ROLI, MPE, or a `poly~` note-routing failure, also read [roli-fm-case.md](references/roli-fm-case.md).
5. Use direct build mode unless orchestration is requested. In orchestration mode, include this skill and the relevant reference paths in worker tasks.

## Non-negotiable habits

- Keep scheduler-based JavaScript for control/MIDI work; use MSP or an appropriate audio-rate environment for synthesis.
- Check the installed Max object references for message selectors, inlet behavior, and runtime semantics. A Node mock cannot model `poly~` interception, Max load order, missing objects, or a real audio driver.
- Include deliberate startup values, a visible signal meter, and a short test note independent of the physical controller. Include note-off/panic handling. Avoid automatically enabling speaker output on patch load.
- Start tests at low level. Prefer an isolated no-DAC runtime patch for agent-owned DSP validation; inspect it for physical output objects before opening it. Never raise OS/interface volume or trigger a loud/sustained test without agreement.
- Preserve unsaved user work and existing working driver/controller settings. Change one relevant setting at a time, and distinguish measured causes from suggestions.
- Reopen the main patch when a `poly~` voice changes; reloading JavaScript alone does not establish that the voice patch was reloaded.
- Report validation precisely: static checks, real Max DSP output, and human-confirmed audibility are three different results. Ask the owner only for the sensory/hardware check that tools cannot establish.

## First sound check

Use this sequence rather than randomly changing Dashboard and driver settings:

1. Confirm dependencies load with no relevant console errors.
2. Confirm DSP is actually running.
3. Trigger a finite internal note and inspect its signal meter.
4. If signal exists but nothing is audible, inspect the selected output, output channel mapping, app mute, and interface monitoring/USB return.
5. If the internal test works, inspect physical MIDI arrival, decoded note-ons, voice routing, then MPE gestures.

Follow the reference decision tree for details. Do not mistake selected MIDI ports or blue DSP buttons alone for proof of end-to-end sound.

## Shut down an isolated run-owned test instance

Only use this checklist for the isolated instance whose application PID **and birth/creation identity** belong to this run; never an owner's or foreign instance.

1. Settle or explicitly refuse pending test requests, including refused requests that still need a reply.
2. Stop owned playback/generators and scheduled callbacks through normal APIs; close owned ports, workers and resources.
3. Complete any **already-authorized** test-instance DSP shutdown (this checklist grants no hardware/native authority).
4. Close owned test patches, preserving owner patches and unsaved work; request normal application quit.
5. Observe application PID **and birth** closure, not merely a completed test message or closed patch. Report unresolved shutdown visibly.

Suspected silence is not permission to terminate. No automatic kill policy or foreign-instance shutdown is authorized; any exceptional action remains subject to the existing standing rule for genuinely stuck run-owned tests.

## Expand this skill after real work

Maintain one canonical skill here rather than copies in every patch folder.

After a verified fix or reusable discovery:

1. Add a focused case under `references/` with symptom, environment/date, reproduction, actual cause, minimal fix, regression check, remaining limitations, and source paths.
2. Label facts as **verified**, **user-confirmed**, or **unverified/suggested**. Keep observed hardware settings dated; never promote them to mandatory global defaults.
3. Promote general lessons into `building.md` or `sound-troubleshooting.md` only when justified. Link each new case from this file. Keep the entrypoint short.
4. Keep patch-specific runnable tests in that patch's project, avoiding stale duplicate source in the skill. Bundle generic helpers only when genuinely reusable and tested.
5. Save the durable discovery in memory, validate the skill, and reload Pi resources using the supported reload workflow if the advertised skill metadata changes. Do not modify Pi core to implement skill activation.

### Case library

- [Bowed viola: native MPE payloads, per-voice MIDI decoding and Gen code storage](references/bowed-viola-native-mpe-contracts.md) — original-vs-fixed native control regression independently verified, 2026-10-15; DSP audio, physical ROLI and timbre remain unverified. Includes retired offline-capture safety lessons; never supply this diagnosis to a future blind repair planner.

- [ROLI MPE FM: silent voice, reserved `note`, envelope and defaults](references/roli-fm-case.md) — repaired and user-confirmed working, 2026-09-29.
- [ROLI Chaos Glass v1: per-note sequenced strikes with Slide drone/duck](references/chaos-glass-case.md) — historical, Max DSP checked, 2026-09-29.
- [ROLI Chaos Glass v2: fast bloom/collapse and Slide morph](references/chaos-glass-bloom-morph.md) — historical after owner feedback, Max DSP checked, 2026-09-29.
- [ROLI Chaos Glass v3.1: five-second Strike-only swell, finite Press cacophony, relative Slide-only noise](references/chaos-glass-gesture-separation.md) — saved baseline, owner-confirmed drone/Slide, 2026-09-29.
- [ROLI Chaos Glass v3.2: continuously Press-played post-decay cacophony](references/chaos-glass-continuous-press.md) — preserved older patch; Max DSP checked, owner listening pending, 2026-09-29.
- [ROLI Physical Glass v1: per-note impact-driven resonator body](references/roli-physical-glass-resonator.md) — baseline; owner likes Strike but Press lacked percussive rate, 2026-09-29.
- [ROLI Physical Glass v2: immediate Press-played rapid cacophony](references/roli-physical-glass-cacophony.md) — owner-driven Press repair; current root patch, Max DSP validation and owner listening tracked separately, 2026-09-29.
- [ROLI Physical Glass / Koto String v3: embedded Gen string and cache-safe runtime proof](references/roli-physical-glass-koto-v3.md) — new versioned instrument; real Max no-DAC string/Slide/Glide/>3 s Lift/polyphony/panic verified, owner listening pending, 2026-09-29.
- [Koto v3 seven-knob panel: initialize first-strike gain before contact](references/roli-koto-v3-panel-gain-init.md) — separate bpatcher edition; real Max caught a 35 ms gain-ramp masking the first contact, fixed with 0 ms init and verified isolated string probes, 2026-09-30.

- [Koto v3 ten-slot audio looper: DSP cancellation acknowledgement, buffer isolation and authoritative UI settings](references/roli-koto-v3-looper.md) — separate live-panel edition; exact sample-clock capture/repeat, ten-minute allocation and actual Koto no-DAC replay checked, owner listening pending, 2026-09-30.

- [Koto looper string controls: useful damping/resonance contrast and phase compensation](references/roli-koto-v3-string-controls.md) — owner-reported weak controls reproduced; looper-only repaired ranges/feedback, three real Max no-DAC repeats and physical dials verified, owner listening pending, 2026-09-30.

- [Koto looper chromatic Glide scratch: audio-rate cells and intensity dial](references/roli-koto-v3-glide-scratch.md) — historical v5 audibility repair; owner confirms effect/intensity works but rejects scraping quality, 2026-10-01.
- [Koto looper v6: spatial metal-string contact](references/roli-koto-v3-physical-scrape.md) — researched winding/roughness forces, friction memory and driven string modes; native causal/final-output/ownership/looper/string checks and independent review PASS; owner scraping-quality check pending, 2026-10-01.

## Invocation

Allow automatic model selection through the description above. Use `/skill:maxpatch` to force loading explicitly. Pi discovers this global skill after startup/reload; natural-language selection is model-driven, not a guaranteed keyword hook.
