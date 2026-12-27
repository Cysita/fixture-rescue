# Fixture Rescue · 赛程应变台

A court closes after the schedule goes out. Who needs to move, and can you still finish on time? Import the fixtures, lock commitments and mark closures. Fixture Rescue checks courts, players and officials across groups and compares the changes.

**[Open the app](https://cysita.github.io/fixture-rescue/)** · **[Download the offline version](https://github.com/Cysita/fixture-rescue/releases/latest/download/Fixture-Rescue.html)** · [Release notes](https://github.com/Cysita/fixture-rescue/releases/latest) · [Try two fixtures](#try-two-fixtures) · [简体中文](README.md)

Double-click `Fixture-Rescue.html` to open it offline in a modern desktop browser. Both versions process files locally. No sign-in, uploads, telemetry or automatic messages.

**[Try a three-minute court closure drill in English](https://cysita.github.io/fixture-rescue/#pilot-en)** · [中文试用](https://cysita.github.io/fixture-rescue/#pilot)

Start with five fictional games. Review the revised slots, protect a locked match and identify the teams and referees who need an update. No files required. Skip timing or stop at any point. Offline, choose **切换演练 → 封场改排小练习** and then **English** in the new tab.

<details>
<summary>Optional comparison, feedback and local replay</summary>

Have 6–10 minutes? Try two more tasks, one manually on the page and one with the tool. Task and method order are randomized. Each clock runs from seeing prepared fixtures through a successful schedule and recipient check, including corrections. Neither interruptions, overtime (4 minutes per task), incomplete attempts nor unnecessary changes qualify for a comparison. Confirm only if these were your first independent attempts, without prior answers or interruptions. Task and order can affect the results. This measures one person's work on prepared fixtures only. The trial also explains how to replay a past incident locally, including learning, setup, checks and fallback costs.

For repeats on this page and other ineligible pairs, the feedback preview explains the exclusion and omits times and differences. A refresh clears the page's memory of previous attempts. Please leave the first-attempt box unchecked when repeating the tasks.

Even if you stop early, you can choose **Optional feedback** at the top of the results. Review the summary and decide whether to copy it into the [public discussion](https://github.com/Cysita/fixture-rescue/issues/1). Nothing is sent automatically. Posting on GitHub requires signing in and shows your account publicly. Without an account, you can tell the person who sent you the link which step was hardest. Ask them to get your consent before sharing it publicly. Omit locations, names, teams, contact details, files, screenshots and schedules.

You can read the comparison instructions and return to your single-task result. Starting the comparison, choosing **Clear results and return to start**, refreshing or closing the page clears the preview. To share the English drill, copy `https://cysita.github.io/fixture-rescue/#pilot-en`. The link contains no answers.

</details>

The default curling example has missing information, so it only allows a trial run. To try the Excel exports, open the [synthetic 96-match tournament](https://cysita.github.io/fixture-rescue/#demo=doubles-96) and choose **计算改排方案** (Calculate) → **导出与通知草稿** (Export and draft notices).

The organizer trial is bilingual. The full workbench and Excel exports use Simplified Chinese. English column headings work too.

![Aberdeen trial with two proposed changes highlighted in green and pending commitments on the right](docs/workbench.png)

## Try two fixtures

Choose **导入排期** (Import) → **粘贴表格** (Paste table). Paste these three lines. Assume both courts and everyone listed are available from 09:00 to 09:55 in this fictional example.

```csv
MatchID,Group,Start,Minutes,Venue,CourtID,PlayerIDs,OfficialIDs,Rest,OfficialRest
G1,A,09:00,25,East,C1,P1|P2,R1,5,5
G2,B,09:30,25,East,C2,P1|P3,R1,5,5
```

1. Click **导入排期**. Close the dialog when it reports two matches.
2. Open **设置封场** (Closures). Enter **09:00** and **09:25**, select **C1**, click **添加封场** (Add).
3. Open **核对范围** (Review). Choose **可以借用** (C2 is available) → **确认所列时段适用** (confirm availability) → **返回排期** (Back).
4. Click **计算改排方案** (Calculate). G1 moves to C2 at 09:00. G2 stays at 09:30, leaving five minutes for player P1 and official R1. Open **导出与通知草稿** to preview drafts for P1, P2 and R1.

Try **保留空档** (Reserve the gap) in step 3. This closes C2 for that interval. P1 and R1 cannot complete both fixtures by 09:55.

If approved, add a spare via **规则 → 开放场地 → 新增备用场地**. Enter `C3`, venue `East`, window `09:00–09:25`. Save and recalculate. G1 moves to C3 at 09:00. Court restrictions still apply.

[CourtHive example · One free court, two outcomes](examples/courthive/). Try two ready-to-import JSON projects from a one-way CSV handoff. Only M3’s umpire changes. Can M1 still use the 09:30 slot?

## Bring your own schedule

1. **Import the current fixtures** as XLSX, CSV, TSV or pasted cells. Ordinary workbooks default to the first sheet. For groups sharing courts or people, remove unrelated sheets and select **合并全部工作表 → 重新导入** (Merge all sheets → Re-import).
2. **Use one row per match.** Give `Start`, `CourtID` or `Court`, and either `Minutes` or `End`. You can set a common duration at import. Assign unique `MatchID` values. Keep `TeamIDs`, `PlayerIDs` and `OfficialIDs` consistent across groups. Separate IDs with `|`. Omit contact details. Use **下载模板** for a template or **手动匹配表头** to map columns.
3. **Protect commitments.** Click a match → **锁定原排期** to pin it. For unresolved commitments, enter `TBD` in the `Locked` column. Under **规则** (Rules), set the current time, target finish and delay limits. Check **开放场地** (Courts) and **队伍与人员** (Teams and people). Earlier starts are frozen by default.
4. **Mark closures.** Group courts by reopening time. Review conflicts under **核对范围**. Leave unknown rest and travel times blank. Enter 0 only for a confirmed zero. Check unlisted participants and officials separately.
5. **Compare.** Select a plan. Toggle **原排期** (Original) and **调整后** (Proposed). **变更明细** includes knock-on changes. On a [phone](docs/mobile.png), switch between **看排期** and **看方案**.

**Old spreadsheets.** Keep only active matches. Remove cancelled rows marked by strikethrough or conditional formatting, flatten merged headings and paste formulas as values. [Import reference in Chinese](src/io/IMPORT.md)

**Rain delay before play starts.** A 09:05 match never started on a waterlogged court. In **规则**, set **当前时间** to 09:22 and **推迟步长** to 10 minutes. Save, click the match → **因故未开赛，允许补排** (Confirmed unplayed), or import `Unplayed=yes`. Earliest allowed start is 09:25. Clear manual locks with permission first. Never mark a started match as unplayed.

Try the [Raleigh replay · 罗利垒球 · 跨日补赛](https://cysita.github.io/fixture-rescue/#demo=raleigh-2023). SSUSA moved three Friday fixtures to Saturday at 11:00, 12:30 and 14:00. This trial assumes none had started and uses 90-minute slots in a window based on the revision. Enter the next day's 11:00 as `35:00`.

**[PKUBA 3.3.0 grids](src/adapters/PKUBA.md).** Keep all three sheets. Select one day under **工作表**, enter a common duration under **缺失时长（分）** in minutes and click **重新导入**. Add approved open slots under **开放场地**. The upstream example is a test workbook.

## Rehearse two decisions

**Can the evening draw stay put?** Open [Aberdeen · Up to 30 minutes late](https://cysita.github.io/fixture-rescue/#demo=aberdeen-delay). The [fixtures for 13 October 2024](src/data/README.md) are real. The incident is fictional. Assume B closes 16:00–20:00 and F closes 16:00–16:30. Allow sheet A, 180 minutes per booking including turnaround, and 30 minutes of delay per match.

On first launch, click **按已知条件试排** (Trial). Denmark–Austria moves from B to A at 16:00. Switzerland–Finland starts on F at 16:30. All six 20:00 matches stay put. **Four teams** are affected. Individual impact, permissions, rest, broadcast commitments and staffing remain unknown.

- Open **核对范围** and choose **已承诺不动** (Fixed) for R07-B. Recalculate. The locked fixture now conflicts with the closure on B.
- Choose **切换演练** (Switch example) → [冰壶世锦赛 · 只准换道](https://cysita.github.io/fixture-rescue/#demo=aberdeen-fixed). With no delay allowed, five matches across two groups must start at 16:00 on only four usable sheets. That proves infeasibility.

**Are both players called 小北 the same person?** Open [双打兼项 · 两个小北](https://cysita.github.io/fixture-rescue/#demo=identity) → **核对范围**. In this synthetic case M073 ends in Hall A at 09:55. Moving M027 to Hall B at 10:30 leaves 35 minutes. One player would need 25 to rest and 15 to travel.

| Answer, then calculate | What changes |
| --- | --- |
| 分开编号 · Different players | M027 and M028 change halls at their original start times. Two changes, finish at 11:55. |
| 同一人 · Same player | The previous plan fails the itinerary check. M027 now starts at 11:00 and M075 moves to 12:00. Three changes, finish at 12:25. Search the draft preview for `P034` to see both updates in one message. |

Use the undo arrow to reverse the first answer before trying the other.

## Choose a plan

Open [双馆双打 · 96 场](https://cysita.github.io/fixture-rescue/#demo=doubles-96) and click **计算改排方案**. In this synthetic tournament, closing two courts for three hours directly affects ten fixtures. One local run produced these choices. Search time and node limits can affect results. Identical plans are merged.

| Priority | Changed matches | Known people affected | Finish | Longest delay |
| --- | ---: | ---: | ---: | ---: |
| 少改场次 · Fewer changes | 12 | 45 | 15:25 | 120 min |
| 少影响人 · Fewer people | 12 | 38 | 16:25 | 270 min |
| 按时优先 · Less overtime | 16 | 50 | 14:55 | 120 min |

The first two options both move 12 matches. The second affects seven fewer people but finishes an hour later, with one match starting 4½ hours late. For a hard 14:55 finish, set **可延长** (allowed overtime) to zero. Use **单场最多推迟** to cap any one match's delay.

A court-only switch counts as a change. Each listed player or official ID counts once across all changed matches. Teams are separate. The same solver uses different priorities to explore and rank candidates while enforcing the same constraints.

| Result | What to do |
| --- | --- |
| 已通过所列约束的独立校验 · Verified | Check any off-sheet commitments with the organizer before using the exports. |
| 仅供试排 · Provisional | Confirm the scope, supply missing information and recalculate. Delivery files remain locked. |
| 已证明当前条件下无解 · Infeasible | Inspect the reported conflict or capacity bound. Change rules only with authorization. |
| 计算预算内未找到完整方案 · Search limit | A plan may still exist. **重新计算** retries with a larger budget. If the candidate set is too large, narrow it to approved courts and times. |
| 排期未通过校验 · Invalid | Check the flagged rows, IDs, times or conflicting fixtures. |

<details>
<summary>Constraints and limits of the evidence</summary>

- Times use the event's local clock without time-zone conversion. Starts may move later in whole steps from each original start, never earlier. Each match must fit a single opening window for its court and each participant with stated availability. It may start exactly at reopening. Overtime permission does not extend availability.
- Teams keep their order. Player order is configurable. Officials stay assigned but may change order. An ID has one role. Check anyone who both plays and officiates separately. Predecessors must finish first.
- Consecutive appearances require rest plus the common inter-venue travel time. Missing applicable intervals use zero as a lower bound for provisional search only.
- The [solver](src/engine/) starts with conflicts and can move other unlocked fixtures. It preserves pairings, officials and durations. It does not resume partly played matches, predict overruns or infer qualifiers. Infeasibility requires a contradiction, a capacity bound or exhaustion of the allowed search branches.
- A [separate checker](src/verify/) rebuilds the whole schedule and itineraries from the input. It verifies each match appears exactly once, checks constraints and recomputes the figures. This establishes feasibility within scope. It does not certify optimality or independently prove infeasibility.

</details>

## Export and revise

Example links open the initial data. Before refreshing or switching schedules, use **导出 → 保存项目 JSON** to save the original fixtures, closures, rules and answers. Re-import the project and recalculate to continue. Edits and undo invalidate previous results.

After verification, download **新排期** (full schedule), **变更单** (change list) and **通知草稿** (drafts) as separate XLSX files. Drafts group changes by team, player or official ID. Review and share each separately. No changes means no drafts.

If teams already received the revision, import the **entire 新排期 workbook** as the next baseline. Keep the **改排约束** sheet and recheck unplayed flags, closures, rules and availability. The workbook includes participant IDs and operational constraints. Keep it internal.

**Delays and delay caps now start from the revised times.** If a promise still refers to the very first published times, continue from the original project JSON.

## Run from source

Download the [source](https://github.com/Cysita/fixture-rescue). Use Node.js 22.14 or later and npm in the repository root.

```sh
npm ci
npm run dev
```

Open the local URL printed by the terminal. Run `npm test` for tests, `npm run build` for the static `dist/` site, or `npm run build:offline` for `offline/Fixture-Rescue.html`.

## Sources and licenses

Fixture Rescue is an independent tool, unaffiliated with World Curling, SSUSA or the competition organizers. Software is licensed under [MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).

The Aberdeen data is adapted from [2024 World Mixed Curling Championship by English Wikipedia contributors](https://en.wikipedia.org/wiki/Special:PermanentLink/1288611693#Draw_5). The translated and rearranged schedule with exercise assumptions is shared separately under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). [Fixture CSV](src/data/aberdeen-2024.csv) · [Exercise JSON](src/data/aberdeen-2024.json) · [Provenance and cross-checks](src/data/README.md)

The [Raleigh example](src/data/raleigh-2023.json) records only three pairings under local IDs, field numbers and scheduled times from SSUSA's [earlier schedule](https://www.seniorsoftball.com/wc/wc2023/ACC-23-50.pdf#page=1) and [revision](https://seniorsoftball.com/multimedia/23_SCHED_ACC_S2recovery_r1.pdf#page=18). The original documents are neither bundled nor licensed by this project.
