# One free court, two outcomes

At 08:55, a wet surface closes C1 until 09:30. Can M1 use the empty slot on C2? Try these two fictional schedules. Only the umpire assigned to M3 changes.

| Start | C1 | C2 |
| --- | --- | --- |
| 09:00 | M1 · umpire R1 | M2 · locked |
| 09:30 | M3 · locked | Free |

## Try it on a desktop

1. Save [A.json](./A.json) and [B.json](./B.json). On GitHub, use **Download raw file** for each. Download [Fixture-Rescue.html v0.2.1](https://github.com/Cysita/fixture-rescue/releases/download/v0.2.1/Fixture-Rescue.html) and open it in Chrome. Everything runs locally.
2. The controls are in Chinese. Click **导入排期** (Import, top right). In **本地文件** (Local file), click **选择文件或拖到此处**, pick A.json, then click **导入排期** at the bottom right.
3. When **已载入 3 场** appears, close the dialog with **×**. The closure is already set. Click **计算改排方案** (Calculate, bottom right).
4. Repeat steps 2–3 with B.json. Importing replaces the current schedule.

<details>
<summary>Check both results</summary>

**A — M1 moves to C2 at 09:30.** M3 has R3. The other bookings stay put. Open **导出与通知草稿** → **预览通知草稿** to check the three drafts for P1, P2 and R1. Nothing is sent. Click **完成** (Done).

**B — 已证明当前条件下无解** means no schedule fits. Click the red M1 card and find **裁判 · R1** (umpire R1). Follow **M3 · 09:30 C1** to see the same umpire there. Moving M1 would put R1 on both courts at once. Changing umpires requires a separate decision.

Both original schedules work before the closure. Matches last 25 minutes, leaving five minutes for rest. Starts are on the half hour and both courts close at 10:00.

</details>

## How the example was made

[one-free-court.mjs](./one-free-court.mjs) stores and reads three [scenario placements](https://courthive.github.io/competition-factory/docs/concepts/schedule-scenarios/) in memory. It maps the match ID, date, start, court and venue through CourtHive’s [JSON2CSV](https://github.com/CourtHive/competition-factory/blob/v8.7.1/documentation/docs/tools/json-to-csv.mdx). To print either starting CSV, run `node one-free-court.mjs A` or `node one-free-court.mjs B` in a scratch folder with the script and `competition-factory@8.7.1`.

The desk supplies player and umpire IDs, locks, duration, rest and court hours. The two Fixture Rescue projects add the closure, 30-minute start grid, 10:00 deadline and availability of everyone from 09:00 to 10:00. Confirm those facts before adapting the example. Missing assignments need a human check.

This independent example uses a one-way CSV handoff. Fixture Rescue does not open CourtHive scenario JSON directly or write changes back to TMX.
