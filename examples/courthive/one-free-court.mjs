// Fictional singles drill. In a scratch folder with competition-factory 8.7.1,
// run node one-free-court.mjs A or node one-free-court.mjs B to print the CSV.
import { tools, tournamentEngine } from 'competition-factory'

const variant = process.argv[2]
if (!['A', 'B'].includes(variant)) throw new Error('Choose A or B')

// One tournament, one date. The three original bookings are identical in both runs.
const tournamentId = 'T1'
const scheduledDate = '2030-06-01'
const slots = [['M1', '09:00', 'C1'], ['M2', '09:00', 'C2'], ['M3', '09:30', 'C1']]
const scenario = {
  scenarioId: 'before-closure',
  scenarioName: 'Original bookings',
  placements: slots.map(([matchUpId, scheduledTime, courtId]) => ({
    tournamentId, matchUpId, schedule: { scheduledDate, scheduledTime, courtId, venueId: 'V1' },
  })),
}

// Use a fresh in-memory tournament only to store and read these placements.
tournamentEngine.setState({ tournamentId, startDate: scheduledDate, endDate: scheduledDate })
const saved = tournamentEngine.addScheduleScenario({ scenario })
if (!saved.success) throw new Error('Could not store the example scenario')
const { scenario: plan } = tournamentEngine.getScheduleScenario({ scenarioId: saved.scenarioId })

// The desk supplies these fields separately. Only the official on M3 changes.
const desk = {
  M1: { PlayerIDs: 'P1|P2', OfficialIDs: 'R1', Locked: 'no' },
  M2: { PlayerIDs: 'P3|P4', OfficialIDs: 'R2', Locked: 'yes' },
  M3: { PlayerIDs: 'P5|P6', OfficialIDs: variant === 'A' ? 'R3' : 'R1', Locked: 'yes' },
}
const columnMap = {
  matchUpId: 'MatchID', 'schedule.scheduledDate': 'Date', 'schedule.scheduledTime': 'Start',
  'schedule.courtId': 'CourtID', 'schedule.venueId': 'Venue',
}
const rows = plan.placements.map(({ tournamentId: id, matchUpId, schedule: s }) => {
  const record = desk[matchUpId]
  if (id !== tournamentId || s.scheduledDate !== scheduledDate || !s.scheduledTime || !s.courtId ||
      !s.venueId || !record?.PlayerIDs || !record.OfficialIDs || !['yes', 'no'].includes(record.Locked)) {
    throw new Error('Check the placement and desk record for ' + matchUpId)
  }
  return { matchUpId, schedule: s, ...record }
})
const csv = tools.JSON2CSV(rows, {
  columnAccessors: [...Object.keys(columnMap), 'PlayerIDs', 'OfficialIDs', 'Locked'],
  columnMap,
  // Explicit assumptions for this drill only. No closure or solver rules in this CSV.
  context: { Minutes: 25, Rest: 5, OfficialRest: 5, Windows: '09:00-10:00' },
})
if (typeof csv !== 'string') throw new Error('Could not create the CSV')
process.stdout.write(csv + '\n')
