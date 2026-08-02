# Pulse — Integration Checklist

Run in this order. Do not skip ahead; each step assumes the previous one passed.

```text
[ ]  1. Laptop hotspot "pulse-net" up. Band connects. Test at home first.
[ ]  2. GET https://<deployment>.convex.site/health → 200 {"ok":true}
[ ]  3. Hand-written packet POST to /ingest → 200 accepted:1
[ ]  4. Band posts one real packet → visible in Convex
[ ]  5. /live moves in under 2s → latency under 1.5s
[ ]  6. Wave band 60s → /fan/<key> renders trace and peak
[ ]  7. Cover photoresistor → amber trace visibly drops
[ ]  8. npm run seed against production → artist page populated
[ ]  9. npm run prewarm against production → caches ready
[ ] 10. /join on iPhone and Android over cellular → both work
[ ] 11. Both phone sessions appear in the artist live count
[ ] 12. Song bench: 3 verified tracks with offsets, separate playback device
[ ] 12b. Off-list track returns NOT IN THIS SETLIST
[ ] 12c. /control shows band-01 online before START
[ ] 13. START → PAUSE → RESUME → STOP → RESET, three cycles
[ ] 14. RESET removes real sessions only; seeded artist view survives
[ ] 15. STOP reaches AI ready in under 20s
[ ] 16. Every crowd count separates real and simulated
[ ] 17. Space / S / R-hold / 1 / 3 / 6 shortcuts work
[ ] 18. npm run bridge forwards packets with band Wi-Fi off
[ ] 19. Blank OPENAI_API_KEY → every page still renders
[ ] 20. Full demo walkthrough under 2:00
[ ] 21. Second walkthrough with band unplugged and npm run sim:live
[ ] 22. Laptop and phones over 80%; power bank full
[ ] 23. Tabs: /live · /fan/<key> · /artist/<slug> · /join
[ ] 24. /control open only on the operator phone
[ ] 25. Notifications off; sleep disabled; brightness max
[ ] 26. Session-key card on the table beside the band
[ ] 27. QR code to the deployed /join on the table
```

## Likely contract mismatches

| Symptom | Likely cause |
|---|---|
| `400 invalid` | `jumps` is cumulative rather than per-window and exceeds 20. |
| `400 bad json` | The firmware `snprintf` buffer is too small; use 320 bytes. |
| `401` | The ingest key value does not match. |
| `200` but no UI data | The POST went to `.convex.cloud` instead of `.convex.site`. |
| Flat motion trace | Energy used a constant gravity value or never subtracted gravity. |
| Light pinned at `0.5` | Rolling ADC span is under 200, the sensor sees little variation, or `DO` is wired instead of `AO`. |
| Sensors fail when Wi-Fi connects | The photoresistor is on an ADC2 pin; move it to GPIO34. |
